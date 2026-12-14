# A worker's late "yes" taken by phone: plan for review

- **Date:** 2026-12-14
- **Status:** Approved 2026-12-14 by the owner, L1a–L5a as recommended. Built 2026-12-14 as
  §3 lists, with three differences. (1) The 409 of a refused late yes carries its reason
  (`{ error: 'LatePhoneYesRefused', refusal }`, `latePhoneYesRefusedSchema` in
  `@ota/schemas`), so the dialog can say why; it is additive. (2) The booking's return to
  dispatch is reported as `booking_state_changed` with `reason: 'redispatch'`, the code a
  re-dispatch's resume uses, so the taxonomy is unchanged. (3) The live race is two late yeses
  recorded at once (one wins, the ledger stays TIMEOUT). A late yes against a re-dispatch was
  not raced at first, because the re-dispatch itself wrote the item unguarded: a re-dispatch
  sent after a service was accepted cleared the worker and then failed on the booking's
  transition. On the owner's answer the same day, the re-dispatch is guarded and refused once
  a worker holds the service, and the live race of a late yes against a re-dispatch was added
  (one wins each round, the ledger stays TIMEOUT).
- **Reader:** the owner. On 2026-12-14 the owner picked the phone answers' follow-up P1c
  (`docs/phone-answers-plan.md`): the desk records a worker's "yes" given on the phone after
  the offer's timer ran out.
- **Migration:** none. **New dependency:** none. **Data change:** none. **New route:** none
  with L4a (the phone-answer route takes the late yes). **New screens:** none; a button and
  the existing dialog on three existing screens.

## 1. Today

- When an offer's timer runs out (`handleTimeout`), the service item becomes `TIMEOUT`. It
  keeps the worker and the deadline. Its ledger row in `dispatch_offers` becomes `TIMEOUT`, an
  audit row `dispatch.timeout` is written, the T-Event `offer_timeout` is sent, and the booking
  is flagged ACTION_REQUIRED (red).
- The desk can then only re-dispatch. That clears the worker from the item and offers it to
  the next eligible supplier, never the same one: a supplier with a ledger row on a service is
  excluded, even as the desk's own pick. So if the worker says "yes" on the phone a minute
  after the timer, the desk cannot take it.
- The phone answer (built 2026-12-13) is refused once the timer has fired, including when the
  dialog was already open (409 "not open for a response"). The worker app's own late accept is
  refused the same way.
- The Call link shows only for an OFFERED item. A timed-out row shows Re-dispatch.
- A "free on the service's days" check reads only the worker's blocked calendar days
  (`isFreeForService`), and eligibility (category, province, verification, credentials) is
  checked when an offer is made. A late yes can come hours after that check.
- Only reliability and analytics read the ledger: the dispatch floor, the desk's scorecards,
  the worker app's reliability, and Reports' operations figures (acceptance, timeout and
  response time).

## 2. Decisions (options and recommendation)

**L1. What the ledger keeps.** The 2026-12-13 plan turned P1c down because it rewrote a
ledger row.
- **(a) Recommended: the ledger keeps the timeout.** The `dispatch_offers` row stays
  `TIMEOUT`. The late yes is written to the service item (ACCEPTED, `respondedAt`) and to an
  audit row `dispatch.accept` with `via: 'phone'` and `late: true`, beside the
  `dispatch.timeout` row already there. The worker's reliability shows the timer they missed,
  as it happened. Nothing is rewritten.
- (b) Rewrite the row TIMEOUT → ACCEPTED, as the original P1c planned. The scorecard forgets
  the missed timer and the ledger no longer says what happened.
- (c) Add a second ledger row, ACCEPTED. One offer would then count twice in the scorecard
  (a timeout and an acceptance), and its response time would be zero.

**L2. Which timed-out offers.**
- **(a) Recommended:** only an item that is still `TIMEOUT` for the worker and deadline the desk
  read (the same check as the phone answer, guarded in the write, so a re-dispatch or another
  late yes wins cleanly). The service must not have started. The worker must still be
  eligible and free on the service's days, checked as when the desk names a supplier on
  re-dispatch (category, province, verified, credentials in date, calendar; the reliability
  floor does not apply). If any of this fails, the answer is 409 with the reason, nothing is
  written, and the desk re-dispatches as today.
- (b) The same without the eligibility check. Smaller, but a worker whose licence expired or
  who blocked those days since the offer would get the job.
- A late "no" is not offered: the offer has already ended, and the desk re-dispatches.

