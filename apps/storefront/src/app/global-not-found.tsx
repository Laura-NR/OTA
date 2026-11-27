import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';

import { NotFoundContent } from '@/components/not-found-content';
import { SiteDocument } from '@/components/site-document';
import { siteMetadata } from '@/lib/site-metadata';

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const t = await getTranslations({ locale, namespace: 'errors.notFound' });
  return { ...(await siteMetadata(locale)), title: t('metaTitle') };
}

/**
 * An unmatched path (`/en/old-link`, `/old-link`, an unknown locale). No route
 * matches, so Next renders this with status 404 entirely on the server, in the
 * locale the middleware resolved and the whole site layout.
 *
 * A global not-found (`experimental.globalNotFound`), not the root
 * `not-found.tsx`: Next renders a segment's `not-found` into every page under
 * it, and this one reads the middleware's locale header, which would make every
 * cached page per request (`docs/cacheable-pages-plan.md` P8a). A global one is
 * rendered only for a path no route matches.
 */
export default async function RootNotFound() {
  const locale = await getLocale();
  return (
    <SiteDocument locale={locale}>
      <NotFoundContent />
    </SiteDocument>
  );
}
