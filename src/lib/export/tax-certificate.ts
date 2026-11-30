import 'server-only';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import Docxtemplater from 'docxtemplater';
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import PizZip from 'pizzip';
import { formatCertificateAmount, type TaxCertificateData } from '@/lib/tax/fiscal-year';

const TEMPLATE_DIR = path.join(process.cwd(), 'templates');
const TAX_TEMPLATE_PATH = path.join(TEMPLATE_DIR, 'tax-certificate.docx');

export class TaxTemplateMissingError extends Error {
  constructor() {
    super('The tax certificate DOCX template is unavailable.');
    this.name = 'TaxTemplateMissingError';
  }
}

export function hasTaxCertificateTemplate(): boolean {
  return existsSync(TAX_TEMPLATE_PATH);
}

export function buildTaxTemplateContext(data: TaxCertificateData) {
  return {
    certificateDate: data.certificateDate,
    investorName: data.investorName || 'Investor',
    nidNumber: data.nidNumber || 'N/A',
    tinNumber: data.tinNumber || 'N/A',
    fiscalYear: data.fiscalYear,
    fyStartDate: data.fyStartDate,
    fyEndDate: data.fyEndDate,
    prevFyEndDate: data.prevFyEndDate,
    openingBalance: formatCertificateAmount(data.openingBalance),
    totalInvestment: formatCertificateAmount(data.totalInvestment),
    principalWithdrawn: formatCertificateAmount(data.principalWithdrawn),
    profitWithdrawn: formatCertificateAmount(data.profitWithdrawn),
    closingBalance: formatCertificateAmount(data.closingBalance),
  };
}

export async function buildTaxCertificateDocx(data: TaxCertificateData): Promise<Buffer> {
  if (!hasTaxCertificateTemplate()) throw new TaxTemplateMissingError();
  const zip = new PizZip(await readFile(TAX_TEMPLATE_PATH));
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: () => '',
  });
  doc.render(buildTaxTemplateContext(data));
  return doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

type RichText = { text: string; font: PDFFont };

function wrapRichText(parts: RichText[], maxWidth: number, size: number): RichText[][] {
  const lines: RichText[][] = [[]];
  let lineWidth = 0;
  for (const part of parts) {
    const tokens = part.text.split(/(\s+)/).filter(Boolean);
    for (const token of tokens) {
      const tokenWidth = part.font.widthOfTextAtSize(token, size);
      if (token.includes('\n')) {
        lines.push([]);
        lineWidth = 0;
        continue;
      }
      if (!/^\s+$/.test(token) && lineWidth + tokenWidth > maxWidth && lineWidth > 0) {
        lines.push([]);
        lineWidth = 0;
      }
      const line = lines[lines.length - 1];
      const last = line?.[line.length - 1];
      if (last?.font === part.font) last.text += token;
      else line?.push({ text: token, font: part.font });
      lineWidth += tokenWidth;
    }
  }
  return lines;
}

function drawRichParagraph(
  page: PDFPage,
  parts: RichText[],
  x: number,
  y: number,
  width: number,
  size: number,
  lineHeight: number,
): number {
  const lines = wrapRichText(parts, width, size);
  for (const line of lines) {
    let cursor = x;
    for (const part of line) {
      page.drawText(part.text, { x: cursor, y, size, font: part.font, color: rgb(0.13, 0.17, 0.15) });
      cursor += part.font.widthOfTextAtSize(part.text, size);
    }
    y -= lineHeight;
  }
  return y;
}

function contain(image: PDFImage, maxWidth: number, maxHeight: number): { width: number; height: number } {
  const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
  return { width: image.width * scale, height: image.height * scale };
}

async function optionalPng(pdf: PDFDocument, name: string): Promise<PDFImage | null> {
  const file = path.join(TEMPLATE_DIR, 'tax-assets', `${name}.png`);
  if (!existsSync(file)) return null;
  try {
    return await pdf.embedPng(await readFile(file));
  } catch (error) {
    console.warn(`[tax-certificate] could not embed ${name}.png:`, (error as Error).message);
    return null;
  }
}