**L3. The booking.** The timeout flagged it ACTION_REQUIRED.
- **(a) Recommended: it resumes as it does after a re-dispatch.** If the booking is
  ACTION_REQUIRED and none of its other services still needs the desk (none TIMEOUT, DECLINED
  or UNASSIGNED), it goes back to DISPATCH_IN_PROGRESS (a transition that exists), and the
  usual check moves it on to assembly when every service is accepted. Both writes are guarded
  on the status read, as today. Otherwise it stays flagged. As with a re-dispatch, a booking
  the desk flagged by hand for another reason would resume too.
- (b) Only the service moves. The booking stays ACTION_REQUIRED, and the desk moves it on with
  the workbench's existing transition buttons.

**L4. Route and dialog.**
- **(a) Recommended: the same route and dialog** (`POST /service-items/:id/phone-answer`). A
  "yes" on an offer that timed out, with the worker and deadline the desk read, is recorded as
  a late yes (L2a). So a dialog opened before the timer and sent after it now records the yes
  instead of refusing it. A "no" there stays 409. A timed-out row gets its Call link back,
  plus "Record late yes…" beside Re-dispatch. The dialog shows only Accepted, with when the
  timer ran out.
- (b) A separate route (`POST /service-items/:id/late-acceptance`) and button. A dialog open
  across the timer is still refused, as today.

**L5. The T-Event.**
- **(a) Recommended:** `offer_accepted` with `via: 'phone'`, as for any phone answer. Its
  `minutes_to_answer` is past the timer, which marks it late. The taxonomy is unchanged.
- (b) No T-Event for a late yes. The analytics store would then never see the acceptance.

**Unchanged:** who may record it (Operations Admin and Super Admin, `@Capability('dispatch')`,
as for the phone answer); the worker app. After a late yes, the job shows in the worker's Jobs,
and the worker's own late accept, resent from the app, is taken as done (P5a's repeat).

## 3. What would be built (with L1a–L5a)

- **Domain** (`packages/domain/src/dispatch/offer-answer.ts`): `latePhoneYesRefusal(item,
  read, now)` (not timed out, offer changed, service started) and `bookingResumesAfter(items)`
  (L3a), with unit tests. The eligibility check reuses `canAutoDispatch`, `coversProvince` and
  `isFreeForService`.
- **Schemas:** none. The request and its answer are unchanged.
- **API** (`apps/api/src/dispatch/dispatch.service.ts`): `recordPhoneAnswer` sends a yes on a
  TIMEOUT item to a late path. The path runs the eligibility and calendar check, then a guarded
  claim (`status: TIMEOUT`, supplier, deadline), then the audit row, T-Event and socket event.
  The booking resumes (L3a) and moves on through `advanceIfFullyAccepted`. No timer is
  cancelled (none is left). The desk item DTO keeps `workerPhone` for a timed-out item (it
  already carries the supplier's number). The authorization matrix already lists the route; the
  unit tests cover the new 409s.
- **Desk** (`apps/backoffice`): `PhoneAnswerDialog` takes a `late` target (Accepted only, the
  time the timer ran out). The timed-out rows in `booking-services.tsx`, `ops-desk.tsx` and
  `ops-lite/lite-alerts.tsx` show the Call link and "Record late yes…". Words in en/es/fr;
  existing components and tokens only. The Services row's "Accepted by phone" line already
  reads the latest answer row.
- **Docs:** this plan's status; `docs/phone-answers-plan.md` (P1c built); ADR 0007; readiness
  §1 and §3 A3; the runbook's dispatch section; the design plan's Progress table and the ADR
  0006 amendment for the button.

## 4. How it would be proved

- Unit: the domain rules; the service with the fake Prisma. A late yes on the last open service
  resumes and advances the booking once. A late yes with another service still timed out keeps
  the booking flagged. A re-dispatched item, a changed deadline, a started service, an expired
  credential or a blocked day each give 409 with nothing written. A late "no" is 409. The
  ledger row stays TIMEOUT. The worker's resent accept afterwards is 200 with nothing written.
- Live (`RUN_DB_INTEGRATION=1`): a late yes racing a re-dispatch of the same item on a real
  database. One wins, and the item and ledger agree.
- e2e: on the board, let an offer time out, record a late yes, and see the booking move on to
  assembly, the ledger row still TIMEOUT. On the booking page, a dialog opened before the
  timer and sent after it records the yes. Ops Lite at 390 px.
- Browser check at 390, 1024 and 1280 (the button and dialog on the three surfaces).
