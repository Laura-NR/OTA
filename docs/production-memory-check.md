# Production memory check: results and decisions for review

- **Date:** 2026-11-22
- **Status:** Measured. L1(a) and L2(a) approved by the owner on 2026-11-22 and built (§6).
  Measured again with the public pages cached on 2026-11-28 (§7).
- **Reader:** the owner.
- **Source:** readiness §4 "Known issue" (the storefront *dev* server grows to about 8 GB;
  production `next start` was never measured), deployment plan D5 (memory budget) and D24
  (load test).
- **Migration:** none. **New dependency:** none (the load driver is `tools/load-check.mjs`,
  plain Node).

## 1. How it was measured

- Images built from `vereda` at `d92635a` (`ota/{api,storefront,desk}:local`), run as the
  production stack (`deploy/compose.prod.yml` with its memory limits: storefront and desk
  768 MiB, API 1.5 GiB) in a throwaway project `ota-memcheck`, with the dev demo data
  (1 published package, 2 events, 14 destinations, 5 bookings).
- The load came from a container on the stack's network straight to the storefront (no Caddy,
  no trial gate): a weighted mix of public pages in es/en/fr (home, packages with filters, a
  package, compare, destinations, events, travel info, about, support, custom, the browser's
  `/api/ota/catalog/packages`). The rate is open-loop: requests start on time whether or not
  earlier ones have finished.
- Memory from `docker stats` every ~8 s and the containers' `memory.peak`.
- The dev machine has 8 cores; the planned server has 4 vCPU (D5), so the server's ceiling may
  be lower. The trial-server run (D24) remains the real test.

## 2. Results

| Run | Result | Storefront memory | Storefront CPU |
|---|---|---|---|
| Idle | — | 153 MiB (desk 157, API 186) | 0 % |
| 6 pages/s, 10 min | 3,600 pages, none failed, p95 0.14 s, no restart | 249 → 264 MiB, peak 278 | ~76 % |
| 10 pages/s, 2 min | none failed, p50 0.09 s but p95 5.3 s (queueing) | peak 434 MiB | ~118 % |
| 20 pages/s, 2 min | **72 % failed**, 4 crashes | 607 MiB, then crash | ~220 % |
| 30 pages/s, 3 min | **73 % failed**, 6 crashes | 610 MiB, then crash | ~220 % |

- **The storefront tops out between 10 and 20 pages a second per process**, about 100 ms of
  rendering per page. Every page renders per request (the root layout reads the session and
  the display cookie), so nothing is served from a page cache.
- **Above that, it crashes, it does not just slow down.** Requests pile up (200 in flight),
  the JavaScript heap reaches its ceiling (~380 MB, which Node sizes from the 768 MiB limit)
  and Node exits ("JavaScript heap out of memory"); Docker restarts it in about a second, and
  it crashes again ~30 s later while the burst lasts. Every visitor gets errors meanwhile.
- **No `next dev`-style growth in production.** The 10-minute soak crept 15 MiB (249 → 264);
  a longer soak would be needed to rule out a slow leak.
- **The API is not the bottleneck:** 8–16 % CPU in every page run; under 230 MiB, or 270 MiB
  with Chromium still open after the PDF runs.
- **PDFs are fine:** the Reports PDF rendered 8 at a time (5 rounds) peaked at 488 MiB, 16 at
  a time at 692 MiB (limit 1.5 GiB), every render 200, p95 under 0.7 s.
- **The desk** stayed at 102–170 MiB (not loaded; staff traffic is small).

## 3. A second finding: the storefront shares one rate-limit bucket

- The API limits each address to 600 requests a minute (`RATE_LIMIT_MAX`). The storefront's
  server-side calls (session, catalog, settings…) reach the API from the storefront
  container's own address, with no `X-Forwarded-For`, so **every visitor's page shares one
  bucket**. A page makes about 4 API calls.
- Measured at 5 pages a second: the bucket ran out ~25 s into each minute and the API answered
  the storefront 429 for the rest of it. The storefront catches the errors, so pages still
  answer 200 but with data missing: the cached package list survived, the uncached session
  read did not, so **a signed-in traveler is shown signed out** and account pages send them to
  sign-in. That is about 150 page views a minute for the whole site.
