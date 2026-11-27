import { NotFoundContent } from '@/components/not-found-content';

/**
 * A page's own `notFound()` (a missing slug, a page switched off). Next 15
 * cannot catch it while rendering on the server, so its HTML is Next's bare
 * error document and this renders once the client has hydrated. An unmatched
 * path is `global-not-found.tsx`, rendered in full on the server.
 *
 * The title is the content's `<title>`. A not-found file gets no route params,
 * so a `generateMetadata` here could only read the locale from the request's
 * headers, and on a cached page that turns its 404 into a 500
 * (`docs/cacheable-pages-plan.md` P8a).
 */
export default function NotFound() {
  return <NotFoundContent />;
}
