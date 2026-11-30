import { requireSessionApi } from '@/lib/auth/require-session';
import { hasTaxCertificateTemplate } from '@/lib/export/tax-certificate';
import { getTaxCertificate } from '@/lib/queries/investor-profile-page';

export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const denied = await requireSessionApi();
  if (denied) return denied;

  const { id } = await context.params;
  if (!/^\d{1,9}$/.test(id) || Number(id) < 1) {
    return Response.json({ error: 'invalid investor id' }, { status: 400, headers: { 'cache-control': 'no-store' } });
  }

  try {
    const fiscalYear = new URL(req.url).searchParams.get('fy') ?? undefined;
    const certificate = await getTaxCertificate(Number(id), fiscalYear ?? '');
    return Response.json(
      { certificate, hasDocxTemplate: hasTaxCertificateTemplate() },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (error) {
    console.error('[tax-certificate] preview failed:', (error as Error).message);
    return Response.json(
      { error: 'certificate preview unavailable' },
      { status: 503, headers: { 'cache-control': 'no-store' } },
    );
  }
}
