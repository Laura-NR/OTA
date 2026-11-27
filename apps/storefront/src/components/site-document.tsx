import '@ota/ui/styles.css';

import '../app/globals.css';

import { BASE_CURRENCY, DISPLAY_CURRENCY_REGIONS, prePaintScript } from '@ota/domain';
import { SUPPORTED_LOCALES } from '@ota/i18n';
import { legalContentSchema } from '@ota/schemas';
import { themeCssVariables } from '@ota/theming';
import { IconSprite } from '@ota/ui';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import type { CSSProperties, ReactNode } from 'react';

import { BottomNav } from '@/components/bottom-nav';
import { CurrencyProvider } from '@/components/currency/currency-provider';
import { BandwidthStrip } from '@/components/display/bandwidth-strip';
import { DisplayProvider } from '@/components/display/display-provider';
import { OfflinePill } from '@/components/offline/offline-pill';
import { ServiceWorkerRegistration } from '@/components/offline/service-worker';
import { SiteFooter } from '@/components/site-footer';
import { SessionProvider } from '@/components/session/session-provider';
import { SiteHeader } from '@/components/site-header';
import { SiteStrips } from '@/components/site-strips';
import { TelemetryProvider } from '@/components/telemetry/telemetry-provider';
import { getPageContent } from '@/lib/content';
import { getSharedMoney } from '@/lib/currency';
import { fontVariables } from '@/lib/font';
import { getSiteFeatures } from '@/lib/features';
import { textVersions } from '@/lib/telemetry';
import { getTenantConfig } from '@/lib/tenant';

/**
 * The storefront's `<html>`: tokens, fonts, display modes, strips, header,
 * footer and providers around a page. The locale layout renders every page in
 * it, and `global-not-found.tsx` renders the 404 for an unmatched path in it,
 * so that 404 has the whole layout in the server's HTML.
 *
 * It reads nothing of the visitor's (`docs/cacheable-pages-plan.md` P3a–P5a):
 * no cookie, no session. The top-of-page script marks `<html>` from the
 * device's cookies before the first paint (display modes, the cookie banner,
 * the session hint, a pending currency, dismissed advisories), and the
 * providers read the rest in the browser.
 */
export async function SiteDocument({
  locale,
  children,
}: {
  locale: string;
  children: ReactNode;
}) {
  const tenant = getTenantConfig();
  const features = await getSiteFeatures();
  // Tenant tokens and font families live on <html>, where the alias tokens
  // resolve (see themeCssVariables).
  const tokens = themeCssVariables(tenant) as CSSProperties;
  const messages = await getMessages();
  const nav = await getTranslations({ locale, namespace: 'nav' });
  const money = await getSharedMoney();
  const legal = await getPageContent('legal', legalContentSchema);
  const cookieTexts = {
    analytics: legal?.consents.COOKIES_ANALYTICS ?? null,
    marketing: legal?.consents.COOKIES_MARKETING ?? null,
  };
  const prePaint = prePaintScript({
    consent: textVersions(cookieTexts),
    currencies: Object.fromEntries(
      money.options.flatMap((option) =>
        option.code === BASE_CURRENCY
          ? []
          : [[option.code, DISPLAY_CURRENCY_REGIONS[option.code]]],
      ),
    ),
  });

  return (
    // The top-of-page script sets <html>'s data-* marks before React hydrates.
    <html lang={locale} style={tokens} className={fontVariables} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: prePaint }} />
      </head>
      {/* Below md the bottom nav is fixed; the body pads for it. */}
      <body className="flex min-h-screen flex-col pb-16 antialiased md:pb-0">
        {/* The first stop: past the strips and the header to the page (WCAG 2.4.1). */}
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-3 focus:text-body-sm focus:font-semibold focus:text-primary-700 focus:shadow-md"
        >
          {nav('skip')}
        </a>
        <IconSprite />
        <NextIntlClientProvider messages={messages}>
          <SessionProvider>
            <DisplayProvider>
              <CurrencyProvider initial={money}>
                <TelemetryProvider texts={cookieTexts} locales={SUPPORTED_LOCALES}>
                  <BandwidthStrip />
                  <SiteStrips events={features.culturalEventsBanner} />
                  <SiteHeader agencyName={tenant.branding.agencyName} />
                  <main id="main" tabIndex={-1} className="flex-1 focus:outline-none">
                    {children}
                  </main>
                  <SiteFooter tenant={tenant} />
                  <BottomNav />
                  <OfflinePill />
                  <ServiceWorkerRegistration />
                </TelemetryProvider>
              </CurrencyProvider>
            </DisplayProvider>
          </SessionProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
