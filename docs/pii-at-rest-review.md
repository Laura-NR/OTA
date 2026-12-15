# PII-at-rest review

- **Date:** 2026-09-25
- **Status:** Analysis, with **Tier 1 implemented** (2026-09-26) in
  `RetentionService.anonymize`: reservation-scoped free text is redacted and
  Better Auth `Verification` rows are deleted on anonymization. Tier 3 was
  implemented on 2026-11-20 and Tier 2 on 2026-12-15 (`docs/pii-tier2-plan.md`).
- **Scope:** where personal data lives across the OTA stack, what the current
  retention purge covers, what it does not, and recommended next controls.
- **Sources:** `packages/db/prisma/schema.prisma`,
  `apps/api/src/retention/retention.service.ts`, `packages/documents/src/*`,
  `packages/email/src/mailer.ts`, `apps/api/src/storage/*`, `packages/storage/*`.

## 1. Definition

"Personal data" here means anything that identifies or can be linked to a
person: name, email, phone, nationality, IP address, account/oauth tokens,
biometric credentials, free-text notes that may contain any of these, and
supplier legal documents. Booking codes, UUIDs, and amounts are pseudonymous.

## 2. Data inventory

| Location | Personal data | Current handling | Gap |
|---|---|---|---|
| `User` | `email`, `fullName`, `phone`, `image`, `nationality` | **Scrubbed** on anonymization (`retention.service.ts`) | None |
| `User` (retention flags) | `retentionConsentGrantedAt`, `retentionNoticeSentAt`, `anonymizedAt` | Written by the lifecycle | None |
| `Session` | `ipAddress`, `userAgent` | **Deleted** on anonymization | None |
| `Account` | OAuth `accessToken`/`refreshToken`/`idToken`, `password` | **Deleted** on anonymization | None |
| `Passkey` | `publicKey`, `credentialID` (biometric) | **Deleted** on anonymization | None |
| `Verification` (Better Auth) | `identifier` (email), `value` (token) | Untouched | **G3** |
| `Reservation.customItineraryPayload` | free-text `notes` (≤1000 chars) | Untouched | **G1** |
| `Message.body` | traveler/ops free text | Untouched | **G1** |
| `WorkerMessage.body` (worker messages, `docs/schema-w-messages.md`) | worker/desk free text; one naming a job may mention a traveler's first name, health or mobility | A message naming one of the traveler's jobs is **redacted** on anonymization (`[redacted]`, M8); one naming no job is the supplier's own correspondence and stays with the supplier's data; every body is **redacted** when the supplier is erased (Tier 3, 2026-11-20) | None |
| `Review.comment` | traveler free text | Untouched | **G1** |
| `Incident.description` | free text (often medical/emergency) | Untouched | **G1** |
| `ServiceItem.declineReason`, `DispatchOffer.declineReason` | supplier free text | Untouched | **G1** |
| `AuditLog.metadata` | applicant `email`, decline/rejection `reason`/`note` free text | Untouched | **G1/G3** |
| `Document` + PDFs (`documents/<bookingCode>/*.pdf` in the bucket; `DOCUMENTS_DIR` in dev) | traveler name + email, supplier name + phone (`packages/documents/src/data.ts`) | Vouchers and work orders **deleted** by the retention scan once the traveler is anonymized or a supplier they name is erased; invoices **deleted** at the fiscal age (Tier 2, `docs/pii-tier2-plan.md`) | The fiscal age is "not set" until counsel names it, so invoices are kept until then |
| `SupplierProfile` | `primaryPhone`, `rtnLicenseNumber`, `vehicleDetails` | **Erased** 30 days after the desk off-boards the supplier (placeholders, vehicle null; Tier 3, `docs/schema-pii-tier3.md`) | None |
| `SupplierCredential` + its object (`credentials/<supplierId>/…`) | licence, inspection and insurance photos with their numbers; no identity-card photo is kept (W-Credentials V5a) | Private, API-gated, every desk read audited; a superseded or rejected version's file is deleted (V7a); expiry-scanned; **deleted** with their files when the supplier is erased (Tier 3) | None |
| `SupplierApplication` | `fullName`, `email`, `phone`, `rtnLicenseNumber`, `message` | **Deleted** by the retention scan 90 days after review, 12 months after arrival if never reviewed, or when the supplier is erased; its audit rows lose the email and reason (Tier 3) | None |
| `StaffInvite` (M9) | invited work `email` (the token is stored only as a SHA-256 hash) | Deleted by the retention scan 90 days after it closes; the audit log keeps the event | None |
| `ImportBatch` | `rows` JSON may embed supplier names/emails | **Deleted** by the retention scan 30 days after its last change (Tier 3) | None |
| Email content | magic links, message bodies, retention notices | Provider-dependent; Mailpit in dev | **G6** |
| Application logs | `ConsoleMailer` prints the full email body; expiry scan logs supplier emails; digest logs the recipient | pino; the session cookie, `authorization` and `set-cookie` headers are redacted (2026-10-20), PII is not, no retention | **G7** |
| `Account`/`Session` IP + user agent | as above | Deleted on purge | None |
| `ReservationTraveler` (M2) | `fullName`, `dateOfBirth`, `nationality`, passport number (`passportNumberEnc`, AES-256-GCM) and expiry, emergency contact name + phone | **Scrubbed** on anonymization (name `[redacted]`, the rest null; kind, lead flag and room kept); the passport number is read only through the audited vault route | None |
| `TravelerAffidavit` (M3) | signer name and nationality, typed signature, IP address and user agent (online), scanned paper form (`affidavits/<reservationId>/…` in object storage) | **Kept outside the traveler purge** for 5 years after the trip (OFAC record keeping, M3 D6), append-only by trigger; the daily retention scan deletes the row and its scan at `retainUntil`. Full record, scan and export are audited reads (ops+super; export Super Admin) | None (by design) |
| `ConsentRecord` (M3) | user (or visitor) id, purpose, granted, text version, locale | On anonymization the user and visitor ids and the IP country are nulled; the versioned counts stay | None |
| `ReservationExtra.label` / `ReservationPriceLine.label` (M2) | a manual extra's label is desk free text, copied onto its price line | Untouched (fiscal invoice line); desk guidance: no personal data in a manual extra | **G1** (residual) |
| `PaymentProof` + its file (M4, `payment-proofs/<reservationId>/…` in object storage) | the payer's name, bank and part of an IBAN on the scanned receipt; who uploaded and reviewed it; the desk's review note | Private, read only through the audited `GET /payments/proofs/:id/file` (ops roles, no-store); untouched by the traveler purge, as payment evidence; **deleted** with its file at the fiscal age (Tier 2 D3a) | Kept until counsel names the fiscal age |
| `Refund.note`, `RefundApproval.note` (M4) | desk free text giving the reason for a refund or a vote | Untouched (financial record); desk guidance: the reason, not personal details | **G1** (residual) |

