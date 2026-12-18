# Production readiness

- **Updated:** 2026-12-18
- **Reader:** the owner. This is the list of what stands between the platform and real bookings,
  what is still open from earlier sessions, and what only the owner can do, with steps.
- **How to use it:** tick items as they close. The deployment detail is in
  `docs/deployment-plan.md`; what was assumed or never run is in `docs/known-limitations.md`;
  the decisions already taken are in `docs/decision-log.md` and the ADRs. This file only
  points at them.

## 1. Where things stand

- **Built and tested:** the storefront (es/en/fr), the desk (back-office) and the API. That
  covers packages, bookings, wire-transfer payments, documents, email, compliance, retention,
  staff security, analytics and events (with room holds and photos), plus Ops Lite on the
  phone. Since 2026-11-20 also the supplier side of retention (PII Tier 3): off-boarding a
  supplier, their erasure 30 days later, and the deletion of old applications and imports.
  Since 2026-11-21 the business terms (child bands and fees, deposit and cancellation
  policies, proposal terms, builder rates, concierge, worker pay office, card surcharge,
  emergency contacts) can be changed on the desk by two Super Admins, Settings › Business
  terms, instead of a deploy; each section is a form checked as you type (2026-11-21).
  Since 2026-11-28 the MINTUR report's bed-nights count every traveler in a booking (nights ×
  party size), not one per booking. Since 2026-11-29 (your choices S1a–S4a,
  `docs/regulatory-scope-plan.md`) it counts only confirmed trips, by the period they arrive
  in and the nights spent in it, with travelers and nationalities per person. Since
  2026-12-02 production counts the rate limits in Redis, shared by every API copy. Since
  2026-12-06 the API's readiness check answers "not ready" within about a second when Redis
  stops answering, instead of hanging. Since 2026-12-11 long message threads (the traveler's
  trip page, the desk's booking and supplier messages, the Ops Lite inbox) scroll by keyboard;
  not yet tried in Safari or with a screen reader. The same day, an offer's timeout that falls
  due while the API restarts is no longer lost (before, the booking was never flagged), and a
  supplier's answer sent at the moment the timer fires is either recorded or refused, never
  half of each. Since 2026-12-12, when the last two services of a booking are accepted at
  the same moment, the booking moves on to assembly once, and a change the desk makes to it at
  that moment is no longer undone. Since 2026-12-13 the desk can record a worker's yes or no
  taken on the phone ("Record answer…" beside each Call link; your choices P1a–P5a,
  `docs/phone-answers-plan.md`), so a booking can reach assembly without the worker app.
  Since 2026-12-14 it can also record a yes the worker gives after the offer's timer ran out
  ("Record late yes…" on the red row; your choices L1a–L5a, `docs/late-phone-yes-plan.md`),
  if the service has not started and the worker can still take it. Their record keeps the
  missed timer. A re-dispatch sent from a page that went stale no longer takes a service away
  from a worker who accepted it: it is refused and the page says so. Since 2026-12-15 a
  second API copy is one setting (`API_REPLICAS`): Caddy keeps each desk's live updates on
  the copy that opened them (your choices R1a–R3a, `docs/socket-polling-plan.md`). The same
day (your choices D1a–D6a, `docs/pii-tier2-plan.md`), the daily retention scan deletes the
vouchers and work orders of anonymized travelers and erased suppliers; invoices and proofs of
transfer stay until you set the fiscal age counsel names (Settings › Thresholds, "Fiscal
documents kept", two Super Admins), and nothing fiscal is deleted while it is not set.
Also that day, when a booking request is refused because the price moved, the departure closed
or filled, or a stay, an extra or the legal words changed meanwhile, the traveler reads why in
their own language (es/en/fr), with the new total when the price moved. Since 2026-12-18 a
"Load the changes" button under that message brings the form up to date without losing what
the traveler typed, and takes them to the step to fix (your pick).
- **Built, tested only in a browser:** the worker app (Android, Expo): sign-in, offers, jobs and
  their steps, the SOS, earnings and payouts, documents, vehicle changes, messages and
  updates. It has never run on a phone (§5, step 10).
- **Built, rehearsed locally:** the deployment stack (A2: images, Compose, Caddy, backups, the
  Release workflow). The first Release run (`v0.1.0`) built all four images on its second
  attempt (2026-11-21, §5, step 9): `ghcr.io/laura-nr/ota/{api,storefront,desk,backup}:v0.1.0`
  are published. Nothing is deployed until a server exists. On 2026-11-22 the stack was load-
  and memory-tested locally (§4, "Measured"), with two fixes you approved.
- **Not built:** the traveler and admin mobile apps, real legal texts and real data.
- **Git:** the second pull request was merged on 2026-11-20 and `v0.1.0` tagged. `vereda` has
  new commits since, pushed up to the rate-limit store's docs (2026-12-02); the later ones are
  committed but not pushed, because the agent's shell has no GitHub credentials. None are
  merged into `main`.

## 2. What the owner decided on 2026-11-08

- **Security patches come first.** They are the next session's first task.
- **Deployment plan:** D1–D24 approved as recommended. Every §6 item marked (approval) is
  approved too: B1 base images, B2 Caddy, B6 sign-in per site, B9 Super Admin bootstrap, B11
  `age`/`rclone` on the server. The plan's status is now Approved.
- **Domain:** `veredaexpeditions.com` is bought, registered **in the owner's name** (plan D2(b),
  the stopgap). It moves to the agency once the legal entity exists.
- **Mailbox:** one mailbox, `info@veredaexpeditions.com`, bought with the domain. More
  addresses get added as needed.
- **Supplier confirmations:** wait for the worker app (ADR 0007). The desk "confirmed by phone"
  action is not built (§3, A3). *Built 2026-12-13, your pick: see §3, A3.*
- **Counsel and the team:** the owner talks to them and says when the legal entity and its
  documents are ready. Until then, nothing is bought or deployed beyond the domain and mailbox.
- **AI provider:** still open. The suggestions are in §6.

## 3. Production blockers

### A. Agent work, no spend (in order)

- [x] **A1. Security patch upgrades.** *Done 2026-11-08.* `pnpm audit --prod` went from 33
      issues (2 critical, 11 high) to 2: Next.js 15.5.29, Better Auth 1.7.18, Zod 4.6.7, Nest
      12.4.0 and the patched transitives, all inside the existing ranges (Next's own pin on
      postcss is overridden to 8.5.32, the same major).
      - **Decided 2026-11-08:** the 2 left are fixed only in new major versions, both deep
        inside other packages: `deepmerge-ts` 7 → 8 (high, used only by Prisma's command-line
        config loader) and `uuid` 8 → 11 (moderate, used by the spreadsheet library, which
        calls only the unaffected `v4()`). Neither is reachable from a web request. You chose
        to leave both until Prisma and exceljs update them; the audit is re-run each session.
      - **Decided 2026-11-09:** the worker app's Expo tooling brought two more moderate ones,
        `glob` 13 → 14 and `minimatch` 10 → 11, used only by Expo's build-time command line on
        our own files, never in the app or a server. You chose to leave them too until Expo
        updates them.
      - **Decided 2026-11-18:** a fifth, `picomatch` (high, GHSA-fc5q-39xc-vjpf, ReDoS), has
        no patched version yet. It comes only through build and test tooling (Expo's Metro
        bundler, vitest/vite under Better Auth), never a server. You chose to leave it like the
        other four and re-check when a patch ships. *2026-11-30: `pnpm audit --prod` no longer
        lists it; the other four remain.* *2026-12-02: six new ones (two on the API's Socket.IO
        path, engine.io and ws; four in build tooling) were patched inside their ranges, your
        choice; the four deferred remain.* *2026-12-06: a new moderate `glob` advisory
        (GHSA-c6wh-w8c3-cv3g), fixed only in glob 14, reaches Expo's build tooling and the
        spreadsheet library's zip helpers, which never call the affected code. You chose to
        leave it like the others.* *2026-12-09: a new high `unzipper` advisory
        (GHSA-2756-j7rr-9464, Zip Slip in its `Extract`), fixed only in 0.12.4, outside the
        spreadsheet library's range. The library calls only unzipper's `Parse`, and our code
        calls neither (imports read with JSZip, reports only write). You chose to leave it
        like the others.* *2026-12-18: two new ones, vite (critical, only a network-exposed
        dev server; vite runs here only inside the unit tests) and semver (moderate), were
        patched inside their majors, your choice; the 7 deferred remain.*
- [ ] **A2. Deployment build B1–B13** (`docs/deployment-plan.md` §6), all approved, rehearsed
      as a production-like stack on the dev machine before any server exists. *2026-11-08:
      B1–B11 and B13 are built and rehearsed on `*.localhost` (B3's workflow first runs on
      your first `v*` tag, after you set the repository variable `DESK_DOMAIN`); B12 is
      optional.* *2026-11-30: B12 built (your pick, `docs/document-storage-plan.md`): vouchers,
      invoices and work orders live in the same bucket as the uploads, under `documents/`, and
      the nightly backup copies them from there. `deploy/backup.env` gains `DOCUMENTS_REMOTE`
      and a second copy of the bucket's keys (`RCLONE_CONFIG_PLATFORM_*`).*
- [ ] **A3. Supplier confirmations.** Only a worker can accept an offer, and there is no worker
      screen yet, so no service item can reach ACCEPTED and work orders cannot name a confirmed
      supplier. The owner chose the worker app (Phase 7, Expo Android). Expo is a new
      dependency, so it needs the owner's yes before the build starts, then a field test with
      two or three suppliers. Fallback if the app is not in field test when the server is
      rented: the small desk "confirmed by phone" action (no dependency).
      *Started 2026-11-09:* you approved Expo; the first slice is built (`docs/worker-app-plan.md`):
      a worker signs in with a code (by SMS once a provider exists, or read out by the desk from
      the supplier page), sees offers and jobs, and accepts or declines, also with no signal.
      Still to come: the APK on a machine with the Android SDK and the field test with two or
      three suppliers.
      *2026-11-15:* distribution is built (`docs/worker-app-distribution-plan.md`): the download
      page on `app.<domain>`, the in-app update prompt and signed JS updates. Before the first
      release, on the APK machine and the server: runbook "Releasing the worker app" (the
      update signing key and its two backups, the QR, the DNS record, `WORKER_APP_PUBLIC_URL`).
      *2026-12-13:* the fallback is built, your pick (`docs/phone-answers-plan.md`): the desk
      records the yes or no a worker gives on the phone to an open offer, from the booking, the
      Dashboard or Ops Lite, with the operator's name. Services can now reach ACCEPTED without
      the app; the APK and the field test are still to come.
      *2026-12-14:* a yes given after the timer ran out can be recorded too, your pick
      (`docs/late-phone-yes-plan.md`).
- [x] **A4. Mock AI.** *Done 2026-11-09:* the desk's AI ("Draft with AI" in Messages, the AI
      summary on Reports, translation) now has its own switch, "AI assistant" (Settings ›
      Thresholds › Features, two Super Admins like the other flags). Production also holds it off
      by itself while the assistant runs on the mock model, so its canned text cannot reach a
      launch even if nobody switches it off. Wiring the provider you pick (§6) lifts that hold;
      the switch stays yours.
