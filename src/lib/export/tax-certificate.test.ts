import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { buildTaxCertificateDocx, buildTaxCertificatePdf } from './tax-certificate';
import type { TaxCertificateData } from '@/lib/tax/fiscal-year';

const certificate: TaxCertificateData = {
  userId: 42,
  investorName: 'Sample Investor',
  nidNumber: '1234567890',
  tinNumber: '9876543210',
  email: 'investor@example.com',
  fiscalYear: '2025-2026',
  certificateDate: '30-Nov-26',
  fyStartDate: 'July 01, 2025',
  fyEndDate: 'June 30, 2026',
  prevFyEndDate: 'June 30, 2025',
  openingBalance: 100000,
  totalInvestment: 250000,
  principalWithdrawn: 50000,
  profitWithdrawn: 12500,
  closingBalance: 300000,
  checkShouldBe0: 0,
  isReconciled: true,
};

describe('tax certificate document generators', () => {
  it('renders the supplied DOCX template', async () => {
    const output = await buildTaxCertificateDocx(certificate);
    expect(output.subarray(0, 2).toString()).toBe('PK');
    expect(output.length).toBeGreaterThan(0);
  });

  it('creates a readable one-page PDF certificate', async () => {
    const output = await buildTaxCertificatePdf(certificate);
    const generated = await PDFDocument.load(output);
    expect(generated.getPageCount()).toBe(1);
    expect(generated.getPage(0).getSize()).toEqual({ width: 596, height: 842 });
  });
});