Encryption at rest: the passport number is the one field-level-encrypted
column (M2 decision D1, 2026-10-16): AES-256-GCM in the API under
`PASSPORT_ENCRYPTION_KEY`, the traveler id bound as additional data
(`@ota/domain/passport-cipher`). Everything else relies on the Postgres/S3
provider's disk encryption; no billing-address field exists yet (G8).

## 3. Controls that already exist

- Secure-by-default `AuthGuard` + `@Roles` RBAC; `@Public()` only on catalogue,
  health, tenant config, recruitment and the retention keep-alive link.
- Documents and credentials are **never public URLs**: reads go through
  ownership-checked API routes; the traveler document DTO omits `storageKey`.
- Object storage keys are opaque (`credentials/…`, `inventory/…`,
  `<bookingCode>/…`) and private.
- The retention purge already scrubs `User` PII and revokes credentials.
- Rate limiting now protects credential endpoints.
- Worker-facing dispatch responses are scoped to the acting worker (no peer
  phone/identity leakage).

## 4. Gaps (ranked)

**G1 — Free-text PII survives anonymization.** `Message.body`, `Review.comment`,
`Incident.description`, `customItineraryPayload.notes`,
`ServiceItem`/`DispatchOffer.declineReason`, and some `AuditLog.metadata` are
attached to reservations, which anonymization keeps for fiscal aggregates. This
is the largest residual.

**G2 — Generated PDFs contain name + email.** *Closed 2026-12-15 (Tier 2), except the fiscal
age, which waits on counsel.* The voucher, invoice, and work
order embed `travelerName`, `travelerEmail`, `supplierName`, `supplierPhone`
(`packages/documents/src/data.ts`), stored at `<bookingCode>/*.pdf`
(`documents.service.ts`) under `documents/` in the bucket (`DOCUMENT_STORAGE=s3`,
production since B12) or under `DOCUMENTS_DIR` (dev). Anonymization does
not delete these. Fiscal/legal retention may require keeping invoices — a legal
call.

**G3 — Better Auth `Verification` rows and audit references.** The purge deletes
sessions/accounts/passkeys but not `Verification` (keyed by the old email) or
`AuditLog` rows referencing the user. Low volume, but a residual identifier.

**G4 — Supplier applications have no retention policy.** *Closed 2026-11-20 (Tier 3 T1a).* Applicant name, email,
phone, RTN, and free-text `message` persist indefinitely.

