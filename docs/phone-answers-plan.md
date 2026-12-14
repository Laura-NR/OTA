# Offer answers taken by phone (the desk's "confirmed by phone"): plan for review

- **Date:** 2026-12-13
- **Status:** Approved 2026-12-13 by the owner, P1a, P2a, P3, P4a and P5a as recommended.
  Built 2026-12-13 as §3 lists, with one correction: the booking's audit trail lists only the
  booking's own rows, never its services', so a phone answer could not show there. The
  booking's Services row says it instead ("Accepted by phone · recorded by <name> · <time>"),
  from an additive, nullable `phoneAnswer` on the desk's service item, read from the latest
  answer row (no migration). The surfaces render one dialog each, not one per row, so a live
  update to the row leaves an open dialog in place.
- **Reader:** the owner. On 2026-12-13 the owner picked readiness §3 A3's fallback, the desk's
  "confirmed by phone" action (ADR 0007, amendment of 2026-11-08), as the next item.
- **Migration:** none with the recommended choices (P2b would need one). **New dependency:**
  none. **Data change:** none. **New route:** one, `POST /service-items/:id/phone-answer`.
  **New screens:** none; a button and a dialog on three existing ones.

## 1. Today

- An offer is answered only by the worker (`POST /service-items/:id/accept` or `/decline`,
  `SERVICE_WORKER`, the worker app). An answer is recorded only while the offer the worker
  read still stands (`claimOffer`): the timer or the desk's re-dispatch can win the race, and
  then the answer is refused (409).
- The desk calls a worker at amber (75 % of the timer). The booking's Services card, the
  Dashboard's board and Ops Lite's alerts each show the worker's number as a `tel:` link. What
  the worker says on the phone cannot be written down: the desk waits for the app, or lets
  the timer run out (red, then re-dispatch).
- So a supplier with no phone running the app, no data, or no signal can never accept, and the
  booking cannot reach ASSEMBLY_AND_ESCALATION without the app. Until the field test, that is
  every supplier.
