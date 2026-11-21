# Business terms from the desk: decisions for review

- **Date:** 2026-11-21
- **Status:** Proposed. Nothing is built until the owner approves (AGENTS.md Article 2: it
  changes how prices, refunds and payouts are decided, and what the desk may change at
  runtime).
- **Reader:** the owner.
- **Source:** `docs/production-readiness.md` §4 ("manifest editing beyond the feature flags"),
  `docs/schema-m9-settings.md` D8 (option (b), the flags, was built 2026-10-31; the read-only
  Manifest tab is option (a)).
- **Migration:** none with the recommended options (B2a): the overrides ride on the existing
  `operating_settings.values` JSON, like the flags.

## 1. Today

- The agency's business terms live only in `tenant/agency.config.json`: child bands and fees
  (`pricing`), deposit and cancellation scales (`policies`), proposal validity, response hours
  and planning fee (`proposals`), the custom builder's rates (`customBuilder`), the concierge fee
  and seats (`concierge`), the worker pay office and sessions (`workerPayouts`), the card
  surcharge (`payments.cardFeePercent`) and the emergency contacts (`emergencyContacts`).
- Almost all of them are placeholders (readiness §4). Changing one is a commit, a new tag and a
  deploy. Settings › Manifest shows them read-only.
- The desk already changes two things at runtime, with two Super Admins per change: the
  thresholds (payment window, refund limits, pay rule, currency spread…) and the eight feature
  flags, stored as versions in `operating_settings`.
- About 26 API reads and 10 storefront pages read these terms from the file; the documents
  (voucher, work order, invoice) and the emails take them through the API.

## 2. Decisions (options and recommendation)

**B1. Which terms become editable.**
- **(a) Recommended.** The money and service terms the agency revises in normal operation:
  `pricing`, `policies`, `proposals`, `customBuilder` rates, `concierge` (fee, seats, ticket
  days, placeholder/published), `workerPayouts` (office, sessions, placeholder/published),
  `payments.cardFeePercent` and `emergencyContacts`.
  **Stay in the file:** the agency's identity (name, MINTUR licence, branding, theme, locales),
  the **bank details** (an IBAN changed from a browser is the usual payment-diversion fraud; a
  commit and a deploy is the stronger control), `staff.allowedEmailDomains` (a security
  control), the disruption scenarios and every legal or content text (counsel-versioned).
- (b) Money terms only: `pricing`, `policies`, `proposals`.
- (c) (a) plus the bank details and the disruption scenarios.

**B2. Where the overrides live.**
- **(a) Recommended.** A `terms` object inside the same thresholds document
  (`operating_settings.values`), absent by default. No migration; one proposal may change
  thresholds, flags and terms together, and the existing rule of one pending version at a time
  covers all three.
- (b) A separate versioned table for terms (a migration), so a terms proposal does not wait
  behind a pending thresholds one.

**B3. How an override applies.**
- **(a) Recommended.** Section by section: an overridden section (say, the cancellation
  scales) replaces the file's section whole; a section not overridden keeps following the file.
  "Back to the file" per section. The desk shows each change against the version in force and
  against the file.
- (b) Field by field, merged into the file's values. Harder to read for lists (bands, fees,
  sessions) and to explain in an approval.

**B4. Bookings already made.**
- **(a) Recommended.** Same as a file change today: prices already frozen on a booking's price
  lines stay; a refund computes with the scale in force on the day it is requested and records
  the band it used; a proposal already sent keeps its validity date; new pay sessions apply from
  the next pay day. The approval dialog says so.
- (b) Freeze each booking's deposit and cancellation scale when it is booked, so a later change
  never reaches it. Needs a migration (frozen policy columns) and its own doc.

**B5. Who changes them.**
- **(a) Recommended.** As thresholds and flags: a Super Admin proposes with a reason, a second
  Super Admin approves; Operations Admins read; each version is in the audit log.
- (b) One Super Admin for terms, as they are not security settings.

**B6. How the apps read them.**
- **(a) Recommended.** The API resolves every read through `OperatingSettingsService` (the file
  merged with the applied `terms`). The public `GET /tenant/config` answers with the terms in
  force (same shape, so nothing that reads it breaks), and the storefront reads them from it
  with the 60-second cache its flags use, instead of the file.
- (b) A new public `GET /tenant/terms`, leaving `/tenant/config` as the file.

## 3. What lands (B1a–B6a)

- `@ota/schemas`: the `terms` overlay (each section reuses the manifest's own schema, so the
  same bounds apply), its diff keys, the DTO.
- `@ota/domain`: `termsInForce(file, overlay)`, section by section, with unit tests.
- API: `OperatingSettingsService.terms()`; the 26 reads moved to it (each with its existing
  tests); `/tenant/config` answers with the terms in force; the proposal and approval routes
  take `terms` (RBAC matrix unchanged: same routes).
- Desk: Settings › **Business terms** (en/es/fr): a form per section, the comparison with the
  file, "Back to the file", in the same propose/approve flow as Thresholds. Settings › Manifest
  marks the overridden sections.
- Storefront: the 10 pages read the terms through the API.
- e2e: two Super Admins change the child band and the cancellation scale, a booking prices with
  the new band, the Manifest tab shows the override, then back to the file.

## 4. Not in this batch

- Bank details, branding, legal and content texts, disruption scenarios (B1).
- Freezing policies per booking (B4b).
- Editing terms in the worker app or Ops Lite.