**G5 — Supplier PII/credentials have no erasure path.** *Closed 2026-11-20 (Tier 3 T3a–T5a: off-boarding, then erasure 30 days later).* `SupplierProfile` and the
credential object are only subject to the 30-day expiry scan, not to erasure on
off-boarding.

**G6 — Email retention is provider-dependent.** Message bodies and magic links
are retained according to the SMTP provider (Mailpit in dev, no policy).

**G7 — Logs can carry PII.** `ConsoleMailer` prints the full email text (dev
fallback); `ExpiryAlertService` logs supplier emails; the BI digest logs the
recipient. No log retention is configured. Since 2026-10-20 the request logger
redacts the session cookie, the `authorization` header and the `set-cookie`
response header (`httpLoggerOptions` in `apps/api/src/app.module.ts`); other
fields are not redacted.

**G8 — Field-level encryption for sensitive fields.** Closed for the passport
number (M2, AES-256-GCM, app-level key; key rotation needs a re-encrypt pass that
is not built). Billing-address data, when added (spec §8.2), must follow the same
pattern rather than rely on disk encryption.

**G9 — `ImportBatch.rows` may embed supplier PII** and is kept forever. *Closed 2026-11-20 (Tier 3 T2a).*

**G10 — TLS is a deployment concern.** Spec §8.2 requires TLS 1.3; the code does
not enforce it (Caddy/proxy config does). Document it in the runbook.

## 5. Recommended purge scope

Ordered by risk; all three tiers are implemented (Tier 2 on 2026-12-15).

**Tier 1 — reservation-scoped free text (implemented 2026-09-26).** During
anonymization, for every reservation owned by the traveler, overwrite free text
that is not a fiscal record:
- `Message.body` → `[redacted]` (keep the row: sender + timestamp are aggregate
  metadata),
- `WorkerMessage.body` → `[redacted]` for a worker message that names one of the
  traveler's service items (worker messages M8, 2026-11-16),
- `Review.comment` → `null` (keep the rating — it feeds CSAT aggregates),
- `Incident.description` → `[redacted]`, keep category/severity/resolvedAt,
- `ServiceItem.declineReason` / `DispatchOffer.declineReason` → `null`,
- `Reservation.customItineraryPayload` → `null` (or `{ redacted: true }`),
- delete `Verification` rows whose `identifier` equals the old email,
- overwrite or delete audit metadata that embeds an email (`supplier_application.*`).

**Tier 2 — generated documents (implemented 2026-12-15, `docs/pii-tier2-plan.md`
D1a–D6a).** Vouchers and work orders are deleted once the traveler is anonymized,
or once a supplier they name is erased; invoices and proofs of transfer are kept
through the purge and deleted at the fiscal age, a two-Super-Admin threshold that
stays "not set" (nothing fiscal deleted) until counsel names it.

**Tier 3 — separate retention policies (not the traveler lifecycle; implemented 2026-11-20 as `docs/schema-pii-tier3.md` T1a–T6a: applications 90 days after review or 12 months unreviewed, import batches after 30 days, a supplier erased 30 days after the desk off-boards them):**
- `SupplierApplication`: purge rejected/inactive applications after N months.
- `SupplierProfile` + credentials: erase on verified off-boarding. The M6
  `supplier_resources` row (equipment, not personal data) cascades with the
  profile; its confirming desk user is set null when that user is deleted.
- `ImportBatch`: purge batches after N months.

## 6. Recommended baseline controls (independent of the purge)

1. **Stop logging PII**: replace supplier-email lists with counts/IDs in
   `ExpiryAlertService`; keep `ConsoleMailer` clearly dev-only (it already is);
   never log request bodies.
2. **Redact email bodies from logs** in production pino config.
3. **Encrypt sensitive fields at rest** when passport/billing land (G8), with a
   key-management decision (KMS vs app-level).
4. **Set provider retention/DPA** for SMTP and object storage (G6).
5. **Document TLS termination** in the runbook (G10).
6. **Add a PII check to the retention purge test** so a future field cannot be
   added without a scrub decision.

## 7. Fiscal vs GDPR tension (legal)

The spec requires preserving "anonymized aggregate metrics (financial totals,
destination visit counts) for fiscal reporting" while scrubbing PII. That is
satisfiable for `PaymentReceipt`/`ServiceItem`/`Reservation` aggregates, but
invoices are themselves fiscal documents that embed the traveler's name. Whether
those must be retained (and for how long) is a legal question, not an
engineering one — flag to counsel before Tier 2.

## 8. What this review does not do

- It changes no code and no schema.
- It does not decide Tiers 2–3; those remain the owner's call (Tier 1 shipped
  2026-09-26).
- It does not cover personal data held by third parties the agency may add later
  (payment gateway, mail provider) beyond the noted provider-retention gap.
