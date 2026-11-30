import 'server-only';
import { formatCertificateDate, fiscalYearMeta, parseFiscalYear, type TaxCertificateData } from '@/lib/tax/fiscal-year';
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
         $3::timestamp AS fy_end_excl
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
  SELECT o.id, o."totalAmount" AS principal, o."investmentDate"
  FROM "order" o JOIN inv ON o."userId" = inv.id
  WHERE o."deletedAt" IS NULL AND o.status IN ('invested', 'closed')
),
ret AS (
  SELECT r.id, r."orderId", r."date" AS sent_date, r.amount, o.principal,
         CASE WHEN r.amount >= o.principal THEN o.principal ELSE 0 END AS principal_part,
         CASE WHEN r.amount >= o.principal THEN r.amount - o.principal ELSE r.amount END AS profit_part
  FROM returns r JOIN ord o ON o.id = r."orderId"
  WHERE r."deletedAt" IS NULL AND r.status = 'completed'
),
close_dt AS (
  SELECT "orderId", MIN(sent_date) AS closed_on
  FROM ret WHERE principal_part > 0 GROUP BY "orderId"
),
calc AS (
  SELECT
    (SELECT COALESCE(SUM(o.principal), 0)
       FROM ord o LEFT JOIN close_dt c ON c."orderId" = o.id CROSS JOIN params p
      WHERE o."investmentDate" < p.fy_start
        AND (c.closed_on IS NULL OR c.closed_on >= p.fy_start))::float8 AS opening_balance,
    (SELECT COALESCE(SUM(o.principal), 0)
       FROM ord o CROSS JOIN params p
      WHERE o."investmentDate" >= p.fy_start AND o."investmentDate" < p.fy_end_excl)::float8 AS new_investment,
    (SELECT COALESCE(SUM(principal_part), 0)
       FROM ret CROSS JOIN params p
      WHERE sent_date >= p.fy_start AND sent_date < p.fy_end_excl)::float8 AS principal_sent,
    (SELECT COALESCE(SUM(profit_part), 0)
       FROM ret CROSS JOIN params p
      WHERE sent_date >= p.fy_start AND sent_date < p.fy_end_excl)::float8 AS profit_sent,
    (SELECT COALESCE(SUM(o.principal), 0)
       FROM ord o LEFT JOIN close_dt c ON c."orderId" = o.id CROSS JOIN params p
      WHERE o."investmentDate" < p.fy_end_excl
        AND (c.closed_on IS NULL OR c.closed_on >= p.fy_end_excl))::float8 AS closing_balance
)
SELECT inv.id AS user_id, inv.name, inv.nid_number, inv.tin_number, inv.email,
       calc.opening_balance, calc.new_investment, calc.principal_sent, calc.profit_sent, calc.closing_balance,
       (calc.opening_balance + calc.new_investment - calc.principal_sent - calc.closing_balance)::float8 AS check_should_be_0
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
