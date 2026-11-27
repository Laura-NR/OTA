import { conditionsContentSchema, destinationsContentSchema } from '@ota/schemas';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

import { Breadcrumb } from '@/components/breadcrumb';
import { PageIntro } from '@/components/content/page-intro';
import { DestinationsExplorer } from '@/components/destinations/destinations-explorer';
import { getPageContent } from '@/lib/content';
import { getFeatures } from '@/lib/features';
import { buildDestinationViews, buildProvinceViews, getGeography } from '@/lib/geography';
import { getPackages } from '@/lib/packages';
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
  return { title: t('destinations') };
}

/**
 * Destinations (Destinations / M-Destinations boards), drawn from the tenant's
 * destination data and words, with each destination's trips and lowest price
 * from the live package catalogue. `?province=` opens that province's panel,
 * in the browser: the page is the same for everyone (P8a).
 */
export default async function DestinationsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  await pageLocale(params);
  const geography = getGeography();
  const [content, conditions, packages, nav, t, features] = await Promise.all([
    getPageContent('destinations', destinationsContentSchema),
    getPageContent('conditions', conditionsContentSchema),
    getPackages(),
    getTranslations('nav'),
    getTranslations('destinations'),
    getFeatures(),
  ]);
  if (!geography || !content) {
    notFound();
  }

  const provinces = buildProvinceViews(geography, content);
  const destinations = buildDestinationViews(geography, content, packages);
  const themes = Object.entries(content.themes)
    .filter(([key]) => destinations.some((destination) => destination.theme === key))
    .map(([key, label]) => ({ key, label }));
  const counts = t('eyebrow', {
    destinations: destinations.length,
    provinces: new Set(destinations.map((destination) => destination.province)).size,
  });

  return (
    <div className="mx-auto flex w-full max-w-container flex-col gap-8 px-6 py-8 md:px-8 lg:px-10">
      <Breadcrumb
        label={t('breadcrumb')}
        items={[{ label: nav('home'), href: '/' }, { label: nav('destinations') }]}
      />
      <PageIntro
        status={
          content.status === 'published' && geography.status === 'published'
            ? 'published'
            : 'placeholder'
        }
        eyebrow={content.eyebrow ? `${counts} · ${content.eyebrow}` : counts}
        title={content.title}
        lede={content.lede}
        agencyName={getTenantConfig().branding.agencyName}
        large
      />
      <DestinationsExplorer
        map={features.interactiveSvgMap}
        provinces={provinces}
        destinations={destinations}
        themes={themes}
        updated={geography.updated}
        conditionsNote={
          conditions ? `${conditions.strip.headline} ${conditions.strip.text}` : null
        }
      />
    </div>
  );
}
