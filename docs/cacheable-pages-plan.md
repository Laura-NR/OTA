# Cacheable public pages: plan for review

- **Date:** 2026-11-27
- **Status:** Approved 2026-11-27 by the owner, P1a–P8a as recommended. Batches 1 (the
  layout) and 2 (the shared reads and the pages) built 2026-11-27; Batch 3 (the build check
  and the measurement) done 2026-11-28. The plan is complete.
- **Reader:** the owner, who approves before anything is built. It changes how every public
  storefront page is rendered, so it is planned first (`docs/production-memory-check.md` §4,
  "Later, separately").
- **Migration:** none. **New dependency:** none. **API change:** none (every read the browser
  would make already exists behind the `/api/ota` and `/api/auth` rewrites).

## 1. Today

- **Every storefront page is rendered for each request.** The shared layout
  (`apps/storefront/src/components/site-document.tsx`) reads the visitor's cookies (display
  preferences `ota_display`, cookie choice `ota_consent`, dismissed advisories) and asks the API
  who they are. Reading a cookie or a header on the server makes the whole page "dynamic" in
  Next.js, so nothing is ever served from a page cache.
- **Five API calls before the page's own data**, none cached: the settings in force
  (`/tenant/config`: features and business terms), the session (`/api/auth/get-session`), the
  display currencies (`/catalog/currencies`), the visitor's profile (`/me`, for a saved
  currency) and the active advisories (`/advisories/active`). A signed-in visitor with a
  critical advisory adds a sixth (acknowledgements). Only the catalogue reads (package, event
  and catalog lists) are cached, for 60 s.
- **Measured 2026-11-22:** about 100 ms of rendering per page, so one storefront process
  clears about 16 pages a second. Above that it ran out of memory. Since L2a, Caddy turns the
  excess away with the "too many visitors" page.
- **What differs per visitor** on a public page: the header's "Sign in"/"Account" link (and
  the bottom bar and menu), the display currency of every price, the display modes (larger
  text, reduced motion, high contrast, low bandwidth), the cookie banner, advisories the
  visitor dismissed or acknowledged, and on a few pages: the filters in the address
  (Packages, Destinations, Compare), the current cookie choice (Cookies page), the phone type
  (worker app page), and the event-request button (event page).

## 2. Decisions (options and recommendation)

**P1. How pages become cacheable.**
- **(a) Recommended.** Next.js's own page cache (ISR) on the version we run (15.5): a public
  page is rendered once, kept, and re-rendered in the background at most every 60 s. What
  differs per visitor moves to the browser (P3–P6). No upgrade, no new dependency. Next.js
  writes the cache under `.next`, which the production image already leaves writable.
- (b) Upgrade to Next.js 16 and its "cache components" (a cached page with holes filled per
  visitor). Cleaner in the end, but a major-version upgrade of both web apps (an Article 2
  decision on its own), and the per-visitor holes would still need the same work as (a).
- (c) A cache in Caddy. Needs a Caddy plugin (a custom Caddy build, a new dependency), and
  with today's pages it would serve one visitor's page to another. Not recommended.
- (d) Leave rendering as is and add a second storefront process when traffic needs it (L2b).
  About twice the pages a second for ~250–450 MiB more memory; (a) does not rule it out.

**P2. How fresh a cached page is.**
- **(a) Recommended.** 60 s, as the catalogue already is. Next.js serves the kept copy and
  re-renders after it, so a page nobody has opened for a while is shown once with the older
  copy and replaced at once. A package or price change, a switched feature or changed terms
  can therefore show late on a page, as today for the catalogue. That is safe because the API
  decides every booking, price and flag: the Booking form prices again and refuses a moved
  price (409 `PriceChanged`), and a switched-off feature is refused (409 `FEATURE_OFF`).
- (b) Instant updates: the API tells the storefront to drop its copy when the desk publishes
  something. Needs a shared secret, a call from the API to every storefront process, and
  retries. Worth it only if (a)'s delay shows up as a real problem.

**P3. Signed in or not, on a cached page.** The session cookie cannot be read by the
browser's scripts (by design), so the page cannot know at once.
- **(a) Recommended.** A device hint cookie, `ota_signed_in=1`, with no identity in it,
  written by the browser after sign-in and removed at sign-out. A tiny script at the top of
  the page reads it before anything is drawn, so the header shows "Account" or "Sign in"
  without a flash. The browser then confirms with one session read, corrects the hint if it
  was stale (an expired session), and loads what a signed-in page needs (saved currency,
  acknowledged advisories). The hint decides nothing: `/account` still asks the API, as
  today. It is a new cookie, so the Cookies page's list gains a row (essential, like
  `ota_display`).
- (b) No hint: the header shows "Sign in" until the session read answers, so a signed-in
  traveler sees the label change on every page.

