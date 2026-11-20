# PII Tier 3 retention: decisions for review

- **Date:** 2026-11-20
- **Status:** Approved 2026-11-20 by the owner, T1a–T6a as recommended.
- **Reader:** the owner, who approves before anything is built (AGENTS.md Article 2: this
  deletes and overwrites persisted data).
- **Source:** `docs/pii-at-rest-review.md` gaps G4 (supplier applications), G5 (supplier
  PII and credentials) and G9 (import batches), its §5 "Tier 3", and ADR 0004.
- **Migration:** none. Every anchor already exists: `reviewedAt`/`createdAt` on applications,
  `updatedAt` on import batches, and `User.deactivatedAt` / `User.anonymizedAt` for the
  supplier's account.

## 1. Today

- **Supplier applications** (`supplier_applications`): name, email, phone, RTN licence number
  and a free-text message, kept forever whatever the outcome. The `supplier_application.approved`
  and `.rejected` audit rows also hold the applicant's email (and the rejection reason).
- **Import batches** (`import_batches`): the raw rows of every uploaded CSV/XLSX, kept forever.
  A catalog sheet can carry a supplier's name, phone or licence. Nothing lists old batches; the
  desk only opens one by id right after the upload.
- **Suppliers** (`supplier_profiles` and what hangs off it): a supplier who stops working with
  the agency can only be set to `SUSPENDED`. Their name, email, phone, RTN licence number,
  vehicle (plate), document photos and numbers, calendar (with block reasons), worker messages
  and the personal details in their audit rows stay forever. There is no "off-board" action.
- The daily retention scan (05:00, `RetentionService.scan`) already deletes closed staff
  invitations and closed event requests after 90 days, and OFAC affidavits at `retainUntil`.
  This batch adds three steps to the same scan.

## 2. Decisions (options and recommendation)

**T1. Supplier applications.**
- **(a) Recommended.** Delete a reviewed application (approved or rejected) 90 days after its
  review, and a pending one nobody reviewed 12 months after it arrived. When the row goes, its
  two audit rows lose the email and the reason (the event, actor and date stay). An approved
  application's details already live on the supplier's profile, so nothing is lost.
- (b) Delete rejected applications only (90 days); keep approved ones as the supplier's
  original record.
- (c) One age for all: 12 months after arrival.

**T2. Import batches.**
- **(a) Recommended.** Delete any batch 30 days after its last change, whatever its status.
  Committed rows are already catalog items; a staged batch nobody committed in 30 days is
  abandoned.
- (b) 90 days, like staff invitations.

**T3. How a supplier leaves.**
- **(a) Recommended.** A desk action "Off-board…" on the supplier page (Operations Admin or
  Super Admin, reason required). It takes effect at once: the worker's account is deactivated
  (`deactivatedAt`; the guard already refuses it, so the worker app returns to sign-in), their
  sessions and sign-in code end, the status becomes `SUSPENDED` (out of dispatch). The daily
  scan erases the supplier **30 days later**; until then "Cancel off-boarding" restores the
  account (status stays `SUSPENDED` for the desk to review). The 30 days cover a mistake or a
  late question about a job.
- (b) Erase at once, confirmed by a second person (the two-person rule of critical
  advisories). No undo window.

**T4. When off-boarding is refused (409, with the reason).**
- **(a) Recommended.** While the supplier has an open offer, an accepted job that has not
  ended, a finished job not yet paid (`ACCRUED`), or an active catalog item that names them.
  The desk pays, reassigns or unlinks first, so nothing is owed either way and no live item
  points at an erased supplier.
- (b) Only open offers and accepted jobs; unpaid jobs and catalog links allowed (the payout
  receipt would then show no name).

**T5. What erasure removes and what it keeps.** The rule: personal data goes, the records the
accounts and the reports need stay, attached to an anonymous supplier.

