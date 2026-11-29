# Handoff — vereda — updated 2026-11-29

## Goal

The owner's pick of 2026-11-28: which bookings the MINTUR summary counts. Planned in
`docs/regulatory-scope-plan.md` and approved 2026-11-29 (S1a–S4a as recommended). Built: no
migration, no route, no dependency, no DTO shape change. The next item is the owner's pick
(readiness §4, §5).

## State

- **Committed, not pushed** (`git log --oneline origin/vereda..vereda`): everything since
  2026-11-21 (the memory check onward), then this item. `origin/vereda` is `7cf7449`.
- **The rule** (`packages/domain/src/analytics/regulatory.ts`): only `REPORTABLE_STATUSES`
  (`CONFIRMED`, `IN_PROGRESS`, `COMPLETED`) count. Arrivals (bookings, travelers,
  nationalities, categories, circuits) are trips whose `startDate` falls in the window. Bed-nights
  are accommodation nights spent in the window (`nightsInWindow`; a stay's days via
  `serviceCalendarDay`) × `max(1, partySize)`. Travelers is the sum of party sizes.
  Nationalities are one per seat (`seatNationalities`). `reportingWindow(from, to)` turns the
  desk's Havana instants into calendar days.
- **API** (`RegulatoryService.summary`): `where` narrows the rows to reportable trips that
  arrive in the window or have an accommodation item overlapping it (one day of slack each
  side); it selects the party list's nationalities in `position` order. The domain decides.
- **Desk** (Reports › Regulatory, en/es/fr): notes under Bookings, Travelers and Bed-nights;
  the nationalities panel says "Travelers by nationality". XLSX: the Nationalities sheet's
  count column is "Travelers". The PDF digest has no nationality table.
- The other Reports sections still use the creation date; the fiscal CSV is unchanged.

## Verified

- `pnpm audit --prod` (2026-11-29): the 4 deferred advisories only (deepmerge-ts, uuid, glob,
  minimatch).
- Dev stack found running (the owner's `pnpm dev`, started about 2 h 23 min earlier, no
  Playwright), stopped with `kill -INT` on turbo.
- With the domain rule and the service stashed (old code, domain rebuilt), the API test's two
  new cases fail (`reduces bookings…`, `counts the trips arriving…`); the domain test cannot
  import the old module (`reportingWindow` is new). Restored: domain 11/11, API regulatory
  6/6, reports 4/4.
- `pnpm lint`, `pnpm format:check` exit 0.
- `TURBO_FORCE=true pnpm typecheck` (34/34), `… test` (31/31; domain 724, api 604 + 74
  skipped, reports 4; first run had 2 API failures, `reports.e2e.test.ts`'s fake rows lacked
  `startDate`/`travelers`, fixed), `… build` (19/19), all exit 0. Live: the 19
  `test/*.integration.test.ts`, 74/74.
- e2e `regulatory.spec.ts` 3/3 on a fresh stack; its new test fails on the old rule (domain
  and service swapped back to `60315cb`, domain rebuilt: Bookings showed no "1").
- Full `pnpm e2e` (seven projects, 2.1 h of test time; the machine slept for about 13 h
  shortly after the start, and the run resumed when it woke): 206 passed, 3 skipped,
  12 failed. All 12 were timeouts or missing elements after a long wait, none in this
  change's area (business-terms:209, keep-building:75, packages:261, supplier-resources:156,
  worker-app-distribution:72, responsive :133/:141/:203 at 375–1440). Rerun on fresh stacks:
  the five default tests pass; `responsive` at ds07-375/768/1024/1440 passes 22, skips 1 and
  fails 1, a different test (:153 at 768, a `goto` that never loaded), which then passes alone.
  So 220 passed, 3 skipped of 223.
- Browser (dev stack, desk Reports, default period, en and es, 390/1024/1280): no page or card
  overflow; notes 12 px in the muted tone (`rgb(110,102,94)`), at most 3 lines at 390 in
  Spanish; "Travelers by nationality" / "Viajeros por nacionalidad". Screenshots checked.
- Dev stack restarted with the Task 0 settings (3000/3001/3002 answer 200).

## Assumptions & unknowns

- MINTUR's definitions are unconfirmed (a question for counsel or the agency): every traveler
  in `partySize` is a guest-night, infants included; arrivals by start day; per-seat
  nationality.
- A trip cancelled while `IN_PROGRESS` drops out entirely (nothing records the day it ended).
- A desk-intake booking stays at `partySize` 1, and its nationality is the account holder's,
  until its party is entered.
