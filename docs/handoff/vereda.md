# Handoff — vereda — updated 2026-11-21 23:30

## Goal

After v0.1.0 and business terms from the desk: the owner's next pick of 2026-11-21, the
business terms as forms instead of JSON (readiness §4 "Deferred build items").

## State

- **Built, committed, not pushed** (`9341a0f` config, `139456d` i18n, `393a27c` desk,
  `cba56da` e2e; docs in the commit after): no migration, no dependency, no new route.
  - `packages/config/src/terms.ts`: the term-section schemas moved out of `tenant.ts` (which
    re-imports them), exposed as `@ota/config/terms` (package `exports`; reads no files, so
    the desk runs it in the browser), plus `termSectionIssues(section, value)` → `{path,
    kind, limit}`. The three own rules carry `params: { kind }`.
  - Desk: `term-section-form.tsx` (one form per section: rows, keyed plans, builder options
    from catalog keys, number fields that keep the typed text), `term-summary.tsx` (read-only
    labelled values/tables, changed values marked, fixed field order), `terms-proposal.tsx`
    (drafts are values now; issues per section; the pending panel uses the summaries), and the
    page's in-force card uses the summary.
  - en/es/fr strings under `backoffice.settings.terms` (`fields`, `items`, `add`, `errors`…);
    `json`/`invalidJson` and `unavailable.termsJson` removed (`termsInvalid` instead).
- Docs: business-terms doc §5, ADR 0006 amendment "Business terms as forms", readiness (§1,
  §4 item dropped, the stale "not yet pushed" fixed), known limitations, decision log, design
  plan.

## Verified

- `pnpm audit --prod` (2026-11-21, evening): the same 4 deferred advisories; nothing new.
- `@ota/config` 49/49 (7 new in `test/terms.test.ts`); `@ota/i18n` 4/4 (key parity).
- `e2e/business-terms.spec.ts` 3/3 against the dev stack (contacts form → apply; surcharge 25
  marked "Enter 10 or less." and not proposable; removing the `standard` deposit plan →
  API's `POLICY_IN_USE`; back to the file).
- Browser (throwaway specs, deleted), 390/1024/1280: no page-wide horizontal scroll in en, es
  and fr; inputs 40 px; axe (WCAG 2.2 AA) on the error state and the pending panel: none.
  Spanish at 390 overflowed (429 px) through the propose button; fixed on this tab.
- Full verify, dev stack stopped: `pnpm lint`, `pnpm format:check`, `TURBO_FORCE=true pnpm
  typecheck` (34/34), `TURBO_FORCE=true pnpm test` (31/31; config 49, domain 705, api 601 + 74
  skipped), `TURBO_FORCE=true pnpm build` (19/19), all exit 0.
- Live: from apps/api, `RUN_DB_INTEGRATION=1 REDIS_URL=redis://localhost:6379` on the 19
  `test/*.integration.test.ts` files: 74/74.
- `pnpm e2e` (seven projects, fresh stack, 1.6 h): 204 passed, 4 failed, 3 skipped, 1 did
  not run. All four pass alone on a fresh stack (killed by PID, `.next` deleted):
  `display-currencies` + `storefront-keep-building` + `storefront-keyboard` 16/16, then
  `[ds07-375]` responsive with larger text 1/1. Two were new to the late-run stall: a link
  click on the account pages never navigated, with the storefront `next-server` at 7.8 GB.
  `business-terms.spec.ts` and the axe desk pages (terms tab in the list) passed in the run.

## Assumptions & unknowns

- The owner has not seen the forms (nor the JSON version before them).
- A new builder transport or stay style needs words in `packages/i18n` (`build.transport
  .options`, `build.stays.styles`) before the desk offers it; tenant-only keys are not read.
- Policy keys cannot be renamed in the form (remove + add); a key in use is refused by the API.

## Traps

- **Playwright's `screenshot()` causes a hydration warning** (2026-11-21): it sets
  `style="caret-color: transparent"` on inputs; taken right after `networkidle`, React then
  logs "A tree hydrated but some attributes … didn't match" and the dev badge shows "1 Issue".
  The same pages log nothing without a screenshot. Not a product bug.
- **`jsonb` reorders object keys** (shorter keys first): an applied section comes back with
  `fees` before `childBands`; never display a stored section in its own key order
  (`FIELD_ORDER` in `term-summary.tsx`).
- **The Thresholds tab's "Proponer · requiere un segundo Super Admin" is 380 px** and widens
  the page at 390 in Spanish (pre-existing; the terms tab's copy wraps now). Not changed: it is
  outside this item.
- **Desk dev server and a package's new `exports` entry:** build `@ota/config` before the desk
  imports `@ota/config/terms`; the running `next dev` picked it up without a restart here.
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

1. The owner looks at Settings › Business terms and picks the next item (readiness §4).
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
   - `<2026-11-21: the business-term schemas live in packages/config/src/terms.ts, exported as
     @ota/config/terms (no node: imports, so client components may use it); the desk's forms
     check each section with termSectionIssues, the API with parseBusinessTermsOverlay. A new
     rule on a term section needs a kind (refine params) and its words in
     backoffice.settings.terms.errors.>`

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
