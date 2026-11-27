import { contentPageSchema } from '@ota/schemas';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { AdvisoryList } from '@/components/advisory-list';
import { ContentPageView } from '@/components/content/content-page';
import { getPageContent } from '@/lib/content';
import { getTenantConfig } from '@/lib/tenant';
import { pageLocale } from '@/lib/cached-page';

/** Rendered on its first request, then kept 60 s (`docs/cacheable-pages-plan.md` P8a). */
export const revalidate = 60;

export function generateStaticParams(): { locale: string }[] {
  return [];
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  await pageLocale(params);
  const t = await getTranslations('nav');
  return { title: t('travelInfo') };
}

/**
 * Travel info (PreTrip board): the current advisories and their history (M7),
 * then entry, money, health, packing, connectivity, etiquette and US
 * travelers. The board's per-region conditions table waits for a conditions
 * source: operational data is never static copy.
 */
export default async function TravelInfoPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  await pageLocale(params);
  const content = await getPageContent('travelInfo', contentPageSchema);
  if (!content) {
    notFound();
  }
  return (
    <ContentPageView
      content={content}
      agencyName={getTenantConfig().branding.agencyName}
      lead={<AdvisoryList />}
    />
  );
}