- From earlier: D24 on the 4 vCPU trial server is the real load test; the cacheable-pages build
  check proves slug routes only up to a kept 404; the 500 page is checked by hand only.

## Traps

- **The machine suspends during a long e2e** (2026-11-29): the full run paused for about 13 h
  between tests (`journalctl -b | grep -i suspend` showed the resume). A paused run looks
  wedged, but its test durations are normal and the log grows again after the wake. Check
  `journalctl` before killing a "stalled" run. A test-fixture fake in an API test (for
  example `reports.e2e.test.ts`) feeds every service that reads the same model, so a new
  selected field must be added to every fake that serves it, or the route answers 500.

- **The build's route table is not evidence of caching** (2026-11-28): with a `cookies()` read
  in the layout, and even with `export const dynamic = 'force-dynamic'`, `next build` still
  printed the page as ●. `.next/prerender-manifest.json` `dynamicRoutes` dropped the
  force-dynamic page; only a request to `next start` showed the layout read (500,
  `DYNAMIC_SERVER_USAGE`). The build check does both.
- **`next start` writes kept pages into `.next/server/route-cache`** (Next 15.5): a build that is
  started once and then copied or imaged ships them. The check deletes what it wrote; a manual
  `next start` probe of a build leaves them, and the next probe then sees `STALE` copies.
