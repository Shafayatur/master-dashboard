import 'server-only';
import type { DateRange } from '@/lib/filters/dates';
import type { Filters } from '@/lib/filters/schema';
import { dhakaRangeToUtc } from '@/lib/time';

export type Row = Record<string, unknown>;
export type QueryFn = (sql: string, params?: unknown[]) => Promise<Row[]>;

/** Collects bind parameters and hands out `$n` placeholders. */
export class Params {
  readonly values: unknown[] = [];
  add(v: unknown): string {
    this.values.push(v);
    return `$${this.values.length}`;
  }
}

/**
 * UTC text for a `timestamp without time zone` comparison. Never bind a JS Date there: node-postgres
 * serialises it in the process timezone with an offset, which a timestamp-without-tz column silently drops.
 */
export const pgTs = (d: Date): string => d.toISOString().slice(0, 19).replace('T', ' ');

/** Inclusive Dhaka date range -> half-open UTC bounds as pg timestamp text. */
export function utcBounds(r: DateRange): { start: string; end: string } {
  const { start, endExclusive } = dhakaRangeToUtc(r.from, r.to);
  return { start: pgTs(start), end: pgTs(endExclusive) };
}

/** Real investors only (staff/admin accounts excluded). */
export const investorJoin = (userKey: string, alias = 'u'): string =>
  `JOIN "user" ${alias} ON ${alias}.id = ${userKey} AND ${alias}."deletedAt" IS NULL AND ${alias}."userType" = 'investor'`;

/** Filters that describe the product/order (aliases: o = "order", p = products). */
export function productPredicates(
  f: Pick<Filters, 'products' | 'categories' | 'tenures' | 'returnTypes' | 'shariah' | 'orderStatus'>,
  p: Params,
): string[] {
  const out: string[] = [];
  if (f.products.length) out.push(`o."productId" = ANY(${p.add(f.products)}::int[])`);
  if (f.categories.length) {
    out.push(
      `EXISTS (SELECT 1 FROM category_products cp WHERE cp."productsId" = p.id AND cp."categoriesId" = ANY(${p.add(f.categories)}::int[]))`,
    );
  }
  if (f.tenures.length) out.push(`split_part(p."productDuration"::text, ' ', 1)::int = ANY(${p.add(f.tenures)}::int[])`);
  if (f.returnTypes.length) out.push(`p."productReturnType" IN (${f.returnTypes.map((value) => p.add(value)).join(', ')})`);
  if (f.shariah !== 'all') out.push(`p."isShariah" = ${f.shariah === 'yes' ? 'TRUE' : 'FALSE'}`);
  if (f.orderStatus.length) out.push(`o.status IN (${f.orderStatus.map((value) => p.add(value)).join(', ')})`);
  return out;
}

const FIRST_DEPOSIT = `first_dep AS MATERIALIZED (
  SELECT o2."userId", MIN(d2."date") AS first_dep
  FROM deposits d2 JOIN "order" o2 ON o2.id = d2."orderId"
  WHERE d2."deletedAt" IS NULL AND o2."deletedAt" IS NULL AND d2.status = 'approved'
  GROUP BY o2."userId"
)`;

export interface SalesBase {
  /** CTE list (without the leading WITH) defining `first_dep` and `base`. */
  cte: string;
  /** Placeholders of the range start / end bounds. */
  s: string;
  e: string;
}

export interface SalesBaseOptions {
  materializeFirstDeposit?: boolean;
  includeFirstDeposit?: boolean;
  depositStatusOnly?: boolean;
  /** Omit for caller-managed FULL JOINs, avoiding misestimated nested-loop CTE rescans. */
  joinFirstDeposit?: boolean;
}

/**
 * Deposits in a Dhaka date range, joined to order, product and investor. `plain` means approved deposits
 * only; `depositStatusOnly` applies only the selected statuses, ignoring other dashboard filters.
 * Columns of `base`: dep_id, amount, payment_method, "orderId", dep_date and "userId"; `first_dep` is optional.
 */
export function salesBase(f: Filters, r: DateRange, p: Params, plain = false, options: SalesBaseOptions = {}): SalesBase {
  const { start, end } = utcBounds(r);
  const s = `${p.add(start)}::timestamp`;
  const e = `${p.add(end)}::timestamp`;
  const joinFirstDeposit = options.joinFirstDeposit ?? true;
  const needsFirstDep = Boolean(
    options.includeFirstDeposit ||
      options.materializeFirstDeposit ||
      (!plain && !options.depositStatusOnly && f.investorKind !== 'all'),
  );
  const basePreds = [`d."deletedAt" IS NULL`, `d."date" >= ${s}`, `d."date" < ${e}`];
  if (plain) {
    basePreds.push(`d.status = 'approved'`);
  } else {
    basePreds.push(`d.status IN (${f.depositStatus.map((value) => p.add(value)).join(', ')})`);
    if (!options.depositStatusOnly) {
      if (f.paymentMethod.length) basePreds.push(`d."paymentMethod" IN (${f.paymentMethod.map((value) => p.add(value)).join(', ')})`);
      if (f.excludeReinvest) basePreds.push(`d."paymentMethod" <> 'reinvest'`);
      basePreds.push(...productPredicates(f, p));
    }
  }

  const rawBase = `SELECT d.id AS dep_id, d.amount, d."paymentMethod"::text AS payment_method, d."orderId", d."date" AS dep_date, o."userId", o."productId"
  FROM deposits d
  JOIN "order" o ON o.id = d."orderId" AND o."deletedAt" IS NULL
  JOIN products p ON p.id = o."productId"
  ${investorJoin('o."userId"')}
  WHERE ${basePreds.join('\n    AND ')}`;

  let cte: string;
  if (!joinFirstDeposit) {
    cte = `raw_base AS MATERIALIZED (${rawBase}),
${FIRST_DEPOSIT},
base AS (SELECT * FROM raw_base)`;
  } else if (!needsFirstDep) {
    cte = `base AS (${rawBase})`;
  } else {
    const investorKindPred = !options.depositStatusOnly && !plain && f.investorKind === 'new'
      ? `first_dep >= ${s} AND first_dep < ${e}`
      : !options.depositStatusOnly && !plain && f.investorKind === 'old'
        ? `first_dep < ${s}`
        : '';
    cte = `raw_base AS MATERIALIZED (${rawBase}),
${FIRST_DEPOSIT},
joined_base AS MATERIALIZED (
  SELECT rb.dep_id, rb.amount, rb.payment_method, rb."orderId", rb.dep_date, rb."userId", rb."productId", fd.first_dep
  FROM raw_base rb
  FULL OUTER JOIN first_dep fd ON fd."userId" = rb."userId"
),
base AS (
  SELECT dep_id, amount, payment_method, "orderId", dep_date, "userId", "productId", first_dep
  FROM joined_base
  WHERE dep_id IS NOT NULL${investorKindPred ? ` AND ${investorKindPred}` : ''}
)`;
  }
  return { cte, s, e };
}