- The browser's own `/api/ota/*` calls are not affected: Next's rewrite passes the
  `X-Forwarded-For` that Caddy sets, and the API keyed two test addresses separately.
- **Better Auth has a limit of its own** on the same address: 100 session reads per 10 s
  (measured: 150 at once from the storefront's address, 50 refused; spread over 50 forwarded
  addresses, none). So raising `RATE_LIMIT_MAX` alone would still sign visitors out above
  ~10 pages a second; keying on the visitor fixes both.
- The desk has the same pattern with its own bucket; staff traffic is far below it.

## 4. Decisions (options and recommendation)

**L1. The storefront's shared rate-limit bucket** (changes what the rate limiter keys on, so
it needs your yes).
- **(a) Recommended.** The storefront and desk pass the visitor's address
  (`X-Forwarded-For`, which Caddy sets and overwrites if a client sends one) on their uncached
  server-side calls, so the API limits each visitor as it already does on the browser path.
  Cached calls (the package and event lists, 60 s) stay unforwarded, so the shared cache is
  not split per visitor. A unit test on the forwarding and a rehearsal check that Caddy
  overwrites a client's header come with it.
- (b) Exempt the storefront's and desk's own addresses from the normal limit (the sign-in
  limit stays). Smallest change, but a page scraper is then never limited at the API.
- (c) Raise `RATE_LIMIT_MAX` (e.g. 6,000). One setting, but every visitor's browser-path limit
  rises tenfold too.

**L2. The crash above the ceiling.**
- **(a) Recommended.** Shed load at Caddy: cap the requests in flight to the storefront (a
  value near what one process clears, ~40) so Caddy answers the excess at once with an error
  page instead of piling it into Node. The site stays up for the visitors within capacity
  during a burst or a crawler. Caddy config only; measured again here before it ships.
- (b) (a) plus a second storefront process behind Caddy: roughly twice the pages per second on
  4 vCPU for ~250–450 MiB more memory.
- (c) Raise the storefront's memory limit and heap. Delays the crash, does not prevent it.
- Later, separately: make the public pages cacheable (read the session and the display cookie
  in the browser, not in the root layout). The largest gain, but a larger change to every
  storefront page.

## 5. What changes elsewhere

- Deployment plan D5: measured figures replace the estimates (storefront 0.15–0.45 GiB in
  use below its ceiling, desk under 0.2 GiB; API 0.2–0.3 GiB, up to 0.7 GiB with 16 PDFs at once).
- D24 on the trial server reuses `tools/load-check.mjs` (no k6 or `autocannon` needed), at the
  approved rate, through Caddy with the trial login (`--header 'Authorization: Basic …'`).
  From one machine every request is one visitor to the API: above ~2 pages a second its own
  limit (600/min) and Better Auth's (100 session reads per 10 s) refuse the storefront's calls
  for that visitor and pages lose their data while still answering 200. Raise `RATE_LIMIT_MAX`
  for the test only and read the result as the storefront's capacity, not the limits'.
- Observed, not acted on: the storefront and desk images grew from 1.42 GB to 2 GB since
  2026-11-09 (`node_modules` is 1.2 GB in each).

## 6. Built and verified (2026-11-22)

**L1(a).** `forwardedForHeaders` (`@ota/auth/client-ip`) passes the incoming
`X-Forwarded-For` on the storefront's uncached server-side calls (`apiFetch`, the session
read, the settings, currencies, advisories and worker-app reads) and on the desk's `apiFetch`
and session read. The 60-second cached package, event and catalog reads stay unforwarded.
- Rerun of §3's measurement (5 pages a second, 150 s, the API at its production limit, spread
  over 50 visitor addresses as Caddy would set them): no 429; the storefront's own bucket
  stayed at 565–599 of 600 all along (before: empty ~25 s into each minute); p95 0.12 s.
- Through Caddy, three requests claiming three different `X-Forwarded-For` values landed in
  one counter (599 → 597): Caddy replaces a client's value, so a visitor cannot pick their key.
- Tests: `packages/auth/test/client-ip.test.ts` (the header passed unchanged, nothing without
  one) and `apps/api/test/rate-limit.test.ts` (behind `trust proxy` 1, each forwarded
  visitor keyed apart; calls without one share a counter).