- **Running a rig without the owner's settings:** `docker compose -p <name> --project-directory
  <scratch> -f deploy/compose.prod.yml -f <scratch>/override.yml` resolves `api.env`, `.env`,
  `./caddy`, `./postgres` and `./worker-app` against the scratch folder, so `deploy/.env` and
  `deploy/api.env` are neither read nor used (symlink `caddy` and `postgres`; make
  `worker-app` a real empty folder, as `deploy/worker-app` does not exist here). Check with
  `config --format json` listing only key names. Node's loader trusts Caddy's local CA via
  `docker cp <caddy>:/data/caddy/pki/authorities/local/root.crt` and `NODE_EXTRA_CA_CERTS`.
- **A `NEXT_LOCALE=en` cookie redirects unprefixed Spanish paths** (307 to `/en/…`), so a
  same-bytes comparison with that cookie compares a redirect with a page.
- **`memory.peak` is since the container started**, not per run; read per-run figures from
  the sampled `docker stats`.

- **`next dev` cannot show whether a page is cached** (2026-11-27): it renders every request.
  Prove caching with `next build` (● vs ƒ) *and* `next start` (`x-nextjs-cache: MISS` then
  `HIT`): all 18 pages built as ● and still failed at runtime until the fixes below.
- **A build-time prerender names a dynamic read; runtime only says `DYNAMIC_SERVER_USAGE`**:
  temporarily return `[{ locale: 'en' }]` from one page's `generateStaticParams` and build; the
  log then has "Static generation failed due to dynamic usage on /en/about, reason: headers"
  with a stack (here next-intl's `get requestLocale`).
- **A root `app/not-found.tsx` is rendered into every page** and any next-intl call there
  without a locale reads headers. Keep the unmatched 404 in `app/global-not-found.tsx`.
- **A `not-found.tsx` gets no params**: no `generateMetadata` with next-intl there, or a
  cached page's `notFound()` answers 500 ("Page changed from static to dynamic at runtime").
- **Next 15.5 matches the pre-rewrite path after a middleware rewrite** (`app-page.js` reads
  `req.url`; only config rewrites are re-applied in `prepare()`), so a page reached by
  next-intl's rewrite is never served from the cache. Hence the `next.config.ts` rewrite.
- **Shared reads now sit in the dev server's data cache for 60 s**: a spec that writes a
  setting, term, advisory, release or rate and reads the storefront must reload inside
  `toPass` for up to 90 s and raise its test timeout (see `business-terms`, `feature-flags`,
  `advisories`, `worker-app-distribution`). A warm-up `curl` of a page counts as a visit.
- **A failed server render never reaches `app/global-error.tsx`**: Next serves the
  pages-router `/500` (then its own `_error`). Hence `src/pages/500.tsx`. Its `pages/`
  directory makes `usePathname`/`useSearchParams` from `next/navigation` nullable in Next's
  types; `next build` (not `tsc`) is what fails on it.
- **Reordering keyed sections animates their buttons** (`transition-colors`): the 500 page keys
  sections by position and language, so a reorder after the path is read does not fade.
- **A function exported from a `'use client'` module is a client reference on the server**:
  `bannerAdvisories` lives in `lib/banner-advisories.ts` for that reason.

- **`page.route` misses what a service worker fetches** (2026-11-27): the storefront registers
  `public/sw.js`, so in a context that already loaded a page, blocking `_next/static/chunks`
  did not stop hydration. Create such contexts with `serviceWorkers: 'block'`
  (`e2e/storefront-shared-layout.spec.ts`).
- **The suite's default cookies are `domain: 'localhost'`** (`playwright.config.ts`
  storageState): `addCookies` with `url:` makes a second, host-only cookie of the same name that
  the browser lists after it, so `ota_currency=USD` lost to the default EUR. Override with
  `domain: 'localhost', path: '/'`.
- **`prePaint` is inlined from its source** (`prePaint.toString()`): keep it free of outer
  references and of syntax a bundler rewrites into helpers (spread, destructuring, `for…of`,
  `?.`, `??`); vitest's esbuild prints double quotes, so a test on its source must accept both.
- **A traveler's saved display currency outranks the cookie** (C4a): `traveler@example.test`
  holds EUR, so a currency spec on that account sees EUR whatever the cookie says.
- **Two cache-wait specs failed on the 3-day-old dev server, before and after Batch 1**
  (`storefront-packages.spec.ts:261` departures, `storefront-display.spec.ts:156` photo): the
  departures one failed with the Batch 1 changes stashed too, so it is the stack, not the
  change; see Verified for the fresh-stack run.
- **`caches.open` creates the cache it opens** (2026-11-27): `readOfflineKit` used it, so a trip
  page whose kit card mounted just after sign-out (a click as the page hydrates; likelier now
  the layout hydrates more) brought back the `ota-kit-v1` sign-out deleted. Read with
  `caches.match(key, { cacheName })`. `readOfflineKits` still checks `caches.has` then opens (a
  narrow race; it runs only offline and on the offline page), and `public/sw.js`
  `refreshKitPage` opens the kit on every controlled HTML navigation, so an empty `ota-kit-v1`
  can reappear after sign-out on the next full page load (no traveler data in it).
- **Playwright leaves the dev servers of a single-spec run** and the next run reuses them hung
  (dev-traps, 2026-11-12) — it cost two runs again this session (a non-empty Recv-Q on :3000 in
  `ss -ltnp` is the sign). Between runs, kill the `ss -ltnp` listeners on 3000–3003 and the
  `next dev` / `swc-node/register` / `turbo run dev` parents from `ps`, by PID.
- **A stub upstream that fails to start looks like a passing test** (2026-11-23): a Caddy stub
  with `respond */x "body" 502` exits ("wrong argument count"; use `@own path */x` + `respond
  @own …`), and Caddy then answers its own 502, which an error-page check reads as success.
  After starting or restarting stubs, `docker ps --filter name=rig-` before probing.
- **Caddy 2.11 reports a timed-out dial as 502, not 504** (2026-11-22): with `storefront`
  pinned to an unroutable address, the dial gave up after 3 s and the client got 502. A 504
  needs a response timeout, which this config does not set.
- **A single-file bind mount keeps the old inode**: after editing `deploy/caddy/Caddyfile`,
  recreate the Caddy container (`up -d --force-recreate caddy`, or `docker rm -f` on a rig),
  then `grep` the file inside it; a reload reads the old file.
- **Testing Caddy's error routes**: pin an upstream with `--add-host <name>:10.255.255.1` for a
  dial timeout, run a container under the upstream's alias with `sleep` for "up but not
  listening"; the trial gate's 401 comes before any error route.
- **A wedged e2e run never times out** (2026-11-22): with the dev servers out of memory,
  Playwright sat on one test for 17 h. Check the log's modification time against the clock
  (`ls -l --time-style=+%H:%M`); if it stalled, Ctrl-C Playwright, kill 3000–3003 by PID and
  rerun the failed specs and the projects that did not run on a fresh stack.
- **The API's limiter 429s never reach its request log**: read `X-RateLimit-Remaining`.
- **One load machine is one visitor** through Caddy: raise `RATE_LIMIT_MAX` for capacity runs,
  or aim at `storefront:3000` inside the network with `--visitors`.
- **A background `docker build` skews a load run**: check `uptime` first.
- **`headers()` from `next/headers` stays outside `try`** in the storefront fetchers.
- **Caddy's error route drops the site's headers**: each `handle_errors` imports `headers` and
  sets the site's `X-Frame-Options` again; check a new error route's headers on an error, not
  a normal request.
- **Playwright's `request` context ignores `--host-resolver-rules`**; `*.localhost` resolves to
  127.0.0.1 in Chromium, so a rig on a host port needs no mapping.
- **A kill script that matches `ps` arguments kills the shell that names them** (2026-11-28):
  a port-cleanup script matching `next dev|turbo run dev` in `ps` args killed its own caller
  (exit 144) because that Bash call also ran a `grep` for the same words. Run the cleanup in a
  call of its own, or match on `ss -ltnpH` PIDs only.
- **`pgrep -f` / `pkill -f` match your own shell**: take the PID from `ps` or `ss -ltnp`.
  `kill -INT <turbo pid>` stopped the dev stack in about 1 s this session.
- Still true from 2026-11-21: Playwright's `screenshot()` hydration warning; `jsonb` key
  order; the Thresholds tab's 380 px Spanish button at 390; long e2e runs wedge the dev
  servers (rerun failures on a fresh stack); `fakeOperatingSettings(overrides, tenant)`;
  read business terms through `tenantInForce()`/`getTerms()`; a live test's departure date
  must be its own; Docker here uses the legacy builder.

## Next

1. The owner picks the next item (readiness §4, §5; D24 on a trial server waits for the
   server). Candidates: the two small flagged fixes (`ota_currency` is not listed on the
   Cookies page; the Thresholds tab's Spanish button overflows at 390); PDFs on S3 (B12); a
   shared rate-limit store for more than one API instance; MINTUR's own definitions (infants,
   arrivals, nationality per seat) once counsel or the agency answers.
2. Push `vereda` when the owner can (no GitHub credentials here); check
   `git log --oneline origin/vereda..vereda`.
3. Proposed AGENTS.md §C lines for the owner (not added; agents never edit AGENTS.md): the
   ones from earlier sessions below stay proposed, plus:
   - `<2026-11-27: the storefront's 18 public pages are cached 60 s (docs/cacheable-pages-plan.md
     P8a): each calls pageLocale(params), exports revalidate = 60 and a generateStaticParams
     returning []; a cached page reads the API only through sharedRead (no visitor headers,
     throws on failure) and never calls cookies(), headers(), apiFetch or getServerSession. The
     unmatched 404 is app/global-not-found.tsx (experimental.globalNotFound), never a root
     not-found.tsx; the default locale's unprefixed paths are rewritten in next.config.ts, not by
     the middleware. Prove caching with next build + next start, never next dev. A failed
     server render shows src/pages/500.tsx (static, es/en/fr), never app/global-error.tsx.
     The storefront's pnpm build runs scripts/check-cached-pages.ts, which fails unless the
     prerender manifest lists exactly its CACHED_ROUTES and each answers HIT from next start;
     a new cached page is added there.>`
   - Replace the 2026-09-23 line's "Bed-nights are still per booking (accommodation
     service-item nights): Reservation.partySize exists since M2, but calculateRegulatory does
     not read it yet." with "The MINTUR summary counts only REPORTABLE_STATUSES (CONFIRMED,
     IN_PROGRESS, COMPLETED; docs/regulatory-scope-plan.md, 2026-11-29): bookings, travelers
     (the sum of partySize), per-seat nationalities, categories and circuits are the trips
     whose startDate falls in the range; bed-nights are the accommodation nights spent in it
     × partySize (at least 1). calculateRegulatory decides; the service's where only narrows."
   - Replace the 2026-11-08 line's "and the root `not-found.tsx`" with
     "`app/global-not-found.tsx`".
   Earlier proposals:
   - `<2026-11-20: PII Tier 3 (docs/schema-pii-tier3.md) has no migration: off-boarding is the
     worker user's deactivatedAt (POST/DELETE /suppliers/:id/offboard, refused by
     offboardRefusals) and erasure its anonymizedAt, set only by SupplierRetentionService 30
     days later in the daily retention scan, which also deletes supplier applications and
     import batches past their ages (packages/domain/src/retention/tier3.ts). Every desk write
     on a supplier calls SupplierOffboardingService.assertWritable first; a new audit action
     carrying a supplier's personal data must be added to SUPPLIER_AUDIT_PERSONAL_KEYS.>`
   - `<2026-11-21: business terms (docs/schema-m9-business-terms.md) ride on the operating
     settings document's terms (no migration): pricing, policies, proposals, customBuilder,
     concierge, workerPayouts, payments.cardFeePercent and emergencyContacts are read through
     OperatingSettingsService.tenantInForce() in the API and getTerms() in the storefront, never
     from TENANT_CONFIG or the file; GET /tenant/config serves them without workerPayouts. A
     changed section must pass the manifest schema (422 TERMS_INVALID) and may not remove a
     policy a package or the proposal defaults name (422 POLICY_IN_USE).>`
   - `<2026-11-21: the worker app shows W-Login's credential step (WelcomeScreen) once after a
     code is accepted, from GET /worker/credentials; a resumed session goes straight to
     W-Home. e2e signInOnApp passes it with "Continuar".>`
   - `<2026-11-21: the business-term schemas live in packages/config/src/terms.ts, exported as
     @ota/config/terms (no node: imports, so client components may use it); the desk's forms
     check each section with termSectionIssues, the API with parseBusinessTermsOverlay. A new
     rule on a term section needs a kind (refine params) and its words in
     backoffice.settings.terms.errors.>`
   - `<2026-11-22: the storefront's and desk's server-side API calls pass the visitor's
     X-Forwarded-For (forwardedForHeaders, @ota/auth/client-ip) so the API's and Better Auth's
     per-address limits count each visitor; a new uncached server call goes through apiFetch
     or visitorHeaders(), a cached one (next.revalidate) never carries it (Next keys its data
     cache on headers). Caddy refuses the storefront's excess with 503 past 40 requests in
     flight (unhealthy_request_count, docs/production-memory-check.md) and shows
     deploy/caddy/errors/busy.html, and answers its own 502 (a web app unreachable) with
     deploy/caddy/errors/unavailable.html through the (unavailable) snippet on the main site,
     the desk and app.'s storefront routes (routes sent straight to the API keep the empty
     502; a new app. page route joins @download in its handle_errors): static brand-neutral pages in es/en/fr that load
     nothing from the site; deploy/ stays tenant-free, so a fork's words go in those files only
     if they suit every fork.>`
   - `<2026-11-27: the storefront's shared layout (SiteDocument) reads nothing of the visitor's
     (docs/cacheable-pages-plan.md): no cookies(), no session, no per-visitor currency. The
     inline prePaintScript (@ota/domain device/pre-paint.ts) marks <html> before the first
     paint (data-text-size/motion/bandwidth/contrast, data-consent="needed", data-signed-in
     from the ota_signed_in hint, data-money="pending", a style hiding dismissed advisories);
     the providers read the rest in the browser. A price in the display currency carries
     data-price; a new device cookie the layout needs goes through prePaint and its tests.>`

