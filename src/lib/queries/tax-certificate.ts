import 'server-only';
import { formatCertificateDate, fiscalYearMeta, parseFiscalYear, type TaxCertificateData } from '@/lib/tax/fiscal-year';
import { dhakaDate } from '@/lib/time';
import { utcBounds, type QueryFn, type Row } from './sql-filters';

const num = (value: unknown): number => Number(value ?? 0);
const str = (value: unknown): string => String(value ?? '');

export async function loadTaxCertificate(
  q: QueryFn,
  userId: number,
  rawFiscalYear: string | null | undefined,
  todayYmd: string,
): Promise<TaxCertificateData | null> {
  const fiscalYear = parseFiscalYear(rawFiscalYear, todayYmd);
  const meta = fiscalYearMeta(fiscalYear);
  const { start, end } = utcBounds({ from: meta.fromYmd, to: meta.toYmd });
  const rows = await q(
    `WITH params AS (
  SELECT $1::int AS user_id,
         $2::timestamp AS fy_start,
         $3::timestamp AS fy_end_excl,
         're[\\s._-]*inves'::text AS pat,
         '(beftn|npsb|cash|cheque|bank|paid|eft|rtgs)'::text AS split_pat,
         7 AS match_days
),
inv AS (
  SELECT u.id,
         COALESCE(u.name, '') AS name,
         COALESCE(u."nidNumber", '') AS nid_number,
         COALESCE(u."tinNumber", '') AS tin_number,
         COALESCE(u.email, '') AS email
  FROM "user" u, params p
  WHERE u.id = p.user_id AND u."deletedAt" IS NULL AND u."userType" = 'investor'
),
ord AS (
  SELECT o.id, o."userId", o."totalAmount" AS principal, o."investmentDate", o.status
  FROM "order" o JOIN inv ON o."userId" = inv.id
  WHERE o."deletedAt" IS NULL AND o.status IN ('invested', 'closed')
),
ret0 AS (
  SELECT r.id, r."orderId", o."userId", r."date" AS sent_date, r.amount, o.principal,
         replace(lower(COALESCE(r.remarks, '')), chr(160), ' ') AS t,
         (r."paymentMethod" = 'reinvest') AS by_method
  FROM returns r
  JOIN ord o ON o.id = r."orderId"
  WHERE r."deletedAt" IS NULL AND r.status = 'completed'
),
ret1 AS (
  SELECT r0.*,
         (r0.by_method OR r0.t ~ p.pat) AS is_reinvest,
         (r0.t ~ p.pat AND r0.t ~ p.split_pat) AS is_split,
         regexp_replace(
           COALESCE(
             substring(r0.t from '([0-9][0-9,.]*)[ \\t]*[:-]?[ \\t]*re[\\s._-]*inves'),
             substring(r0.t from 're[\\s._-]*inves[a-z]*[ \\t]*[:-]?[ \\t]*([0-9][0-9,.]*)')
           ), '[.,]+$', '') AS raw_amt
  FROM ret0 r0 CROSS JOIN params p
),
ret2 AS (
  SELECT r1.*,
         CASE WHEN z.s1 ~ '^[0-9]{1,3}(\\.[0-9]{3})+$' THEN replace(z.s1, '.', '')::numeric
              WHEN z.s1 ~ '^[0-9]+(\\.[0-9]+)?$'       THEN z.s1::numeric END AS parsed_amt
  FROM ret1 r1
  CROSS JOIN LATERAL (SELECT replace(r1.raw_amt, ',', '') AS s1) z
),
ret2b AS (
  SELECT r2.*,
         SUM(r2.amount) OVER (PARTITION BY r2."orderId", ${dhakaDate('r2.sent_date')}) AS day_total,
         COALESCE(SUM(r2.amount) OVER (
              PARTITION BY r2."orderId", ${dhakaDate('r2.sent_date')}
              ORDER BY r2.is_reinvest DESC, r2.amount DESC, r2.id
              ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS cum_before
  FROM ret2 r2
),
ret2c AS (
  SELECT b.*,
         CASE WHEN b.day_total >= b.principal
              THEN LEAST(b.amount, GREATEST(b.principal - b.cum_before, 0))
              ELSE 0 END AS principal_part
  FROM ret2b b
),
ret3 AS (
  SELECT c.*,
         c.amount - c.principal_part AS profit_part,
         EXISTS (
           SELECT 1
           FROM deposits d
           JOIN "order" nb ON nb.id = d."orderId" AND nb."deletedAt" IS NULL
           CROSS JOIN params p
           WHERE d."deletedAt" IS NULL AND d.status <> 'rejected'
             AND nb."userId" = c."userId" AND nb.id <> c."orderId"
             AND (d."paymentMethod" = 'reinvest'
                  OR replace(lower(COALESCE(d.remarks, '')), chr(160), ' ') ~ p.pat)
             AND abs(${dhakaDate('COALESCE(d."depositDate", d."date")')} - ${dhakaDate('c.sent_date')}) <= p.match_days
             AND (abs(d.amount - c.amount) < 0.01
                  OR (c.principal_part > 0 AND abs(d.amount - c.principal_part) < 0.01))
         ) AS dep_match
  FROM ret2c c
),
ret4 AS (
  SELECT r3.*,
         CASE WHEN NOT (r3.is_reinvest OR r3.dep_match) THEN 0
              WHEN r3.is_reinvest AND r3.is_split THEN LEAST(COALESCE(r3.parsed_amt, 0), r3.amount)
              ELSE r3.amount END AS reinvest_amt
  FROM ret3 r3
),
ret AS (
  SELECT r4.*,
         LEAST(r4.reinvest_amt, r4.principal_part) AS principal_reinvested,
         r4.principal_part - LEAST(r4.reinvest_amt, r4.principal_part) AS principal_cash,
         LEAST(GREATEST(r4.reinvest_amt - r4.principal_part, 0), r4.profit_part) AS profit_reinvested
  FROM ret4 r4
),
close_dt AS (
  SELECT "orderId", MIN(sent_date) AS closed_on
  FROM ret WHERE principal_part > 0 GROUP BY "orderId"
),
ord_calc AS (
  SELECT
    o.id AS order_id,
    CASE WHEN o."investmentDate" < p.fy_start
          AND (c.closed_on IS NULL OR c.closed_on >= p.fy_start)
         THEN o.principal ELSE 0 END AS opening_balance,
    CASE WHEN o."investmentDate" >= p.fy_start AND o."investmentDate" < p.fy_end_excl
         THEN o.principal ELSE 0 END AS new_investment,
    COALESCE((SELECT SUM(r.profit_part) FROM ret r WHERE r."orderId" = o.id
              AND r.sent_date >= p.fy_start AND r.sent_date < p.fy_end_excl), 0) AS profit_credited,
    COALESCE((SELECT SUM(r.principal_cash) FROM ret r WHERE r."orderId" = o.id
              AND r.sent_date >= p.fy_start AND r.sent_date < p.fy_end_excl), 0) AS principal_returned_cash,
    COALESCE((SELECT SUM(r.principal_reinvested) FROM ret r WHERE r."orderId" = o.id
              AND r.sent_date >= p.fy_start AND r.sent_date < p.fy_end_excl), 0) AS principal_reinvested,
    CASE WHEN o."investmentDate" < p.fy_end_excl
          AND (c.closed_on IS NULL OR c.closed_on >= p.fy_end_excl)
         THEN o.principal ELSE 0 END AS closing_balance
  FROM ord o
  CROSS JOIN params p
  LEFT JOIN close_dt c ON c."orderId" = o.id
),
calc AS (
  SELECT
    COALESCE(SUM(opening_balance), 0)::float8 AS opening_balance,
    COALESCE(SUM(new_investment), 0)::float8 AS new_investment,
    COALESCE(SUM(principal_returned_cash), 0)::float8 AS principal_sent,
    COALESCE(SUM(principal_reinvested), 0)::float8 AS principal_reinvested,
    COALESCE(SUM(profit_credited), 0)::float8 AS profit_sent,
    COALESCE(SUM(closing_balance), 0)::float8 AS closing_balance
  FROM ord_calc
)
SELECT inv.id AS user_id, inv.name, inv.nid_number, inv.tin_number, inv.email,
       calc.opening_balance, calc.new_investment, calc.principal_sent, calc.profit_sent, calc.closing_balance,
       (calc.opening_balance + calc.new_investment - calc.principal_sent - calc.principal_reinvested - calc.closing_balance)::float8 AS check_should_be_0
FROM inv CROSS JOIN calc`,
    [userId, start, end],
  );

  const row: Row | undefined = rows[0];
  if (!row) return null;

  const checkShouldBe0 = num(row.check_should_be_0);
  return {
    userId: num(row.user_id),
    investorName: str(row.name),
    nidNumber: str(row.nid_number),
    tinNumber: str(row.tin_number),
    email: str(row.email),
    fiscalYear,
    certificateDate: formatCertificateDate(todayYmd),
    fyStartDate: meta.fyStartDate,
    fyEndDate: meta.fyEndDate,
    prevFyEndDate: meta.prevFyEndDate,
    openingBalance: num(row.opening_balance),
    totalInvestment: num(row.new_investment),
    principalWithdrawn: num(row.principal_sent),
    profitWithdrawn: num(row.profit_sent),
    closingBalance: num(row.closing_balance),
    checkShouldBe0,
    isReconciled: Math.abs(checkShouldBe0) < 0.01,
  };
}