- The storefront's route table is unchanged (73 routes; the web manifest stays static).

**L2(a).** `unhealthy_request_count 40` on the storefront's `reverse_proxy` in
`deploy/caddy/Caddyfile` (the main site; the `app.` host's download page is left as is).
Through Caddy, on an idle machine, the API's limit raised so one loader is not limited as one
visitor:

| Rate | Served | Refused by Caddy (503) | p95 | Storefront restarts |
|---|---|---|---|---|
| 6 and 8 pages/s, 90 s | all | 0 | 0.11 s | 0 |
| 15 pages/s, 90 s | all | 0 | 1.6 s | 0 |
| 30 pages/s, 90 s | 1,456 (~16/s) | 1,244 | 3.1 s | 0 (before: 2 crashes, 371 dropped connections, p50 23 s) |

The storefront peaked at 473 MiB.

**The busy page (2026-11-22, later; the owner's pick).** A shed request used to get an empty
503 without the site's security headers. Caddy now answers it with `deploy/caddy/errors/
busy.html` (`handle_errors 503` on the main site): "too many visitors, try again in a few
seconds" in es/en/fr, a "Try again" link that reloads the same address, the 503 status kept,
`Retry-After: 10`, `Cache-Control: no-store` and the `headers` snippet. The page loads nothing
from the site and uses only the core neutral tokens. Checked with the real Caddyfile in
`caddy:2.11.9-alpine` in front of a stub storefront that answers in 3 s: 120 requests at once,
40 served and 80 refused with the page (before: 80 with 0 bytes); the stub's own 503 passed
through unchanged; with the trial gate, a stranger still gets the 401 challenge. In Chromium
at 390, 1024 and 1280: no horizontal scroll, 44 px buttons, no axe violation (WCAG 2.2 AA);
"Try again" loaded the page once the burst ended. `deploy/smoke.sh` checks the page is
mounted.

**The unavailable page (2026-11-22, later; the owner's next pick).** When Caddy could not
reach the storefront at all it answered an empty 502, again without the site's security
headers and with `Server: Caddy` (reproduced: stub stopped, 0 bytes). It now serves
`deploy/caddy/errors/unavailable.html` (`handle_errors 502` on the main site): "back in a
moment, try again" in es/en/fr, the busy page's design, the 502 kept, `Retry-After: 10`,
`no-store` and the headers snippet. Checked on the same rig: the page with the stub stopped,
with a container up but not listening yet, and with `storefront` pinned to an unroutable
address (Caddy gave up the dial after 3 s with a 502, not a 504); the stub's own 502 and 504
passed through; the busy burst still split 40 served / 80 shed with the busy page; with the
trial gate a stranger still gets the 401 first. In Chromium at 390, 1024 and 1280: no
horizontal scroll, 16 px gutter, 44 px buttons, no axe violation; "Try again" loaded the real
page once the stub was back. `deploy/smoke.sh` checks this page is mounted too.

**The same page on the desk and `app.` hosts (2026-11-23, the owner's pick).** The page's
route moved into a Caddyfile snippet (`unavailable`, the site's `X-Frame-Options` as its
argument) used by all three hosts. The desk shows it on every path but `/socket.io/*`; the
`app.` host only on the storefront's routes (the download page, its assets and the APK link);
routes Caddy sends straight to the API keep the empty 502, since only programs read them.
Checked on a throwaway rig (`ota-unavail502`, removed) with the real Caddyfile and stub
upstreams: with the desk and storefront down, every desk page, the main site and the
download routes got the page with their site's headers (`SAMEORIGIN` on the desk,
`X-Robots-Tag` on `app.`) while `/socket.io` and the phone's routes still reached the API;
with the API down, those API routes gave the empty 502; each upstream's own 502 passed
through on all three hosts; a desk container up but not listening and a `desk` pinned to an
unroutable address (after 3 s) gave the page; with the trial gate the desk's 401 came first.
`caddy fmt --diff` no changes, `caddy validate` valid. Chromium at 390, 1024 and 1280 on both
hosts: no horizontal scroll, 16 px gutter at 390, 44 px buttons, no axe violation; "Try again"
loaded the desk and the download page once their stub was back.


## 7. With the public pages cached (2026-11-28)

`docs/cacheable-pages-plan.md` Batch 3 (§3.5): the same measurement after the 18 public pages
became cacheable (Batches 1–2).

**How.** Images built from `vereda` at `8827495` (`ota/{api,storefront,desk}:cachecheck`), run
as the production stack with its memory limits in a throwaway project `ota-cachecheck`, started
from a scratchpad project directory with its own throwaway settings (so `deploy/.env` and
`deploy/api.env` were never read or used), `SITE_GATE=open`, the API's limit raised
(`RATE_LIMIT_MAX=100000`), the dev demo data restored from a `pg_dump` (1 published package,
2 events, 14 destinations, 5 bookings, as on 2026-11-22). The page mix and the load driver are
unchanged (`tools/load-check.mjs`). Torn down with its volumes afterwards.

**The cache.** Through Caddy, every public page (es unprefixed, en, fr; a package, an event, a
destination, Compare) answered `x-nextjs-cache: MISS`, then `HIT` with `s-maxage=60`; a
`?q=` address of Packages was a `HIT` of the same page. A traveler signed in by a magic link
(Mailpit) and carrying `ota_signed_in`, `ota_currency=USD` and `ota_display` got byte-identical
pages to an anonymous visitor on 9 pages (Packages, a package page in en and unprefixed es,
an event, About, Home in en and es, Cookies), none carrying the email; `/en/account` still
rendered per request for them.

**Straight to the storefront** (in the stack's network, 50 visitor addresses):

| Run | Result | p50 / p95 | Storefront memory (sampled max) | Storefront CPU |
|---|---|---|---|---|
| 6 pages/s, 10 min | 3,600, none failed, no restart | 51 / 109 ms | 221 → 250–300 MiB, no climb | ~66 % |
| 10 pages/s, 2 min | none failed | 48 / 95 ms | 312 MiB | ~75 % |
| 20 pages/s, 2 min | none failed (was 72 % failed, 4 crashes) | 32 / 92 ms | 313 MiB | ~132 % |
| **30 pages/s, 3 min** | **5,400, none failed, no restart** (was 73 % failed, 6 crashes) | 26 / 90 ms | 332 MiB | ~148 % |
| 60 pages/s, 2 min | 7,200, none failed | 27 / 242 ms | 360 MiB | ~186 % |
| 100 pages/s, 2 min | none failed, but queued: 1,055 held back by the driver's 200 in flight | 1.4 / 3.9 s | 502 MiB | ~350 % |

**Through Caddy** (its 40-in-flight limit, L2a):

| Run | Served | Refused (503, busy page) | p95 | Restarts |
|---|---|---|---|---|
| **30 pages/s, 3 min** | **all 5,400** (was ~16/s served, 1,244 refused in 90 s) | 0 | 99 ms | 0 |
| 60 pages/s, 90 s | 5,345 | 55 (1 %) | 0.48 s | 0 |

- **The plan's target is met:** 30 pages a second for 3 minutes on the public pages, no failure
  and no restart, through Caddy and straight to the storefront.
- **One storefront process now clears about 60 pages a second** on this 8-core machine (it was
  ~16): above that it queues rather than crashing (100 a second: no error, p95 3.9 s). The
  4 vCPU server will clear fewer; D24 on it stays the real test.
- **Memory:** the storefront peaked at 588 MiB (`memory.peak`, during the 100-a-second run) under
  its 768 MiB limit and sat at 420 MiB idle afterwards (Node keeps the heap it grew); in the
  runs up to 60 a second it stayed under 360 MiB. API 0.19–0.21 GiB throughout (peak 233 MB),
  desk ~0.15 GiB, Caddy under 30 MiB.
- **What still renders per request** in the mix: `/custom` (it sends an anonymous visitor to
  sign-in, the 307s above) and the browser's `/api/ota/catalog/packages`; the account, Booking
  form and checkout pages were not in the mix.
- **Decisions:** none needed. Caddy's 40-in-flight limit stays (plan §3.5); it now trims only
  bursts above ~60 a second. A second storefront process (L2b) is not needed for these figures.
