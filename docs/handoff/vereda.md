# Handoff — vereda — updated 2026-12-19 (e2e specs book their own departures)

## Goal

The owner's latest pick (2026-12-19, from the status report's candidates): stop the e2e specs
depending on the seed's 2027-02-13 departure. Before it (2026-12-18): a "refresh prices" action on the Booking form's
refusals that keeps what the form holds. Built the same day as "Load the changes", after
patching two new audit advisories (the owner's choice). Before it (2026-12-15, evening): say
the Booking form's 409s in the traveler's language (known limitation "Price under the locks"). Before it, PII Tier 2:
the owner's pick (2026-12-15): the retention of generated documents (vouchers,
work orders, invoices) and proofs of transfer, `docs/pii-tier2-plan.md` approved D1a–D6a as
recommended, and built the same day. Before it, S4 of `docs/socket-fanout-plan.md` (2026-12-15)
and the late yes by phone (2026-12-14).

## State

- **Specs on their own departures (2026-12-19):** `4beb5d4`. `storefront-packages`,
  `storefront-telemetry` and `travel-party` no longer use the seed's departures: each upserts
  its own on trinidad-heritage-trail at `daysFromToday` (180; 190 and 192; 185), selects it
  by id, deletes it in `afterAll`, and dates the child's birth from the trip (eight on the
  start day), so the desk's "Child · 8" and the €726/€796 totals hold on any date. The
  telemetry spec picks the later of its two, so the pick is always a change from the form's
  default (the earliest open departure). Taken offsets: 150 (display-currencies,
  payment-schedule), 170/172 (refusals), 180, 185, 190/192. The status review's docs were
  committed as `e542ba6`.
- **Load the changes (2026-12-18):** `79d8b5b` storefront + words, `f922a61` e2e. In
  `apps/storefront/src/components/booking/booking-flow.tsx` a parsed refusal sets `refusal`
  beside `error`; the review shows a `secondary` "Load the changes" Button under the Alert
  (`loadChanges`: `startTransition(() => router.refresh())`, `useRouter` from
  `@/i18n/navigation`). An effect on the transition's end drops what the refusal withdrew
  (departure → `''`, tier → `null`, signatures → `''` on `StatementChanged`; a changed consent
  text is a new group key and an inactive extra leaves `offeredExtras` by itself), calls
  `go(REFUSAL_STEP[code])` and sets `notice`, an `info` Alert in `stepHead`
  (`booking.review.loaded.<code>`). Step 1's select shows a disabled `departure.placeholder`
  option when none is chosen; step 2's Continue needs a stay when the package has tiers
  (`stay.pick`). The page reads the terms with `getFreshTerms()` (`lib/features.ts`, apiFetch
  `/tenant/config`, no cache), like `getPackage(…, { fresh: true })`. The seven
  `booking.review.refused.*` texts now say "Load the changes" instead of "Reload the page".
  `e2e/storefront-booking-refusals.spec.ts` owns departures at `daysFromToday(170)` and `(172)`.
- **Advisories patched (2026-12-18):** `a2bda9c`: vite 8.3.6 → 8.3.8 (GHSA-p4f5-76q4-ffq7;
  8.4.x was under two weeks old), semver 7.8.5 → 7.8.6 (GHSA-rfgr-cjwv-66j6) with a
  `bullmq>semver: 7.8.6` override in `pnpm-workspace.yaml` (bullmq 6.3.8 pins it exactly).
  `pnpm audit --prod` is back to the 7 deferred entries.
- **Booking refusals localized (2026-12-15):** `2f21fa3` schemas + API + API tests, `9b84db5`
  storefront + words, `8e6b7a6` e2e. Every 409 of `POST /me/reservations/package-booking` names
  itself in `error` (`bookingRefusalSchema` in `packages/schemas/src/booking.ts`):
  `PriceChanged` (as before, plus `currency`), `DepartureClosed`, `DepartureFull`,
  `TierWithdrawn`, `ExtraWithdrawn` (`bookingRefused` in `apps/api/src/travelers/departure-seats.ts`,
  shared with the desk's party edit), `StatementChanged` (`plan`), `ConsentChanged`
  (`ConsentsService.requireText`, shared with the consent route). The English `message` is
  unchanged. `booking-flow.tsx` parses `bookingRefusedSchema` and shows
  `booking.review.refused.<code>` (es/en/fr; the new total via `formatMoney` in the refusal's
  currency); anything else keeps the old fallback. `e2e/storefront-booking-refusals.spec.ts`
  owns a departure at `daysFromToday(170)`.
- **PII Tier 2 (2026-12-15):** `a3b4e79` plan, `60789d9` domain, `23e3707` schemas + API,
  `1f59ff4` desk, `70961bf` e2e, `b3d3d30` docs. Rules: `packages/domain/src/retention/tier2.ts`
  (`planBookingDocumentPurge`, `fiscalAgePassed`, `proofPurgeDue`; trip papers VOUCHER,
  WORK_ORDER, EMERGENCY_CONTACT; fiscal INVOICE, RECEIPT). The threshold
  `fiscalDocumentRetentionYears` (3–15, `null` = not set, the default) is in the operating
  document; the desk's only nullable threshold (`nullable` on its `ThresholdField`).
  `apps/api/src/retention/document-retention.service.ts` is the scan's last step (after Tier 3's
  erasure): per booking, delete files (`DocumentStorage.delete`, new; proofs through
  `ObjectStorage.delete`), then rows and one `documents.purged` audit row
  (`{reasons, counts}`, `PAYMENT_PROOF` for proofs) in one transaction; a failed file keeps its
  rows. `DocumentsService.generate` refuses an anonymized traveler's booking (409
  `DocumentsRetired`); `GET /reservations/:id/documents/retention` (ops read, in the RBAC matrix)
  feeds the desk. The restore CLI `retention-scan.ts` builds the sweep too. Desk:
  `components/document-purges.tsx` on the booking page and Bookings › Documents, Regenerate's
  `refused`, Retention's `data-document-rules` paragraph, Thresholds › Customers' field; words
  in `backoffice.documents.retention.*`, `backoffice.unavailable.documentsRetired`,
  `backoffice.retention.{documentRules,fiscalKept,fiscalAge}`, thresholds `labels`/`used`/
  `units.years`/`units.notSet`/`boundsOrNotSet`. Deviations from the plan's §3 are in its §6
  (one new route; no scan counts on the desk; erasure removes only papers rendered before it;
  shared file names).
- **S4, socket polling across API copies (2026-12-15):** `a7dcedd` plan, `aebba49` build,
  `200c3f1` a smoke-script fix. `deploy/caddy/Caddyfile`, the desk's host: `/socket.io/*` is
  a `reverse_proxy` block with `dynamic a api 3001 { refresh 5s }`, `lb_policy cookie ota_lb`
  and `fail_duration 10s`, plus a deferred `header /socket.io/* >Set-Cookie …` that turns
  Caddy's `SameSite=None` into `Lax` (the owner's choice; Caddy has no option for it). The
  cookie's value stays an unkeyed hash of `<ip>:3001` (owner's choice). `compose.prod.yml`
  `api.deploy.replicas: ${API_REPLICAS:-1}`; `.env.production.example` documents it,
  commented out. `deploy/smoke.sh` checks that the handshake sets `ota_lb` with `SameSite=Lax`,
  and that 16 concurrent desks (handshake, then a close packet `1` on the sid) all get `ok`.
  Docs: runbook ("Live updates across API copies", new "More than one API copy"),
  deployment plan §12.3, the fan-out plan's status, readiness §1/§4 (the cookie for counsel's
  list), known limitations, decision log. The other API routes still name `api:3001`
  (plain HTTP, any copy).