**P4. Prices in the visitor's currency.**
- **(a) Recommended.** The cached page carries the day's rates (the same for everyone). The
  browser picks the visitor's currency with the same rule as today
  (`resolveDisplayCurrency`: saved choice, then the `ota_currency` cookie, then the browser
  language) and shows the prices. Visitors whose cookie says EUR see prices at once; for the
  others the price text stays invisible (its space kept, so nothing moves) until the browser
  has chosen, usually well under a second. No visitor ever sees a price in the wrong
  currency. The package page's server-rendered prices become the existing client price
  components.
- (b) Show euros first, then switch. Simpler, but non-EUR visitors see every price change
  on every page.
- (c) Keep pages with prices per request. That keeps Home, Packages, the package pages and
  Compare, the most visited pages, out of the cache.

**P5. Display modes, the cookie banner and dismissed advisories.**
- **(a) Recommended.** The same small script at the top of the page (P3) reads `ota_display`,
  `ota_consent` and the dismissed-advisories cookie and marks the page before it is drawn:
  larger text and the other modes apply from the first paint as today, the banner shows only
  to a visitor who has not chosen, and a dismissed advisory stays hidden. One inline script
  (there is no Content Security Policy today; if one is added, it needs this script's hash).
- (b) Apply them after the page loads. A larger-text reader would see small text first, an
  accessibility regression. Not recommended.

**P6. Advisories (safety notices).**
- **(a) Recommended.** The cached page carries the advisories as of its copy, and the browser
  asks the API on every page load (the existing public `/advisories/active`). A critical
  advisory therefore shows on the next page load, never 60 s or a quiet page's age late. For a
  signed-in traveler the browser then loads their acknowledgements, as the server does now.
- (b) Only in the cached copy. Simpler, but a critical notice could reach a visitor late.
  Not recommended.

**P7. When the API cannot be reached while a page is rendered.** Today a page falls back
(an empty catalogue, a package page answering "not found", the file's terms) for that one
request. Kept for 60 s, a fallback would be served to everyone, and a package page would be
cached as "not found".
- **(a) Recommended.** On a cached page a failed read fails the render. Next.js then keeps
  serving the last good copy, and tries again on the next request. Only a page that has no
  copy yet (the first minutes after a deploy, if the API is also down) shows the error page
  with "Try again". A real "not found" (the API answers 404) is still a 404.
- (b) Keep today's fallbacks and accept that they are cached for up to 60 s.

**P8. Which pages.**
- **(a) Recommended.** Cached: Home, Packages, a package page, Compare, Destinations and a
  destination, Events and an event, Blog and a post, About, Join our network, Travel info,
  Support, Privacy, Cookies, the worker app page and the offline page. The address filters
  (Packages, Destinations, Compare), the Cookies page's current choice, the phone type and the
  event-request button move to the browser. A link with filters in it hides the list until
  the browser has applied them, so the visitor never sees the unfiltered list first.
  Per request as today: the account pages, sign-in, the custom-trip form, the Booking form
  and both checkout pages (each is about one visitor's own data, and each is seldom opened).
- (b) Cache only the pages with no prices and no address filters. Far less work, but most
  traffic would still be rendered per request.

## 3. What lands (P1a–P8a)

1. **The layout without per-visitor reads.** `SiteDocument` reads only shared data (the
   settings in force, rates and advisories as cached reads, the tenant's words). The new
   top-of-page script and the session hint (P3, P5); `CurrencyProvider`, `TelemetryProvider`,
   `DisplayProvider`, the header, menu, bottom bar and strips take what is per visitor from
   the browser. The cached reads stop sending the visitor's address (as the memory check's L1a
   requires: Next.js keys its cache on headers).
2. **The pages.** The P8 list, each marked to revalidate every 60 s; the per-visitor parts as
   small client components; the package page's prices; the fallback rule (P7).
3. **A build check.** After `next build`, a check in the storefront's build that fails when a
   page on the P8 list is reported as rendered per request. A future cookie read in the layout
   would otherwise switch the whole cache off silently.
4. **Tests.** Unit tests for the hint and the browser-side choices (currency, filters); the
   existing e2e suite (it runs `next dev`, which renders per request, so it covers the browser
   paths), plus specs for the header after sign-in and sign-out, a non-EUR currency on a
   package page, a dismissed advisory, a filtered Packages link, and the Cookies page's choice.
   axe and the DS 07 widths as usual.
5. **Measured before it ships.** The memory-check rig (`docs/production-memory-check.md` §1,
   `tools/load-check.mjs`, production build): proof that a cached page is served from the
   cache, that a signed-in visitor's cached page carries no personal data (a request with a
   session cookie returns the same page as one without), and the same load steps as on
   2026-11-22. **Target:** 30 pages a second for 3 minutes on the public pages with no
   failure and no restart (it was 73 % failed). Caddy's 40-in-flight limit (L2a) stays.
6. **Docs.** The memory-check doc (results), the deployment plan's D5 figures if they move,
   known limitations (P2's delay, P7's first-minutes case), the decision log, the ADR 0006
   amendment for the visual choices (invisible prices while choosing, the hidden filtered
   list), the handoff.

**Size:** larger than recent items, in three batches:
- **Batch 1:** the layout without per-visitor reads (item 1 except the cached reads): the
  top-of-page script, the session hint and the providers reading in the browser. Nothing is
  cached yet, and the shared reads (settings in force, rates, advisories) stay as they are, so
  freshness does not change.
- **Batch 2:** the shared reads cached (60 s, without the visitor's address), the browser's
  advisory re-check (P6a), the pages (item 2, with P7a), and the e2e specs that expect a
  setting to show at once (`feature-flags.spec.ts`).
- **Batch 3:** the build check (item 3) and the measurement (item 5). It may take two sessions.

## 4. Not in this batch

- Instant updates when the desk publishes (P2b), the Next.js 16 upgrade (P1b), a second
  storefront process (L2b, after D24).
- The desk: it is staff-only and rendered per request; its load is a handful of people.
- Caching the account, booking and checkout pages.

## 5. Risks

- **Hydration warnings** where the top-of-page script changes the page before React takes over
  (`<html>`'s attributes). The usual answer is to tell React to expect it on `<html>` only.
- **e2e timing.** Labels and prices now settle a moment after the page appears. Playwright
  waits for them, but specs that read text at once may need the usual `toPass()`.
- **`next dev` does not cache**, so only the production build on the rig proves the cache. The
  build check (§3.3) keeps it proved between measurements.

## 6. As built

**Batch 1 (2026-11-27).** The shared layout (`SiteDocument`) reads no cookie, no header of the
visitor's and no session: its markup is byte-identical for a new visitor and for a signed-in
one carrying every device cookie (`e2e/storefront-shared-layout.spec.ts`).
- **Domain:** `prePaint` and `prePaintScript` (`packages/domain/src/device/pre-paint.ts`), the
  session hint and dismissed-advisories cookie names, and `displayAttributes` moved from the
  storefront. Unit tests compare it with `parseDisplayPreferences`/`displayAttributes`,
  `needsCookieChoice` and `resolveDisplayCurrency` over every combination tried, and run the
  inlined source with nothing else in scope.
- **Storefront:** the script in `<head>`; `SessionProvider` (Better Auth's `useSession`, the
  hint cookie `ota_signed_in` and `<html data-signed-in>`); the header's two links shown by the
  mark; `CurrencyProvider` picking the currency in the browser, with `[data-price]` invisible
  while `<html data-money="pending">`; `DisplayProvider`, `TelemetryProvider` and the advisory
  banner reading their cookies once mounted; `Photo` and the bandwidth strip safe before the
  preferences are read; `getSharedMoney` for the layout; the Cookies page lists the hint (en,
  es, fr).

**Batch 2 (2026-11-27).** The 18 P8 pages are cached: `next build` lists them as ● (SSG), and
`next start` answers each with `x-nextjs-cache: MISS` then `HIT` (`s-maxage=60`), in es
unprefixed, en and fr. The account, sign-in, custom-trip, Booking form and checkout pages stay
per request (ƒ).
- **Shared reads** (`sharedRead`, `apps/storefront/src/lib/api.ts`): settings in force, rates,
  advisories, packages, events, the catalog and the worker app's release, kept 60 s in Next's
  data cache, sent without the visitor's address or cookies. Null only when the API answers 404;
  any other failure throws (P7a).
- **The pages**: each sets its locale from the route (`pageLocale`), revalidates every 60 s and
  has a `generateStaticParams` returning `[]`, so it is rendered on its first request.
- **Moved to the browser**: the Packages filters and the Destinations province (read from the
  address before the first paint; while `<html data-query="pending">`, set by `prePaint`, the
  list is invisible); Compare's trips (`useSearchParams` in a Suspense boundary whose fallback
  is the empty state, held back the same way); the package page's prices (the existing client
  price components) and its booking action (both links in the HTML, the session mark shows
  one); the event page's fee, request form (profile and link targets read once the session is
  confirmed) and the programme (hidden for a signed-in traveler, whose form lists the nights);
  the Cookies page's current choice; the worker app page's iPhone notice.
- **Advisories (P6a)**: the banner is always mounted and asks `/advisories/active` on every page
  load; the page's list is its first state.
- **Routing changes the cache needed** (found on the production build, not in the plan):
  - The unmatched-path 404 moved from `app/not-found.tsx` to `app/global-not-found.tsx`
    (`experimental.globalNotFound`, Next 15.4+): Next renders a segment's `not-found` into every
    page under it, and that one read the locale from the request's headers, which made every
    page per request.
  - `[locale]/not-found.tsx` lost its `generateMetadata` (a not-found file gets no params, so it
    read the header and turned a cached page's 404 into a 500). The title comes from the
    content's `<title>`.
  - The default locale's unprefixed paths (`/about` → `/es/about`) reach their page by a
    `beforeFiles` rewrite in `next.config.ts`; the middleware keeps detection, redirects and the
    cookie but lets those requests through. After next-intl's middleware rewrite, Next 15.5
    matched the original path, not the rewritten one, and rendered every Spanish page per
    request.
- **Where the build departs from the plan's wording:**
  - P7a holds for the pages' own reads. The layout's reads (the flags for the event strip and
    footer, the rates, the banner's first state) fall back instead (`getSiteFeatures`,
    `getSharedMoney`, `SiteStrips`): an error thrown in the layout skips the page's error
    screen. Only a page with no API read of its own (Blog, a post, Privacy, Cookies) can
    therefore be kept, for up to 60 s, with the manifest's flags, EUR only and no advisory in
    its HTML; the banner's re-check still shows the advisories.
  - When a page has no kept copy and the API is down, a failed cached render never reaches
    `error.tsx`: Next serves a pages-router `/500` if there is one. So the site's 500 is
    `src/pages/500.tsx` (prerendered at build, the Errors board's words in es/en/fr, the
    visitor's language first, "Try again" reloads), added at the owner's request the same day;
    `app/global-error.tsx` shows the same page for a client-side failure of the layout. A kept
    copy is served (`STALE`) while the API is down, and the page recovers on the next request
    once it is back (both checked).
  - The e2e specs that expected a setting at once (`feature-flags`, `business-terms`, the
    advisories' Travel info list) reload for up to 90 s.

**Batch 3 (2026-11-28): the build check.** `pnpm build` (and so CI and every release image)
runs `apps/storefront/scripts/check-cached-pages.ts` after `next build`:
- **The manifest.** `.next/prerender-manifest.json` must list exactly the 18 P8 routes. A
  missing one is rendered per request; an extra one is cached without having been reviewed as
  the same for every visitor (a `revalidate` added to Login, say). The build's printed table
  is not enough: with `export const dynamic = 'force-dynamic'` it still printed About as ●
  while the manifest dropped it.
- **A real request.** It starts `next start` against a stand-in API that answers 404 to
  everything (every shared read is then null, so no data is needed) and asks each route twice
  in es (unprefixed), en and fr: the second answer must be `x-nextjs-cache: HIT` with
  `s-maxage=60`, and 200 (404 for a route with a slug, asked for one that does not exist). This
  is the part the plan's wording missed: with a `cookies()` read in the layout, `next build`
  still lists all 18 pages as ● and the manifest is unchanged, but in production every one of
  them answers 500 (`DYNAMIC_SERVER_USAGE`), while `next dev`, and so the e2e suite, renders
  them fine.
- **Nothing ships from it.** Everything `next start` wrote under `.next` (the kept pages, in
  `.next/server/route-cache`) is deleted afterwards, and a file of the build that changed fails
  the check; an earlier `next start`'s route cache is cleared first. About 6 s.
- **Proved both ways** with the real build script: the code as it is passes; a `cookies()` read
  in `[locale]/layout.tsx` failed it (all 54 addresses 500, no cache header); About with
  `force-dynamic` plus Login with `revalidate = 60` failed it with "rendered per request" and
  "cached but not on this check's list". Each mutation was reverted.
- **Finding the read it reports:** production hides the reason. Return `[{ locale: 'en' }]`
  from one page's `generateStaticParams` for one build; Next then prerenders it and names the
  read ("Static generation failed due to dynamic usage on /en/about, reason: headers") with a
  stack.
- **Its limit:** a slug route is proved up to the page's read (a kept 404), not a page that
  renders a real trip, event or destination; the rig below covers those with data.

**Batch 3 (2026-11-28): the measurement** (`docs/production-memory-check.md` §7), on a
throwaway production stack built from `8827495` with the dev demo data:
- Every public page `MISS` then `HIT` through Caddy, in es, en and fr; a signed-in traveler with
  the device cookies got byte-identical pages to an anonymous visitor (9 pages), with no
  personal data in them.
- **Target met:** 30 pages a second for 3 minutes, no failure and no restart, both through
  Caddy (nothing refused; p95 99 ms) and straight to the storefront (p95 90 ms). On 2026-11-22
  the same run had 73 % failed and 6 crashes.
- One storefront process clears about 60 pages a second here (was ~16); at 100 it queues
  without errors. Peak memory 588 MiB of 768 in that run, under 360 MiB up to 60 a second.
- Caddy's 40-in-flight limit (L2a) stays; at 60 a second it refused 1 % in bursts.
- No visual change in Batch 3, so no ADR 0006 amendment.