- [x] **A5. Small hardening.** *Done 2026-11-08:*
      - public `GET /catalog` no longer returns supplier ids;
      - the Socket.IO gateways accept only `TRUSTED_ORIGINS` (B7);
      - `SITE_NOINDEX=1` makes the storefront's `robots.txt` turn crawlers away (B8; the proxy
        header comes with the deploy files).
- [ ] **A6. Domain values in config** once deploying:
      - `PASSKEY_RP_ID=veredaexpeditions.com` (plan D6(a); permanent);
      - `staff.allowedEmailDomains=["veredaexpeditions.com"]`;
      - `MAIL_FROM=no-reply@veredaexpeditions.com`;
      - `OPS_NOTIFY_EMAIL` set to the agency inbox;
      - the manifest's `supportEmail` set to `info@veredaexpeditions.com`.

### B. Owner only

- [ ] Agency legal entity, then accounts in its name (plan D2).
- [ ] Counsel-approved legal texts (§5, step 2).
- [ ] Real catalog, suppliers, packages, departures and tenant values (§5, steps 3 and 6).
- [ ] Hosting, storage and transactional-email accounts, and a password manager (§5, step 5).
- [ ] Review and merge the pull request (AGENTS.md Article 9 needs a named human reviewer).

## 4. Still open from earlier sessions