## Decisions (append-only)

- 2026-11-20 — Tier 3 without a migration: off-boarding and erasure ride on the worker
  account's `deactivatedAt`/`anonymizedAt`, which the guard and worker codes already honour.
- 2026-11-20 — the audit-action test checks actions, not keys: extracting metadata keys from
  the source picked up values (`input`, `null`, constants).
- 2026-11-20 — the e2e's erased supplier is a fixture rather than a forced scan.
- 2026-11-21 — no workflow change for the `denied` push (no retry): the cause is on GHCR's
  side and unproven; a retry would hide it. The owner re-runs the failed jobs.
- 2026-11-21 — the three picks in the order schedule notes, W-Login's step, business terms
  (smallest to largest; the last needed a doc first, approved B1a–B6a).
- 2026-11-21 — business-term section schemas and the merge in `@ota/config`, not the domain
  (which cannot import them); `terms` in `@ota/schemas` is loose and the API checks it exactly.
- 2026-11-21 — a `POLICY_IN_USE` guard the doc did not list, so a desk edit cannot strand a
  package's deposit or cancellation policy.
- 2026-11-21 — business-term forms validate with the manifest's schemas in the browser
  (`@ota/config/terms`) rather than desk-side rules; policy keys added/removed, not renamed;
  builder options only from catalog keys; summaries in a fixed field order.
