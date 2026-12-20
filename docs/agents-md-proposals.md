# Proposed AGENTS.md Section C lines

- **Reader:** the owner. Agents never edit `AGENTS.md` (Article 1), so lasting facts found on
  the `vereda` branch since the 2026-11-20 merge wait here for the owner to add, change or drop.
- **How to use it:** paste a line into `AGENTS.md` Section C as written (each is in the
  section's `<date: fact>` form), or apply an edit to an existing line where one says so; then
  delete it here. When this list is empty, delete the file.
- Moved here from the branch handoff's Next on 2026-12-20, when the handoff was condensed;
  newest first. Agents add new proposals at the top.

## Proposals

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

## Earlier proposals (2026-11-20 to 2026-11-27)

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