**Questions for counsel:**
- sanctions and providers (plan §13; ask this one first, because it can change which providers
  are possible, the AI provider included);
- terms (M4/M5), the privacy notice and its processors list;
- the OFAC statement, the consent words and the cookie words (`cookies-analytics@2026-10-28`);
- the events copy and the US note on concerts;
- the M10 supplementary-invoice question;
- the legal basis for desk and server telemetry;
- Plausible data retention;
- fiscal retention of invoices and proofs of transfer: how many years, and from when they
  count (built as "not set", `docs/pii-tier2-plan.md` §5); whether an invoice may be reissued;
- the PII Tier 3 ages (`docs/schema-pii-tier3.md` T6a): supplier applications deleted 90 days
  after review (12 months if never reviewed), import batches after 30 days, a supplier erased
  30 days after off-boarding;
- the documents each supplier category must hold before approval (`REQUIRED_CREDENTIALS`,
  W-Credentials 2026-11-14: a driver's transport licence, technical inspection, liability
  insurance and identity card; a guide's or host's licence and identity card; a translator's
  identity card), and whether a photo of the identity card may be kept (today: none is).

**Business and finance values (all placeholders today):**
- child bands, the €25 tourist card and the €100 service fee;
- the M4 deposit and cancellation scale: is the share kept taken from what was paid or from
  the total?
