# Handoff — vereda — updated 2026-11-22 22:30

## Goal

The owner's picks of 2026-11-22: measure production memory and fix what it found (L1a, L2a in
`docs/production-memory-check.md`), a page for Caddy's shed 503 (the busy page), then a page
for Caddy's own 502 when it cannot reach the storefront (the unavailable page).

## State

- **Built, committed, not pushed** (`51f6957` … `d196bbd`, docs after): no migration, no
  third-party dependency (the web apps gained the workspace package `@ota/auth`).
  - `tools/load-check.mjs`: plain-Node open-loop page load (`pages`, `--visitors N`) and
    concurrent Reports PDFs (`pdf`); prints JSON.
  - L1a: `forwardedForHeaders` (`@ota/auth/client-ip`) on the storefront's and desk's uncached
    server-side API calls. L2a: `unhealthy_request_count 40` on the main site's storefront proxy.
  - Busy page (`b7fd1f2`): `deploy/caddy/errors/busy.html`, `handle_errors 503`.
  - Unavailable page (`d196bbd`): `deploy/caddy/errors/unavailable.html` ("back in a moment",
    es/en/fr, the busy page's design and headers), `handle_errors 502` on the main site;
    `deploy/smoke.sh` checks both pages are mounted. The errors directory was already mounted.
- Docs: memory-check doc §6, runbook "Rate limiting" (Storefront unreachable), readiness §4,
  known limitations, decision log, ADR 0006 amendment "the unavailable page", design plan
  Phase 3 row.

## Verified

- `pnpm audit --prod` (2026-11-22, this session): the 4 deferred advisories (deepmerge-ts,
  uuid, glob, minimatch); nothing new.
- Unavailable page, real Caddyfile in `caddy:2.11.9-alpine` before a Node stub storefront on a
  throwaway network `ota-restartcheck` (removed), Caddy on 127.0.0.1:18443. Before the change,
  stub stopped: 502, 0 bytes, `server: Caddy`, no HSTS/nosniff. After: stub stopped → 502 with
  the page (body = the file), HSTS, nosniff, `Retry-After: 10`, `no-store`, no `Server`; a
  container up with no listener → 502 + page; `storefront` pinned to 10.255.255.1
  (`--add-host`) → 502 + page after 3.0 s (not 504); stub's own 502/504 passed through; 120 at
  once to the 3 s route → 40 × 200, 80 × 503 with the busy page; trial gate, stub stopped: no
  credentials → 401 + challenge, with them → 502 + page (and `X-Robots-Tag`). `caddy fmt
  --diff` no changes, `caddy validate` valid. Chromium at 390/1024/1280: no horizontal scroll,
  16 px gutter at 390, 44 px buttons, h1 28/40 px, axe WCAG 2.2 AA 0 violations; "Try again"
  loaded the stub's `/en/packages` (200) once it was started. Prettier then reflowed one
  English line (whitespace only) before the commit. `bash -n deploy/smoke.sh` ok.
- Full verify, dev stack stopped: `pnpm lint`, `pnpm format:check`, `TURBO_FORCE=true pnpm
  typecheck` (34/34), `TURBO_FORCE=true pnpm test` (31/31; api 603 + 74 skipped, auth 36,
  domain 705), `TURBO_FORCE=true pnpm build` (19/19), all exit 0. Live: the 19
  `test/*.integration.test.ts` files, 74/74.
- `pnpm e2e` (seven projects, 212 tests): 188 passed, 3 skipped, 4 failed, then it hung at
  test 196 (`[ds07-768]` responsive "larger text") with nothing logged for 17 h; the desk and
  storefront dev servers were at 4.3 and 7.2 GB and the machine at 0 GB free. Stopped (Ctrl-C
  to Playwright, servers killed by PID); 16 did not run. The failures were storefront pages,
  as on 2026-11-22: `storefront-checkout.spec.ts:63`, `storefront-keep-building.spec.ts:75`,
  `storefront-packages.spec.ts:75`, `[ds07-375]` `responsive.spec.ts:133`. On a fresh stack
  with `.next` deleted: those three default specs 4/4, then `--project=ds07-375/768/1024/1440
  e2e/responsive.spec.ts` 23 passed, 1 skipped (the desk check below tablet width). So every
  test passed at least once this session; none of the change touches `apps/`.

## Assumptions & unknowns

- The memory figures are from the 8-core dev machine with a 1-package demo catalog; the 4 vCPU
  server may clear fewer pages (D24 on the trial server is the real test).
- 40 in flight was chosen, not tuned.
- Both error pages show all three languages, not the visitor's, and carry no agency name, logo
  or emergency numbers (tenant data). They cover only the main site: the desk, the `app.`
  host's download page and the analytics site still answer Caddy's empty 502 while their
  upstream restarts (flagged for the owner). No 504 route: this config never makes Caddy raise
  one (proven for a dial timeout; a response timeout is not set).

## Traps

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
- **`pgrep -f` / `pkill -f` match your own shell**: take the PID from `ps` or `ss -ltnp`.
  `kill -INT <turbo pid>` stopped the dev stack in about 1 s this session.
- Still true from 2026-11-21: Playwright's `screenshot()` hydration warning; `jsonb` key
  order; the Thresholds tab's 380 px Spanish button at 390; long e2e runs wedge the dev
  servers (rerun failures on a fresh stack); `fakeOperatingSettings(overrides, tenant)`;
  read business terms through `tenantInForce()`/`getTerms()`; a live test's departure date
  must be its own; Docker here uses the legacy builder.

## Next

1. The owner picks the next item (readiness §4). Candidates left: the same 502 page on the
   desk and `app.` hosts; the Thresholds tab's Spanish button at 390; cacheable public pages
   (plan doc first); a second storefront process (L2b, after D24).
2. D24 on the trial server once it exists (doc §5).
3. Push `vereda` when the owner asks (`git log --oneline origin/vereda..vereda`).
4. Proposed AGENTS.md §C lines for the owner (not added; agents never edit AGENTS.md):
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
     deploy/caddy/errors/busy.html, and answers its own 502 (storefront unreachable) with
     deploy/caddy/errors/unavailable.html: static brand-neutral pages in es/en/fr that load
     nothing from the site; deploy/ stays tenant-free, so a fork's words go in those files only
     if they suit every fork.>`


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