- 2026-11-21 — the Thresholds tab's overflowing Spanish button left as is (outside the item),
  flagged here.
- 2026-11-22 — the memory check on a throwaway `ota-memcheck` project with the dev data rather
  than the kept `ota-rehearsal`/`ota-b11` volumes, and without Caddy at first so no host port
  was needed; Caddy joined (gate opened by a shell variable, `deploy/.env` untouched) only to
  prove L2a.
- 2026-11-22 — L1a/L2a as recommended (owner); see `docs/decision-log.md`.
- 2026-11-22 — the busy page as one static trilingual page, brand-neutral, 503 only, no
  auto-refresh; see `docs/decision-log.md`. Proven on a stub storefront rather than the full
  production stack: the shedding itself was proven on the real stack (L2a); what changed is
  only Caddy's answer.
- 2026-11-22 — the owner's next pick, the unavailable page: a second static page rather than
  the busy page's words; styles copied (an error page cannot load a stylesheet from the site
  that is down); 502 only, main site only; no `lb_try_duration` (it would hold shed requests
  too). See `docs/decision-log.md`.
- 2026-11-23 — the owner's pick, the unavailable page on desk and `app.`: one snippet for the
  three hosts (main site's block moved into it and re-proven); API-bound routes keep the empty
  502 (only programs read them; the worker app reads only the status; a worker's data costs
  money); `app.` matches the storefront's routes positively so the APK link gets the page. See
  `docs/decision-log.md`.
- 2026-11-27 — the owner's pick: cacheable public pages, a plan first (P1a–P8a approved), and
  Batch 1 this session. Split so Batch 1 changes no freshness: per-visitor reads to the browser
  now, the shared reads cached with the pages in Batch 2 (the flags spec expects "at once").
- 2026-11-27 — `prePaint` lives in the domain beside the rules it mirrors and is inlined from its
  own source, so there is one copy and tests prove it agrees; the header renders both links
  and CSS picks, so React never re-renders the label from a mismatch.
- 2026-11-27 — the session hint is written only after Better Auth's session read answers, and
  lives 7 days like the session cookie's Cookies-page row; it decides nothing.
- 2026-11-27 — the Booking form needed no price gate (its amounts are payable EUR); the custom
  builder and event-request form roots are gated whole, since their prices are computed inline.
- 2026-11-27 — the departures spec's failure was checked against the pre-Batch-1 code (stash,
  dev hot reload, rerun: it failed too), rather than assumed unrelated.

