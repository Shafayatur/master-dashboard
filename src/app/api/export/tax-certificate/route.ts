import { requireSessionApi } from '@/lib/auth/require-session';
import { queryConfig } from '@/lib/db/config';
import { buildTaxCertificateDocx, buildTaxCertificatePdf, TaxTemplateMissingError } from '@/lib/export/tax-certificate';
import { getTaxCertificate } from '@/lib/queries/investor-profile-page';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function slugify(name: string, userId: number): string {
  const slug = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return slug || `investor-${userId}`;
}

export async function GET(req: Request) {
  const denied = await requireSessionApi();
  if (denied) return denied;

  const url = new URL(req.url);
  const id = url.searchParams.get('id') ?? '';
  const fiscalYear = url.searchParams.get('fy') ?? '';
  const fmt = url.searchParams.get('fmt');
  if (!/^\d{1,9}$/.test(id) || Number(id) < 1) {
    return Response.json({ error: 'invalid investor id' }, { status: 400 });
  }
  if (fmt !== 'pdf' && fmt !== 'docx') {
    return Response.json({ error: 'format must be pdf or docx' }, { status: 400 });
  }

  try {
    const certificate = await getTaxCertificate(Number(id), fiscalYear);
    if (!certificate) return Response.json({ error: 'investor not found' }, { status: 404 });
    const body = fmt === 'pdf'
      ? await buildTaxCertificatePdf(certificate)
      : await buildTaxCertificateDocx(certificate);

    try {
      await queryConfig(
        'INSERT INTO export_log (tab, format, filters, row_count) VALUES ($1, $2, $3::jsonb, $4)',
        ['tax-certificate', fmt, JSON.stringify({ userId: certificate.userId, fiscalYear: certificate.fiscalYear }), 1],
      );
    } catch (error) {
      console.error('[export] could not write the tax certificate export log:', (error as Error).message);
    }

    return new Response(new Uint8Array(body), {
      headers: {
        'content-type': fmt === 'pdf' ? 'application/pdf' : DOCX_TYPE,
        'content-disposition': `attachment; filename="tax-certificate-${slugify(certificate.investorName, certificate.userId)}-${certificate.fiscalYear}.${fmt}"`,
        'cache-control': 'no-store',
      },
    });
  } catch (error) {
    if (error instanceof TaxTemplateMissingError) {
      return Response.json({ error: error.message }, { status: 503 });
    }
    console.error('[tax-certificate] export failed:', (error as Error).message);
    return Response.json({ error: 'certificate export unavailable' }, { status: 503 });
  }
}
