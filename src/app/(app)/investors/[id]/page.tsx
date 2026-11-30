import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { InvestorProfileView } from '@/components/dashboard/investor-profile-view';
import { CommandCenterSkeleton } from '@/components/dashboard/skeleton';
import { requireSession } from '@/lib/auth/require-session';
import { MONEY_UNIT_COOKIE, parseMoneyUnit, type MoneyUnit } from '@/lib/format/money';
import { getInvestorProfile, getTaxCertificate } from '@/lib/queries/investor-profile-page';
import { availableFiscalYears, defaultFiscalYear } from '@/lib/tax/fiscal-year';
import { todayDhaka } from '@/lib/time';
import { hasTaxCertificateTemplate } from '@/lib/export/tax-certificate';

export const metadata: Metadata = { title: 'Investor' };

async function Loaded({ id, unit, today }: { id: number; unit: MoneyUnit; today: string }) {
  const [profile, initialTaxCertificate] = await Promise.all([
    getInvestorProfile(id),
    getTaxCertificate(id, defaultFiscalYear(today)),
  ]);
  if (!profile) notFound();
  return (
    <InvestorProfileView
      p={profile}
      unit={unit}
      initialTaxCertificate={initialTaxCertificate}
      fiscalYears={availableFiscalYears(today)}
      hasDocxTemplate={hasTaxCertificateTemplate()}
    />
  );
}

export default async function InvestorPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  await requireSession();
  if (!/^\d{1,9}$/.test(params.id)) notFound();
  const unit = parseMoneyUnit((await cookies()).get(MONEY_UNIT_COOKIE)?.value);
  const today = todayDhaka();

  return (
    <Suspense key={`${params.id}|${unit}`} fallback={<CommandCenterSkeleton />}>
      <Loaded id={Number(params.id)} unit={unit} today={today} />
    </Suspense>
  );
}
