import { DEFAULT_LOCALE } from '@ota/i18n';
import createMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';

import { routing } from './i18n/routing';

const handleI18nRouting = createMiddleware(routing);

/**
 * next-intl's locale routing: detection, the redirects to a prefixed locale and
 * the locale cookie. An unprefixed path in the default locale is let through
 * instead of rewritten here, and `next.config.ts` rewrites it to
 * `/<default>/…`: Next 15 serves a cached page (`docs/cacheable-pages-plan.md`
 * P8a) only when the path reaches it by a config rewrite, so after a
 * middleware rewrite every Spanish page would be rendered per request.
 */
export default function middleware(request: NextRequest) {
  const response = handleI18nRouting(request);
  const rewrite = response.headers.get('x-middleware-rewrite');
  if (!rewrite) return response;
  const target = new URL(rewrite).pathname;
  const toDefault =
    target === `/${DEFAULT_LOCALE}` || target.startsWith(`/${DEFAULT_LOCALE}/`);
  if (!toDefault) return response;

  const passed = NextResponse.next();
  for (const cookie of response.cookies.getAll()) {
    passed.cookies.set(cookie);
  }
  const links = response.headers.get('link');
  if (links) passed.headers.set('link', links);
  return passed;
}

export const config = {
  // Match all paths except API routes, Next internals, and static files.
  matcher: ['/((?!api|_next|_vercel|.*\\..*).*)'],
};
