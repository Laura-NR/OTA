import { packagesContentSchema } from '@ota/schemas';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { Breadcrumb } from '@/components/breadcrumb';
import { PageIntro } from '@/components/content/page-intro';
import { PackagesBrowser } from '@/components/packages/packages-browser';
import { getPageContent } from '@/lib/content';
import { getPackages } from '@/lib/packages';
import { getFeatures } from '@/lib/features';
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
  return { title: t('packages') };
}

/**
 * Packages (Packages / M-Packages boards): the live curated catalogue with
 * filters, sort and the compare tray. Home's search and the Destinations
 * panel land here with their filters in the URL (`?q=`, `?province=`), which
 * the browser applies: the page is the same for everyone (P8a).
 */
export default async function PackagesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  await pageLocale(params);
  const tenant = getTenantConfig();
  const features = await getFeatures();
  const [content, packages, t, nav] = await Promise.all([
    getPageContent('packages', packagesContentSchema),
    getPackages(),
    getTranslations('packages'),
    getTranslations('nav'),
  ]);

  return (
    <div className="mx-auto flex w-full max-w-container flex-col gap-8 px-6 py-8 md:px-8 lg:px-10">
      <Breadcrumb
        label={t('breadcrumb')}
        items={[{ label: nav('home'), href: '/' }, { label: nav('packages') }]}
      />
      <PageIntro
        status={content?.status ?? 'published'}
        title={content?.title ?? t('title')}
        lede={content?.lede ?? t('description')}
        agencyName={tenant.branding.agencyName}
      />
      {packages.length === 0 ? (
        <p className="text-body text-secondary">{t('empty')}</p>
      ) : (
        <PackagesBrowser
          packages={packages}
          instant={features.instantBooking}
          custom={features.customItineraryBuilder ? (content?.custom ?? null) : null}
        />
      )}
    </div>
  );
}
