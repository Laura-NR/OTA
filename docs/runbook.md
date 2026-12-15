# Operations runbook

Day-2 operations for the OTA stack. Facts here mirror the code; if they diverge,
the code wins and this file should be corrected (AGENTS Article 6).

## Service map

| Component | Local port | Notes |
|---|---|---|
| API (NestJS) | 3001 | REST, Socket.IO (`/ops`, `/conversations`), BullMQ workers |
| Back-office (Next.js) | 3002 | operator ERP |
| Storefront (Next.js) | 3000 | public site, localized es/en/fr |
| Postgres 16 | 5432 | primary datastore |
| Redis 7 | 6379 | BullMQ queues; rate limits and live updates across API copies in production |
| Mailpit (dev) | 8025 (SMTP 1025) | catch-all inbox |
| MinIO (dev) | 9001 (S3 9000) | object storage for credentials/media |

Local start: `docker compose up -d && pnpm dev`. API dev must stay
`node --watch -r @swc-node/register src/main.ts` (tsx/esbuild breaks Nest DI).

## Health and readiness

- **`GET /health`** — liveness. Always `200 {"status":"ok"}`. It does **not**
  touch Postgres or Redis, so it never flaps during a dependency outage.
- **`GET /health/ready`** — readiness. Checks Postgres (`SELECT 1`) and, when
  `REDIS_URL` is configured, Redis (`PING`). Returns `200` when ready, `503`
  when a dependency is down. The body carries no error details (public probe);
  failures are logged by `ReadinessService`. The Redis check waits at most 1 s
  for an answer (1.5 s more to connect), so a stalled Redis (paused, or a
  connection nothing answers on) reports `redis: down` instead of holding the
  probe.

Wire the orchestrator/LB health check to `/health` (liveness) and route traffic
only when `/health/ready` is `200`. Example:

```sh
curl -fsS http://localhost:3001/health
curl -fsS http://localhost:3001/health/ready
# {"status":"ok","checks":{"database":{"status":"up"},"redis":{"status":"up"}}}
```

When Redis is not configured (local runs without the queue backend), the Redis
check reports `{"status":"skipped"}` and does not fail readiness.

## Scheduled jobs

All run in-process on the API via BullMQ `upsertJobScheduler`. If Redis is down,
these stop; synchronous API traffic continues but readiness fails.

| Queue | Schedule | Job |
|---|---|---|
| `retention-lifecycle` | daily 05:00 | send keep-alive notices (6 months after completion), their one reminder at day 23, and anonymize past the 30-day grace; then delete supplier applications and import batches past their ages and erase suppliers off-boarded 30 days ago (PII Tier 3); last, delete the vouchers and work orders of anonymized travelers and erased suppliers, and invoices and proofs of transfer past the fiscal age once it is set (PII Tier 2) |
| `compliance-expiry` | daily 06:00 | flag supplier credentials expiring within 30 days (also pauses auto-dispatch) |
| `payment-reminders` | daily 07:00 | email balance reminders 7, 3 and 1 days before a BALANCE instalment is due (`POST /payments/reminders/scan`) |
| `payment-window-reminders` | every 15 min | email 24 h and 2 h before a deposit or full payment window closes (`POST /payments/reminders/window-scan`) |
| `traveler-notifications` | daily 08:00 | trip review request a day after completion (one reminder after 5 days) and the reconfirmation 7 days before departure (`POST /notifications/scan`) |
| `analytics-digest` | Monday 07:00 | email the weekly XLSX + PDF BI digest to `ANALYTICS_DIGEST_EMAIL`/`OPS_NOTIFY_EMAIL` |
| `fx-rates` | daily 16:30 Europe/Madrid | store the day's display-currency reference rates from `FX_RATE_PROVIDER` (see Display currencies) |
| `dispatch` | on dispatch | delayed job that fires the offer timeout (2h standard / 30min under 48h) |

With several API copies each job still runs once: the copies share the queues, and a scan
never starts while another copy is on the last one. If the API dies in the middle of a scan,
another copy (or the restarted one) takes it over within 30 to 90 seconds and skips the emails
already sent.

After downtime:

- An offer timeout that fell due while the API was down fires as soon as it is back.
- A daily or weekly job whose hour passed while **every** copy was down is skipped until its
  next time. Avoid deploys from 05:00 to 08:15 on the server's clock. If a daily scan was
  missed, run it the same day with its `POST` route above (retention: `POST /retention/scan`);
  the balance reminders and the 7-day reconfirmation only look at that day.

Inspect/drain from the Redis CLI:

```sh
docker exec -it ota-redis redis-cli --scan --pattern 'bull:*:repeat*'
docker exec -it ota-redis redis-cli llen bull:retention-lifecycle:wait
```

## Incident playbooks

### `/health/ready` is 503

1. Read the `checks` object to see which dependency failed.
2. **database down** — check Postgres: `docker compose ps postgres` (or the
   managed instance). Restore connectivity; the API reconnects on the next
   query. If the DB is genuinely down, the API serves no useful traffic; fail
   over / restore from backup (below).
3. **redis down** — check `docker compose ps redis`. The API still serves reads
   and synchronous writes, but queued work (dispatch timeouts, compliance scan,
   retention, BI digest) is paused. Restart Redis; BullMQ resumes the schedules.
   Do **not** delete the `bull:*` keys to "fix" a backlog.
4. Re-run `curl -fsS .../health/ready` until `200`.

### Dispatch offers are not timing out

The `dispatch` queue drives timeouts. Confirm Redis is up and the delayed job
exists:

```sh
docker exec -it ota-redis redis-cli zcard bull:dispatch:delayed
```

If Redis was restarted and jobs were lost, the operations desk can re-dispatch
from the reservation workbench (one-click re-dispatch on `/escalation`).

### A worker answers by phone, not in the app

While an offer is open, an Operations or Super Admin records what the worker said
with "Record answer…" beside the Call link (the booking's Services card, the
Dashboard's board, Ops Lite's amber card): Accepted, or Declined with the reason
(`POST /service-items/:id/phone-answer`, `docs/phone-answers-plan.md`). It counts
as the worker's answer: the timer stops, the booking moves on or turns red, and
reliability counts it. The audit row (`dispatch.accept` / `dispatch.decline` on the
`ServiceItem`) carries `via: 'phone'`, the supplier and `channel`, with the operator
as actor; the booking's Services row shows "… by phone · recorded by <name>".
If the dialog says the offer changed, a re-dispatch or the worker's own answer got
there first and nothing was written: close it and act on what the page shows.

A yes given after the timer ran out is recorded the same way, with "Record late yes…"
on the timed-out row (or "Accepted" in a dialog that was open when the timer fired;
`docs/late-phone-yes-plan.md`). It takes only if the service has not started and the
worker is still eligible and free on its days; otherwise the dialog says why and you
re-dispatch. The offer ledger keeps the timeout, so the worker's reliability still
counts it, and the audit row adds `late: true`. The booking returns to dispatch and
moves on once every service is accepted. A "no" after the timer is refused: re-dispatch.

