import 'server-only';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import Docxtemplater from 'docxtemplater';
import {
  PDFDocument,
  rgb,
  StandardFonts,
  beginText,
  endText,
  setCharacterSpacing,
  setFillingRgbColor,
  setFontAndSize,
  setTextMatrix,
  showText,
  type PDFFont,
  type PDFDocument as PdfDocument,
  type PDFImage,
  type PDFPage,
} from 'pdf-lib';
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
  color = rgb(0, 0, 0),
): number {
  const lines = wrapRichText(parts, width, size);
  for (const line of lines) {
    let cursor = x;
    for (const part of line) {
      page.drawText(part.text, { x: cursor, y, size, font: part.font, color });
      cursor += part.font.widthOfTextAtSize(part.text, size);
    }
    y -= lineHeight;
  }
  return y;
}

const TAX_MEDIA_PATHS = {
  watermark: 'word/media/image1.png',
  seal: 'word/media/image2.png',
  signature: 'word/media/image3.png',
  logo: 'word/media/image4.png',
} as const;

type TaxImageName = keyof typeof TAX_MEDIA_PATHS;

async function loadTaxImageArchive(): Promise<PizZip | null> {
  if (!existsSync(TAX_TEMPLATE_PATH)) return null;
  try {
    return new PizZip(await readFile(TAX_TEMPLATE_PATH));
  } catch (error) {
    console.warn('[tax-certificate] could not read images from the DOCX template:', (error as Error).message);
    return null;
  }
}

async function optionalPng(pdf: PdfDocument, archive: PizZip | null, name: TaxImageName): Promise<PDFImage | null> {
  const embedded = archive?.file(TAX_MEDIA_PATHS[name]);
  const fallbackPath = path.join(TEMPLATE_DIR, 'tax-assets', `${name}.png`);
  if (embedded) {
    try {
      return await pdf.embedPng(embedded.asUint8Array());
    } catch (error) {
      console.warn(`[tax-certificate] could not embed DOCX ${name}.png:`, (error as Error).message);
    }
  }
  if (!existsSync(fallbackPath)) return null;
  try {
    return await pdf.embedPng(await readFile(fallbackPath));
  } catch (error) {
    console.warn(`[tax-certificate] could not embed fallback ${name}.png:`, (error as Error).message);
    return null;
  }
}

