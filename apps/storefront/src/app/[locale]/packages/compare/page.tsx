import { packageProvinces } from '@ota/domain';
import { packagesContentSchema, type PackageDto } from '@ota/schemas';
import { buttonClassName, cn } from '@ota/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';

import { Breadcrumb } from '@/components/breadcrumb';
import { packageMediaId } from '@/components/package-card';
import {
  CompareFromQuery,
  PRICE_ROW,
  type CompareRowLabel,
  type CompareTrip,
} from '@/components/packages/compare-view';
import { Link } from '@/i18n/navigation';
import { WRAPPING_BUTTON } from '@/lib/button';
import { pageLocale } from '@/lib/cached-page';
import { MAX_COMPARE } from '@/lib/compare-limits';
import { getPageContent } from '@/lib/content';
import { getPackages } from '@/lib/packages';
import { getFeatures } from '@/lib/features';
import { getTenantConfig } from '@/lib/tenant';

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
  const t = await getTranslations('compare');
  return { title: t('title') };
}

/**
 * Compare (Compare / M-Compare boards): two to four trips from `?trips=` (slugs,
 * in order), side by side on the facts the catalogue has today: booking model,
 * length, provinces, stays, transport, experiences and price. The board's
 * group size, meals, pace, reviews and policy rows wait for the package model
 * (M1) and are not drawn. The page is the same for everyone (P8a): it carries
 * every published trip's column and the browser picks the ones in the address.
 */
export default async function ComparePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  await pageLocale(params);
  const tenant = getTenantConfig();
  const features = await getFeatures();
  const [packages, content, t, tp, nav] = await Promise.all([
    getPackages(),
    getPageContent('packages', packagesContentSchema),
    getTranslations('compare'),
    getTranslations('packages'),
    getTranslations('nav'),
  ]);
  const builder = features.customItineraryBuilder;
  const whatsapp = tenant.branding.whatsappNumber;

  const length = (days: number) =>
    days > 1
      ? `${tp('days', { count: days })} · ${tp('nights', { count: days - 1 })}`
      : tp('days', { count: days });
  // A stay of several nights lists its casa once per night; name it once.
  const services = (pkg: PackageDto, type: string) =>
    [
      ...new Set(
        pkg.services
          .filter((service) => service.itemType === type)
          .map((service) => service.itemName),
      ),
    ].join(' · ') || '—';
  const rows: CompareRowLabel[] = [
    { key: 'booking', label: t('rows.booking') },
    { key: 'duration', label: t('rows.duration') },
    { key: 'where', label: t('rows.where') },
    { key: 'sleep', label: t('rows.sleep') },
    { key: 'transport', label: t('rows.transport') },
    { key: 'experiences', label: t('rows.experiences') },
    { key: PRICE_ROW, label: t('rows.price') },
  ];
  const catalogue: CompareTrip[] = packages.map((pkg) => ({
    slug: pkg.slug,
    name: pkg.name,
    length: length(pkg.durationDays),
    amount: pkg.basePrice,
    currency: pkg.currency,
    mediaId: packageMediaId(pkg),
    values: {
      booking: features.instantBooking ? tp('instantPill') : tp('requestPill'),
      duration: length(pkg.durationDays),
      where: packageProvinces(pkg).join(' · ') || '—',
      sleep: services(pkg, 'ACCOMMODATION'),
      transport: services(pkg, 'TRANSPORT'),
      experiences: services(pkg, 'EXPERIENCE'),
    },
  }));
  const empty = (
    <>
      <h2 className="text-h4 text-default">{t('emptyTitle')}</h2>
      <p className="max-w-prose text-body text-secondary">
        {t('emptyText', { min: 2, max: MAX_COMPARE })}
      </p>
      <Link href="/packages" className={buttonClassName()}>
        {t('browse')}
      </Link>
    </>
  );

  return (
    <div className="mx-auto flex w-full max-w-container flex-col gap-8 px-6 py-8 md:px-8 lg:px-10">
      <Breadcrumb
        label={tp('breadcrumb')}
        items={[
          { label: nav('home'), href: '/' },
          { label: nav('packages'), href: '/packages' },
          { label: t('breadcrumb') },
        ]}
      />
      <header className="flex flex-col gap-3">
        <h1 className="text-h1-compact text-default md:text-h1">{t('title')}</h1>
        <p className="max-w-prose text-body-lg text-secondary">{t('lede')}</p>
      </header>

      {/* Until the browser has the address, the empty state (held back when the address names trips). */}
      <Suspense
        fallback={
          <div
            data-url-state
            className="flex flex-col items-start gap-3 rounded-lg border border-dashed p-8"
          >
            {empty}
          </div>
        }
      >
        <CompareFromQuery catalogue={catalogue} rows={rows} empty={empty} />
      </Suspense>

      {content?.compare && (whatsapp || builder) ? (
        <section className="flex flex-col items-start gap-3 rounded-lg border bg-surface p-6">
          {content.compare.eyebrow ? (
            <p className="text-overline uppercase text-secondary-600">
              {content.compare.eyebrow}
            </p>
          ) : null}
          <p className="text-h4 text-default">{content.compare.text}</p>
          <div className="flex flex-wrap gap-3">
            {whatsapp ? (
              <a
                href={`https://wa.me/${whatsapp.replace(/\D/g, '')}`}
                className={cn(buttonClassName({ variant: 'secondary' }), WRAPPING_BUTTON)}
                data-analytics-event="specialist_contacted"
                data-analytics-channel="whatsapp"
                data-analytics-context-id="compare"
              >
                {t('whatsapp')}
              </a>
            ) : null}
            {builder ? (
              <Link
                href="/custom"
                className={cn(buttonClassName({ variant: 'secondary' }), WRAPPING_BUTTON)}
              >
                {t('mix')}
              </Link>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
