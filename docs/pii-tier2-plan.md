# PII Tier 2 retention (generated documents): decisions for review

- **Date:** 2026-12-15
- **Status:** Approved 2026-12-15 by the owner, D1a–D6a as recommended.
- **Reader:** the owner, who approves before anything is built (AGENTS.md Article 2: this
  deletes stored files and database rows, and a deleted invoice cannot come back).
- **Source:** `docs/pii-at-rest-review.md` gap G2, §5 "Tier 2" and §7; ADR 0004's open items;
  `docs/schema-m4-payment-schedule.md` (proofs of transfer are Tier 2); `docs/schema-pii-tier3.md`
  §4.
- **Migration:** none. **New dependency:** none. A new threshold key needs no data change: the
  stored settings document is read over the defaults.

## 1. Today

- **Booking documents.** Confirming a booking, or the desk's "Regenerate documents"
  (`POST /reservations/:id/documents`), renders a voucher, one work order per assigned service
  and an invoice (`DocumentsService.generate`). Each is stored at
  `<bookingCode>/<type>-<n>.pdf` (the bucket's `documents/` prefix in production, `DOCUMENTS_DIR`
  in dev) with one `documents` row. Regenerating adds new rows and overwrites the files at the
  same names, so several rows of one booking can point at one file.
- **What they print:**
  - voucher: the traveler's name and email, and each service's supplier name and phone;
  - work order: the supplier's name and phone, the traveler's name, the meeting point, drop-off,
    the desk's notes and the payout rate;
  - invoice: the traveler's name ("billed to"), each service's provider name and the price lines.
- **Proofs of transfer** (`payment_proofs`, files at `payment-proofs/<reservationId>/…`): the
  payer's name, bank and part of an IBAN.
- **Nothing deletes any of them.** The traveler purge (ADR 0004) scrubs the database but leaves
  the PDFs and proofs; a supplier's erasure (Tier 3) leaves the PDFs that name them. Proposal
  PDFs are already deleted at the purge (M5); payout receipts and the analytics digest are made
  on demand and never stored.
- **Backups.** Each nightly backup is a full encrypted copy of the documents, so a deleted PDF
  leaves the backups when they age out (30 days daily, 186 days monthly; D11, already on the
  counsel list).

## 2. Decisions (options and recommendation)

**D1. Vouchers and work orders.**
- **(a) Recommended.** Deleted when the booking's traveler is anonymized, and on every booking a
  supplier served when that supplier is erased. They are trip papers with no fiscal role; the
  database keeps the trip, its prices and the payouts. No new age to set.
- (b) Also a fixed time after the trip ends (for example 180 days), whichever comes first. One
  more age for counsel, and a returning traveler who renewed their consent loses old vouchers
  from their trip page.
- (c) Only at the traveler's anonymization: an erased supplier's name and phone stay on
  vouchers and work orders until the traveler's own purge.

**D2. Invoices.**
- **(a) Recommended.** Kept through the traveler's purge; deleted once the fiscal age has passed,
  counted from the end of the calendar year of the booking's last invoice, for every booking
  whatever the traveler's state. Until counsel names the age it is "not set", and nothing deletes
  an invoice.
- (b) Deleted with the voucher at the purge, the database's price lines and receipts serving as
  the fiscal record. Only if counsel says the PDF itself need not be kept.
- Not offered: re-rendering an invoice without the name. An issued fiscal document must not
  change.

**D3. Proofs of transfer.**
- **(a) Recommended.** Every proof (accepted, rejected or never reviewed) follows the invoice:
  deleted at the fiscal age, counted from the end of the year it was uploaded. A rejected proof
  can matter in a payment dispute too, and one rule is simpler to explain.
- (b) Accepted proofs follow the invoice; rejected and unreviewed ones go at the traveler's
  purge.
- (c) Leave proofs out of this batch.

**D4. Where the fiscal age is set.**
- **(a) Recommended.** A new threshold, "Fiscal documents kept (years)", in Settings ›
  Thresholds beside the traveler retention ages, changed by two Super Admins like every
  threshold: whole years from 3 to 15, or "not set" (the default). No deploy when counsel
  answers, and two people for a value whose effect cannot be undone.
- (b) The tenant manifest (`tenant/agency.config.json`), as a fact of the agency's jurisdiction.
  A change is a deploy, made by one person.
- (c) A constant in `packages/domain/src/retention`, as the Tier 3 ages (T6a). A change is a code
  change.

