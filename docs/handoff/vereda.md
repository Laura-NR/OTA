# Handoff — vereda — updated 2026-11-21 18:30

## Goal

After PR #2 and the `v0.1.0` tag: fix the first Release run, then the owner's three picks of
2026-11-21 in order: the schedule's desk notes, W-Login's credential step, business terms from
the desk (`docs/schema-m9-business-terms.md`, approved B1a–B6a).

## State

- **Release v0.1.0, diagnosed, no code change** (run 44810031851): the storefront image built
  and pushed every layer, then GHCR refused the tag (`error from registry: denied`); the API job
  was cancelled with it. Anonymous GHCR reads: `ota/desk`, `ota/backup` public with `v0.1.0`;
  `ota/storefront` public, no tag; `ota/api` absent. The owner re-runs the failed jobs (then
  Manage Actions access › Write if refused again). Runbook "Release images" corrected (packages
  came out public, not private).
- **Schedule notes** (`3bed8e5`): the traveler's `GET /me/reservations/:id/schedule` blanks the
  refund `note` (`''`) and nulls each approval `note`; the desk's read keeps them.
- **W-Login's credential step** (`5f62da6`, app only): `apps/worker-app/src/screens/WelcomeScreen.tsx`,
  `signInStatus`/`documentLine` in `src/lib/credentials.ts`; shown once after a code, never on
  a resumed session.
- **Business terms** (no migration, no dependency, no new route):
  - domain `BUSINESS_TERM_SECTIONS`, `changedTermSections` (`packages/domain/src/settings/operating.ts`);
  - config `businessTermsSchema`, `parseBusinessTermsOverlay`, `termsInForce`,
    `publicBusinessTerms` (`packages/config/src/tenant.ts`);
  - API `OperatingSettingsService.tenantInForce()` read by the 12 services that read those
    sections; 422 `TERMS_INVALID` / `POLICY_IN_USE`; `/tenant/config` adds `terms`;
  - storefront `getTerms()` (`apps/storefront/src/lib/features.ts`) on 9 pages;
  - desk Settings › Business terms (`apps/backoffice/src/components/settings/terms-proposal.tsx`).
- Docs: the doc's §5 As built, ADR 0006 (two amendments) and 0007, runbook, tenant README,
  readiness (§1, §4, step 3, step 9), known limitations, decision log, design plan.

## Verified

- `pnpm audit --prod` (2026-11-21): 4 advisories (uuid, deepmerge-ts, glob, minimatch), all
  deferred; nothing new.
- Public GitHub API, no token: run 44810031851's jobs, steps and annotations; anonymous GHCR tag
  lists (`ota/desk`, `ota/backup` carry `v0.1.0`; `ota/storefront` none; `ota/api` absent).
- Item tests: API `payment-schedule.e2e` 20/20 (the new desk-notes test fails on the old
  service); worker-app `credentials.test` 16/16; domain `settings.test` 28/28; config
  `tenant.test` 30/30; API `settings.service.test` 18/18, `feature-flags.e2e` (adds the public
  terms); live `package-booking` 18/18 (adds the desk's child band, 1850 not 1962), `events` +
  `proposals` 16/16.
- e2e on fresh stacks: `worker-app.spec.ts` 12/12; `business-terms.spec.ts` 3/3;
  `accessibility.spec.ts` 6/7 then, after the scroll-box fix, desk pages 1/1 (the new tab is in
  the list); axe on the pending-proposal panel: no violations.
- Full verify, dev stack stopped: `pnpm lint`, `pnpm format:check`, `TURBO_FORCE=true pnpm
  typecheck` (34/34), `TURBO_FORCE=true pnpm test` (31/31 tasks; domain 705, api 601 + 74
  skipped, config 42, schemas 83, worker-app 55), `TURBO_FORCE=true pnpm build` (19/19), all
  exit 0.
- `pnpm e2e` (seven projects, 1.6 h, fresh stack): 205 passed, 3 failed, 3 skipped, 1 did not
  run. The three are the recorded late-run stalls and pass alone on a fresh stack:
  `display-currencies.spec.ts` + `storefront-packages.spec.ts` 5/5; `[ds07-375]` responsive
  with larger text 1/1 (it timed out once more on a stack reused for 3 minutes, storefront at
  5.8 GB, then passed fresh).
- Live: from apps/api, `RUN_DB_INTEGRATION=1 REDIS_URL=redis://localhost:6379` on the 19
  `test/*.integration.test.ts` files, 74/74 (after giving `packages` and `payment-schedule` the
  manifest: they had failed with "pass the tenant manifest").
- Browser, 390/1024/1280 (throwaway specs, deleted): W-Login's step in the active and expiring
  states (green and amber cards, 48 px buttons); Settings › Business terms and its pending panel
  (stacked at 390, side by side at 1280, mono editors); `scrollWidth == clientWidth` everywhere.
  Fixtures cleaned (worker 0, credentials 0, settings versions 0).

## Assumptions & unknowns

- Business terms are edited as JSON per section (assume-and-flag; structured forms are a
  follow-up in readiness §4). The owner has not seen the tab.
- The re-run of the failed Release jobs is the owner's; whether GHCR accepts the tag this time
  is unknown until then.
- W-Login's step ran in the web preview only.

## Traps

- **Long e2e runs wedge the desk dev server too** (2026-11-21): after the accessibility spec's
  desk pages, `next-server` for `apps/backoffice` reached 8.1 GB and `/login` stopped answering;
  the next spec timed out in `signIn`. Rerun on a fresh stack (kill 3000–3003 by PID, delete
  `apps/*/.next`). The storefront did the same in the same session.
- **`pkill -f "playwright test"` kills your own shell** when the pattern is in the command line
  (exit 144); kill by port PID instead.
- **`fakeOperatingSettings(overrides, tenant)`**: services that read business terms call
  `tenantInForce()`, which the fake answers only when given the manifest; without it the test
  fails loudly ("pass the tenant manifest"). The live tests are skipped by `pnpm test`, so a
  bare fake there shows only under `RUN_DB_INTEGRATION=1` (two did on 2026-11-21).
- **`changedThresholds` no longer sees `terms`**; a proposal with only term changes is a change
  through `changedTermSections`. The desk's "Reset to spec defaults" keeps `terms`.
- **Read the editable manifest sections through `tenantInForce()`** (API) or `getTerms()`
  (storefront), never `TENANT_CONFIG`/`getTenantConfig()`: pricing, policies, proposals,
  customBuilder, concierge, workerPayouts, payments.cardFeePercent, emergencyContacts.
- **A live test's departure date must be its own** in `package-booking.integration.test.ts`:
  two tests on 2027-04-03 collided (one failed only in the full file).
- **Docker builds here use the legacy builder** (no buildx), CI uses BuildKit; the job log
  endpoint answers 403 without admin rights; GHCR's tag list answers anonymously for public
  packages.
- `withNoSettingsVersion` `Object.assign`s its tables onto a fake; supplier fakes need
  `deactivatedAt`/`anonymizedAt` on the stored `user`; the e2e must not `POST /retention/scan`
  (PII Tier 3 traps, still true).

## Next

1. The owner re-runs the failed jobs of run 44810031851; confirm with an anonymous read of
   `https://ghcr.io/v2/laura-nr/ota/{storefront,api}/tags/list` (token from
   `ghcr.io/token?scope=repository:laura-nr/ota/<img>:pull`) that both carry `v0.1.0`.
2. Push `vereda` when the owner asks (`git log --oneline origin/vereda..vereda`).
3. Proposed AGENTS.md §C lines for the owner (not added; agents never edit AGENTS.md):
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

