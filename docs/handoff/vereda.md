# Handoff — vereda — updated 2026-11-21 23:40

## Goal

After the second merge into `main` (PR #2) and the `v0.1.0` tag: fix the first Release run, then
build the owner's pick, PII Tier 3 retention (`docs/schema-pii-tier3.md`, approved T1a–T6a).

## State

- **Release v0.1.0 failed, diagnosed** (run 44810031851): the owner's log of "Image
  storefront › Build and push" shows the image **built** and every layer **pushed**, then
  `error from registry: denied` on the tag; the API job was cancelled with it. Anonymous GHCR
  reads: `ota/desk` and `ota/backup` public with `v0.1.0`, `ota/storefront` public with **no
  tag**, `ota/api` absent. No code change; the owner re-runs the failed jobs (then Manage
  Actions access › Write if refused again). Runbook "Release images" and readiness step 9
  updated; the runbook's "a package starts private" was wrong (they came out public).
- **PII Tier 3 is built**, no migration, no dependency:
  - domain `packages/domain/src/retention/tier3.ts` (ages, purge-due rules, off-boarding
    refusals, the audit actions' personal keys);
  - API `apps/api/src/suppliers/supplier-offboarding.service.ts` (`GET
    /suppliers/:id/offboarding`, `POST`/`DELETE /suppliers/:id/offboard`, `assertWritable` on
    the 12 desk write routes) and `apps/api/src/retention/supplier-retention.service.ts` (the
    scan's three steps, the erasure, `GET /retention/suppliers`);
  - desk `apps/backoffice/src/components/supplier-offboarding.tsx`, the supplier page and list,
    `/customers/retention`; en/es/fr in `packages/i18n`.
- Off-boarding = the worker user's `deactivatedAt`; erasure = its `anonymizedAt`. Nothing else
  marks either.
- Docs updated: the doc's §5 As built, ADR 0004, ADR 0006 amendment, PII review (G4/G5/G9
  closed), runbook, readiness (§1, §4, §5 step 9), known limitations, decision log, design plan.

## Verified

- `pnpm audit --prod` (re-run 2026-11-21 evening): 4 advisories (uuid, deepmerge-ts, glob,
  minimatch), all deferred; picomatch no longer listed.
- Public GitHub API, no token (2026-11-21 evening): run 44810031851's jobs and steps
  (`/actions/runs/<id>/jobs`) and check-run annotations (`/check-runs/<job>/annotations`)
  answer; the storefront job's only annotation is "Process completed with exit code 1".
- CI on PR #2 and on `main` green (GitHub API, runs 44807973630, 44808902328).
- Domain `test/retention-tier3.test.ts` 19/19; API `retention.e2e` 9/9, `suppliers.e2e` 48/48,
  `authorization.e2e` 7/7, `supplier-audit-actions` 2/2; live
  `RUN_DB_INTEGRATION=1 … supplier-erasure.integration.test.ts` 1/1.
- `pnpm e2e --project=default e2e/supplier-offboarding.spec.ts` 4/4 (against the owner's running
  dev stack).
- Full verify, 2026-11-21, dev stack stopped: `pnpm lint`, `pnpm format:check`,
  `TURBO_FORCE=true pnpm typecheck` (34/34), `TURBO_FORCE=true pnpm test` (31/31 tasks; domain
  703, api 596 + 73 skipped), `TURBO_FORCE=true pnpm build` (19/19) all exit 0.
- `pnpm e2e` (seven projects, 1.5 h): 201 passed, 3 failed, 3 skipped, 1 did not run. The three
  failures are late-run stalls (docs/dev-traps.md, 2026-11-21) and passed alone on a fresh stack:
  `display-currencies.spec.ts` 3/3; `responsive.spec.ts` larger text at ds07-375 and ds07-1024,
  desk pages at ds07-1024, 3 passed.
- Live: from apps/api, `RUN_DB_INTEGRATION=1 REDIS_URL=redis://localhost:6379` on the 19
  `test/*.integration.test.ts` files, 73/73.
- Browser, 390/1024/1280 against the dev stack (a throwaway spec, deleted): the supplier page's
  "Leaving the network" panel and dialog (full width at 390, 640 px centred above; Off-board
  `aria-disabled` until a reason is written), the off-boarded warning banner, the erased view,
  the list and `/customers/retention`; `scrollWidth == clientWidth` on every page at every
  width. Fixtures cleaned (0 left).

## Assumptions & unknowns

- The Tier 3 ages are placeholders for counsel (listed in readiness §4).
- The worker app after an off-boarding was read, not run: the guard answers 401 and the app's
  401 branch signs out.
- The live retention test now also sweeps the dev DB: on 2026-11-20 two dev import batches were
  older than 30 days and are deleted by the first scan (dev junk; the dev stack's own 05:00 job
  would do the same).

## Traps

- `withNoSettingsVersion` (`apps/api/test/fixtures/operating-settings.ts`) `Object.assign`s its
  tables onto a fake, so adding `supplierApplication`/`importBatch` there would overwrite
  specs' own fakes; `retention.e2e.test.ts` carries its own `sweptTable` fakes instead.
- A supplier fake whose `findUnique` ignores `select` returns no `user` dates, so
  `assertWritable` lets the write through: tests of an erased or off-boarded supplier must put
  `deactivatedAt`/`anonymizedAt` on the stored row's `user`.
- The e2e must not `POST /retention/scan`: it would notify or anonymize the shared dev
  travelers. Erasure is proven by the live integration test.
- `deploy/build-images.sh` here runs the legacy builder (no buildx), CI runs BuildKit: a local
  image build passing does not prove the Release job passes. The job log endpoint answers 403
  without admin rights; the annotations endpoint does not need a token but carries no log.
  GHCR's tag list answers an anonymous token for public packages, which is how to check a push.
- The erased e2e fixture's email is the placeholder, so its cleanup finds it by
  `rtnLicenseNumber` prefix `RTN-E2E-OFFBOARD`.

## Next

1. The owner re-runs the failed jobs of run 44810031851; confirm with an anonymous read of
   `https://ghcr.io/v2/laura-nr/ota/{storefront,api}/tags/list` (token from
   `ghcr.io/token?scope=repository:laura-nr/ota/<img>:pull`) that both carry `v0.1.0`.
2. The owner picks the next item from readiness §4.
3. Proposed AGENTS.md §C line for the owner (not added; agents never edit AGENTS.md):
   `<2026-11-20: PII Tier 3 (docs/schema-pii-tier3.md) has no migration: off-boarding is the
   worker user's deactivatedAt (POST/DELETE /suppliers/:id/offboard, refused by
   offboardRefusals) and erasure its anonymizedAt, set only by SupplierRetentionService 30 days
   later in the daily retention scan, which also deletes supplier applications and import
   batches past their ages (packages/domain/src/retention/tier3.ts). Every desk write on a
   supplier calls SupplierOffboardingService.assertWritable first; a new audit action carrying
   a supplier's personal data must be added to SUPPLIER_AUDIT_PERSONAL_KEYS.>`

## Decisions (append-only)

- 2026-11-20 — Tier 3 without a migration: off-boarding and erasure ride on the worker
  account's `deactivatedAt`/`anonymizedAt`, which the guard and worker codes already honour.
- 2026-11-20 — the audit-action test checks actions, not keys: extracting metadata keys from
  the source picked up values (`input`, `null`, constants).
- 2026-11-20 — the e2e's erased supplier is a fixture rather than a forced scan.
- 2026-11-21 — no workflow change for the `denied` push (no retry): the cause is on GHCR's
  side and unproven; a retry would hide it. The owner re-runs the failed jobs.
