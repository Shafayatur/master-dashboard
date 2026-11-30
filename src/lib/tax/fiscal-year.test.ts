import { describe, expect, it } from 'vitest';
import {
  availableFiscalYears,
  currentFiscalYearStart,
  defaultFiscalYear,
  fiscalYearMeta,
  formatCertificateAmount,
  formatCertificateDate,
  parseFiscalYear,
} from './fiscal-year';

describe('Bangladesh fiscal year helpers', () => {
  it('uses the July 1 boundary and defaults to the most recently completed year', () => {
    expect(currentFiscalYearStart('2026-06-30')).toBe(2025);
    expect(currentFiscalYearStart('2026-07-01')).toBe(2026);
    expect(defaultFiscalYear('2026-11-30')).toBe('2025-2026');
  });

  it('lists years newest first and falls back for invalid selections', () => {
    expect(availableFiscalYears('2026-07-01').slice(0, 3)).toEqual(['2026-2027', '2025-2026', '2024-2025']);
    expect(availableFiscalYears('2026-07-01').at(-1)).toBe('2021-2022');
    expect(parseFiscalYear('2028-2029', '2026-11-30')).toBe('2025-2026');
    expect(parseFiscalYear('2020-2021', '2026-11-30')).toBe('2020-2021');
    expect(parseFiscalYear('2025-2027', '2026-11-30')).toBe('2025-2026');
  });

  it('provides certificate dates and whole-taka formatting', () => {
    expect(fiscalYearMeta('2025-2026')).toMatchObject({
      fromYmd: '2025-07-01',
      toYmd: '2026-06-30',
      fyStartDate: 'July 01, 2025',
      fyEndDate: 'June 30, 2026',
      prevFyEndDate: 'June 30, 2025',
    });
    expect(formatCertificateDate('2026-09-03')).toBe('03-Sep-26');
    expect(formatCertificateAmount(123456.7)).toBe('123,457');
  });
});