- 2026-11-27 — the full e2e's offline-kit failure was reproduced (1 in 5) and traced before
  fixing: a read that creates the cache, not a flaky spec. Fixed the reader only; the worker's
  `refreshKitPage` and `readOfflineKits`' has-then-open are recorded, not changed (an empty
  cache, and the worker change would need a `SHELL_CACHE` bump).
- 2026-11-27 — Batch 2 built the same day as Batch 1, as the session brief named it next.
  Proved on `next build` + `next start` rather than `next dev`, which found the three routing
  changes (global not-found, the locale not-found's metadata, the default-locale rewrite).
- 2026-11-27 — the layout's reads fall back while the pages' reads throw (P7a's intent with the
  layout's limits); Next's plain 500 for a page with no kept copy is flagged, not designed.
- 2026-11-27 — the late-run `responsive` timeouts and the offline sign-out stall were rerun on a
  fresh stack / alone and passed, so they were recorded rather than "fixed".
- 2026-11-27 — the owner chose the branded 500. Built as `pages/500.tsx` because Next never uses
  `global-error.tsx` for a failed server render (proved on `next start` before and after);
  reused the reviewed `errors.server` strings rather than new copy.
- 2026-11-28 — Batch 3 ran this session as the brief named it next. The build check checks a
  real request, not only the build's listing (the listing missed the regression the plan
  names); details in `docs/decision-log.md`. The rig used its own throwaway settings via
  `--project-directory`, so the owner's `deploy/*.env` stayed unread.
- 2026-11-28 — the owner's pick: bed-nights per traveler, from `Reservation.partySize` rather
  than counting `ReservationTraveler` rows (a desk booking may have none yet); floored at 1.
  Which bookings count and per-traveler nationalities flagged, not changed (outside the pick).
- 2026-11-28 — the e2e fixture is created in 2001 and read with `?year=2001`, so the figure is
  exact whatever the dev data holds, rather than a before/after delta.
- 2026-11-29 — the owner's pick: the MINTUR booking scope, planned first
  (`docs/regulatory-scope-plan.md`), S1a–S4a approved as recommended. The domain decides
  everything and the API's `where` only narrows, so the fake-Prisma API test proves the rules
  and a test records the narrowing query. A party list longer than the party is cut at
  `partySize`, so the nationality counts always add up to Travelers (not in the plan; it
  only matters for inconsistent data).
- 2026-11-29 — the XLSX Nationalities sheet's count column relabelled "Travelers" (it would
  have been wrong otherwise); the plan had said the labels stay.
