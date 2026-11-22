# Handoff — vereda — updated 2026-11-22 18:00

## Goal

The owner's picks of 2026-11-22: measure production memory and fix what it found (L1a, L2a in
`docs/production-memory-check.md`), then a page for Caddy's shed 503 (the busy page).

## State

- **Built, committed, not pushed** (`51f6957` … `b7fd1f2`, docs after): no migration, no
  third-party dependency (the web apps gained the workspace package `@ota/auth`).
  - `tools/load-check.mjs`: plain-Node open-loop page load (`pages`, `--visitors N`) and
    concurrent Reports PDFs (`pdf`); prints JSON. Memory is read from `docker stats` and the
    containers' `memory.peak`, not by the tool.
  - L1a: `forwardedForHeaders` in `packages/auth/src/client-ip.ts`, exported as
    `@ota/auth/client-ip`; the storefront's `visitorHeaders()` and the desk's `apiFetch` and
    session read pass the visitor's `X-Forwarded-For`. Cached reads (`revalidate: 60`) untouched.
  - L2a: `unhealthy_request_count 40` on the main site's `reverse_proxy storefront:3000`.
  - Busy page (`b7fd1f2`): `deploy/caddy/errors/busy.html` (static, es/en/fr, core neutral
    tokens), served by `handle_errors 503` in the main site's block of `deploy/caddy/Caddyfile`
    with the `headers` snippet, `Retry-After: 10`, `no-store`; mounted as a directory in
    `deploy/compose.prod.yml`; `deploy/smoke.sh` checks it is in the container.
- Docs: memory-check doc (§6, the busy page), runbook "Rate limiting", readiness §4, known
  limitations, decision log, ADR 0006 amendment "the busy page", design plan Phase 3 row.

## Verified

- `pnpm audit --prod` (2026-11-22, both sessions): the 4 deferred advisories (uuid,
  deepmerge-ts, glob, minimatch); nothing new.
- Busy page, with the real Caddyfile in `caddy:2.11.9-alpine` before a stub storefront (3 s per
  answer) on a throwaway network (removed): 120 requests at once → 40 × 200, 80 × 503 with the
  page (before the change: 80 × 503, 0 bytes, no HSTS/nosniff, `Server: Caddy`). The stub's
  own 503 passed through unchanged. Trial gate: no credentials → 401 + `WWW-Authenticate`;
  with them, 40 served and 20 shed with the page. `caddy fmt --diff` clean, `caddy validate`
  valid. Chromium at 390/1024/1280: no horizontal scroll, 16 px gutter, 44 px buttons, h1
  28/40 px, axe WCAG 2.2 AA 0 violations; through Caddy during a burst the page showed with
  503 and "Try again" reloaded `/en/packages` to the real answer. `compose run --no-deps caddy
  test -s …/busy.html` passes (and a missing file fails); `bash -n deploy/smoke.sh` ok.
- The memory check's measurements and the L1a/L2a proofs: see that doc's §2, §3 and §6.
- Full verify after the busy page, dev stack stopped: `pnpm lint`, `pnpm format:check`,
  `TURBO_FORCE=true pnpm typecheck` (34/34), `TURBO_FORCE=true pnpm test` (31/31; api 603 + 74
  skipped, auth 36, domain 705), `TURBO_FORCE=true pnpm build` (19/19), all exit 0. Live: the
  19 `test/*.integration.test.ts` files, 74/74.
- `pnpm e2e` (seven projects, 1.8 h): 204 passed, 3 skipped, 5 failed, all storefront pages
  late in the run with the dev servers at 7.8 GB (desk) and 6.3 GB (storefront) and the
  machine at 0 GB free: `storefront-auth.spec.ts:8`, `storefront-keep-building.spec.ts:75`,
  `storefront-keyboard.spec.ts:89`, `storefront-packages.spec.ts:75` and `[ds07-375]`
  `responsive.spec.ts:133`. On a fresh stack with `.next` deleted: those four specs 17/17,
  `--project=ds07-375 e2e/responsive.spec.ts` 5/5 (desk one skipped at that width).

## Assumptions & unknowns

- The memory figures are from the 8-core dev machine with a 1-package demo catalog; the 4 vCPU
  server may clear fewer pages (D24 on the trial server is the real test).
- 40 in flight was chosen, not tuned (a lower cap cuts latency in a burst but risks refusing
  a real browser's parallel assets).
- The busy page shows all three languages, not the visitor's; it has no agency name, logo or
  emergency numbers (they are tenant data and desk-editable terms). Only the 503 has a page: a
  502 while the storefront restarts (a deploy) is still Caddy's empty response. Both flagged
  for the owner.

## Traps

- **A single-file bind mount keeps the old inode** (2026-11-22): after editing
  `deploy/caddy/Caddyfile`, `caddy reload` in the running container read the old file (the
  edit replaced the inode). `up -d --force-recreate caddy`, then `grep` the file inside it.
- **The API's limiter 429s never reach its request log**: the limiter is Express middleware
  before Nest's logger. Read `X-RateLimit-Remaining` (from inside the stack) instead.
- **One load machine is one visitor**: through Caddy, the API's 600/min and Better Auth's
  100-per-10-s limits apply to the whole run, and the storefront catches the 429s, so pages
  stay 200 with data missing. Raise `RATE_LIMIT_MAX` for capacity runs, or aim at
  `storefront:3000` inside the network with `--visitors`.
- **A background `docker build` skews a load run**: the capped 8/s run shed 5 % while images
  built and 0 % on an idle machine. Check `uptime` first.
- **`headers()` from `next/headers` stays outside `try`** in the storefront fetchers: Next
  signals dynamic rendering by throwing, and those fetchers catch everything.
- **Caddy's error route drops the site's headers** (2026-11-22): a response from
  `handle_errors` lacked the `headers` snippet's HSTS/nosniff and still sent `Server`, while
  the site's one-line `X-Frame-Options` survived (likely because `-Server` makes Caddy defer
  the snippet's block; not proven), so the error route imports it again. Check a new error route's
  headers with a burst, not a normal request.
- **Playwright's `request` context ignores `--host-resolver-rules`**: to load a `*.localhost`
  site inside a Docker network in Chromium, map the host in the browser's args and drive load
  from a container on that network.
- **`pgrep -f` / `pkill -f` match your own shell** (again today, signalling turbo): take the
  PID from `ps` or `ss -ltnp` and pass it alone.
- Still true from 2026-11-21: Playwright's `screenshot()` hydration warning; `jsonb` key
  order; the Thresholds tab's 380 px Spanish button at 390; long e2e runs wedge the dev
  servers (rerun failures on a fresh stack); `fakeOperatingSettings(overrides, tenant)`;
  read business terms through `tenantInForce()`/`getTerms()`; a live test's departure date
  must be its own; Docker here uses the legacy builder.

## Next

1. The owner picks the next item (readiness §4). Candidates the check left: a second
   storefront process (L2b), cacheable public pages; from the busy page: the same page for a
   502 during a restart.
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
     deploy/caddy/errors/busy.html, a static brand-neutral page in es/en/fr that loads nothing
     from the site; deploy/ stays tenant-free, so a fork's words go in that file only if they
     suit every fork.>`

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
