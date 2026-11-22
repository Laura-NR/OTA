# Handoff — vereda — updated 2026-11-22 16:30

## Goal

The owner's pick of 2026-11-22: measure production memory (readiness §4 "Known issue"), then
fix what it found as the owner approved (L1a, L2a in `docs/production-memory-check.md`).

## State

- **Built, committed, not pushed** (`51f6957` … `6f4532b`, docs after): no migration, no
  third-party dependency (the web apps gained the workspace package `@ota/auth`).
  - `tools/load-check.mjs`: plain-Node open-loop page load (`pages`, `--visitors N`) and
    concurrent Reports PDFs (`pdf`); prints JSON. Memory is read from `docker stats` and the
    containers' `memory.peak`, not by the tool.
  - L1a: `forwardedForHeaders` in `packages/auth/src/client-ip.ts`, exported as
    `@ota/auth/client-ip` (new `exports` map; `main`/`types` kept for the CJS API). The
    storefront's `visitorHeaders()` (`apps/storefront/src/lib/api.ts`) on `apiFetch`, the
    session read, `features.ts`, `currency.ts`, `advisories.ts` and the worker-app page; the
    desk's `apiFetch` and session read. Cached reads (`revalidate: 60`) untouched.
  - L2a: `unhealthy_request_count 40` on the main site's `reverse_proxy storefront:3000`.
- Docs: `docs/production-memory-check.md` (results, decisions, §6 built and verified),
  deployment plan D5/D24, runbook "Rate limiting", readiness (§1, §4), known limitations,
  decision log.

## Verified

- `pnpm audit --prod` (2026-11-22): the same 4 deferred advisories (uuid, deepmerge-ts, glob,
  minimatch); nothing new.
- The measurements and fixes, on a throwaway `-p ota-memcheck` production stack (images from
  HEAD, dev demo data; torn down with its volumes): see the doc's §2, §3 and §6. Before/after:
  30 pages/s through Caddy went from 2 crashes in 90 s to 0 (1,244 × 503, ~16 served/s); 5
  pages/s with the API's production limit went from the storefront's bucket empty each minute
  to 565–599 left and no 429; spoofed `X-Forwarded-For` through Caddy shared one counter.
- Storefront route table identical before/after (73 routes, `/manifest.webmanifest` static).
- Full verify, dev stack stopped: `pnpm lint`, `pnpm format:check`, `TURBO_FORCE=true pnpm
  typecheck` (34/34), `TURBO_FORCE=true pnpm test` (31/31; api 603 + 74 skipped, auth 36,
  domain 705), `TURBO_FORCE=true pnpm build` (19/19), all exit 0.
- Live: from apps/api, `RUN_DB_INTEGRATION=1 REDIS_URL=redis://localhost:6379` on the 19
  `test/*.integration.test.ts` files: 74/74.
- `pnpm e2e` (seven projects, 1.7 h): 206 passed, 3 skipped, 3 failed, all late-run dev-server
  stalls (storefront `next dev` 7.0 GB, desk 7.8 GB, machine 22/23 GB):
  `storefront-packages.spec.ts:75` (the Book link's URL stayed put 15 s) and `[ds07-375]`
  responsive customer pages, both text sizes (`goto` timeouts). On a fresh stack, with `.next`
  deleted: `storefront-packages.spec.ts` 2/2, `--project=ds07-375 e2e/responsive.spec.ts` 5/5
  (desk one skipped at that width).

## Assumptions & unknowns

- The figures are from the 8-core dev machine with a 1-package demo catalog; the 4 vCPU server
  may clear fewer pages (D24 on the trial server is the real test).
- 40 in flight was chosen, not tuned: a lower cap cuts served latency in a burst (p95 3 s at
  30/s) but risks refusing a real browser's parallel assets.
- No browser check: nothing visible changed (the change is in server-side fetch headers and
  Caddy); e2e covers the pages.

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
- **`pgrep -f` / `pkill -f` match your own shell** (again today, signalling turbo): take the
  PID from `ps` or `ss -ltnp` and pass it alone.
- Still true from 2026-11-21: Playwright's `screenshot()` hydration warning; `jsonb` key
  order; the Thresholds tab's 380 px Spanish button at 390; long e2e runs wedge the dev
  servers (rerun failures on a fresh stack); `fakeOperatingSettings(overrides, tenant)`;
  read business terms through `tenantInForce()`/`getTerms()`; a live test's departure date
  must be its own; Docker here uses the legacy builder.

## Next

1. The owner picks the next item (readiness §4). Candidates the check left: a second
   storefront process (L2b), cacheable public pages, a "busy" page for Caddy's 503.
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
     flight (unhealthy_request_count, docs/production-memory-check.md).>`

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