export async function buildTaxCertificatePdf(data: TaxCertificateData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([596, 842]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const black = rgb(0, 0, 0);
  const white = rgb(1, 1, 1);
  const green = rgb(6 / 255, 72 / 255, 35 / 255);
  const gray = rgb(204 / 255, 204 / 255, 204 / 255);
  const border = rgb(221 / 255, 221 / 255, 221 / 255);
  const archive = await loadTaxImageArchive();
  const watermark = await optionalPng(pdf, archive, 'watermark');
  const seal = await optionalPng(pdf, archive, 'seal');
  const signature = await optionalPng(pdf, archive, 'signature');
  const logo = await optionalPng(pdf, archive, 'logo');

  if (watermark) {
    page.drawImage(watermark, {
      x: 0,
      y: 0,
      width: 331.05,
      height: 402.1,
      opacity: 1,
    });
  }

  if (logo) {
    page.drawImage(logo, { x: 82.75, y: 734.88, width: 151.74, height: 42.12 });
  } else {
    page.drawText('WeGro', { x: 82.75, y: 744, size: 25, font: bold, color: green });
  }

  page.drawRectangle({ x: 281.52, y: 699.15, width: 279.75, height: 103.85, color: green });
  const dividerX = 281.52 + 139.37;
  page.drawLine({
    start: { x: dividerX, y: 791.75 },
    end: { x: dividerX, y: 722.31 },
    thickness: 0.85,
    color: gray,
  });
  page.drawText('Head Office:', { x: 307.77, y: 780.5, size: 9, font: bold, color: white });
  [
    ['House 42, Road 1,', 767],
    ['Block A, Niketon,', 753.5],
    ['Gulshan, Dhaka,', 740],
    ['Bangladesh', 726.5],
  ].forEach(([text, y]) => {
    page.drawText(String(text), { x: 307.77, y: Number(y), size: 9, font: regular, color: white });
  });
  page.drawText('Phone: 01722001058', { x: 307.77, y: 713, size: 9, font: bold, color: white });
  page.drawText('info@wegro.global', { x: 454.13, y: 752.5, size: 9, font: regular, color: white });
  page.drawText('www.wegro.global', { x: 454.13, y: 713, size: 9, font: regular, color: white });

  const title = 'TO WHOM IT MAY CONCERN';
  const titleSize = 11.5;
  const titleSpacing = 1.65;
  const titleWidth = bold.widthOfTextAtSize(title, titleSize) + (title.length - 1) * titleSpacing;
  const titleX = (596 - titleWidth) / 2;
  page.setFont(bold);
  page.pushOperators(
    setFillingRgbColor(0, 0, 0),
    beginText(),
    setCharacterSpacing(titleSpacing),
    setFontAndSize(bold.name, titleSize),
    setTextMatrix(1, 0, 0, 1, titleX, 657),
    showText(bold.encodeText(title)),
    setCharacterSpacing(0),
    endText(),
  );

  const dateText = `Date: ${data.certificateDate}`;
  page.drawText(dateText, {
    x: 547.1 - regular.widthOfTextAtSize(dateText, 10.5),
    y: 621,
    size: 10.5,
    font: regular,
    color: black,
  });

  const bodyY = drawRichParagraph(
    page,
    [
      { text: 'This is to certify that ', font: regular },
      { text: data.investorName || 'Investor', font: bold },
      { text: ' bearing NID ', font: regular },
      { text: data.nidNumber || 'N/A', font: bold },
      { text: ' has funded in various agricultural products through WeGro Technologies Limited and the funding summary for the fiscal year ', font: regular },
      { text: data.fiscalYear, font: bold },
      { text: ` (${data.fyStartDate} to ${data.fyEndDate}) are as follows:`, font: regular },
    ],
    49,
    581,
    498,
    11.4,
    18.2,
    black,
  );
  const tableX = 55.15;
  const col1W = 397.45;
  const col2W = 99;
  const headerH = 24.5;
  const rowH = 28.35;
  const tableTop = bodyY - 12;
  const tableBottom = tableTop - headerH - rowH * 5;
  const tableRight = tableX + col1W + col2W;

  const summaryRows = [
    [`Balance with WeGro Technologies Limited as of ${data.prevFyEndDate}`, data.openingBalance],
    [`Total investment during the fiscal year ${data.fiscalYear}`, data.totalInvestment],
    [`Principal Amount withdrawn during the fiscal year ${data.fiscalYear}`, data.principalWithdrawn],
    [`Profit Amount withdrawn during the fiscal year ${data.fiscalYear}`, data.profitWithdrawn],
    [`Balance with WeGro Technologies Limited as of ${data.fyEndDate}`, data.closingBalance],
  ];

  const headerBaseline = tableTop - (headerH + 11.5) / 2 + 2.5;
  const detailsHeading = 'Details';
  const amountHeading = 'Amount (Tk.)';
  page.drawText(detailsHeading, {
    x: tableX + (col1W - regular.widthOfTextAtSize(detailsHeading, 11.5)) / 2,
    y: headerBaseline,
    size: 11.5,
    font: regular,
    color: black,
  });
  page.drawText(amountHeading, {
    x: tableX + col1W + (col2W - regular.widthOfTextAtSize(amountHeading, 11.5)) / 2,
    y: headerBaseline,
    size: 11.5,
    font: regular,
    color: black,
  });

  summaryRows.forEach(([label, amount], index) => {
    const rowTop = tableTop - headerH - index * rowH;
    const y = rowTop - rowH + (rowH - 11.5) / 2 + 2.5;
    page.drawText(String(label), { x: tableX + 12, y, size: 11.5, font: regular, color: black });
    const amountText = formatCertificateAmount(Number(amount));
    page.drawText(amountText, {
      x: tableRight - 14 - regular.widthOfTextAtSize(amountText, 11.5),
      y,
      size: 11.5,
      font: regular,
      color: black,
    });
  });

  if (seal) {
    page.drawImage(seal, { x: 124.02, y: 123.6, width: 165, height: 166.89 });
  }
  if (signature) {
    page.drawImage(signature, { x: 49.02, y: 208.76, width: 112.5, height: 55.29 });
  }
  page.drawText('Md. Mahmudur Rahman', { x: 49, y: 186.5, size: 11.5, font: bold, color: black });
  page.drawText('Managing Director', { x: 49, y: 170.5, size: 11.5, font: regular, color: black });
  page.drawText('WeGro Technologies Limited', { x: 49, y: 154.5, size: 11.5, font: regular, color: black });

  const horizontalBoundaries = [
    tableTop,
    tableTop - headerH,
    ...Array.from({ length: 5 }, (_, index) => tableTop - headerH - rowH * (index + 1)),
  ];
  horizontalBoundaries.forEach((y) => {
    page.drawLine({ start: { x: tableX, y }, end: { x: tableRight, y }, color: border, thickness: 0.75 });
  });
  [tableX, tableX + col1W, tableRight].forEach((x) => {
    page.drawLine({ start: { x, y: tableTop }, end: { x, y: tableBottom }, color: border, thickness: 0.75 });
  });

  return pdf.save();
}