- the 48 h payment window, refund limits, card surcharge, deposit refundability and proof
  retention;
- M5 planning fee, validity and response hours;
- custom-builder rates and the M10 concierge fee;
- the worker pay rule (5 business days after a job ends, Settings › Suppliers) and the office's
  pay sessions and place (`workerPayouts` in the manifest: Saturdays 10:00–13:00, oficina
  Vedado);
- the currency spread (0.6 %), the lock point, whether to show USD, and when to switch
  `FX_RATE_PROVIDER` to `ecb`;
- the crisis playbooks, the OFAC categories, and the backup-power wording (the sample banner
  says every stay has backup power).

**Owner technical choices:**
- raster app icons from Vereda;
- an SMS provider.

The domain answers the staff email domain and `PASSKEY_RP_ID` (A6).

**Follow-ups waiting on the owner's call (2026-11-20):**
- worker app: the silent SMS module (after the APK machine), one shared id for an SOS logged
  from an SMS and the app's own copy;
- worker ↔ desk messages: translation (needs the AI provider), quick replies (need content),
  a push or SMS to the worker when the desk replies (needs a push service or the SMS provider);
- Ops Lite: a push to a closed page (a service worker and a push service), quick replies;

**Deferred build items:**
- a real screen-reader pass.

**Bigger deferred items:**
- the TropiPay card rail (needs the agency's legal documents);
- SMS and push;
- the traveler and admin mobile apps;
- the load test (plan D24);
- more than one API instance (the shared rate-limit store is built, 2026-12-02,
  `docs/rate-limit-store-plan.md`; live desk updates reach every copy since 2026-12-09,
  `docs/socket-fanout-plan.md`, with no new dependency). The scheduled jobs and the dispatch
  timeouts are safe with several copies since 2026-12-11, and since 2026-12-15 Caddy keeps
  each desk's live socket on one copy (your choices R1a–R3a, `docs/socket-polling-plan.md`).
  A second copy is now one setting, `API_REPLICAS=2` in `deploy/.env`, to raise after the
  D24 load test if the server has the memory. The `ota_lb` cookie this adds on the desk's
  site (staff only, no personal data) goes in the cookie list for counsel.

**Measured 2026-11-22 (`docs/production-memory-check.md`):** production `next start` does not
grow like the dev server (the storefront crept 15 MiB in a 10-minute soak). One storefront
process clears about 16 pages a second; above that it used to run out of memory and restart,
and now Caddy refuses the excess with a 503 instead (L2a, your choice), with a "too many
visitors, try again" page in es/en/fr since your pick of 2026-11-22. When the storefront
is briefly unreachable (a deploy, a crash), visitors now get a "back in a moment" page in
es/en/fr instead of a blank one (your next pick, same day; since 2026-11-23 the desk and the
worker app's download page show it too while they restart). The storefront's calls
to the API were all counted as one visitor, which signed travelers out at about 2 pages a
second; they now carry each visitor's address (L1a). PDFs and the API are well within their
limits. Still to do: the D24 run on the trial server (read that doc's §5 first), and a
second storefront process if real traffic needs it (L2b). The larger fix, public pages served
from a cache instead of rendered per visitor, is planned in `docs/cacheable-pages-plan.md`
(approved 2026-11-27), is built: the shared layout no longer reads anything of the visitor's,
and the 18 public pages are kept 60 s (a change on the desk can take up to a minute to show on
them). Measured on 2026-11-28 (that doc's §7): 30 pages a second for 3 minutes with nothing
failed or refused (it was 73 % failed), and one storefront process now clears about 60 pages
a second instead of 16; the build now fails if a public page stops being cached.

## 5. Owner actions, step by step

**Step 1: deployment plan. Done 2026-11-08.**

**Step 2: one package for counsel**
1. Put together:
   - plan §13 (sanctions first);
   - the `legal` and `content` texts in `tenant/messages/en.json`;
   - the privacy draft, the cookie words and the events copy;
   - the AI provider question (§6).
2. Ask for approved wording with version ids. A wording change creates a new consent version,
   so travelers are asked again.
3. Hand the approved texts to the agent, who puts them in and marks them `published`.

**Step 3: business terms**
1. Go through "Placeholders to replace before launch" in `tenant/README.md` (§4 above is the
   short version).
2. For each value: keep it, give a new one, or remove it. Most can later be changed by two
   Super Admins on the desk: Settings › Approvals & thresholds, and Settings › Business terms
   for pricing, policies and the other business terms.

**Step 4: back up the passport key (now)**
1. Open `apps/api/.env` yourself. The agent never reads it.
2. Copy `PASSPORT_ENCRYPTION_KEY` and `AUTH_SECRET` into a password manager, plus an offline
   copy.
3. Production gets its own, different keys, stored the same way. Losing the passport key makes
   stored passport numbers unreadable for good.

**Step 5: the domain you already own (now)**
1. At the registrar:
   - turn on two-factor sign-in and the registrar (transfer) lock;
   - check its terms don't exclude Cuba-related business (plan D2).
2. Write down the registrar's name and its "change of registrant" procedure, so the domain can
   move to the agency once it exists. For `.com` this is usually free, but it can set a 60-day
   transfer lock; plan it, don't rush it.
3. Leave DNS alone for now. The records (`A` for apex, `desk`, `analytics`; SPF, DKIM, DMARC;
   `CAA`) are set during the first deploy (plan Phase D, step 18).
4. **One SPF record only.** The mailbox provider and the transactional email provider (plan
   D13) both send for the domain, so one SPF record must include both. A second SPF record
   breaks delivery.

**Step 6: mail**
1. The `info@` mailbox is for *receiving* mail (plan D13, "Receiving mail"). Magic links and
   booking emails still need a transactional provider (plan D13(a), e.g. Brevo, Mailjet or
   Scaleway TEM), sending as `no-reply@veredaexpeditions.com`.
2. Once `staff.allowedEmailDomains` is set (A6), every staff member signs in to the desk with
   an `@veredaexpeditions.com` address. Each staff member needs a mailbox or an alias that
   reaches them. Plan the "few extras" with that in mind.

**Step 7: accounts (when the legal entity exists; plan Phase C)**
1. Password manager with two-factor and a second trusted person for recovery.
2. An EU VPS provider:
   - check its terms don't exclude Cuba;
   - run the hourly access test from Cuba (ETECSA mobile data) before committing.
3. Two S3 storage accounts: uploads near the server, backups at a different provider or
   region.
4. The transactional email provider; verify the domain (SPF, DKIM, DMARC). Test delivery to
   Gmail, Outlook and a `nauta.cu` address.
5. Sign each provider's DPA, and keep the list for the privacy notice.
6. Move the domain's registrant to the agency (step 5.2).

**Step 8: real content and data** (4–6 weeks on the trial server; plan Phase F)
1. Manifest values: MINTUR licence, emergency numbers, bank details.
2. The real catalog (CSV/XLSX import exists), suppliers, packages and departures.
3. ES and FR content (only Join exists in Spanish) and destination pages (only Viñales is
   complete).
4. A full booking with a real small wire transfer; check the PDFs; use the desk from Cuba.

**Step 9: merge the pull request and tag the first release**
1. *Done 2026-11-20:* `vereda` pushed and the second pull request opened.
2. Wait until its CI is green. If a check fails, give the agent the failing step's log.
3. Review it yourself; Article 9 needs a named human.
4. *Done 2026-11-20:* the handoff graduated: its lasting facts went into AGENTS.md §C (your
   edit), its traps, open assumptions and decisions into `docs/dev-traps.md`,
   `docs/known-limitations.md` and `docs/decision-log.md`, and `docs/handoff/vereda.md` was
   deleted on the branch.
5. Merge with **"Create a merge commit"**: `main` then equals `vereda` and keeps its history.
   Squash would fold the commits into one; "rebase and merge" rewrites them.
6. Set the repository variable `DESK_DOMAIN` to `desk.veredaexpeditions.com` (Settings ›
   Secrets and variables › Actions › Variables).
7. When CI on `main` is green, tag the merge: `git checkout main && git pull origin main &&
   git tag -a v0.1.0 -m "First release" && git push origin v0.1.0`. Watch the Release workflow
   (its first run) under Actions; never move or reuse a tag. Nothing goes live until
   `deploy/deploy.sh` runs on a server (runbook "Release images" and "Deploy a release").
   *2026-11-20:* `v0.1.0` was tagged; its run built and pushed the desk and backup images,
   but the storefront image failed at "Build and push" and the API image was cancelled with
   it. *2026-11-21:* its log shows the image built and every layer pushed, then the registry
   refused the tag (`error from registry: denied`); `ota/storefront` exists, public, with no
   tag. No code change: on that run, click **Re-run failed jobs** (storefront and api only;
   the tag does not move). If storefront is refused again: Packages › `ota/storefront` ›
   Package settings › Manage Actions access, give `Laura-NR/OTA` the Write role (as
   `ota/desk` has). The packages came out **public** (the repository is): the server needs no
   registry login, or make them private and keep the runbook's `read:packages` login.
   *Done 2026-11-21:* the re-run (attempt 2) succeeded; all four images carry `v0.1.0`.

**Step 10: the worker app on a phone (Phase 7 field test)**
1. A machine with the Android SDK and a JDK for the first APK, with our own signing key backed
   up twice, and the Android id.
2. Before the first release: runbook "Releasing the worker app" (the update signing key and its
   two backups, the QR, DNS for `app.<domain>`, `WORKER_APP_PUBLIC_URL`).
3. Two or three suppliers for the field test (ADR 0007). It covers the checklist in
   `docs/worker-app-plan.md` §8: the receipt's share sheet, background resend, the SOS SMS and
   position, distribution (install from the page, both update kinds, a JS update), messages
   written with no signal, and "Cambiar de vehículo".

**Step 11: analytics.** Plausible runs on the same server (plan D20). The runbook's "Going live"
steps run during the first deploy, not before.

**Step 12: accessibility sign-off.** Someone with NVDA (Windows) or VoiceOver (Mac) walks the
desk and the storefront, using `docs/a11y-desk-manual-pass.md` and
`docs/a11y-storefront-manual-pass.md`.

## 6. AI provider: suggestions (open)

The desk uses AI for three small jobs:
- drafting a reply to a traveler (es/en/fr);
- the operations summary;
- translating a message.

The volume is small: a few hundred calls a month costs cents to a few euros with any provider
below. What decides it is sanctions and data protection, not price.

| Option | For | Against |
|---|---|---|
| **Mistral (France)** | EU company with EU processing by default and a GDPR DPA; good Spanish and French; no US sanctions exposure | Drafting quality a step below the strongest models (judge it on real messages) |
| **Anthropic Claude** (Claude Haiku 5.5 for drafts and translation, Claude Sonnet 5.5 if quality matters more) | Strong multilingual writing; Haiku 5.5 is $0.10 / $0.50 per million tokens | A US company, so the Cuba question goes to counsel first; EU processing only through a cloud platform's EU region (Google Vertex AI), also US-owned |
| Self-hosted open model | No processor | GPU server cost and upkeep far beyond this volume; not recommended |

**Recommendation:** add "may we use a US-headquartered AI provider for Cuba-related travel
messages?" to the counsel package. If counsel says no or isn't sure, pick Mistral. If counsel
says yes, try both on 20 real (anonymised) desk messages and keep the one the desk prefers.
Either way:
- the provider is listed in the privacy notice;
- drafts carry only the reservation context, never passport data;
- wiring it is an approval gate: a vendor SDK is a new dependency, and plain HTTP behind the
  existing `LlmProvider` avoids one.

Until then, the mock stays in dev, and production holds the desk's AI off by itself (A4, built
2026-11-09).
*(Written by Claude, made by Anthropic; weigh the Claude row with that in mind.)*

## 7. Suggested order

1. *Done by 2026-11-20:* security patches (A1), the small hardening (A5), B6, the storefront
   404 page, the deployment build (A2, rehearsed locally) and the worker app's build (A3,
   short of a phone).
2. **Owner, next:** merge the pull request and push the first tag (§5, step 9); then the APK
   machine and the field test (§5, step 10).
3. **Owner, in parallel:** counsel, business terms, the key backup, the domain steps.
4. **When the legal entity exists:** accounts, the trial server, real data, the rehearsal.
5. **Launch:** `docs/deployment-plan.md` §8 go/no-go checklist, then wipe the trial bookings
   (the owner's go).