- **Re-dispatch guard and deposit dates (2026-12-14, the owner's answers):** `2c37b85`
  domain (`isRedispatchable` in `offer-answer.ts`) + schemas (`redispatchRefusedSchema`) +
  API + unit + live race, `33c84be` desk words, `9fc9c9b` e2e, `16a5a23` deposit specs.
  `DispatchService.reassign` now refuses an ACCEPTED/FULFILLED item (409
  `{error:'RedispatchRefused', refusal:'not_open'}`), asserts the booking's transition before
  writing, claims the item with an `updateMany` guarded on the status, supplier and deadline
  read (`offer_changed` when it lost), cancels the read offer's timer only after the claim,
  and moves the booking with a guarded `updateMany`. The drawer and Ops Lite's inline
  re-dispatch show `backoffice.dashboard.panel.refused.*`. The two deposit specs now date
  their bookings `daysFromToday(150)` (`e2e/fixtures.ts`); display-currencies creates and
  deletes its own departure on trinidad-heritage-trail and asserts the booking used it.
- **Late yes by phone (2026-12-14):** `db22916` plan, `54ad09f` domain
  (`latePhoneYesRefusal`, `resumesAfterLateYes` in `offer-answer.ts`), `ee72b77` schemas + API
  + unit + live race, `4bdd24f` desk, `78c436e` e2e. `recordPhoneAnswer` sends an ACCEPTED on
  a TIMEOUT item to `recordLatePhoneYes` (`apps/api/src/dispatch/dispatch.service.ts`): refusal
  rule, then `isEligible` + `dispatchFacts().isFree` (no reliability floor), then a guarded
  `updateMany` on `status: TIMEOUT` + supplier + deadline, an audit `dispatch.accept` with
  `{via:'phone', supplierId, channel, late:true}`, `offer_accepted` via phone, then
  `resumeAfterLateYes` (ACTION_REQUIRED → DISPATCH_IN_PROGRESS, guarded, T-Event reason
  `redispatch`) and `advanceIfFullyAccepted`. The ledger row is never touched. A refused late
  yes is 409 `{error:'LatePhoneYesRefused', refusal}` (`latePhoneYesRefusedSchema`). A DECLINED
  on a TIMEOUT item is still 409 "not open". Desk: `PhoneAnswerTarget.late`, the button's
  `late` prop, the late dialog (no radios, "Record their yes"), the Call link back on timed-out
  rows, Ops Lite's red card; words `backoffice.phoneAnswer.{openLate,openLateFor,lateTitle,
  lateDescription,recordLate,refused.*}`.
- **Phone answers (2026-12-13):** `7363509` domain + schemas + API, `b1f8c1e` desk,
  `7d60d80` e2e, docs `356122b`/`07e073d`. `POST /service-items/:id/phone-answer`
  (`DispatchService.recordPhoneAnswer`, Operations/Super Admin, `@Capability('dispatch')`)
  takes `{answer, supplierId, deadline[, reason]}` (`phoneAnswerSchema`) and `?channel=`; the
  pure rules are `packages/domain/src/dispatch/offer-answer.ts` (`phoneAnswerRefusal`,
  `offerAnswerDecision`, `standingPhoneAnswer`). The worker's accept/decline and the desk's
  answer share `recordAnswer` (claim, offer row, audit, T-Event with `via`, timer cancel,
  advance or flag, `/ops` event). A worker's answer that repeats what the item holds is 200 with
  nothing written. The desk's service item carries `phoneAnswer` (from the latest
  `dispatch.accept`/`.decline` audit row, `apps/api/src/dispatch/recorded-answers.ts`). Desk:
  `components/phone-answer.tsx` (`PhoneAnswerButton`, one `PhoneAnswerDialog` per surface) in
  `booking-services.tsx`, `ops-desk.tsx`, `ops-lite/lite-alerts.tsx` (amber cards only: red
  ones are not open); words in `backoffice.phoneAnswer` and
  `backoffice.reservation.services.phone*`.
- **Dev Redis cleaned (2026-12-13, the owner's yes):** the 97 `dispatch-test-*` queues and the
  `probe-skip-*` key (389 keys) were deleted; `dbsize` went 449 → 60.
- **Pushed, not merged:** the owner pushed `vereda` on 2026-12-19 (`origin/vereda` is
  `1f38b25`); its 180 commits since the 2026-11-20 merge are not in `main`.
- **Status review (2026-12-19):** `docs/status-report-2026-12-19.md`, read-only, no code
  change. It recommends a feature freeze in favour of launch readiness and, in its §4, agent
  tasks the owner may pick.
- **Test hardening (2026-12-13):** `75dbcc1` `e2e/payments.spec.ts` awaits Mark paid's
  confirm answer and reads E2E0001 (CONFIRMED, one PAID receipt) instead of the page's
  "CONFIRMED" text, which the desk shows as a transition button from PENDING_PAYMENT.
  `113532f` `e2e/storefront-shared-layout.spec.ts` fetches each path once (anonymous,
  discarded) before the compared signed-in and anonymous fetches. `c49ab7e`
  `apps/api/test/dispatch.bullmq.integration.test.ts` closes the scheduler and obliterates its
  `dispatch-test-<ms>` queue in `finally` (older leftovers deleted, see above). The commit
  message's "5 per run" counted a short-lived fifth key seen right after a run; 4 last.
- **Crash take-over test fixed (`dad3d25`):** the poll waits 105 s (was 75 s),
  the test 120 s, and the comment names the two BullMQ timings below; `docs/runbook.md`
  "Scheduled jobs" now says a crashed scan is taken over "within 30 to 90 seconds" (was "about
  a minute"). Cause, proven: BullMQ's stalled check sets `stalled-check` for `stalledInterval`
  (30 s) and the same worker's next pass comes from a `setTimeout(30 s)` started after the
  reply; both count whole milliseconds, so a pass can reach Redis while its own previous key is
  still set and skip (4–12% of passes measured). In the test the dead copy's key always costs
  the first pass, the 30.8 s pass marks the job and the 60.8 s pass frees it (third run at
  61.1 s); when that pass skips, the job is freed at 90.8 s and `runs` is 0 at 75 s. At most one
  pass in a row can skip (a skipped pass sets no key), so ~91.5 s is the bound.
- **Booking advance guarded (`c8fc338`):** `advanceIfFullyAccepted`
  (`apps/api/src/dispatch/dispatch.service.ts`) writes ASSEMBLY_AND_ESCALATION with an
  `updateMany` guarded on the status it read and stops (no audit, no event) when no row moved.
  Before, an unconditional `update` let two accepts of a booking's last two items advance it
  twice, and overwrote a desk move (CANCELLED, ACTION_REQUIRED) made between the read and the
  write. Proofs: `dispatch.service.test.ts` "leaves a booking the desk moved…" and
  `dispatch-copies.integration.test.ts` "advances a booking once…" (20 rounds).
- **Currency race fixed (`44d7134`):** in `e2e/display-currencies.spec.ts` the GBP deposit
  test retries the Mark paid click only until it sends the confirm (`page.waitForRequest`,
  3 s per try), then awaits that request's response before the Prisma read, and asserts the
  row is CONFIRMED. The confirm's answer comes after the rate lock (first transaction), the
  transition and the PDFs (`ReservationsService.transition` awaits `documents.generate`), so
  nothing is in flight when the test reads or ends.
- **Cookie settings as built (`ccf18b5`):** `STORED` in
  `apps/storefront/src/app/[locale]/legal/cookies/page.tsx` gains `compare`
  (`COMPARE_SELECTION_KEY`, now in `lib/compare-limits.ts`, the server-safe module, and read by
  `compare-selection.ts`), `offlinePage` (`OFFLINE_SHELL_CACHE`, new in `lib/offline-kit.ts`;
  `public/sw.js` keeps its own `SHELL_CACHE`) and `offlineKit` (`OFFLINE_KIT_CACHE`), all
  essential; words in `cookies.items.*` (en/es/fr). `e2e/storefront-telemetry.spec.ts` checks
  the three cells and that the browser holds `ota-shell-v1`. Flagged, not changed: the tenant's
  privacy paragraph on cookies (`tenant/messages/en.json`, agency copy for counsel) does not
  mention the currency cookie, the Compare selection or the offline caches; an empty `ota-kit-v1` can come back after sign-out (known limitations), which the
  row's "until you remove the kit or sign out" does not mention, since it holds no trip.
- **Scheduled jobs as built:** every BullMQ worker is created with `autorun: false` and started
  by `startWorker` (`apps/api/src/common/redis.ts`) once its handler is registered. The five
  scan schedulers (`bullmq-*.scheduler.ts`) set their queue's global concurrency to 1. A
  dispatch timer is one job per offer, `<serviceItemId>-<deadline ms>`, carrying the deadline;
  `cancelTimeout` uses `queue.remove`, which does not throw on a running job. In
  `dispatch.service.ts`, `handleTimeout`, `claimOffer` (accept, decline) and `flagReservation`
  write with a guarded `updateMany` and stop when the row has moved on.
- **Message threads as built:** all four scrolling threads are one named Tab stop before the
  reply field. `apps/storefront/src/components/message-thread.tsx` and the desk's
  `message-thread.tsx`: `role="region"`, named by the new `conversation` key
  (`account.messages`, `backoffice.messageThread`, en/es/fr). `worker-thread.tsx` and
  `ops-lite/lite-inbox.tsx`: the `<ol>` itself, still a list named "Messages", with an explicit
  `role="list"` and `rounded-md` for the ring. Words in the ADR 0006 amendment 2026-12-11.
- **Socket fan-out as built:** `SOCKET_FANOUT` (`local` default, `redis`) decided in
  `apps/api/src/realtime/socket-fanout.ts` (`socketFanoutSettingFromEnv`; `redis` throws
  without `REDIS_URL`, any other value throws). `RedisSocketFanout` publishes
  `{origin, room, event, data}` on `ota:socket:ops` / `ota:socket:conversations` (publisher:
  500 ms command timeout, no offline queue; subscriber on its own connection, resubscribed by
  ioredis) and drops its own origin and malformed messages; failures log once a minute and
  never throw. The global `RealtimeModule` provides `SOCKET_FANOUT` (`realtime.tokens.ts`)
  and closes it in `onApplicationShutdown`. Both gateways emit locally, then `send`; their
  `afterInit` registers `onRemote`, accepting only their own room/event kinds. The adapter
  stays in memory, so `dropRefusedSockets` is still per process. `compose.prod.yml` sets
  `redis`; `turbo.json` passes it through; dev and e2e stay `local`.
- **Advisories:** `pnpm audit --prod` shows the same 7 as 2026-12-09, all deferred (decision log).
- **Rate-limit store (2026-12-02)** and **readiness timeout (2026-12-06)** as built: see
  `docs/rate-limit-store-plan.md`, `apps/api/src/health/redis-health.ts` and the decision log.
- **Deps:** engine.io 6.6.13, socket.io-adapter 2.5.9, ws 8.23.1 / 7.5.14, cross-spawn 7.1.2,
  terser 5.51.4, node-forge 1.4.4, plus the `engine.io-client>ws: ^8.23.0` override.

## Verified

Specs on their own departures (2026-12-19, `4beb5d4`):

- Session start: `pnpm audit --prod` showed the same 7 deferred entries; nothing new.
- `pnpm lint`, `pnpm format:check` exit 0; a strict `tsc --noEmit` over the three specs exit 0;
  `TURBO_FORCE=true pnpm typecheck` 34/34, `… test` 31/31 (1862 passed, 107 skipped, 0
  failed), `… build` 19/19.
- The old specs with trinidad-heritage-trail's `leadTimeDays` at 100 (the seed's departures
  past the lead time, as from 2027-02-12): `storefront-packages` failed (no Departure select)
  and `storefront-telemetry`'s Booking form test timed out on option `nth(1)`. The new specs:
  9/9 on a fresh stack with the lead time at 2, and 9/9 again at 100; it is back to 2.
- The three with `storefront-booking-refusals`, `display-currencies` and `payment-schedule`
  (`--project=default`, fresh stack): 14/14; afterwards the package holds only the seed's two
  departures.
- Not run: the full `pnpm e2e` (about 2 h; only these three spec files changed) and the live
  integration tests (no API or package code changed). Nothing visual was built, so no
  browser check at 390/1024/1280.
- The owner's dev stack was restarted with the Task 0 settings (`setsid nohup … &`):
  `/health/ready`, `/en`, `/login` answer 200.

Load the changes (2026-12-18, `a2bda9c`…`f922a61`):

- Session start: `pnpm audit --prod` listed 9: the 7 deferred plus vite GHSA-p4f5-76q4-ffq7
  and semver GHSA-rfgr-cjwv-66j6. After `a2bda9c`: the 7 deferred only.
- `pnpm lint`, `pnpm format:check` exit 0; `TURBO_FORCE=true pnpm typecheck` 34/34, `… test`
  31/31 (1862 passed, 0 failed), `… build` 19/19 (with the cached-pages check).
- `pnpm e2e --project=default e2e/storefront-booking-refusals.spec.ts` on a fresh stack: 1/1
  (the French price refusal, "Charger les modifications", the review with 670 € and the boxes
  ticked; the closed departure back to step 1 with "Choisissez une date", then the spare date
  and the travelers kept to step 4; 650 € on review; no booking).
- Full `pnpm e2e` (seven projects, 245 tests, 1.8 h): 241 passed, 3 skipped, 1 failed:
  `storefront.spec.ts:6` (URL stayed on `/en/destinations`, the same late-run stall as the
  last two runs). At the end the desk's `next-server` held about 10 GB and the storefront's
  had restarted. After killing by port PID and deleting `.next`, `storefront.spec.ts` alone:
  4/4.
- Live: `RUN_DB_INTEGRATION=1 REDIS_URL=redis://localhost:6379 pnpm exec vitest run
  test/*.integration.test.ts` from apps/api: 25 files, 106/106.
- Browser at 390, 1024 and 1280 (a throwaway spec against the owner's restarted stack,
  deleted; its departures removed, 0 left): no sideways scroll; refusal 14/20 px error-700;
  the action 16/24 px, 40 px tall with a mouse; the notice 14/20 px info; screenshots of the
  refusal and the notice looked at (390 and 1024 / 390 and 1280).
- The owner's dev stack was restarted with the Task 0 settings (`setsid nohup … & `):
  `/health/ready`, `/en`, `/login` answer 200.

PII Tier 2, earlier the same day. All on 2026-12-15. PII Tier 2: `a3b4e79`…`b3d3d30`. (S4 and its smoke fix, `a7dcedd`,
`aebba49`, `200c3f1`, were verified earlier the same day; see `f1ed4db` and git.)

- Session start: `pnpm audit --prod` showed the same 7 deferred entries (by GHSA id); nothing new.
- Unit: `packages/domain` `retention-tier2.test.ts` 16/16; the API's
  `document-retention.service.test.ts` (5), `documents.service.test.ts`, the retention tests
  and the RBAC matrix (`GET .../documents/retention` as opsRead) pass.
- `pnpm lint`, `pnpm format:check` exit 0; `TURBO_FORCE=true pnpm typecheck` 34/34, `… test`
  31/31 (1861 passed, 107 skipped, 0 failed), `… build` 19/19.
- Live: `RUN_DB_INTEGRATION=1 REDIS_URL=redis://localhost:6379 pnpm exec vitest run
  test/*.integration.test.ts` from apps/api: 25 files, 106/106 (the new
  `document-retention.integration.test.ts` 4/4: files deleted from a temporary folder, the
  regenerated voucher's shared file kept, the invoice and proof gone at fiscal age 3,
  regeneration refused). Before it, a read-only check: the dev DB had 0 bookings or proofs
  the scan would touch, and the fiscal age is unset.
- Full `pnpm e2e` (seven projects, 2.1 h): 234 passed, 3 skipped, 7 failed, all late-run
  dev-server stalls (`goto`/`evaluate` timeouts, `ERR_ABORTED`): `storefront.spec.ts:6` (URL
  stayed on `/en/destinations`), and `responsive.spec.ts` on `ds07-414` (Home), `ds07-768`,
  `ds07-1024`, `ds07-1440` (customer pages), `ds07-1024` (Ops Lite), `ds07-1440` (desk pages).
  Both Next servers had restarted mid-run (storefront at 2.2 GB). After `kill -9` and deleting
  `.next`, the two files alone on those five projects: 31 passed, 1 skipped, 0 failed. The new
  `document-retention.spec.ts` passed 2/2 in the full run.
- Browser at 390, 1024 and 1280 (a throwaway spec, deleted, fixtures removed): the purge note
  and the refused Regenerate (aria-disabled plus the reason) on the documents page and the
  workbench, no horizontal overflow; note 14/20 px secondary, reason 12/16 px muted.
- The owner's dev stack was restarted with the Task 0 settings, detached (3001 `/health/ready`,
  3000 `/en`, 3002 `/login` answer 200).

## Assumptions & unknowns

- **PII Tier 2 (2026-12-15):** the fiscal age stays "not set" until counsel answers, so no
  invoice or proof has been deleted anywhere; counting from the end of the calendar year in UTC
  is the build's reading of D2a. The sweep never ran on the server or the provider's S3 (live
  test: Postgres, a folder, in-memory objects). A traveler who never completes a booking never
  enters the lifecycle, so their documents stay (known limitations).
- **Not guarded, recorded in known limitations:** a forced scan (`POST`) beside a scheduled one,
  and a copy cut off from Redis for over 30 s in the middle of a scan, can send an email twice;
  a daily scan due while every copy is down is skipped (runbook "Scheduled jobs").
- **Two copies behind Caddy ran only on a local rig** (2026-12-15), never on the server, and
  `API_REPLICAS` stays 1 until D24. One smoke-section run right after the first scale-down to
  one copy failed once; it was not reproduced in 17 later runs (three scale-downs, a `stop`, two
  `kill`s) and its cause is unknown. Caddy logged no proxy error.
- Events published while a copy's subscriber is reconnecting are lost to that copy (S3a, by
  design); the desk does not re-read its board on its own socket's reconnect (unchanged).
- Anything that can publish on the production Redis can push an event of a gateway's own
  kinds to desks (the same trust as BullMQ job data); the gateways refuse other rooms/events.
- The proof left mute/unmute audit rows (ending unmuted) in the dev database; its four
  messages on DEMO0001 were deleted after they broke the axe spec (Verified).
- **The threads were not tried in Safari or with a screen reader** (neither is here): Chromium
  focuses any scroller by itself, so the proof that the fix matters elsewhere is the axe rule.
  The explicit `role="list"` is for Safari's dropped list semantics, also untested here.
- **A half-open Redis connection** (the peer gone without a reset) is not tested: readiness
  answers 503 within ~1 s, but whether it reports `up` again before the OS gives up on the dead
  socket depends on ioredis's keep-alive. A paused Redis (tested) recovers at once.
- **Shutdown on a stalled Redis still takes the 10 s forced exit** (seen 2026-12-06 with the
  dev Redis paused: exit 1 after 10.1 s): the BullMQ closes wait on Redis. The health client's
  own close is bounded now; the rest is the designed safety net, not changed.
- Better Auth groups IPv6 addresses by /64 in its keys (the live run showed `::1` as
  `0000:…:0000`); its own behaviour, unchanged by the store.
- The Socket.IO path's new engine.io/ws versions are proven by the e2e socket specs (escalation,
  messaging, desk alerts) in the full e2e run, not by a separate check.
- B12: regenerating a booking's documents writes the same key (`<code>/<type>-<n>.pdf`) and
  adds new rows, so older rows read the newest file (as on disk before; unchanged). With
  provider versioning on, the old bytes stay as object versions.
- `/health/ready` does not check object storage: an unreachable bucket shows only as failed
  downloads and emails without attachments (logged). Not in the plan.
- The off-site backup now needs a second copy of the bucket's keys in `backup.env`; on the
  server, keys limited to read/write on that bucket are the owner's choice at the provider.
- `pnpm e2e` ran on `DOCUMENT_STORAGE=local` (the dev default); see Verified for the S3 run.
- The `ota_currency` row's words are the agent's, in the style of the other rows; the cookie
  words are on counsel's list (readiness §4).
- MINTUR's definitions are unconfirmed (a question for counsel or the agency): every traveler
  in `partySize` is a guest-night, infants included; arrivals by start day; per-seat
  nationality.
- A trip cancelled while `IN_PROGRESS` drops out entirely (nothing records the day it ended).
- A desk-intake booking stays at `partySize` 1, and its nationality is the account holder's,
  until its party is entered.
- From earlier: D24 on the 4 vCPU trial server is the real load test; the cacheable-pages build
  check proves slug routes only up to a kept 404; the 500 page is checked by hand only.

## Traps

- **`pnpm update <name>@<range>` ignores the range for a transitive-only package**
  (2026-12-18): `pnpm update -r 'vite@~8.3.8'` still took vite to the newest 8.x (8.4.4, three
  days old, with a new rolldown). Pin by adding a temporary `overrides` entry, `pnpm install`,
  then remove it and `pnpm install` again: the lockfile keeps the pinned version while it
  satisfies every range. A package that pins its dependency exactly (bullmq → semver 7.8.5)
  needs a lasting `<parent>>dep` override.
- **Next's route announcer speaks after `router.refresh()`** (2026-12-18): it is a
  `role="alert"` outside `<main>` that takes the page's h1 as text after a refresh, so
  `page.getByRole('alert').filter({ hasText: /\S/ })` matches it once a spec refreshes. Scope
  e2e alert and status locators to `page.locator('main')`.
- **Regenerated documents share file names** (2026-12-15): `generate` writes
  `<bookingCode>/<type>-<n>.pdf` and adds rows each time, so older rows point at the newest
  file. Deleting a file because one row is due can remove a newer row's file: decide per file
  name (`planBookingDocumentPurge`), never per row. Erasure's "rendered before" rule exists for
  the same reason: without it, a voucher the desk regenerates after a supplier's erasure would
  be deleted again every morning.
- **Playwright will not click an `aria-disabled` button** (2026-12-15): `unavailableReason`
  buttons fail actionability ("waiting for element to be … enabled") and the test times out.
  To prove a refused action sends nothing, `click({ force: true })` and watch the requests.
- **Thresholds live at `/settings?tab=thresholds`**: plain `/settings` opens Users & roles, so
  a threshold row is not on the page.
- **`fakeOperatingSettings()` gives the real defaults**: the new fiscal age is `null`, so a
  hand-built `DocumentRetentionService` in a test deletes nothing fiscal unless the test passes
  `{ fiscalDocumentRetentionYears }`. `RetentionService` gained an eighth constructor argument;
  `retention.integration.test.ts` and `src/cli/retention-scan.ts` build it by hand.

- **Polls in series never show the two-copy bug** (2026-12-15): with `reverse_proxy
  api:3001` and two copies, 20 handshake-then-poll pairs in a row all passed, because Caddy
  reuses one keep-alive connection and so one copy. Only concurrent desks open more upstream
  connections, which Docker DNS spreads; 8 at once lost 0–21 of 40. A routing check must be
  concurrent, and the cookie check is the deterministic one.
- **The gateway reads the session from the engine's handshake request**, not from the
  namespace CONNECT. A Node `socket.io-client` probe must have the cookie in the jar before
  `io()` sends it: patch `CookieJar.prototype.addCookies` (engine.io-client
  `build/cjs/globals.node.js`) first. Seeding afterwards gives "io server disconnect".
- **`deploy/smoke.sh` cannot be re-run within about a minute**: Better Auth answers the second
  magic-link request 429. Since `200c3f1` the script reports it and exits 1; before that it
  stopped silently. To repeat one section, cut it out of the script with its helpers (as
  the S4 proof did) rather than re-running the whole script.
- **`pgrep -f <pattern>` inside a Bash call that names the pattern kills that call's shell**
  (exit 144, again 2026-12-15). Kill by PIDs listed in a separate call.
- **The S4 rig** (`ota-rig-s4`, removed): images `ota-rig/{api,desk,storefront}:s4` from
  `build-images.sh` (≈20 min cold), a scratch `--project-directory` with its own `.env`/
  `api.env`, the dev Mailpit and MinIO through `host.docker.internal`, `SITE_GATE=open`,
  `run --rm migrate`, then a magic link and `bootstrap-super-admins.js` for a desk user. The
  desk's magic-link verify answers the session JSON in a browser (no redirect): go on to
  `/dashboard` yourself. `docker exec -e S ota-rig-s4-api-<n> node -e "fetch(…)"` writes
  through a chosen copy. `down -v` also removes the shared `ota_edge` network.
- **A re-dispatch used to overwrite an accepted service** (fixed 2026-12-14, `2c37b85`):
  `reassign` wrote the item with a plain `update` and only then asserted the booking's
  transition, so a stale re-dispatch cleared the worker and left the booking in assembly.
  The unit fake's `findUnique` returns the stored object itself, so a field read after a
  guarded `updateMany` on it shows the new value: snapshot what you read (`const read =
  { ...item }`) before the write, as `reassign` now does for its timer. In the live race of
  a late yes against a re-dispatch, the late yes loses a fair start (it reads eligibility and
  the calendar first): the test holds the re-dispatch back 0–32 ms so both sides win.
- **The phone-answer e2e codes are E2EPHN01–08** (2026-12-14): 05–08 are the late-yes tests;
  the browser checks used 09–11 as scratch fixtures, so a new scratch check should use 12 or
  above. On Ops Lite only the first red card is open; a script must measure that card or open
  the others' toggles first.
- **A spec that needs a deposit must date its booking from today** (2026-12-14, `16a5a23`):
  `depositEligible` needs more than 60 days to departure (`floor`, the manifest's
  `minDaysBeforeDeparture`), and the seed's 2027-02-13 departure crossed it on 2026-12-14, so
  `display-currencies` and `payment-schedule` failed every run. Use `daysFromToday(150)`
  (`e2e/fixtures.ts`). No spec books the seed's departures since `4beb5d4` (2026-12-19): a spec
  that books owns a departure at its own `daysFromToday` offset and selects it by id. The
  Booking form offers only departures past the package's `leadTimeDays` (the storefront's
  `/book` page; the desk lists every departure), so raising trinidad-heritage-trail's lead time
  to 100 on the dev DB reproduces "the seed's dates have passed" today (put it back to 2). If a
  spec is killed before its afterAll, its departure stays on the package: delete it by date.
  Still fixed: `storefront-builder.spec.ts:82` types arrival `2027-03-01` into an input with
  `min={todayIso}`, so it likely fails from 2027-03-02 (not run in the future; not fixed).
- **A status write after a read must be guarded** (2026-12-12, `c8fc338`): every reservation
  status write in `dispatch.service.ts` is now an `updateMany` on `{id, status: <read>}` that
  stops when `count` is 0 (`flagReservation`, `advanceIfFullyAccepted`). A plain `update`
  after a `findUnique` races both a second API copy and the desk. The live race needs both
  accepts to commit before either reads, so one round can miss it; it failed on the first run
  at 20 rounds.
- **A desk page's text proves nothing about a commit** (`display-currencies.spec.ts:163`,
  fixed 2026-12-12, `44d7134`): from PENDING_PAYMENT `ReservationActions` shows a transition
  button labelled exactly "CONFIRMED" (`reservation-actions.tsx`, `to.replaceAll`), so a
  `getByText('CONFIRMED', { exact: true })` after Mark paid passes at once. Before a database
  read, await the action's own response (`waitForRequest` in the retry, then
  `request.response()`). Reproduce such a race with a `page.route` that holds the request
  (4 s failed the old spec every time). Same false signal, no read after it:
  `payments.spec.ts:55` (fixed 2026-12-13, `75dbcc1`: it passed with the confirm aborted)
  and `payment-schedule.spec.ts:130` (followed by a post-commit wait, so safe). The
  `docs/dev-traps.md` 2026-11-11 hint about this spec is answered by this line.
- **A BullMQ worker that starts in its constructor eats jobs** (2026-12-11): Nest registers the
  handler later, in `onModuleInit`, and the old `if (this.handler)` guard completed the job
  without running it, so nothing was logged. Keep `autorun: false` plus `startWorker`.
- **`job.remove()` throws when a worker holds the job; `queue.remove(id)` returns 0** instead
  (2026-12-11). A re-used job id is also ignored while the old job is still running.
- **A one-slot queue waits out a dead copy**: BullMQ needs two effective 30 s passes to free an
  abandoned job, and a pass skips when it finds the previous pass's `stalled-check` key still
  set: another copy's (the crash test's dead copy, always its first pass) or, by a millisecond,
  its own (4–12% of passes, 2026-12-12). The crash test takes ~61 s, ~91 s when the freeing pass
  skips; a shorter wait looks like a stuck queue. To prove such timing, force the key with a
  `redis.set(... 'PX', ...)` just before the pass (probe kept out of the repo) rather than
  waiting for the race; a probe that awaits a Redis call inside `moveStalledJobsToWait` delays
  the next pass and hides the skip.
- **`pkill -f <pattern>` kills the agent's own shell** when the pattern also appears in that
  command line (2026-12-09: `pkill -f "PORT=30"` in a line that started `PORT=30…` APIs
  ended the call with exit 144). So does `for p in $(pgrep -f <pattern>); do kill $p` (twice on
  2026-12-12, `"next dev"` and `'next/dist/bin/next'`). Kill by the PID from `ss -ltnp`.
- **Chromium hides a missing Tab stop** (2026-12-11): it makes a scrolling box with nothing
  focusable inside a Tab stop by itself, so a keyboard e2e alone passes without the fix. Assert
  axe's `scrollable-region-focusable` too, with enough content to overflow the box.
- **A key press cuts a smooth scroll short** (2026-12-11): the trip page's and the booking
  messages' threads open with a smooth scroll to the newest message; a probe that pressed
  Shift+Tab during it saw the oldest ones. Wait for the thread to reach its end first.
- **A new accessible name can break `getByLabel`** (2026-12-11): it matches substrings, so a region
  named "Messages" would collide with the reply fields "Message(s)" in two specs.
- **A desk socket from Node needs `Origin` and the cookie** (2026-12-09): the gateways refuse
  an `Origin` outside `TRUSTED_ORIGINS`; `socket.io-client` sends both through
  `extraHeaders` (polling and WebSocket). The magic link's verify answers `Set-Cookie` with
  `redirect: 'manual'`; a staff session from it passes while the passkey rule is off.

- **A fake Redis must answer the whole ioredis 6 handshake** (2026-12-06): before the `INFO`
  ready check it sends `HELLO` and two `CLIENT SETINFO`; leave any unanswered and the client
  never becomes ready. Parse RESP (`*n`, then the name two lines on) and answer `+OK` by
  default.
- **A fake that drops stalled commands desyncs ioredis for good**: replies are matched in
  order, so after a dropped `PING` every later `PONG` goes to an older, timed-out command and
  the client looks down forever. Model `docker pause` by holding the bytes and answering them
  in order on resume (`FakeRedis` in `apps/api/test/redis-health.test.ts`).
- **The restarted dev stack dies with the agent's session** (2026-12-09): a `nohup pnpm dev &`
  from the agent's shell was gone by the next session. Start it with `setsid nohup pnpm dev
  … < /dev/null &`. After a reboot the dev containers stay stopped (2026-12-07): the API then
  exits on `ECONNREFUSED 6379` while the web apps answer, so run `docker compose up -d` first
  and check `/health/ready`, not only the ports.
- **`node --watch` restarts the dev API on a source edit** (2026-12-06): editing
  `apps/api/src` while the owner's stack ran gave port 3001 a new PID mid-shutdown; check
  `ps` for the turbo parent, not only `ss`, before calling the stack stopped.

- **Dev on `DOCUMENT_STORAGE=s3` cannot serve PDFs rendered to the folder** (2026-11-30): the
  seeded DEMO0001's documents live in `apps/api/.documents`, so its downloads fail and
  `storefront-offline.spec.ts`'s saved-trip test fails on S3 until the copy tool has run
  (`S3_*=… node dist/cli/documents-to-object-storage.js` from apps/api). Rows are unchanged
  either way; this is the plan's "a missing file is a server error".
- **`ota/backup:local` holds the script of its build** (2026-11-30): the B12 script change only
  reaches a rehearsal after `docker build -f deploy/docker/backup.Dockerfile`; the rig used its
  own tag and removed it. The same for `ota/api:local` (built 2026-11-22, before B12).
- **The rig's `edge` network is named `ota_edge` for every project** (`compose.prod.yml`
  `name:`), so two rigs, or a rig and a rehearsal, share it; `down` of either removes it.
- **A `node` probe in the API container resolves from its own folder**: copy it to `/tmp` and
  load modules with `require('module').createRequire('/app/apps/api/package.json')` and
  absolute `dist` paths (`/app` is not writable by `node`).
- **The live tests are 24 files now** (`test/rate-limit.integration.test.ts`, 2026-12-02, needs
  `REDIS_URL`; `test/document-storage.integration.test.ts` defaults to the dev MinIO
  (`docker-compose.yml` credentials) unless `S3_*` name another); both need
  `docker compose up -d`.
- **`docker pause` on the dev Redis hangs `/health/ready`, and any command waiting on it**
  (2026-12-02): a probe that pauses Redis must unpause it in a separate call, not after a
  `curl` to readiness in the same command (that `curl` waited over a minute).

- **`storefront-shared-layout.spec.ts:57` failed on a cold dev server** (2026-11-29): the first
  request to a page `next dev` has not compiled streams its metadata (`<!--$?--><template
  id="B:0">`, the `<title>` sent later), the second has it inline. The test compares the
  signed-in fetch (first) with the anonymous one (second), so on a fresh stack it fails
  whoever is signed in (seen on `/en/packages/trinidad-heritage-trail`; three `curl`s without a
  session: pending 1, 0, 0). Fixed 2026-12-13 (`113532f`): a throwaway GET of each path first;
  it passed on two cold stacks. A new comparison of two fetches on `next dev` needs the same.
- **The restarted dev stack was stopped by a SIGINT** (2026-12-13, 17:53): the sender was the
  phone-answers session (`ota-75`), which took that stack for the webServer its own
  single-spec e2e had left behind and sent SIGINT to its turbo. Two sessions shared the tree
  and ports 3000–3003 that afternoon. Start the owner's stack with `setsid nohup pnpm dev >
  <log> 2>&1 < /dev/null & disown` (with the Task 0 variables) so it has its own session,
  check the three URLs, and before stopping a stack check who started it (`ps -o etime,ppid`
  up the chain, `git log` for commits you did not make, `ListAgents`) as well as
  `git status`.
- **Phone answers** (2026-12-13): the booking's audit trail (`GET /reservations/:id/audit`)
  lists only `entityType: 'Reservation'` rows, so a service's `dispatch.*` rows never show
  there; the plan's "timeline" line was corrected to the Services row. `workerAnswerOutcome`
  already exists in `@ota/domain` (the app's HTTP classifier, `worker/answers.ts`), hence
  `offerAnswerDecision`. A dialog rendered inside a board row unmounts when a live update
  changes the row: keep one dialog per surface with a target (as `RedispatchPanel`). In the
  live race the timer's path is shorter than the desk's, so the desk never won until the
  timer started 8 ms late on alternate rounds.
- **Nothing type-checks `e2e/`** (2026-12-13): `pnpm typecheck` is per workspace and the specs
  are in none; Playwright only transpiles them and `eslint .` lints them. A wrong Prisma
  `select` in a spec shows only when it runs. One-off check: `pnpm exec tsc --noEmit --strict
  --target es2022 --module esnext --moduleResolution bundler --skipLibCheck e2e/<spec>.ts`
  (the only errors left are `process`, since no Node types are loaded).

- **The DS 07 spec does not check the desk below 768** (2026-11-29): its desk test skips
  there, so a desk page that scrolls sideways on a phone passes the suite; only Ops Lite and
  Settings' two proposal tabs are checked from 320. `@ota/ui`'s `Button` is `whitespace-nowrap`
  with a fixed `h-10`, so a long es/fr label never wraps by itself: measure a new desk form
  at 390 in Spanish and French (the scratch probe signed in through Mailpit as the e2e does).

- **The machine suspends during a long e2e** (2026-11-29): the full run paused for about 13 h
  between tests (`journalctl -b | grep -i suspend` showed the resume). A paused run looks
  wedged, but its test durations are normal and the log grows again after the wake. Check
  `journalctl` before killing a "stalled" run. A test-fixture fake in an API test (for
  example `reports.e2e.test.ts`) feeds every service that reads the same model, so a new
  selected field must be added to every fake that serves it, or the route answers 500.

- **The build's route table is not evidence of caching** (2026-11-28): with a `cookies()` read
  in the layout, and even with `export const dynamic = 'force-dynamic'`, `next build` still
  printed the page as ●. `.next/prerender-manifest.json` `dynamicRoutes` dropped the
  force-dynamic page; only a request to `next start` showed the layout read (500,
  `DYNAMIC_SERVER_USAGE`). The build check does both.
- **`next start` writes kept pages into `.next/server/route-cache`** (Next 15.5): a build that is
  started once and then copied or imaged ships them. The check deletes what it wrote; a manual
  `next start` probe of a build leaves them, and the next probe then sees `STALE` copies.
- **Running a rig without the owner's settings:** `docker compose -p <name> --project-directory
  <scratch> -f deploy/compose.prod.yml -f <scratch>/override.yml` resolves `api.env`, `.env`,
  `./caddy`, `./postgres` and `./worker-app` against the scratch folder, so `deploy/.env` and
  `deploy/api.env` are neither read nor used (symlink `caddy` and `postgres`; make
  `worker-app` a real empty folder, as `deploy/worker-app` does not exist here). Check with
  `config --format json` listing only key names. Node's loader trusts Caddy's local CA via
  `docker cp <caddy>:/data/caddy/pki/authorities/local/root.crt` and `NODE_EXTRA_CA_CERTS`.
- **A `NEXT_LOCALE=en` cookie redirects unprefixed Spanish paths** (307 to `/en/…`), so a
  same-bytes comparison with that cookie compares a redirect with a page.
- **`memory.peak` is since the container started**, not per run; read per-run figures from
  the sampled `docker stats`.

- **`next dev` cannot show whether a page is cached** (2026-11-27): it renders every request.
  Prove caching with `next build` (● vs ƒ) *and* `next start` (`x-nextjs-cache: MISS` then
  `HIT`): all 18 pages built as ● and still failed at runtime until the fixes below.
- **A build-time prerender names a dynamic read; runtime only says `DYNAMIC_SERVER_USAGE`**:
  temporarily return `[{ locale: 'en' }]` from one page's `generateStaticParams` and build; the
  log then has "Static generation failed due to dynamic usage on /en/about, reason: headers"
  with a stack (here next-intl's `get requestLocale`).
- **A root `app/not-found.tsx` is rendered into every page** and any next-intl call there
  without a locale reads headers. Keep the unmatched 404 in `app/global-not-found.tsx`.
- **A `not-found.tsx` gets no params**: no `generateMetadata` with next-intl there, or a
  cached page's `notFound()` answers 500 ("Page changed from static to dynamic at runtime").
- **Next 15.5 matches the pre-rewrite path after a middleware rewrite** (`app-page.js` reads
  `req.url`; only config rewrites are re-applied in `prepare()`), so a page reached by
  next-intl's rewrite is never served from the cache. Hence the `next.config.ts` rewrite.
- **Shared reads now sit in the dev server's data cache for 60 s**: a spec that writes a
  setting, term, advisory, release or rate and reads the storefront must reload inside
  `toPass` for up to 90 s and raise its test timeout (see `business-terms`, `feature-flags`,
  `advisories`, `worker-app-distribution`). A warm-up `curl` of a page counts as a visit.
- **A failed server render never reaches `app/global-error.tsx`**: Next serves the
  pages-router `/500` (then its own `_error`). Hence `src/pages/500.tsx`. Its `pages/`
  directory makes `usePathname`/`useSearchParams` from `next/navigation` nullable in Next's
  types; `next build` (not `tsc`) is what fails on it.
- **Reordering keyed sections animates their buttons** (`transition-colors`): the 500 page keys
  sections by position and language, so a reorder after the path is read does not fade.
- **A function exported from a `'use client'` module is a client reference on the server**:
  `bannerAdvisories` lives in `lib/banner-advisories.ts` for that reason.

- **`page.route` misses what a service worker fetches** (2026-11-27): the storefront registers
  `public/sw.js`, so in a context that already loaded a page, blocking `_next/static/chunks`
  did not stop hydration. Create such contexts with `serviceWorkers: 'block'`
  (`e2e/storefront-shared-layout.spec.ts`).
- **The suite's default cookies are `domain: 'localhost'`** (`playwright.config.ts`
  storageState): `addCookies` with `url:` makes a second, host-only cookie of the same name that
  the browser lists after it, so `ota_currency=USD` lost to the default EUR. Override with
  `domain: 'localhost', path: '/'`.
- **`prePaint` is inlined from its source** (`prePaint.toString()`): keep it free of outer
  references and of syntax a bundler rewrites into helpers (spread, destructuring, `for…of`,
  `?.`, `??`); vitest's esbuild prints double quotes, so a test on its source must accept both.
- **A traveler's saved display currency outranks the cookie** (C4a): `traveler@example.test`
  holds EUR, so a currency spec on that account sees EUR whatever the cookie says.
- **Two cache-wait specs failed on the 3-day-old dev server, before and after Batch 1**
  (`storefront-packages.spec.ts:261` departures, `storefront-display.spec.ts:156` photo): the
  departures one failed with the Batch 1 changes stashed too, so it is the stack, not the
  change; see Verified for the fresh-stack run.
- **`caches.open` creates the cache it opens** (2026-11-27): `readOfflineKit` used it, so a trip
  page whose kit card mounted just after sign-out (a click as the page hydrates; likelier now
  the layout hydrates more) brought back the `ota-kit-v1` sign-out deleted. Read with
  `caches.match(key, { cacheName })`. `readOfflineKits` still checks `caches.has` then opens (a
  narrow race; it runs only offline and on the offline page), and `public/sw.js`
  `refreshKitPage` opens the kit on every controlled HTML navigation, so an empty `ota-kit-v1`
  can reappear after sign-out on the next full page load (no traveler data in it).
- **Playwright leaves the dev servers of a single-spec run** and the next run reuses them hung
  (dev-traps, 2026-11-12) — it cost two runs again this session (a non-empty Recv-Q on :3000 in
  `ss -ltnp` is the sign). Between runs, kill the `ss -ltnp` listeners on 3000–3003 and the
  `next dev` / `swc-node/register` / `turbo run dev` parents from `ps`, by PID.
- **A stub upstream that fails to start looks like a passing test** (2026-11-23): a Caddy stub
  with `respond */x "body" 502` exits ("wrong argument count"; use `@own path */x` + `respond
  @own …`), and Caddy then answers its own 502, which an error-page check reads as success.
  After starting or restarting stubs, `docker ps --filter name=rig-` before probing.
- **Caddy 2.11 reports a timed-out dial as 502, not 504** (2026-11-22): with `storefront`
  pinned to an unroutable address, the dial gave up after 3 s and the client got 502. A 504
  needs a response timeout, which this config does not set.
- **A single-file bind mount keeps the old inode**: after editing `deploy/caddy/Caddyfile`,
  recreate the Caddy container (`up -d --force-recreate caddy`, or `docker rm -f` on a rig),
  then `grep` the file inside it; a reload reads the old file.
- **Testing Caddy's error routes**: pin an upstream with `--add-host <name>:10.255.255.1` for a
  dial timeout, run a container under the upstream's alias with `sleep` for "up but not
  listening"; the trial gate's 401 comes before any error route.
- **A wedged e2e run never times out** (2026-11-22): with the dev servers out of memory,
  Playwright sat on one test for 17 h. Check the log's modification time against the clock
  (`ls -l --time-style=+%H:%M`); if it stalled, Ctrl-C Playwright, kill 3000–3003 by PID and
  rerun the failed specs and the projects that did not run on a fresh stack.
- **The API's limiter 429s never reach its request log**: read `X-RateLimit-Remaining`.
- **One load machine is one visitor** through Caddy: raise `RATE_LIMIT_MAX` for capacity runs,
  or aim at `storefront:3000` inside the network with `--visitors`.
- **A background `docker build` skews a load run**: check `uptime` first.
- **`headers()` from `next/headers` stays outside `try`** in the storefront fetchers.
- **Caddy's error route drops the site's headers**: each `handle_errors` imports `headers` and
  sets the site's `X-Frame-Options` again; check a new error route's headers on an error, not
  a normal request.
- **Playwright's `request` context ignores `--host-resolver-rules`**; `*.localhost` resolves to
  127.0.0.1 in Chromium, so a rig on a host port needs no mapping.
- **A kill script that matches `ps` arguments kills the shell that names them** (2026-11-28):
  a port-cleanup script matching `next dev|turbo run dev` in `ps` args killed its own caller
  (exit 144) because that Bash call also ran a `grep` for the same words. Run the cleanup in a
  call of its own, or match on `ss -ltnpH` PIDs only.
- **`pgrep -f` / `pkill -f` match your own shell**: take the PID from `ps` or `ss -ltnp`.
  `kill -INT <turbo pid>` stopped the dev stack in about 1 s this session.
- Still true from 2026-11-21: Playwright's `screenshot()` hydration warning; `jsonb` key
  order; long e2e runs wedge the dev servers (rerun failures on a fresh stack);
  `fakeOperatingSettings(overrides, tenant)`; read business terms through `tenantInForce()`/`getTerms()`; a live test's departure date
  must be its own; Docker here uses the legacy builder.

## Next

0. Nothing is open since 2026-12-18 ("Load the changes" is built): the owner picks the next
   item; see readiness §4 and §5, and the status report's §4 (2026-12-19): condense this
   handoff and readiness §1, the approved traveler email code (Q5, never built), Core Web
   Vitals on a production build; and the builder spec's fixed 2027-03-01 arrival (Traps).
   Candidates once the outside answers come: the fiscal age (counsel; the
   owner then sets it on the desk, two Super Admins, no code); MINTUR's definitions; telling
   the worker by SMS once a provider exists. D24 waits for the server, and `API_REPLICAS=2`
   waits for D24.
1. Re-run `pnpm audit --prod` each session; 7 entries are deferred (decision log).
2. The owner reviews and merges `vereda` into `main` (pull request, merge commit). Later
   commits: push when the owner can (no GitHub credentials here); check
   `git log --oneline origin/vereda..vereda`.
3. Proposed AGENTS.md §C lines for the owner (not added; agents never edit AGENTS.md): the
   ones from earlier sessions below stay proposed, plus:
   - `<2026-12-18: after a Booking form refusal, "Load the changes" (booking-flow.tsx) runs
     router.refresh() in a transition, so the form keeps its state, then drops what the refusal
     withdrew and goes to REFUSAL_STEP[code]. The Booking page reads the package and the terms
     uncached (getPackage fresh, getFreshTerms): a cached copy would price a total the API
     refuses again. A new refusal code needs a REFUSAL_STEP entry and booking.review.loaded
     words in all three catalogs.>`
   - `<2026-12-15: every 409 of POST /me/reservations/package-booking names itself in error
     (bookingRefusalSchema: PriceChanged, DepartureClosed, DepartureFull, TierWithdrawn,
     ExtraWithdrawn, StatementChanged, ConsentChanged) and the storefront shows
     booking.review.refused.<error> (es/en/fr), never the English message. A new refusal on that
     path needs a code there and its words in all three catalogs.>`
   - `<2026-12-15: API_REPLICAS in deploy/.env (default 1) runs more API copies
     (docs/socket-polling-plan.md); raise it only after D24. Caddy pins each desk's
     /socket.io/* requests to one copy with the ota_lb cookie (dynamic a api 3001, lb_policy
     cookie, rewritten to SameSite=Lax), because a poll that reaches another copy is refused
     "Session ID unknown". Serial requests never switch copies (one keep-alive connection),
     so deploy/smoke.sh checks the cookie and 16 concurrent desks.>`
   - `<2026-12-14: a yes the desk records by phone on a TIMEOUT item is a late yes
     (docs/late-phone-yes-plan.md): DispatchService.recordLatePhoneYes checks
     latePhoneYesRefusal, eligibility and the calendar, claims the item with a guarded
     updateMany on status TIMEOUT, and writes dispatch.accept with late: true; the
     dispatch_offers row stays TIMEOUT, so reliability keeps the missed timer. A flagged
     booking resumes (resumesAfterLateYes) and moves on through advanceIfFullyAccepted. A
     refused late yes is 409 LatePhoneYesRefused with its refusal code.>`
   - `<2026-12-14: DispatchService.reassign refuses a service a worker holds (isRedispatchable:
     not ACCEPTED or FULFILLED) with 409 RedispatchRefused and claims the item with an
     updateMany guarded on the status, supplier and deadline it read; a new write that clears
     or replaces an item's worker must be guarded the same way. e2e specs that need a deposit
     date their bookings with daysFromToday (e2e/fixtures.ts), never a fixed date.>`
   - `<2026-12-13: the desk records a worker's answer taken by phone at POST
     /service-items/:id/phone-answer (docs/phone-answers-plan.md), naming the offer it read
     (supplierId + deadline); it goes through DispatchService.recordAnswer, the one path the
     worker's accept/decline also take, and its audit row carries via: 'phone', the supplier
     and the channel. A worker's answer that repeats what the item holds is 200 with nothing
     written (offerAnswerDecision). The desk's service item carries phoneAnswer, read from the
     latest dispatch.accept/decline row; the booking's audit trail lists only Reservation rows.>`
   - `<2026-12-11: BullMQ workers are built with autorun: false and started by startWorker
     (apps/api/src/common/redis.ts) once their handler is registered; one that runs earlier
     takes due jobs and drops them. Scan queues have a global concurrency of 1 across API
     copies. A dispatch timer is one job per offer, keyed by its deadline, and cancelling is
     best effort: handleTimeout, accept and decline claim the offer with a guarded updateMany,
     so a new write to an offered service item must do the same; the booking's own status
     writes (flagReservation, advanceIfFullyAccepted) are guarded on the status read. Live proofs:
     scheduler-copies and dispatch-copies .integration.test.ts.>`
   - `<2026-12-11: a scrolling box with no controls inside is a named Tab stop: Table takes
     scrollRegionLabel, any other box takes tabIndex={0}, aria-label and a role (region, or
     role="list" on a list). Chromium focuses one by itself, so only axe's
     scrollable-region-focusable on overflowing content catches a missing one.>`
   - `<2026-12-09: live desk updates reach every API copy where SOCKET_FANOUT says
     (docs/socket-fanout-plan.md): local (default, dev and e2e) or redis (compose.prod.yml),
     which refuses to start without REDIS_URL. Each gateway's publish() emits to its own
     sockets, then relays through SocketFanout (ioredis pub/sub, ota:socket:<namespace>);
     other copies emit it to their own sockets and accept only that gateway's rooms and
     events. The Socket.IO adapter stays in memory, so fetchSockets() and the socket re-check
     are per process. A new server emit goes through a gateway's publish(), never
     server.emit elsewhere.>`
   - In the 2026-09-24 health line, after "plus Redis PING only when REDIS_URL is set — else
     the check is skipped)", add "; the PING waits at most 1 s (REDIS_HEALTH_COMMAND_TIMEOUT_MS,
     after a 1.5 s connect timeout), so a stalled Redis is 503, never a hung probe".
   - `<2026-12-02: rate limits are counted where RATE_LIMIT_STORE says
     (docs/rate-limit-store-plan.md): memory (default, dev and e2e) or redis (compose.prod.yml),
     which refuses to start without REDIS_URL and shares the API limiter's counts
     (ota:rl:<address>:<bucket>) and Better Auth's (ota:rl:ba:*, through createAuth's
     rateLimitStorage) across every API process. A Redis failure counts the request in its own
     process and logs once a minute; it never blocks or unlimits.>` (and the 2026-09-25 line's
     "Fixed-window, in-memory, PER PROCESS — a multi-instance deploy needs a shared store"
     becomes "Fixed-window; per process unless RATE_LIMIT_STORE=redis").
   - `<2026-11-27: the storefront's 18 public pages are cached 60 s (docs/cacheable-pages-plan.md
     P8a): each calls pageLocale(params), exports revalidate = 60 and a generateStaticParams
     returning []; a cached page reads the API only through sharedRead (no visitor headers,
     throws on failure) and never calls cookies(), headers(), apiFetch or getServerSession. The
     unmatched 404 is app/global-not-found.tsx (experimental.globalNotFound), never a root
     not-found.tsx; the default locale's unprefixed paths are rewritten in next.config.ts, not by
     the middleware. Prove caching with next build + next start, never next dev. A failed
     server render shows src/pages/500.tsx (static, es/en/fr), never app/global-error.tsx.
     The storefront's pnpm build runs scripts/check-cached-pages.ts, which fails unless the
     prerender manifest lists exactly its CACHED_ROUTES and each answers HIT from next start;
     a new cached page is added there.>`
   - Replace the 2026-09-23 line's "Bed-nights are still per booking (accommodation
     service-item nights): Reservation.partySize exists since M2, but calculateRegulatory does
     not read it yet." with "The MINTUR summary counts only REPORTABLE_STATUSES (CONFIRMED,
     IN_PROGRESS, COMPLETED; docs/regulatory-scope-plan.md, 2026-11-29): bookings, travelers
     (the sum of partySize), per-seat nationalities, categories and circuits are the trips
     whose startDate falls in the range; bed-nights are the accommodation nights spent in it
     × partySize (at least 1). calculateRegulatory decides; the service's where only narrows."
   - Replace the 2026-11-08 line's "and the root `not-found.tsx`" with
     "`app/global-not-found.tsx`".
   - `<2026-11-30: generated PDFs go where DOCUMENT_STORAGE says (docs/document-storage-plan.md):
     local (default, DOCUMENTS_DIR) or s3, which keeps them at documents/<storage_key> in the
     platform bucket and refuses to start without S3_ENDPOINT and both keys (createObjectStorage
     would fall back to memory). compose.prod.yml sets s3 and has no documents volume; the backup
     copies DOCUMENTS_REMOTE (the bucket's documents/ prefix) with rclone. A folder moves with
     dist/cli/documents-to-object-storage.js.>` (and the 2026-09-20 DOCUMENTS_DIR line's "Local
     now, S3/MinIO later" becomes "Local in dev, S3 in production since B12").
   - `<2026-12-15: generated documents follow PII Tier 2 (docs/pii-tier2-plan.md): the retention
     scan's last step (DocumentRetentionService) deletes a booking's VOUCHER, WORK_ORDER and
     EMERGENCY_CONTACT rows once its traveler is anonymized, or once a supplier it names was
     erased after they were rendered, and INVOICE/RECEIPT rows and payment proofs at the fiscal
     age (threshold fiscalDocumentRetentionYears; null, the default, keeps them all). A file
     goes only when every documents row naming it is due (regeneration reuses names), files
     before rows, one documents.purged audit row per booking. Regenerating an anonymized
     traveler's documents is 409 DocumentsRetired.>`
   Earlier proposals:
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
     flight (unhealthy_request_count, docs/production-memory-check.md) and shows
     deploy/caddy/errors/busy.html, and answers its own 502 (a web app unreachable) with
     deploy/caddy/errors/unavailable.html through the (unavailable) snippet on the main site,
     the desk and app.'s storefront routes (routes sent straight to the API keep the empty
     502; a new app. page route joins @download in its handle_errors): static brand-neutral pages in es/en/fr that load
     nothing from the site; deploy/ stays tenant-free, so a fork's words go in those files only
     if they suit every fork.>`
   - `<2026-11-27: the storefront's shared layout (SiteDocument) reads nothing of the visitor's
     (docs/cacheable-pages-plan.md): no cookies(), no session, no per-visitor currency. The
     inline prePaintScript (@ota/domain device/pre-paint.ts) marks <html> before the first
     paint (data-text-size/motion/bandwidth/contrast, data-consent="needed", data-signed-in
     from the ota_signed_in hint, data-money="pending", a style hiding dismissed advisories);
     the providers read the rest in the browser. A price in the display currency carries
     data-price; a new device cookie the layout needs goes through prePaint and its tests.>`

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
- 2026-11-22 — the busy page as one static trilingual page, brand-neutral, 503 only, no
  auto-refresh; see `docs/decision-log.md`. Proven on a stub storefront rather than the full
  production stack: the shedding itself was proven on the real stack (L2a); what changed is
  only Caddy's answer.
- 2026-11-22 — the owner's next pick, the unavailable page: a second static page rather than
  the busy page's words; styles copied (an error page cannot load a stylesheet from the site
  that is down); 502 only, main site only; no `lb_try_duration` (it would hold shed requests
  too). See `docs/decision-log.md`.
- 2026-11-23 — the owner's pick, the unavailable page on desk and `app.`: one snippet for the
  three hosts (main site's block moved into it and re-proven); API-bound routes keep the empty
  502 (only programs read them; the worker app reads only the status; a worker's data costs
  money); `app.` matches the storefront's routes positively so the APK link gets the page. See
  `docs/decision-log.md`.
- 2026-11-27 — the owner's pick: cacheable public pages, a plan first (P1a–P8a approved), and
  Batch 1 this session. Split so Batch 1 changes no freshness: per-visitor reads to the browser
  now, the shared reads cached with the pages in Batch 2 (the flags spec expects "at once").
- 2026-11-27 — `prePaint` lives in the domain beside the rules it mirrors and is inlined from its
  own source, so there is one copy and tests prove it agrees; the header renders both links
  and CSS picks, so React never re-renders the label from a mismatch.
- 2026-11-27 — the session hint is written only after Better Auth's session read answers, and
  lives 7 days like the session cookie's Cookies-page row; it decides nothing.
- 2026-11-27 — the Booking form needed no price gate (its amounts are payable EUR); the custom
  builder and event-request form roots are gated whole, since their prices are computed inline.
- 2026-11-27 — the departures spec's failure was checked against the pre-Batch-1 code (stash,
  dev hot reload, rerun: it failed too), rather than assumed unrelated.

- 2026-11-27 — the full e2e's offline-kit failure was reproduced (1 in 5) and traced before
  fixing: a read that creates the cache, not a flaky spec. Fixed the reader only; the worker's
  `refreshKitPage` and `readOfflineKits`' has-then-open are recorded, not changed (an empty
  cache, and the worker change would need a `SHELL_CACHE` bump).
- 2026-11-27 — Batch 2 built the same day as Batch 1, as the session brief named it next.
  Proved on `next build` + `next start` rather than `next dev`, which found the three routing
  changes (global not-found, the locale not-found's metadata, the default-locale rewrite).
- 2026-11-27 — the layout's reads fall back while the pages' reads throw (P7a's intent with the
  layout's limits); Next's plain 500 for a page with no kept copy is flagged, not designed.
- 2026-11-27 — the late-run `responsive` timeouts and the offline sign-out stall were rerun on a
  fresh stack / alone and passed, so they were recorded rather than "fixed".
- 2026-11-27 — the owner chose the branded 500. Built as `pages/500.tsx` because Next never uses
  `global-error.tsx` for a failed server render (proved on `next start` before and after);
  reused the reviewed `errors.server` strings rather than new copy.
- 2026-11-28 — Batch 3 ran this session as the brief named it next. The build check checks a
  real request, not only the build's listing (the listing missed the regression the plan
  names); details in `docs/decision-log.md`. The rig used its own throwaway settings via
  `--project-directory`, so the owner's `deploy/*.env` stayed unread.
- 2026-11-28 — the owner's pick: bed-nights per traveler, from `Reservation.partySize` rather
  than counting `ReservationTraveler` rows (a desk booking may have none yet); floored at 1.
  Which bookings count and per-traveler nationalities flagged, not changed (outside the pick).
- 2026-11-28 — the e2e fixture is created in 2001 and read with `?year=2001`, so the figure is
  exact whatever the dev data holds, rather than a before/after delta.
- 2026-11-29 — the owner's pick: the MINTUR booking scope, planned first
  (`docs/regulatory-scope-plan.md`), S1a–S4a approved as recommended. The domain decides
  everything and the API's `where` only narrows, so the fake-Prisma API test proves the rules
  and a test records the narrowing query. A party list longer than the party is cut at
  `partySize`, so the nationality counts always add up to Travelers (not in the plan; it
  only matters for inconsistent data).
- 2026-11-29 — the XLSX Nationalities sheet's count column relabelled "Travelers" (it would
  have been wrong otherwise); the plan had said the labels stay.
- 2026-11-29 — the owner's pick: the two small flagged fixes. Only `ota_currency` added to
  Cookie settings; the other unlisted storage was flagged rather than added (not in the
  pick, and its words would be new disclosure copy). The buttons wrap per button, following the
  Terms tab, rather than changing `Button` for every form; the IP allowlist's button joined
  because it overflowed the same tab. The e2e proof checks both Settings proposal tabs at
  every DS 07 width, not only 390.
- 2026-11-30 — the owner's pick: B12, planned first (`docs/document-storage-plan.md`), P1a–P5a
  approved as recommended. The factory injects the global `OBJECT_STORAGE` rather than building
  a second S3 client, and the refusal reuses `@ota/storage`'s own completeness test
  (`isObjectStorageConfigured`) so the two cannot disagree. The backup copies the prefix to a
  temporary folder and tars it (rclone cannot stream a tree into tar) and refuses to run without
  `DOCUMENTS_REMOTE` (a failure must be loud, D17). The API image keeps its `DOCUMENTS_DIR`
  default for `local` and the copy command. Proven on a throwaway rig and the built image rather
  than the full production stack: Caddy and the web apps are untouched by B12.
- 2026-12-02 — the owner chose to patch the six new advisories inside their ranges plus an
  `engine.io-client>ws` override, ahead of the next item.
- 2026-12-02 — the owner's pick: the shared rate-limit store, planned first
  (`docs/rate-limit-store-plan.md`), R1a–R3a approved as recommended. The store sits behind
  one atomic `hit`/`consume` per request; Better Auth's rule is reproduced in Lua on Redis's
  clock rather than switched to the fixed window, so moving it to Redis changes no limit. Its
  Redis client is created in `main.ts` (Better Auth comes before Nest) and closed by a provider
  that `main.ts` hands it to, as Prisma is. `PEXPIRE … NX` was added beyond the plan so a key
  can never outlive its window. No e2e: there is no screen; the proof is the live test and two
  real API processes.
- 2026-12-06 — the owner deferred the new `glob` advisory after the trace showed exceljs never
  calls the affected code; the owner's pick was the readiness timeout alone.
- 2026-12-06 — 1 s command timeout (the rate limiter's is 0.5 s, but a probe can wait longer
  and still fit the 5 s healthcheck). `close()` catches `QUIT`'s timeout and disconnects, found
  while proving the fix: without it the timeout would turn a 10 s forced exit into an early
  exit 1 that skips the HTTP drain. The unit test uses a socket fake rather than the dev Redis,
  so it runs in the default suite; the dev Redis pause is the live proof.
- 2026-12-09 — the owner approved `docs/socket-fanout-plan.md` S1c–S4a as recommended and
  deferred the `unzipper` advisory. The gateways accept only their own rooms/events from
  other copies (not in the plan; cheap defence against a stray publish). The subscriber
  uses ioredis's default reconnect and resubscribe, not the publisher's fail-fast options,
  so it comes back on its own. No e2e: there is no screen, and e2e runs `local`; the proof is
  the live test and two real APIs.
- 2026-12-11 — the owner chose the keyboard scrolling. The same box failed the same rule on the
  desk, so all four threads were fixed (said in the question the owner answered). Attributes in
  place rather than a shared component; `role="region"` only where the box was not already a list.
- 2026-12-11 — the job schedulers' check: every fault reproduced on the old code first (live
  tests, then two real API processes from the previous build). Fixed in place in the five scan
  schedulers rather than merging them into one class. The accept/decline guard was added
  because the timeout's guard alone still let an answer overwrite it. Global concurrency over
  a Postgres lock: the overlap comes only from the queue, and BullMQ frees a dead copy's slot.
- 2026-12-11 — Cookie settings: the three new rows are essential (each is a function the
  visitor uses or asks for, and the shell copy is fetched signed out); one shared constant per
  name over hardcoded strings on the page; for the one name `sw.js` duplicates, an e2e check of
  the browser's real caches over a unit test (the storefront has no unit tests). The privacy
  paragraph was not touched (agency copy for counsel).
- 2026-12-12 — the currency race: await the confirm's own response over polling the row,
  because the API answers only after the PDFs, so a poll would let the test (and its
  `afterAll` delete) run while documents are still being written. Reproduced with a
  temporary `page.route` delay rather than a committed one, to keep the spec plain.
  `payments.spec.ts:55` was flagged, not changed (outside the pick).
- 2026-12-12 — the owner picked the guard on the booking's advance (over the two e2e
  hardenings and S4). Reproduced live first (two `reservation.fully_accepted` rows for one
  booking). Guarded on the status read, as `flagReservation` does, over a row lock: the write
  only needs to know it still found DISPATCH_IN_PROGRESS. The desk-move case is a unit test with
  the fake's read flipping the row, since a live one cannot place the desk's write in the gap.
- 2026-12-12 — the owner picked the intermittent `scheduler-copies` crash test (over S4 and the
  two e2e hardenings). It passed all 14 unforced runs this session, so the cause was named from
  BullMQ 6.3.8's `stalledChecker` and `moveStalledJobsToWait-9.lua`, the skip measured with a
  short-interval probe, and the failure reproduced by forcing the key before the freeing pass
  (4 of 4 at 91.1 s, `runs` 0 at 75 s). Raised the test's wait to cover BullMQ's bound over
  shortening `stalledInterval` through a new scheduler option: production keeps 30 s, and a
  crashed daily scan taking 90 s instead of 60 s needs no product change.
- 2026-12-13 — the owner picked the three test hardenings (over S4). Each reproduced first: the
  payments spec passed with its confirm aborted, the shared-layout spec failed on a cold stack
  at the package page, the BullMQ test left a queue a run (4 lasting keys). The payments spec reads the rows
  after the confirm's answer, as `display-currencies` does, but with no `toPass` retry: the
  Create payment link click already proved the page hydrated. The queue is obliterated from the
  test (a `Queue` of its own, as `scheduler-copies`) over a new scheduler method, keeping
  product code out of the pick. Old leftovers in the dev Redis were not deleted (asked).
- 2026-12-13 — phone answers: one `recordAnswer` for the app's and the desk's answers (over a
  second copy of the transaction), so the guards cannot drift; the `phoneAnswer` read from the
  audit rows rather than a column (P2a, no migration); one dialog per surface so a live update
  cannot close it mid-call; after a 409 the dialog stays and the surface re-reads on close, the
  submit then an `unavailableReason`, not `disabled` (§C 2026-10-29). Only amber Ops Lite cards
  get the button: red ones hold no open offer.
- 2026-12-14 — late yes: kept the `dispatch_offers` row TIMEOUT and put the yes on the item and
  its audit row (L1a) over rewriting or adding a ledger row, so reliability shows the missed
  timer and no history is rewritten.
- 2026-12-14 — late yes: reused the phone-answer route (L4a), so a dialog open across the
  timer records the yes; the old e2e "times out while open → refused" became two tests (a yes
  recorded late, a no refused) and the unit test of a yes after the timer became a no.
- 2026-12-14 — late yes: reported the booking's return to dispatch with the existing T-Event
  reason `redispatch` over a new taxonomy code; added `latePhoneYesRefusedSchema` so the
  dialog can name the refusal.
- 2026-12-14 — left `reassign`'s unguarded item write as it is and asked the owner, since
  refusing a re-dispatch of an accepted service changes what the desk may do (Traps).
- 2026-12-14 — left the two deposit specs failing and asked the owner over moving the seed's
  departure dates, since the seed also feeds two specs that name 2027-02-13 and the dev data
  (Traps).
- 2026-12-14 — on the owner's answers: guarded `reassign` (refuse a held service, claim on the
  state read) over leaving it; the deposit specs make their own dates over moving the seed.
  The re-dispatch refusal carries a code (`redispatchRefusedSchema`) so the desk words it in
  en/es/fr; the booking's transition is checked before any write, with the existing
  transition error.
- 2026-12-14 — S4 by the plan's R1a–R3a (owner): a Caddy cookie over WebSocket-only or routing
  by address, the Caddyfile changed now, `API_REPLICAS` default 1.
- 2026-12-15 — reproduced before building, on a two-copy rig rather than reasoning from
  Caddy's docs; the plan's serial smoke check was replaced by a cookie check plus concurrent
  desks once the serial one passed 20/20 against the bug. On the owner's answers: the cookie
  rewritten to `SameSite=Lax`, its value left unkeyed, and the smoke script's silent stop fixed
  in its own commit.
- 2026-12-15 — PII Tier 2 as the owner's pick, planned in a doc and approved D1a–D6a before any
  code. Built with one new read route (`/documents/retention`) rather than parsing the audit
  trail in two desk pages; a supplier's erasure removes only papers rendered before it, and a
  file only when all its rows are due, both found while writing the rule (regeneration reuses
  file names). RECEIPT is classed fiscal and EMERGENCY_CONTACT a trip paper though neither is
  generated today. The fiscal age counts from the end of the calendar year in UTC.
- 2026-12-15 — booking refusals: one `error` name per refusal (the `DocumentsRetired`
  shape), not a `BookingRefused` + `refusal` pair (the dispatch shape), so `PriceChanged`'s
  readers stay unchanged; `currency` added to `PriceChanged` for a package whose currency moved.
  Words ask for a reload; a state-keeping refresh is left as a follow-up.
- 2026-12-18 — advisories: vite kept on the 8.3 line (8.3.8) rather than 8.4.4, which was three
  days old; semver lifted with a `bullmq>semver` override rather than bullmq 6.3 → 6.7.
- 2026-12-18 — "Load the changes" is one action for all seven refusals (each said "reload"),
  not only `PriceChanged`; the form clears a withdrawn departure or stay instead of choosing a
  replacement, clears signatures under a changed statement, and the page reads the terms
  uncached so the first load already prices with the terms the API charges.
- 2026-12-19 — the seed's fixed dates: each spec owns its departure (the established
  `daysFromToday` pattern) rather than making the seed's departures relative to today, which
  would add a new departure row on every re-seed of the dev DB.
