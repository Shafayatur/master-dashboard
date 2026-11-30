export const FIRST_FISCAL_YEAR_START = 2021;

export interface FiscalYearMeta {
  fiscalYear: string;
  startYear: number;
  endYear: number;
  fromYmd: string;
  toYmd: string;
  fyStartDate: string;
  fyEndDate: string;
  prevFyEndDate: string;
}

export interface TaxCertificateData {
  userId: number;
  investorName: string;
  nidNumber: string;
  tinNumber: string;
  email: string;
  fiscalYear: string;
  certificateDate: string;
  fyStartDate: string;
  fyEndDate: string;
  prevFyEndDate: string;
  openingBalance: number;
  totalInvestment: number;
  principalWithdrawn: number;
  profitWithdrawn: number;
  closingBalance: number;
  checkShouldBe0: number;
  isReconciled: boolean;
}

export function currentFiscalYearStart(todayYmd: string): number {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(todayYmd);
  if (!match) throw new Error(`Invalid date "${todayYmd}", expected YYYY-MM-DD`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) throw new Error(`Invalid date "${todayYmd}", expected YYYY-MM-DD`);
  return month >= 7 ? year : year - 1;
}

export function defaultFiscalYear(todayYmd: string): string {
  const start = Math.max(FIRST_FISCAL_YEAR_START, currentFiscalYearStart(todayYmd) - 1);
  return `${start}-${start + 1}`;
}

export function availableFiscalYears(todayYmd: string): string[] {
  const currentStart = currentFiscalYearStart(todayYmd);
  return Array.from(
    { length: Math.max(0, currentStart - FIRST_FISCAL_YEAR_START + 1) },
    (_, index) => {
      const start = currentStart - index;
      return `${start}-${start + 1}`;
    },
  );
}

export function parseFiscalYear(raw: string | null | undefined, todayYmd: string): string {
  const match = typeof raw === 'string' ? /^(\d{4})-(\d{4})$/.exec(raw) : null;
  if (!match) return defaultFiscalYear(todayYmd);
  const start = Number(match[1]);
  const end = Number(match[2]);
  const currentStart = currentFiscalYearStart(todayYmd);
  return end === start + 1 && start >= 2020 && start <= currentStart + 1
    ? `${start}-${end}`
    : defaultFiscalYear(todayYmd);
}

export function fiscalYearMeta(fiscalYear: string): FiscalYearMeta {
  const match = /^(\d{4})-(\d{4})$/.exec(fiscalYear);
  if (!match || Number(match[2]) !== Number(match[1]) + 1) {
    throw new Error(`Invalid fiscal year "${fiscalYear}"`);
  }
  const startYear = Number(match[1]);
  const endYear = Number(match[2]);
  return {
    fiscalYear,
    startYear,
    endYear,
    fromYmd: `${startYear}-07-01`,
    toYmd: `${endYear}-06-30`,
    fyStartDate: `July 01, ${startYear}`,
    fyEndDate: `June 30, ${endYear}`,
    prevFyEndDate: `June 30, ${startYear}`,
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatCertificateDate(ymd: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) throw new Error(`Invalid date "${ymd}", expected YYYY-MM-DD`);
  const month = Number(match[2]);
  if (month < 1 || month > 12) throw new Error(`Invalid date "${ymd}", expected YYYY-MM-DD`);
  return `${match[3]}-${MONTHS[month - 1]}-${match[1]?.slice(-2)}`;
}

export function formatCertificateAmount(amount: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(amount) || 0);
}