- One offer per supplier per service: a supplier who already had an offer on a service is never
  offered it again (`offerToNextCandidate` excludes them, even as the desk's preferred pick).
- A worker's answer goes into `dispatch_offers` (the reliability ledger: acceptance rate,
  response time, the dispatch floor, W-Earnings' reliability), an audit row
  (`dispatch.accept` / `dispatch.decline`, actor = the worker), a server T-Event
  (`offer_accepted` / `offer_declined`, `minutes_to_answer`), and a `/ops` socket event. An
  accept that completes the booking moves it on (`advanceIfFullyAccepted`); a decline flags it
  ACTION_REQUIRED (red).
- The worker app keeps answers given without signal and resends them. When the API refuses one,
  the app says "La central ya no esperaba esta respuesta: la oferta caducó o se retiró…".

## 2. Decisions (options and recommendation)

**P1. Which offers the desk may answer.**
- **(a) Recommended: the open offer only.** The desk records the answer of the worker it was
  offered to, while the offer is open (OFFERED), as **Accepted** or **Declined** (with a
  reason, as the app asks). It goes through the same guarded claim as the app's answer, so the
  timer, a re-dispatch or the worker's own answer can win, and the desk then gets a clear
  "this offer has changed" instead of a wrong record. A "no" on the phone stays in the ledger
  as a decline (not a timeout the worker never caused).
- (b) Accepted only. Smaller, but a "no" by phone can only become a re-dispatch, which ends the
  offer as CANCELLED and leaves the worker's answer out of the ledger.
- (c) (a) plus a late "yes" (*built 2026-12-14, the owner's later pick, without rewriting the
  ledger: `docs/late-phone-yes-plan.md`*): the timer ran out while the desk was still
  calling, and nothing has happened to the service since. The offer would go from TIMEOUT to ACCEPTED, and the booking,
  which the timeout flagged ACTION_REQUIRED, would move on when every service is taken (that
  transition exists). This rewrites a ledger row and adds a second advance path. Not
  recommended now; with (a) the desk re-dispatches to someone else, as today.
- Not offered: assigning a supplier "confirmed by phone" with no offer at all. It would skip the
  eligibility checks an offer makes (verification, credentials, province, free days).

**P2. Where "by phone" is kept.**
- **(a) Recommended: in the audit row, no migration.** The same `dispatch.accept` /
  `dispatch.decline` actions, with the staff member as actor and metadata
  `{ via: 'phone', supplierId, channel: 'desk' | 'ops_lite' }`. The booking's Services row
  then reads "Accepted by phone · recorded by <name> · <time>" (see Status). The offer row is
  written exactly as the app's answer would be, so reliability counts it: the worker did
  answer. The PII Tier 3
  purge already covers both actions (a decline's `reason` is redacted).
- (b) Two columns on `dispatch_offers` (`answered_via`, `recorded_by_user_id`). Only worth a
  migration if a report must split app answers from phone answers; none does today.

**P3. Who may record an answer.** **Recommended: Operations Admin and Super Admin**, the roles
that may re-dispatch, under the `dispatch` row of permission overrides (Administrative Support
sees the board but may not act, as today). The route joins the authorization matrix.

**P4. Where on the desk.**
- **(a) Recommended: beside every Call link**, the three places that show one for an open
  offer: the booking's Services card, the Dashboard's board row and Ops Lite's alerts. A
  "Record answer" button opens a dialog with the worker's name and the service: **Accepted by
  phone**, or **Declined by phone** with a reason (required, up to 500 characters, as in the
  app). The request carries the offer the desk was looking at (the supplier and the deadline),
  so an answer cannot land on a newer offer to someone else.
- (b) The booking's Services card only. Less to build, but the call is usually made from the
  board or from Ops Lite on a phone, so the operator would have to open the booking first.

**P5. The worker's own answer, resent after the desk recorded it.**
- **(a) Recommended: the same answer is taken as already done.** When a worker's accept (or
  decline) arrives for a service that already holds that answer from that worker, the API
  answers 200 with the same view and writes nothing. The app then shows the job, not
  "the offer expired". A different answer (a decline after the desk recorded a yes) is still
  refused, and the app's message tells the worker to call.
- (b) Leave as is: the worker who said yes on the phone and also tapped Accept without signal is
  told the offer expired or was withdrawn, while the job shows in their list.

## 3. What would be built (with P1a, P2a, P3, P4a, P5a)

- **Domain** (`packages/domain/src/dispatch`): the pure rule for a recorded answer (the offer
  must be open, the supplier and deadline must be the ones the desk read) and for a repeated
  worker answer (same answer, same worker: already done), with unit tests.
- **Schemas** (`packages/schemas/src/dispatch.ts`): `phoneAnswerSchema`, a discriminated
  union, `{ answer: 'ACCEPTED', supplierId, deadline }` or
  `{ answer: 'DECLINED', supplierId, deadline, reason }`, plus the existing
  `?channel=desk|ops_lite`. The answer is the `DispatchViewDto`, as for re-dispatch.
- **API** (`apps/api/src/dispatch`): `POST /service-items/:id/phone-answer`
  (`@Capability('dispatch')`, Operations/Super Admin). It shares `accept` and `decline`'s
  transaction, timer cancel, advance or flag, socket event and T-Event; only the actor and the
  audit metadata differ. The server T-Events `offer_accepted` / `offer_declined` gain
  `via: ['app', 'phone']`. The worker's accept and decline take P5a's repeat as done. New
  routes are added to `apps/api/test/authorization.e2e.test.ts`, with unit tests for the race
  (an offer re-dispatched or timed out between the dialog and the send: 409, nothing written).
- **Desk** (`apps/backoffice`): one `PhoneAnswerDialog` used by `booking-services.tsx`,
  `ops-desk.tsx` and `ops-lite/lite-alerts.tsx`; words in en/es/fr; the Services row's line
  for a phone answer. Existing components and tokens only (Dialog, RadioGroup, Textarea,
  Button); the gap (no artboard designs it) goes in the ADR 0006 amendment.
- **Docs:** this plan's status, ADR 0007 (the fallback is built), readiness §1 and §3 A3, the
  runbook's dispatch section, known limitations if any remain.

## 4. How it would be proved

- Unit: the domain rules; the API service and controller with the fake Prisma (accept by phone
  completes and advances the booking once; decline by phone flags it; a stale supplier or
  deadline is 409 with nothing written; the worker's repeated answer is 200 with nothing
  written; a different answer is 409); the authorization matrix (401/403 for every other role).
- Live (`RUN_DB_INTEGRATION=1`): the phone accept racing the timer and the worker's own decline
  on a real database, one winner, the ledger consistent (beside `dispatch-copies`).
- e2e: on the board, record a yes by phone for an offered service and see the booking move on;
  on the booking page, record a no with a reason and see it go red, the Services row naming
  who took it; an offer that times out with the dialog open is refused; Ops Lite at 390 px.
- Browser check at 390, 1024 and 1280 (the dialog, both desk surfaces and Ops Lite).