export async function buildTaxCertificatePdf(data: TaxCertificateData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595.28, 841.89]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const green = rgb(0.0431, 0.3373, 0.2235);
  const dark = rgb(0.13, 0.17, 0.15);
  const muted = rgb(0.38, 0.42, 0.4);
  const logo = await optionalPng(pdf, 'logo');
  const watermark = await optionalPng(pdf, 'watermark');
  const signature = await optionalPng(pdf, 'signature');
  const seal = await optionalPng(pdf, 'seal');

  if (watermark) {
    const size = contain(watermark, 330, 400);
    page.drawImage(watermark, {
      x: (595.28 - size.width) / 2,
      y: 235,
      ...size,
      opacity: 0.08,
    });
  }

  if (logo) {
    const size = contain(logo, 195, 64);
    page.drawImage(logo, { x: 48, y: 766, ...size });
  } else {
    page.drawText('WeGro', { x: 48, y: 794, size: 25, font: bold, color: green });
  }

  page.drawRectangle({ x: 331, y: 736, width: 216, height: 94, color: green });
  const contacts = [
    'Head Office: House 42, Road 1, Block A,',
    'Niketon, Gulshan, Dhaka, Bangladesh',
    'Phone: 01722001058',
    'info@wegro.global',
    'www.wegro.global',
  ];
  contacts.forEach((text, index) => {
    page.drawText(text, { x: 343, y: 809 - index * 15, size: index === 0 ? 8.5 : 8.2, font: regular, color: rgb(1, 1, 1) });
  });

  const title = 'TO WHOM IT MAY CONCERN';
  page.drawText(title, {
    x: (595.28 - bold.widthOfTextAtSize(title, 17)) / 2,
    y: 687,
    size: 17,
    font: bold,
    color: dark,
  });
  const dateText = `Date: ${data.certificateDate}`;
  page.drawText(dateText, {
    x: 547 - regular.widthOfTextAtSize(dateText, 10),
    y: 661,
    size: 10,
    font: regular,
    color: muted,
  });

  let bodyY = drawRichParagraph(
    page,
    [
      { text: 'This is to certify that ', font: regular },
      { text: data.investorName || 'Investor', font: bold },
      { text: ', bearing National ID (NID) No. ', font: regular },
      { text: data.nidNumber || 'N/A', font: bold },
      { text: ', has invested in WeGro Technologies Limited during the fiscal year ', font: regular },
      { text: data.fiscalYear, font: bold },
      { text: '. The summary of investment and returns for the said fiscal year is as follows:', font: regular },
    ],
    48,
    632,
    499,
    10.5,
    16,
  );
  bodyY -= 13;

  const tableX = 48;
  const tableWidth = 499;
  const amountColumnX = 390;
  const headerHeight = 32;
  const rowHeight = 39;
  const headerY = bodyY - headerHeight;
  page.drawRectangle({ x: tableX, y: headerY, width: tableWidth, height: headerHeight, color: green });
  page.drawText('Details', { x: tableX + 14, y: headerY + 11, size: 10.5, font: bold, color: rgb(1, 1, 1) });
  const amountHeading = 'Amount (Tk.)';
  page.drawText(amountHeading, {
    x: tableX + tableWidth - 14 - bold.widthOfTextAtSize(amountHeading, 10.5),
    y: headerY + 11,
    size: 10.5,
    font: bold,
    color: rgb(1, 1, 1),
  });

  const summaryRows = [
    [`Opening Balance (As of ${data.prevFyEndDate})`, data.openingBalance],
    ['New Investment', data.totalInvestment],
    ['Principal Withdrawn', data.principalWithdrawn],
    ['Profit Withdrawn', data.profitWithdrawn],
    [`Closing Balance (As of ${data.fyEndDate})`, data.closingBalance],
  ];
  summaryRows.forEach(([label, amount], index) => {
    const y = headerY - (index + 1) * rowHeight;
    page.drawRectangle({
      x: tableX,
      y,
      width: tableWidth,
      height: rowHeight,
      borderColor: rgb(0.68, 0.73, 0.7),
      borderWidth: 0.7,
      color: index % 2 === 0 ? rgb(1, 1, 1) : rgb(0.97, 0.98, 0.97),
    });
    page.drawLine({
      start: { x: amountColumnX, y },
      end: { x: amountColumnX, y: y + rowHeight },
      color: rgb(0.68, 0.73, 0.7),
      thickness: 0.7,
    });
    page.drawText(String(label), { x: tableX + 14, y: y + 13, size: 9.5, font: regular, color: dark });
    const amountText = formatCertificateAmount(Number(amount));
    page.drawText(amountText, {
      x: tableX + tableWidth - 14 - regular.widthOfTextAtSize(amountText, 10),
      y: y + 13,
      size: 10,
      font: regular,
      color: dark,
    });
  });

  const signatureImageSize = signature ? contain(signature, 132, 48) : null;
  if (signature && signatureImageSize) {
    page.drawImage(signature, { x: 51, y: 104, ...signatureImageSize });
  }
  if (seal) {
    const sealSize = contain(seal, 62, 62);
    page.drawImage(seal, { x: 213, y: 85, ...sealSize });
  }
  page.drawLine({ start: { x: 48, y: 82 }, end: { x: 223, y: 82 }, color: muted, thickness: 0.8 });
  page.drawText('Md. Mahmudur Rahman', { x: 48, y: 65, size: 10, font: bold, color: dark });
  page.drawText('Managing Director', { x: 48, y: 51, size: 9, font: regular, color: dark });
  page.drawText('WeGro Technologies Limited', { x: 48, y: 38, size: 9, font: regular, color: dark });

  return pdf.save();
}
