import { setRequestLocale } from 'next-intl/server';

/**
 * The first line of a cached public page and of its `generateMetadata`
 * (`docs/cacheable-pages-plan.md` P8a): the locale from the route, set for
 * next-intl. Next renders the layout, the page and the metadata apart, and
 * without it next-intl reads the locale from the request's headers, which
 * renders the page per request.
 *
 * A cached page also declares, as literals Next reads from the file:
 * `export const revalidate = 60;` and a `generateStaticParams` returning `[]`
 * (no page is rendered at build, where the API is not running; each is
 * rendered on its first request and kept).
 */
export async function pageLocale(params: Promise<{ locale: string }>): Promise<string> {
  const { locale } = await params;
  setRequestLocale(locale);
  return locale;
}
