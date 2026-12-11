import {
  CONSENT_COOKIE,
  CURRENCY_COOKIE,
  DISMISSED_ADVISORIES_COOKIE,
  SIGNED_IN_HINT_COOKIE,
} from '@ota/domain';
import { legalContentSchema } from '@ota/schemas';
import { ResponsiveTable } from '@ota/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { PageIntro } from '@/components/content/page-intro';
import { CookieSettings } from '@/components/telemetry/cookie-settings';
import { COMPARE_SELECTION_KEY } from '@/lib/compare-limits';
import { getPageContent } from '@/lib/content';
import { pageLocale } from '@/lib/cached-page';
import { OFFLINE_KIT_CACHE, OFFLINE_SHELL_CACHE } from '@/lib/offline-kit';
import { getTenantConfig } from '@/lib/tenant';
import { TELEMETRY_SESSION_KEY } from '@/lib/telemetry';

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
  const t = await getTranslations('cookies');
  return { title: t('settingsTitle') };
}

/**
 * What this storefront keeps on a device, by the name a browser shows: cookies,
 * browser storage keys and Cache Storage caches.
 */
const STORED = [
  { key: 'session', name: 'better-auth.session_token', category: 'essential' },
  { key: 'signedIn', name: SIGNED_IN_HINT_COOKIE, category: 'essential' },
  { key: 'locale', name: 'NEXT_LOCALE', category: 'essential' },
  { key: 'display', name: 'ota_display', category: 'essential' },
  { key: 'currency', name: CURRENCY_COOKIE, category: 'essential' },
  { key: 'consent', name: CONSENT_COOKIE, category: 'essential' },
  { key: 'advisories', name: DISMISSED_ADVISORIES_COOKIE, category: 'essential' },
  { key: 'compare', name: COMPARE_SELECTION_KEY, category: 'essential' },
  { key: 'offlinePage', name: OFFLINE_SHELL_CACHE, category: 'essential' },
  { key: 'offlineKit', name: OFFLINE_KIT_CACHE, category: 'essential' },
  { key: 'telemetry', name: TELEMETRY_SESSION_KEY, category: 'analytics' },
] as const;

/**
 * Legal › Cookie settings (Legal board): the visitor's current choice and
 * when it was saved (read in the browser, P8a), the switches to change it, and
 * every cookie, storage key and cache the site keeps. The analytics row is
 * listed only when the agency offers analytics; the words beside each switch
 * are the tenant's consent texts.
 */
export default async function CookieSettingsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  await pageLocale(params);
  const t = await getTranslations('cookies');
  const legal = await getPageContent('legal', legalContentSchema);
  const offersAnalytics = Boolean(legal?.consents.COOKIES_ANALYTICS);
  const optional = offersAnalytics || Boolean(legal?.consents.COOKIES_MARKETING);
  const rows = STORED.filter((row) => row.category !== 'analytics' || offersAnalytics);

  return (
    <div className="mx-auto flex max-w-[800px] flex-col gap-8 px-6 py-12 md:px-8">
      <PageIntro
        status={legal?.status ?? 'placeholder'}
        title={t('settingsTitle')}
        lede={t('settingsLede')}
        agencyName={getTenantConfig().branding.agencyName}
      />
      {optional ? (
        <section className="flex flex-col gap-3">
          <CookieSettings />
        </section>
      ) : (
        <p className="text-body text-secondary">{t('noOptional')}</p>
      )}
      <section className="flex min-w-0 flex-col gap-3">
        <h2 className="text-h3 text-default">{t('tableTitle')}</h2>
        <ResponsiveTable
          scrollRegionLabel={t('tableTitle')}
          columns={[
            { label: t('columns.name'), cellClassName: 'font-mono text-body-sm' },
            { label: t('columns.category') },
            // Readable purpose and lifetime columns where the table scrolls (sm to md).
            { label: t('columns.purpose'), className: 'sm:min-w-56' },
            { label: t('columns.lifetime'), className: 'sm:min-w-36' },
          ]}
          rows={rows.map((row) => ({
            key: row.key,
            cells: [
              row.name,
              t(row.category),
              t(`items.${row.key}.purpose`),
              t(`items.${row.key}.lifetime`),
            ],
          }))}
        />
      </section>
    </div>
  );
}