**D5. Regenerating after the purge.**
- **(a) Recommended.** "Regenerate documents" is refused (409, with the reason on the desk's
  button) once the booking's traveler is anonymized: a new voucher would print the placeholder
  address, and a new invoice would overwrite the one issued.
- (b) Allowed as today.

**D6. How a deletion is done and recorded.**
- **(a) Recommended.** A new step in the daily retention scan, run last so that the same run's
  purges and erasures are covered, deletes the files first and then their rows. A file that
  cannot be deleted keeps its row and is retried the next day (logged), so no file with personal
  data is left unlisted. Each booking gets one audit row, `documents.purged`, with the counts by
  kind and the reason (`traveler_anonymized`, `supplier_erased` or `fiscal_age`), so the desk's
  booking history says why its documents are gone. Rows are deleted, not kept without a file
  (keeping them would need a migration: the file name is required).
- (b) As the affidavit sweep does: file errors ignored and rows deleted anyway. Simpler, but a
  failed delete leaves an untracked file with personal data in the bucket.

## 3. What lands (D1a–D6a)

- **Domain** `packages/domain/src/retention/tier2.ts`: which documents and proofs are due and
  why (`documentPurgeReason`), the fiscal-age rule (end of the calendar year, UTC, plus the
  years), and the nullable threshold `fiscalDocumentRetentionYears` with its schema, with unit
  tests.
- **API:** `DocumentStorage.delete` (folder and bucket; a file already missing counts as
  deleted); `RetentionService` step `sweepDocuments`; the scan result gains `documentsDeleted`
  and `proofsDeleted` (additive); the regenerate route refuses an anonymized traveler's booking
  (409 `DocumentsRetired`). No new route, so the authorization matrix is unchanged. A live test
  (`documents-retention.integration.test.ts`) against Postgres and the folder storage, with its
  own fixtures.
- **Desk (en/es/fr):** the threshold on Settings › Thresholds, "not set" shown as such; the
  Retention page states the fiscal age in force (or that invoices and proofs are kept until it
  is set) and the scan's new counts; the booking's Documents card says when and why documents
  were removed, and the Regenerate button gives its reason when refused.
- **Docs:** ADR 0004's open items, the PII review (G2 closed, the age pending), the runbook's
  scan steps, the counsel list in `docs/production-readiness.md` §4, known limitations.
- **e2e:** a fixture booking whose traveler is anonymized and which carries a
  `documents.purged` row shows the removal note and the refused Regenerate. As in Tier 3, the
  e2e never runs the scan over the shared dev data; the live test proves the deletions.

## 4. Not in this batch

- A traveler who never completes a booking (confirmed, then cancelled) never enters the
  retention lifecycle (ADR 0004), so their documents stay, as their account does.
- Noticed, not changed: regenerating overwrites the issued invoice's file and adds rows. Whether
  an invoice may be reissued at all is a fiscal question (invoice numbering) for counsel and a
  later batch.
- Emails already sent with PDFs attached (G6) and the backups (D11).

## 5. Questions for counsel (they do not block the build)

- How long invoices and proofs of transfer must be kept, and from when the time counts (D2, D3).
- Whether the invoice PDF itself must be kept, or the ledger in the database is enough (D2b).

## 6. As built (2026-12-15)

- `a3b4e79` plan, `60789d9` domain (`packages/domain/src/retention/tier2.ts`, the nullable
  threshold `fiscalDocumentRetentionYears`), `23e3707` schemas + API
  (`DocumentRetentionService`, the scan's last step; the 409 `DocumentsRetired`; the restore CLI
  runs the same sweep; unit tests and the live test `document-retention.integration.test.ts`),
  `1f59ff4` desk in en/es/fr, `70961bf` e2e (`e2e/document-retention.spec.ts`).
- Differences from §3:
  - **One new route**, `GET /reservations/:id/documents/retention` (operations roles, in the
    authorization matrix): whether Regenerate is refused and the scan's passes, read by
    Bookings › Documents and the booking page. §3 said no new route.
  - **The Retention page shows no scan counts**: the desk has never shown them (there is no
    scan button). It states the document rules and the fiscal age in force instead.
  - **A supplier's erasure only removes papers rendered before it**: a paper the desk
    regenerates afterwards prints the placeholder, so the scan keeps it instead of deleting it
    every morning.
  - **Shared file names**: a file goes only when every row naming it is due; a regenerated row
    keeps the newer file and only the older rows are deleted.
  - **The two kinds never generated today** are classed now: `RECEIPT` with the fiscal records,
    `EMERGENCY_CONTACT` with the trip papers.