| Removed or overwritten | Kept |
|---|---|
| Account: email → `anonymized+<id>@anonymized.invalid`; name, phone, image, nationality null; sessions, accounts, passkeys and sign-in codes deleted; `anonymizedAt` set | The supplier profile row (category, provinces, payout method), so jobs and payouts still join |
| Profile: phone and RTN licence number → placeholders (both are required, the licence unique); vehicle details null | Service items, dispatch offers (reliability), payouts (the fiscal ledger), reviews, incidents |
| Documents: every `supplier_credentials` row and its file; the profile's expiry null | Equipment (`supplier_resources`: not personal data, PII review §3) |
| Calendar: every `availabilities` row (block reasons can be health) | Catalog items (none active, by T4) |
| Worker messages: every body → `[redacted]` (time and direction stay) | |
| Decline reasons (offers and service items) null; the position of incidents they reported null | |
| Their applications (same email or licence number) deleted | |
| Audit rows about the profile and its documents: personal keys stripped (reasons, notes, emails, phones, vehicles, document numbers) | The audit events themselves (action, actor, time) |

- **(a) Recommended:** as the table.
- (b) Keep each document's row (kind, dates, review outcome) without its file, number and
  issuer, as a compliance history.

**T6. The ages (90 days, 12 months, 30 days, 30 days).**
- **(a) Recommended.** Fixed in `packages/domain/src/retention`, like the invitation and event
  request ages, and added to the counsel list in `docs/production-readiness.md` §4. A change is
  a one-line code change.
- (b) Runtime thresholds in Settings, changed by two Super Admins (the M9 pattern). More
  screens for values that should rarely move.

## 3. What lands (T1a–T6a)

- **Domain** `packages/domain/src/retention/`: the ages, `applicationPurgeDue`,
  `importBatchPurgeDue`, `supplierErasureDue`, `offboardRefusals` (T4), and the supplier audit
  keys to strip, with unit tests. A test lists every `supplier.*`/`dispatch.*` audit action's
  metadata keys and fails when a new key has no keep-or-strip decision.
- **API:** `POST /suppliers/:id/offboard` and `DELETE /suppliers/:id/offboard` (cancel), both
  Operations/Super Admin with a `@Capability` row, audited `supplier.offboarded` /
  `supplier.offboarding_cancelled`, in the RBAC matrix. Three new scan steps; the scan result
  gains `applicationsDeleted`, `importBatchesDeleted`, `suppliersErased` (additive);
  `SupplierDto` gains `offboardedAt`, `eraseAt`, `erasedAt` (additive). The desk's other
  supplier writes refuse an erased supplier (409). A live DB test of the erasure.
- **Desk (en/es/fr):** the supplier page's "Off-board…" dialog (reason, the date erasure runs,
  the T4 refusals), a banner while it waits with "Cancel off-boarding", and an erased page that
  shows no personal data; an "Erased" chip on the suppliers list; the retention page lists
  suppliers awaiting erasure and the scan's new counts.
- **Docs:** ADR 0004's open items, `docs/pii-at-rest-review.md` (G4, G5, G9 closed),
  `docs/runbook.md` (the scan's new steps), the counsel list.
- **e2e:** off-board a fixture supplier from the desk and cancel it; a second fixture
  off-boarded 31 days ago is erased by a forced scan and shows as erased.

## 4. Not in this batch

- Erasing suppliers automatically (for example, rejected at audit and idle for two years):
  off-boarding stays a desk decision.
- Generated PDFs (Tier 2: work orders name the supplier; needs counsel on fiscal retention).
- The supplier's own request to be erased from the worker app: the desk off-boards on request.
- Log redaction (G7) and email provider retention (G6).

## 5. As built (2026-11-20)

- `5e6d5df` domain (`packages/domain/src/retention/tier3.ts`), `8b619f8` schemas, `b59cc1e`
  API (`SupplierOffboardingService`, `SupplierRetentionService`, RBAC +4, the audit-action
  classification test, the live test `supplier-erasure.integration.test.ts`), `cd48ec5` desk
  in en/es/fr, `f518179` e2e.
- Differences from §3: the audit test checks **actions** against the domain's list, not keys
  (extracting keys from the source was too noisy); a new key on a listed action is the
  author's to classify. Erasure also deletes the email-keyed Better Auth verification rows,
  sets the profile unavailable and scrubs the audit rows of the applications it deletes. The
  e2e's erased supplier is a fixture: the spec never runs the scan over the shared dev data.