A re-dispatch is refused once a worker holds the service (accepted or done), or when the
service changed while the offer was going out: the drawer says so and nothing is written
(`dispatch.reassign` is not logged, the worker keeps the job). Close it and act on the row.

### Email not arriving

- Dev: open Mailpit at http://localhost:8025. Magic links and the retention /
  message fallbacks all land there.
- The mailer falls back to `ConsoleMailer` (logs the message) when `SMTP_HOST`
  or `MAIL_FROM` is unset (`packages/email` `createMailer`). In production both
  must be set.
- Retention notices and the weekly digest depend on `send()` succeeding; a
  failed retention send is logged and retried on the next daily scan.

### Credential/media uploads fail

Object storage is behind `packages/storage`: MinIO/S3 when `S3_ENDPOINT` +
credentials are set, otherwise an in-memory fallback (dev only, lost on
restart). For a persistent environment, verify the S3 endpoint and bucket.

### Generated documents (B12)

Vouchers, work orders and invoices go where `DOCUMENT_STORAGE` says
(`docs/document-storage-plan.md`): `local` (the default, dev) writes them under
`DOCUMENTS_DIR` (dev: `apps/api/.documents`); `s3` (production, set by
`deploy/compose.prod.yml`) keeps them in the same bucket as the uploads, at
`documents/<storage_key>`. With `s3` the API refuses to start unless
`S3_ENDPOINT`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` are set, so they
never fall back to memory. A download that answers 500 or an email without its
attachment means the file is missing: check the object (or the file) at the
row's `storage_key`, or reissue with the desk's Regenerate.

To move PDFs from a folder to the bucket before switching a deployment to `s3`,
run `node dist/cli/documents-to-object-storage.js` with the `S3_*` settings and
`DOCUMENTS_DIR` set. In dev, from `apps/api` after `pnpm build`:
`node --env-file=.env dist/cli/documents-to-object-storage.js`. It overwrites
the same keys and deletes nothing, so it can be run again; then set
`DOCUMENT_STORAGE=s3` and restart the API.

### Supplier documents (W-Credentials)

- The worker uploads a photo in the app; the desk uploads on the supplier page ("Credentials").
  Both wait for review there: an Operations or Super Admin approves with the number and expiry
  read off the file, or rejects with a reason the worker sees in the app.
- Approving rewrites the supplier's expiry (the earliest of the current documents), which the
  expiry scan and auto-dispatch read. "Verify" or "Reinstate" answers 409 while a required
  document is missing; the panel names it.
- The identity card is never uploaded: record it as checked in person.
- Every file view is in the audit log as `supplier.credential_viewed`. The review SMS is
  logged in development and not sent until an SMS provider exists.

### On-site emergency from a worker (W-Job)

- A worker's report raises a red card at the top of every desk page and Ops Lite's alerts
  ("On-site emergency · booking"), with the red cue. Call the worker first ("Call …"); the
  position, when sent, is in the card ("Open position" opens it in the device's maps).
- "I have it" stops the alert for every desk and records who took it
  (`incident.acknowledged`). Resolve the incident on the booking's duty-of-care card once it is
  over.
- With no data, the worker's phone sends an SMS to the desk's 24/7 number (`supportPhone` in
  the manifest) instead; the system does not read it. Log it on the booking's duty-of-care card
  with "Where it came from: Worker's SMS" and the service; the app's own copy arrives when the
  phone has data again and shows as a second, app-sourced incident.
- The steps a worker taps show under each service on the booking ("On the way · 15:28"). A
  step phoned in is recorded with "Record step…"; it is audited as the desk's.

### GDPR retention actions

- Ops view: back-office `/retention`, or `GET /retention/pending` (ops role).
- Force a scan: `POST /retention/scan` (ops role).
- The keep-alive link is a stateless HMAC token signed with `AUTH_SECRET`,
  valid until the notice + 30 days. After anonymization it returns `409`.
- Anonymization is irreversible. If a traveler disputes it, there is no PII to
  restore; the reservation and fiscal rows remain.
- A supplier who leaves: the supplier page's "Off-board…" (Operations or Super
  Admin, with a reason). It is refused while an offer is open, a job has not
  ended, a finished job is unpaid or an active catalog item names them. Their
  account closes at once; the scan erases them 30 days later. Until then the
  page's "Cancel off-boarding" restores the account (the status stays
  SUSPENDED). Suppliers waiting are listed on `/customers/retention`.
- Erasure is irreversible too: the profile keeps its jobs, offers and payouts
  without a name. After a restore, `retention-scan.js` erases again any
  supplier off-boarded more than 30 days before.
- Generated documents (PII Tier 2, `docs/pii-tier2-plan.md`): the scan deletes
  a booking's vouchers and work orders once its traveler is anonymized, or once
  a supplier they name is erased (a paper regenerated after the erasure stays).
  Invoices and proofs of transfer stay until the fiscal age in Settings ›
  Thresholds ("Fiscal documents kept", two Super Admins); while it is not set,
  none is deleted. Setting it deletes, on the next scan, every invoice and proof
  past it, and that cannot be undone outside the backups. Each booking's
  booking page and Bookings › Documents say what was removed and why (the
  `documents.purged` audit row). A file the scan could not delete keeps its row
  and is retried the next day (logged as "Retention kept the …"). Regenerating
  an anonymized traveler's documents is refused (409). After a restore,
  `retention-scan.js` deletes again the documents the restore brought back.

## Payments

- **Primary rail: wire transfer** (spec §7.1, ADR 0005). The storefront's
  "Proceed to payment" creates a `wire_<uuid>` receipt, moves the booking
  `SECURED_AND_INVOICED -> PENDING_PAYMENT`, and sends the traveler to
  `/checkout/wire/<ref>`. The page reads the agency's bank details from the
  tenant manifest and the authoritative amount/booking reference from the
  public, PII-free `GET /payments/intents/:ref` (an unguessable capability URL;
  unknown refs are 404). The URL carries only `wire_<uuid>`.
- The bank details come from `tenant/agency.config.json` `payments.bankTransfer`
  (account name, bank, IBAN, BIC, reference wording). A fork edits that block; if
  it is missing the wire page shows a "not available" message. Never put account
  numbers in `.env` or core code.
- **Confirmation is manual.** When funds arrive, an operations user marks the
  receipt paid (workbench "Mark paid", or
  `POST /reservations/:id/payments/:paymentId/confirm`), which moves the booking
  to `CONFIRMED` and issues the documents. There is no public callback for this
  rail.
- The card rail still runs on the mock: TropiPay is deferred until the agency's
  legal documents exist and a business account can be created (ADR 0005). The
  rail -> provider map is `createPaymentProviders` in `packages/payments`.
- **Switching a rail off** (the bank account is frozen, the card mock must not be
  offered): Settings › Approvals & thresholds › Features, "Bank transfer rail" or
  "Card rail" Off, two Super Admins. New links on that rail are refused with 409
  `FEATURE_OFF`, desk and traveler; a transfer already started keeps its details and
  proof. The other flags there (recruitment portal, builder, map, events strip,
  instant label, AI assistant) work the same way; the manifest's values are only the
  defaults.
- **The AI assistant** ("AI assistant" in the same group) covers "Draft with AI" in
  Messages, the AI summary on Reports and `/assistant/*` (409 `FEATURE_OFF`). With
  `NODE_ENV=production` and `AI_PROVIDER` on the mock (unset or unknown counts as the
  mock), the API holds it off whatever the switch says, and Thresholds notes "Held off
  in production". The hold lifts only once a real provider is wired (A4).

## Display currencies

- Every amount charged, invoiced or refunded is EUR. A display currency (USD, CAD,
  GBP, CHF; `docs/schema-m9-display-currencies.md`) is indicative: browsing prices
  convert and round up, payable amounts show "≈" beside the euros.
- Rates: `exchange_rates`, one reference row per day and currency, written by the
  `fx-rates` job and by the first read of a day that has none (at most one try an
  hour per API process). `FX_RATE_PROVIDER` is `mock` (the board's sample rates)
  unless set to `ecb`. Check what the storefront gets with
  `curl -s localhost:3001/catalog/currencies`; the desk shows the same under
  Settings › Currencies & languages.
- **A stale rate hides the currencies.** When the latest row is more than 5 days
  old, the public read returns no currency and the storefront shows EUR only; the
  desk says "stale". With `ecb`, a failed fetch is logged as
  `Display rates not refreshed` and the older day keeps serving until it goes stale.
- The switches, the spread (default 0.6 %) and the lock point (default the
  deposit) are thresholds: two Super Admins, Settings › Approvals & thresholds ›
  Currencies.
- A booking's rate locks once (`reservation.display_rate_locked` in the audit log)
  and is never changed; a booking paid before display currencies shows EUR only.

## Live updates across API copies

The desk's live updates (`/ops`: dispatch alerts, acknowledgements, mutes, emergencies,
worker messages; `/conversations`: traveler messages) are emitted by the API process that
raised them. `SOCKET_FANOUT` (`docs/socket-fanout-plan.md`) decides whether other copies'
desks get them too:

- `local` (the default; dev and e2e): only this process's sockets. Right for one API copy.
- `redis` (production, set by `compose.prod.yml`): each event also goes out on Redis pub/sub
  (channels `ota:socket:ops`, `ota:socket:conversations`; nothing is stored) and every other
  copy emits it to its own sockets. The API refuses to start without `REDIS_URL`; any other
  value also refuses to start.
- **Redis down or stalled:** each copy's own desks still get every event at once; other copies'
  desks miss them, and the API logs "Live updates between API processes failed … this
  process's own sockets still get them" at most once a minute. Events sent while Redis was
  away are not replayed: a desk catches up on the next event or a reload.
- A desk's socket stays on one copy (`docs/socket-polling-plan.md`): Caddy finds the API
  copies itself (`dynamic a api 3001`, every 5 s) and pins each desk's `/socket.io/*` requests
  to one of them with the `ota_lb` cookie. A polling request that reached another copy would
  be refused ("Session ID unknown"). When the pinned copy goes away (a deploy, a crash), Caddy
  picks another and resets the cookie, and the desk reconnects by itself.

## More than one API copy

`API_REPLICAS` in `deploy/.env` (default 1) sets how many API containers run;
`deploy/deploy.sh` starts them all and waits for each to be healthy. The copies share the rate
limits, the live updates and the scheduled jobs through Redis, and Caddy keeps each desk's
socket on one copy (above). Raise it only after the load test on the server (deployment plan
D24), and only if the VM has the memory: each copy may use up to 1.5 GiB. After a change, run
`deploy/smoke.sh`: its "polling socket stays on the API copy" check fails if the routing does
not hold.

## Rate limiting

The API mounts a dependency-free fixed-window limiter as Express middleware
*before* the Better Auth handler, so credential endpoints are protected too.

- `RATE_LIMIT_MAX` (default 600/min per IP) for normal routes; `RATE_LIMIT_AUTH_MAX`
  (default 30/min) for credential endpoints only — `/api/auth/sign-in*`,
  `/api/auth/sign-up*`, `/api/auth/magic-link*`, `/api/auth/callback*`,
  password-reset and verify-email, plus the public Support form (`/contact`), which sends
  an email per request. `/api/auth/get-session` uses the normal limit.
- `RATE_LIMIT_WINDOW_MS` (default 60000) sets the window.
- `/health` and `/health/ready` are never limited (orchestrator probes).
- A throttled client gets `429` with `Retry-After` and `X-RateLimit-*` headers.
- Where the counters live is `RATE_LIMIT_STORE` (`docs/rate-limit-store-plan.md`):
  `memory` (the default; dev and e2e) keeps them in the process; `redis` (production,
  set by `compose.prod.yml`) keeps them in Redis, so every API copy shares one count,
  and Better Auth's own limits (production only: sign-in 3 per 10 s, password reset
  3 per 60 s, other auth routes 100 per 10 s) are counted there too. With `redis` the
  API refuses to start without `REDIS_URL`; any other value also refuses to start.
  Keys are `ota:rl:*` and expire with their window.
- **Redis down or stalled:** each request is counted in its own process instead (the
  limits hold per process, nobody is locked out) and the API logs "Redis did not
  answer … counting rate limits in this process" at most once a minute. A stalled
  Redis costs each request up to 0.5 s (the command timeout) until it answers again.
- Behind a reverse proxy set `TRUST_PROXY=1` (hop count) or `TRUST_PROXY=true`,
  otherwise every request keys on the proxy IP and shares one bucket. The same
  address is what Better Auth records for a sign-in (the API writes it into
  `X-OTA-Client-IP` and Better Auth reads only that header), so the new-device
  email's IP and the Super Admin IP allowlist depend on this setting too.
- The storefront and desk call the API from their own container address; on their uncached
  server-side calls they pass the visitor's `X-Forwarded-For` (Caddy's) on, so the API and
  Better Auth's own limit (100 session reads per 10 s per address) count each visitor
  (`docs/production-memory-check.md` L1a). Their 60-second cached reads stay on the container's
  address. A new server-side call in either app goes through its `apiFetch` (or, in the storefront,
  passes `visitorHeaders()`), never a bare `fetch` to `API_URL`, unless it is cached.
- **Storefront overload:** Caddy answers 503 itself once 40 requests are in flight to the
  storefront (`unhealthy_request_count`, L2a), instead of letting Node run out of heap and
  restart. The visitor sees `deploy/caddy/errors/busy.html` ("too many visitors, try again",
  es/en/fr) with the 503 status; edit that file to change the words, then
  `up -d --force-recreate caddy`. One process clears about 16 pages a second (measured on the dev machine). Many 503s
  in Caddy's log with the storefront healthy means a burst or a crawler: find the source
  addresses in Caddy's log before raising the cap; a second storefront process is the
  capacity fix (L2b).
- **Storefront unreachable:** when Caddy cannot reach the storefront at all (a deploy
  recreating it, a crash before Docker restarts it, a container that is up but not listening
  yet), the visitor sees `deploy/caddy/errors/unavailable.html` ("back in a moment", es/en/fr)
  with Caddy's 502, `Retry-After: 10` and the site's headers. Edited the same way as the busy
  page. The storefront's own 502s are not replaced. 502s in Caddy's log outside a deploy mean
  the storefront is down or restarting: check `docker compose -f deploy/compose.prod.yml ps
  storefront` and its log before anything else. The desk's pages (when `desk` is unreachable)
  and the `app.` host's download page and APK link (when `storefront` is) show the same page;
  the desk's live updates and the phone's own calls go straight to the API and get an empty
  502 when it is down, so check `api` for those.

## Analytics events (T-Events)

The storefront sends consented analytics events, and the essential ones (bookings,
payments, errors, the cookie choice), to the public `POST /telemetry/events`, under the
normal rate limit; the desk sends its operational events there too (admitted only for a
live staff session). The API records the booking transitions and the dispatch offers
itself, straight to the sink, never awaited and never failing the change. Events outside
the taxonomy are refused and counted in the response. A signed-in visitor's id is an HMAC
keyed by `AUTH_SECRET`, so rotating that secret also changes every hashed id.

`TELEMETRY_SINK` selects the sink:

- `mock` (the default) keeps the latest 500 events in memory per process and logs one
  `TelemetrySink` line per batch with event names and screens (`server` for the API's
  own) only. With `TELEMETRY_SINK_FILE` set it also appends every event to that file as
  a JSON line; the e2e stack sets it. Leave the file unset in production.
- `plausible` sends the events of visitors who allowed analytics to a self-hosted
  Plausible CE instance with plain `fetch` (one `POST` per event, no SDK, a three-second
  timeout), then logs a warning for a failed or bot-filtered send; it never fails the
  intake or a booking change. Everything else (desk events, the API's own events and the
  essential events of a visitor who refused analytics) stays on the mock, which keeps
  writing to `TELEMETRY_SINK_FILE` when it is set (`docs/plausible-hosting-plan.md` H4).
  Set `TELEMETRY_PLAUSIBLE_ENDPOINT` to the full `/api/event` URL,
  `TELEMETRY_PLAUSIBLE_DOMAIN` to the domain registered in Plausible (or
  `TELEMETRY_PLAUSIBLE_SITE_URL`, from which the domain is derived), and optionally
  `TELEMETRY_PLAUSIBLE_SITE_URL`, `TELEMETRY_PLAUSIBLE_USER_AGENT` (sent only when a
  request carries none) and `TELEMETRY_PLAUSIBLE_TIMEOUT_MS`. A missing or invalid
  setting falls back to the mock with an error log, so analytics can never take the API
  down. Keep the e2e and dev stacks on `mock` (there is no Plausible there): with
  `plausible` the file still receives the server events the e2e reads, but a consenting
  visitor's events go only to Plausible.

The adapter reports synthetic event paths (`/en/<Screen>`, `/admin/<A-Screen>`) because
the taxonomy carries a screen id, not the page path, and maps the taxonomy's `page_view`
to Plausible's built-in `pageview`. It forwards the visitor's IP (as `X-Forwarded-For`)
and User-Agent, which Plausible hashes with a daily salt into its visitor id and does not
store. It does not send the session id, the HMAC user id, or the parameters that point to
one booking or request (`booking_code`, `request_id`, `from_path`; plan H6).

**Going live (plan H1–H3, approved 2026-10-28).** Plausible CE runs on its own small VPS
in an EU region (2 vCPU / 4 GB), from the upstream `plausible/community-edition` compose
repository at a pinned release tag, with its built-in TLS on `analytics.<agency domain>`.
No Plausible image lives in this repository.

1. On the analytics host: set `BASE_URL` and a 64-byte `SECRET_KEY_BASE`, start it, create
   the first account, then turn registration off (`DISABLE_REGISTRATION`; check the pinned
   release's default) and turn on two-factor sign-in for every account. Back up its
   PostgreSQL daily; the ClickHouse event data is best-effort.
2. Add one site whose domain is the storefront's public domain, and set
   `TELEMETRY_PLAUSIBLE_SITE_URL` to match it.
3. Put one edge proxy in front of both the storefront and the API, which sets
   `X-Forwarded-For` to the client's address, and run the API with `TRUST_PROXY=1`. Next's
   `/api/ota/*` rewrite neither adds nor appends the header, so without the edge proxy
   every storefront visitor reaches the API (and its rate limiter) as the Next server's
   address. If the analytics host sits behind a proxy, it must keep the incoming
   `X-Forwarded-For`, not replace it.
4. From the API host, check that Plausible sees the forwarded IP and not the API's:
   `curl -s -X POST https://analytics.<agency domain>/api/event -H 'X-Debug-Request: true'
   -H 'Content-Type: application/json' -H 'User-Agent: Mozilla/5.0'
   -H 'X-Forwarded-For: 203.0.113.7' -d '{"name":"pageview","url":"https://<site>/en/Home","domain":"<site>"}'`
   returns 200 with that IP and records nothing.
5. Set `TELEMETRY_SINK=plausible` and the settings above, restart the API, accept
   analytics on a phone over mobile data, and check Plausible's realtime view (the right
   country) and the API log (no "dropped by bot filtering" warnings).

## Graceful shutdown

On `SIGTERM` or `SIGINT` the API runs Nest's shutdown hooks, then ends with the
signal:

1. Destroy hooks: the BullMQ workers and queues (dispatch, compliance scan,
   reminders, notifications, digest, retention) and the readiness Redis client
   close. A worker waits for its active job.
2. The HTTP server and the Socket.IO gateways stop and drain in-flight requests.
3. Shutdown hooks: the PDF browser and the Prisma connections close.

`SHUTDOWN_TIMEOUT_MS` (default 10000) bounds the whole sequence. A close still
pending after it logs `Shutdown did not finish within … ms; forcing exit` and the
process exits with code 1. Keep the orchestrator's kill grace period above it
(for example a 30 s `terminationGracePeriodSeconds`) so the forced exit, not a
`SIGKILL`, ends a stuck shutdown.

## Data, migrations, backups

- Migrations: `pnpm --filter @ota/db exec prisma migrate dev` (dev),
  `prisma migrate deploy` (staging/prod). Never hand-edit an applied migration.
- Seed: `pnpm --filter @ota/db run seed` (idempotent upserts for demo data).
- Dev database volume: the `postgres` service volume in `docker-compose.yml`.
  Back it up with `docker exec ota-postgres pg_dump -U ota ota_dev > backup.sql`.
  Production backups: "Backups and restore" below.
- `DATABASE_URL` lives in `packages/db/.env` (gitignored). Never commit it.

## Secrets

- `AUTH_SECRET` signs Better Auth sessions **and** retention keep-alive tokens.
  Rotating it invalidates all sessions and any outstanding keep-alive links;
  travelers simply sign in again and can be re-notified.
- `PASSPORT_ENCRYPTION_KEY` (32 bytes, base64) encrypts travelers' passport
  numbers (AES-256-GCM, `@ota/domain/passport-cipher`). Losing it makes every
  stored number unreadable; changing it needs a re-encrypt pass, which is not
  built yet, so treat it as a key to back up, not to rotate. Unset, the API
  answers 503 to any passport write or vault read and keeps the rest working.
  Each vault read is audited as `traveler.passport_viewed`.
- `DATABASE_URL`, `S3_*`, `SMTP_*`, `REDIS_URL` are environment-only. Reference
  the variable name — never paste values into tickets, logs, or docs.
- The API's request log redacts the `cookie` and `authorization` request
  headers and the `set-cookie` response header, so session tokens never reach
  it. Keep that list (`httpLoggerOptions`, `apps/api/src/app.module.ts`) when
  changing the logger.

## Staff access (M9)

- Staff are added from Settings › Users & roles by an invitation; a Super Admin
  invitation (also the way to promote someone) is sent only after a second Super
  Admin confirms it. Invitations link to `BACKOFFICE_PUBLIC_URL`.
- To cut someone off at once, a Super Admin deactivates them (their sessions are
  deleted and the API refuses them) or uses "Sign out everywhere".
- Staff sessions end `STAFF_SESSION_HOURS` (12) after sign-in; sign-in links last
  `MAGIC_LINK_EXPIRES_MINUTES` (10). Both are config: change them by a deploy.
- A staff desk locks after "Idle lock after no input" (a threshold, default 30
  min) unless the person ticked "This is my own device" at sign-in
  (`docs/schema-m9-idle-lock.md`). Unlocking is a passkey sign-in, or signing in
  again by link. The lock holds on the API (401 `SESSION_LOCKED`), on Better Auth's
  routes and on the sockets, which are re-checked every minute. When the change
  first deploys, staff sessions idle for longer than the limit lock once.
- Operating thresholds (dispatch timers, amber, refund limits, retention clock…)
  change in Settings › Approvals & thresholds with two Super Admins; each process
  picks an applied version up within 60 s. A one-person agency changes the
  defaults by a deploy instead (`packages/domain/src/settings/operating.ts` and the
  manifest's payment terms and feature flags). Once any version has applied, the
  flags it holds win over a later edit of the manifest's `features`; change them in
  Settings instead.
- Business terms (`docs/schema-m9-business-terms.md`: child bands and fees, deposit
  and cancellation policies, proposal terms, custom-builder rates, concierge, worker
  pay office and hours, card surcharge, emergency contacts) change in Settings ›
  Business terms with two Super Admins, on the same one-pending-proposal rule. A
  section changed there wins over the manifest file until "Back to the file" is
  applied, so a later edit of that section in `tenant/agency.config.json` has no
  effect while it is overridden. Bank details, the licence, branding and legal
  texts stay file-only. A policy still named by a package cannot be removed (422).
- Permission overrides (`docs/schema-m9-permission-overrides.md`): Administrative
  Support asks, with a reason, to act on a row it can only view (bookings, dispatch,
  suppliers, advisories, disruptions, payments, catalog, customers) from the notice
  on that page; every active Super Admin is emailed. Any one Super Admin approves,
  declines or ends it on Settings › Permissions; it ends by itself after "Override
  expiry" (Thresholds › Security, default 24 h, 1–24) and a request no one answers
  lapses after 24 h. An override never approves refunds, advisories or supplier
  applications and never reaches thresholds, staff or the OFAC export. Each change
  made through one is audited as `permission.override_used` (row, route, record
  ids); requests and decisions are `permission.override_*`. A role change,
  deactivation, "Reset passkeys" or a recovery code ends the person's overrides.
- The desk always needs one active Super Admin: the API refuses to demote or
  deactivate the last one. If it is lost anyway, set a user's `role` to
  `SUPER_ADMIN` in the database and audit the change by hand.

## Staff passkeys

- Staff add passkeys at `/passkeys` (the "Passkeys" link under their name). The
  rule "Staff sign in with a passkey" is a threshold (Settings › Approvals &
  thresholds, two Super Admins, off by default); with it on, a staff session that
  did not come from a passkey reaches only the setup page
  (`docs/schema-m9-passkeys.md`). Travelers and suppliers are not affected.
- Before switching it on, check Users & roles: the proposal says how many active
  staff have no passkey yet; they set one up at their next sign-in.
- Lost device: another Super Admin uses "Reset passkeys" on the user's row (a
  reason is required). It deletes the passkeys, signs the user out and emails
  them; they sign in by link and set up a new one. Nobody resets their own.
- Lost mailbox (and no usable passkey): another Super Admin checks who is asking
  (a number they already know, or in person) and uses "Issue recovery code…" on the
  row, with a reason (`docs/schema-m9-recovery-codes.md`). The code shows once; read
  it out. It works once, for 15 minutes; issuing it removes the person's passkeys
  and signs them out. They type it under "Use a recovery code" on the desk login
  with their work email, which only lets them set up a passkey (for 15 minutes),
  then sign in with it. Five wrong codes withdraw it; "Withdraw code" on the row
  does the same. Issue, use, withdrawal and the wrong-try withdrawal are audited
  (`staff.recovery_code_*`, `auth.recovery_code_*`) and the person is emailed.
  A Super Admin who lost both needs a second Super Admin; nobody issues their own.
- New-device email (`docs/schema-m9-new-device-email.md`): a staff sign-in from a
  browser not seen in 180 days emails the person (device, IP, method) and audits
  `auth.new_device_sign_in`; the `ota_device` cookie is what makes a browser known.
  The switch is "Email staff on every new-device sign-in" (Thresholds › Security,
  two Super Admins, on by default); devices are still recorded while it is off.
  Someone who reports a sign-in that was not theirs: "Sign out everywhere" on their
  row, then "Reset passkeys" (which also forgets their devices); check the audit
  log for the IP. Deactivating and issuing a recovery code forget devices too.
- Last Super Admin with no passkey left: set `STAFF_PASSKEYS_OVERRIDE=off` on the
  API and restart. The rule is suspended (the API warns at every start), the
  Super Admin signs in by link and enrolls, then remove the variable and restart.
- Super Admin IP allowlist (`docs/schema-m9-ip-allowlist.md`): "Super Admin
  sign-ins only from the allowlisted IPs" and its list (Thresholds › Security, two
  Super Admins, off by default). With it on, a Super Admin session whose sign-in
  address is outside the list is refused everywhere (403 `IP_NOT_ALLOWED`); the
  desk signs it out and names the address. Other roles are never affected. Before
  switching it on, confirm `TRUST_PROXY` is right: "Your sign-in address" on the
  form must show the real public address, not the proxy's or a private one. An
  IPv6 address is kept as its /64, so IPv6 entries are /64 or wider. The apply is
  refused if the list leaves out the applying Super Admin's own sign-in address.
  Refused sign-ins are audited as `auth.sign_in_outside_allowlist`.
- Every Super Admin locked out by the allowlist (an office address changed, the VPN
  moved): set `SUPER_ADMIN_IP_ALLOWLIST_OVERRIDE=off` on the API and restart. The rule
  is suspended (the API warns at every start); a Super Admin signs in, two of them
  apply a corrected list, then remove the variable and restart.
- `PASSKEY_RP_ID` binds every passkey. Decide it with the deploy topology (the
  desk's origin must be that domain or a subdomain of it, and listed in
  `TRUSTED_ORIGINS`); changing it later means everyone enrolls again.

## Worker app sign-in

`docs/worker-app-plan.md` W1–W6; ADR 0007.

- A worker signs in on the app with their supplier phone number and a six-digit code (10
  minutes, five tries; the fifth wrong one voids it). The number is the supplier profile's
  primary phone, so correct it there first if the worker changed numbers.
- **No SMS arrives** (there is no SMS provider yet, so in production none ever does): an
  Operations Admin or Super Admin checks the worker's ID card, then Suppliers → the worker →
  "Worker app sign-in" → "Issue sign-in code…", and reads the code out. It replaces any open
  code; a "Reenviar" tap on the phone does not replace it.
- `SMS_PROVIDER`: unset logs the message (with the code) in development and sends nothing in
  production; `none` sends nothing anywhere; `console` logs anywhere (never in production: the
  log would hold sign-in codes).
- A phone stays signed in for 30 days; the app's "Salir" ends that phone's session. For a lost
  phone or one that changed hands, an Operations Admin or Super Admin opens Suppliers → the
  worker → "Worker app sign-in" → "Sign out of the worker app…": every phone signed in as the
  worker returns to sign-in at its next connection, and any code not yet used stops working
  (audited as `auth.worker_signed_out`). The worker signs in again with a new code.
- The app's session token works only as the worker app's: a staff session's token sent as a
  bearer token is refused (401).
- Answers given with no signal are kept on the phone and sent when it reconnects; an answer
  that arrives after the offer timed out is refused and the worker is told.

## Worker payouts

`docs/schema-w-earnings.md` (approved E1–E8).

- A payment is recorded after the worker has been paid, never before: Suppliers → the worker →
  Payouts → "Record payout", tick the jobs paid, the method and the day. The API sums the
  jobs' payouts; nothing moves money. It is audited as `supplier.payout_recorded`.
- Print "Receipt (PDF)" from the payments list for the worker to sign; the office keeps the
  signed paper. The receipt is rendered on demand from the payment (the API's Chromium). The
  worker can open the same PDF (unsigned) in the app: Fiabilidad y pagos → Recibos (PDF) →
  "Abrir recibo".
- A payment recorded by mistake cannot be undone from the desk: there is no route for it yet.
- "409 A picked job was paid meanwhile": another desk recorded it; reload the page.
- The method (cash at the office or bank transfer) is set on the same panel; bank details are
  not kept. The pay rule is Settings › Suppliers "Business days before a finished job is
  paid"; the office's place and sessions are `workerPayouts` in the tenant manifest (no
  sessions: no next pay day is shown).

## Releasing the worker app

`docs/worker-app-distribution-plan.md` (approved U1–U8); ADR 0007. Releases are built and
published on the machine with the Android SDK, never on the server.

- **Once, before the first APK.** Generate the update signing key on that machine, outside the
  repo: `pnpm --filter @ota/worker-app exec expo-updates codesigning:generate
  --key-output-directory <outside the repo> --certificate-output-directory
  ../../tenant/assets/worker-app --certificate-validity-duration-years 10
  --certificate-common-name "<agency>"`. Commit only `tenant/assets/worker-app/certificate.pem`.
  Back up the private key in two places beside the APK signing keystore: losing either forces
  every worker to reinstall. Without the certificate the APK accepts no JS update at all.
  Make the QR of `https://app.<domain>` once with any QR tool and save it as
  `tenant/assets/worker-app/qr.svg` (the desk's card).
- **Server, once.** A DNS record for `app.<domain>` (Caddy gets its certificate);
  `WORKER_APP_PUBLIC_URL=https://app.<domain>` in `deploy/api.env`; the folder
  `deploy/worker-app/` exists (the API mounts it read-only).
- **A new APK** (any native change, or to ship to everyone): bump `version` and `versionCode`
  in `apps/worker-app/app.config.ts`, build with `WORKER_API_URL=https://app.<domain>` (`expo
  prebuild` + Gradle, release signing), then `pnpm build && pnpm worker-app:release apk --apk
  arm64-v8a=<path> --apk armeabi-v7a=<path> [--min-version-code N] [--notes "..."]`. Set
  `--min-version-code` to the new code only when older APKs must stop (the app then requires
  the update, never during a job). The tool refuses an APK signed with another certificate.
- **A JS-only update**: `WORKER_API_URL=https://app.<domain> pnpm --filter @ota/worker-app build`,
  then `pnpm worker-app:release update --key <private-key.pem> --base-url
  https://app.<domain>`. It refuses when a native module changed since the published APK:
  release an APK instead. Phones fetch it at most once a day and run it from the next start.
- **Publish**: copy `deploy/worker-app/` to the server's `deploy/worker-app/` (for example
  `rsync -a deploy/worker-app/ <server>:<checkout>/deploy/worker-app/`). It is live at once; no
  restart. Check `https://app.<domain>/worker-app/latest`. Old APK files may be removed once no
  phone is mid-download.
- A `releases.json` that does not parse is logged ("is invalid; serving no release") and the
  page says no version is published: copy the folder again.

## Hosts, sign-in and crawling

Deployment plan D7(a), D8(a), D18; build items B6–B8.

- `AUTH_ALLOWED_HOSTS` (comma-separated, e.g.
  `veredaexpeditions.com,desk.veredaexpeditions.com`) gives each site its own
  session. Better Auth answers each request on the host the browser used, read
  from `X-Forwarded-Host` (set by the Next rewrites; the API has no public
  port), so a magic link asked for on the desk opens on the desk, and its
  host-only cookie never reaches the storefront. Unset (dev), every link and
  cookie is on `BETTER_AUTH_URL`, and cookies on `localhost` are shared across
  ports.
- With `AUTH_ALLOWED_HOSTS` set, `BETTER_AUTH_URL` is the fallback for a host
  outside the list **and sets the scheme** of every link: in production it must
  be the public `https://` storefront origin, never the internal `http://api:3001`.
  An `https` scheme also gives the cookie its `__Secure-` name and `Secure` flag.
- `TRUSTED_ORIGINS` must list every allowed host with its scheme. Besides Better
  Auth's callback check, it now decides which pages may open the `/ops` and
  `/conversations` sockets: a handshake whose `Origin` is not listed is refused
  (403); one with no `Origin` goes on to the session check.
- `SITE_NOINDEX=1` makes the storefront's `/robots.txt` disallow every crawler
  (read per request, so no rebuild). Keep it on for the trial run, with the
  proxy's `X-Robots-Tag: noindex` header, and remove both at launch.

## Production stack

Deployment plan D3–D20; build items B1–B5, B9–B11, B13 (`deploy/`,
`.github/workflows/release.yml`). Procedures: "Production procedures" below.

- **Images** (`deploy/docker/`): `api` (Node 22 slim, Chromium's headless shell
  from the repo's Playwright 1.63.0; it also runs the migrations), and one
  `web.Dockerfile` for `storefront` and `desk` (`next start`). All run as
  `node` with production dependencies only. Next fixes its rewrites and
  `NEXT_PUBLIC_*` at build, so `API_URL` and the desk's `NEXT_PUBLIC_API_ORIGIN`
  (`https://desk.<domain>`) are build arguments.
- **Settings:** `deploy/.env` (Compose: hosts, image tag, database and Redis
  passwords) and `deploy/api.env` (only the API loads it), from
  `deploy/.env.production.example` and `deploy/api.env.example`. Both are
  gitignored. An optional setting stays commented out: `KEY=` is an empty value,
  not unset. The `S3_*` keys are required: the API keeps generated PDFs in the
  bucket (`DOCUMENT_STORAGE=s3`) and refuses to start without them; without
  `SMTP_HOST` and `MAIL_FROM` mail is only logged.
- **Database roles:** the owner (`POSTGRES_USER`) runs `migrate` only; the API
  connects as `POSTGRES_APP_USER` (default `ota_app`): data, no DDL.
  `deploy/postgres/init/10-runtime-role.sh` creates it on an empty volume; on an
  existing one, `exec postgres /docker-entrypoint-initdb.d/10-runtime-role.sh`.
- **Edge:** only Caddy publishes ports (80, 443). `SITE_GATE=trial` puts basic
  auth (`TRIAL_USER`, `TRIAL_PASSWORD_HASH` from `caddy hash-password`) and
  `X-Robots-Tag: noindex` on all three sites; `SITE_GATE=open` at launch, with
  `SITE_NOINDEX` emptied. The desk's `/socket.io/*` goes to the API through the
  desk's host.
- **Plausible CE:** its own compose project from the upstream repo at v3.2.1,
  plus `deploy/plausible/compose.override.yml` (joins `ota_edge`, memory caps,
  log rotation). Start the platform first: it creates `ota_edge`.

```sh
C='docker compose -f deploy/compose.prod.yml'
$C pull                  # OTA_IMAGE_PREFIX and OTA_VERSION in deploy/.env ("Release images")
$C up -d postgres redis
$C run --rm migrate      # prisma migrate deploy, as the owner
$C up -d
SITE_DOMAIN=<domain> DESK_DOMAIN=desk.<domain> TRIAL_AUTH=<user>:<password> deploy/smoke.sh
```

**Rehearsal on this machine:** add `-f deploy/compose.rehearsal.yml` (project
`ota-rehearsal`, mail into the dev Mailpit) with `SITE_DOMAIN=vereda.localhost`,
`DESK_DOMAIN=desk.localhost`, `ANALYTICS_DOMAIN=analytics.localhost`; Caddy signs
`*.localhost` with its local CA, so `curl -k` and run the smoke test with
`CURL_INSECURE=1 MAILPIT_URL=http://localhost:8025 COMPOSE='docker compose -f
deploy/compose.prod.yml -f deploy/compose.rehearsal.yml'`. The first Super
Admin is made as in production ("First Super Admins" below). Backups go to the
dev MinIO: in `deploy/backup.env`, `BACKUP_REMOTE=offsite:ota-backups` with
`RCLONE_CONFIG_OFFSITE_PROVIDER=Minio` and
`RCLONE_CONFIG_OFFSITE_ENDPOINT=http://host.docker.internal:9000` (the dev
`docker-compose.yml` keys), and mail to Mailpit with `SMTP_HOST=host.docker.internal`,
`SMTP_PORT=1025`.

## Production procedures

`C='docker compose -f deploy/compose.prod.yml'` throughout, run from the
repository checkout on the server. After any of these, run `deploy/smoke.sh`
("Production stack").

### First Super Admins (once, B9)

1. Each founder requests a sign-in link at `https://desk.<domain>/login` and
   follows it once, so their account exists. Use the staff addresses: the
   command refuses an address outside the manifest's `staff.allowedEmailDomains`,
   or one with bookings or a supplier profile.
2. `$C run --rm api node dist/cli/bootstrap-super-admins.js <email> [<email>...]`

It promotes all the named addresses or none, audits each as
`staff.super_admin_bootstrapped` (no actor), and refuses for good once any
Super Admin exists: from then on, staff are invited ("Staff access"). Name both
founders: the two-person approvals need two Super Admins.

### Release images (B3)

Pushing a tag `vX.Y.Z` runs `.github/workflows/release.yml`: the CI checks
(`ci.yml`), then one job per image runs `deploy/build-images.sh` and pushes
`ghcr.io/<owner>/ota/{api,storefront,desk,backup}:vX.Y.Z`. A failed check
pushes nothing. A package takes the visibility of the repository it is linked
to: on `v0.1.0` (2026-11-20) the packages came out public, as the repository
is. Check each one's visibility on GitHub after a first release; only private
packages need the server login below.

- **A push ends in `denied` after its layers were pushed** (the `storefront`
  job of `v0.1.0`, a first-time package): re-run the failed jobs of that run.
  If it is refused again, open the package's settings › Manage Actions access
  and give this repository the Write role, as the other packages have.

- **Once, on GitHub:** the repository variable `DESK_DOMAIN` (Settings →
  Secrets and variables → Actions → Variables) set to `desk.<domain>`; the
  desk image bakes it in, so changing it needs a new tag.
- **Once, on the server:** in `deploy/.env`
  `OTA_IMAGE_PREFIX=ghcr.io/<owner, lower case>/ota`; for private packages
  also `docker login ghcr.io -u <github user>` with a classic personal access
  token that has only `read:packages` (the registry takes no fine-grained
  token).
- Tags are never moved or reused: the server pulls a tag only when it does not
  have it yet.
- **Build on a machine instead** (no CI, or a rehearsal):
  `OTA_IMAGE_PREFIX=… DESK_DOMAIN=… deploy/build-images.sh <tag>` builds all
  four locally (`PUSH=1` pushes them). To rehearse a deploy here, put a local
  `git tag` on the commit, set `OTA_IMAGE_PREFIX` in the rehearsal
  `deploy/.env`, build with `DESK_DOMAIN=desk.localhost`, and run
  `COMPOSE='docker compose -f deploy/compose.prod.yml -f deploy/compose.rehearsal.yml' deploy/deploy.sh <tag>`;
  the images are found locally, so nothing is pulled. Delete the tag after.

### Deploy a release

1. Before tagging: `pnpm lint && pnpm typecheck && pnpm test && pnpm build`
   pass (`pnpm e2e` too before a larger release). Tag, push the tag, and wait
   for the Release workflow to pass.
2. On the server: `git fetch --tags && git checkout <tag> && deploy/deploy.sh <tag>`.
   It refuses unless the checkout is at that tag with no local changes, then
   pulls the images (missing one: it stops, nothing changed), takes the
   `pre-deploy` dump (failed: it stops, nothing changed), migrates as the
   owner, starts the stack and waits up to 5 minutes for every health check,
   and only then records `OTA_VERSION=<tag>` in `deploy/.env`. Expect about a
   minute of downtime.
3. `deploy/smoke.sh`, then sign in on both sites and open the desk dashboard.

### Roll back

- **The code is at fault:**
  `git checkout <previous tag> && deploy/deploy.sh --rollback <previous tag>`
  (no dump, no migration). Migrations are forward-only and mostly add columns
  and tables, so the previous image normally runs on the newer schema. A
  release that drops one (the first release drops `supplier_profiles.credential_document_url`)
  breaks any older image that still reads it. Check the release's migrations
  before relying on a rollback.
- **A migration broke data:** restore the release's `pre-deploy` dump
  ("Restore over the live database") with `OTA_VERSION` set back to the
  previous tag first (in `deploy/.env`, the checkout at that tag). Everything
  written since that dump is lost.

### Backups and restore (B11)

What runs: `$C run --rm backup backup` dumps the database (`pg_dump -Fc`) and
copies the generated documents from the API's bucket (`DOCUMENTS_REMOTE`, its
`documents/` prefix, B12) into a tar, encrypts both with `age` for `AGE_RECIPIENTS`,
uploads them with `rclone` to `BACKUP_REMOTE/daily/` (the month's first also to
`monthly/`), deletes dailies and pre-deploy dumps older than 30 days and
monthlies older than 186 days (pending counsel, D11), and emails "Backup OK" or
"Backup FAILED" to `BACKUP_MAIL_TO`. Settings: `deploy/backup.env` from
`deploy/backup.env.example`; the backup refuses to run without
`DOCUMENTS_REMOTE`. Not covered: the rest of the bucket, the uploads (turn on
the provider's versioning), and Plausible's database.

- **Keys:** make the pair on a trusted machine
  (`$C run --rm --entrypoint age-keygen backup`). The public key
  (`age1…`) goes in `AGE_RECIPIENTS`; the private key goes to the password
  manager with an offline copy, never onto the server or next to the backups.
  Keep it apart from `PASSPORT_ENCRYPTION_KEY`'s copy too.
- **Schedule** (root's crontab on the server; the host clock is UTC):
  `30 3 * * * cd /srv/ota && docker compose -f deploy/compose.prod.yml run --rm backup backup >>/var/log/ota-backup.log 2>&1`
- **List:** `$C run --rm backup list`.
- **Monthly drill** (the live site keeps running): copy the private key to the
  server for the drill only, then
  ```sh
  $C up -d restore_drill_db
  $C run --rm -v /root/age-key.txt:/run/age/identity:ro backup restore drill   # newest, or name a <stamp>
  $C rm -sf restore_drill_db && shred -u /root/age-key.txt
  ```
  It decrypts both files, restores into the throwaway database, and checks
  that migrations and users came back and that an active Super Admin exists;
  it prints the restored and live row counts side by side.
- **Restore over the live database** (disaster, or a broken migration):
  ```sh
  $C stop api storefront desk
  $C run --rm -e CONFIRM_RESTORE=ota -v /root/age-key.txt:/run/age/identity:ro backup restore live <stamp>
  $C run --rm api node dist/cli/retention-scan.js
  $C up -d && shred -u /root/age-key.txt
  ```
  The restore drops and re-creates the database from the dump, re-creates the
  API's role grants (B4), and copies the documents back into the bucket's
  `documents/` prefix (files there that are not in the backup are kept). The
  retention pass anonymizes again the travelers anonymized since the dump; it
  also sends any notices that are due, as the 05:00 job would. A traveler who
  confirmed a keep-alive link after the dump has lost that confirmation: check
  the API log for `retention/keep-alive` since the dump's time before the pass.

### Rotate a secret

Edit the value in `deploy/.env` or `deploy/api.env` (mode 600), then:

| Secret | Then | Effect |
|---|---|---|
| `AUTH_SECRET` (`api.env`) | `$C up -d api` | Every session ends; keep-alive links and telemetry visitor hashes change |
| `SMTP_*`, `S3_*` (`api.env`) | `$C up -d api` (and `backup.env`'s copy) | None |
| `POSTGRES_APP_PASSWORD` | `$C up -d postgres`, `$C exec postgres /docker-entrypoint-initdb.d/10-runtime-role.sh`, `$C up -d api` | The API reconnects |
| `POSTGRES_PASSWORD` (the owner) | Before editing `.env`: `$C exec postgres psql -U ota -d ota -c '\password ota'` and type the new value | The next `migrate` and `backup` runs use it |
| `REDIS_PASSWORD` | `$C up -d redis api` | Queued jobs are kept |
| `TRIAL_PASSWORD_HASH` | `$C run --rm caddy caddy hash-password`, then `$C up -d caddy` | Single-quote the hash |
| The backup key | New pair; put the new public key in `AGE_RECIPIENTS` | Keep the old private key until its last backup expires (186 days) |
| `PASSPORT_ENCRYPTION_KEY` | **Do not rotate** | No re-encrypt pass exists ("Secrets") |

### Add or remove a staff member

From the desk, Settings › Users & roles ("Staff access"): invite by email (a
Super Admin invite waits for a second Super Admin); deactivate someone who
leaves, which ends their sessions at once. Nothing on the server changes.

### Certificates

Caddy obtains and renews them by itself; there is nothing to renew. It needs
ports 80 and 443 open and the DNS pointing at the server. Expiry notices go to
`ACME_EMAIL`. Never delete the `caddy_data` volume: it holds the certificates,
and re-issuing many at once hits Let's Encrypt's rate limits.

## Verify a deploy

```sh
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm e2e            # needs Docker + the dev stack; cached chromium-1243
curl -fsS http://<host>:3001/health/ready
```

`pnpm e2e` starts `pnpm dev` itself and can leave ports 3000–3002 listening;
kill them before a rebuild, and delete `apps/storefront/.next` and
`apps/backoffice/.next` if a production build ran first.
