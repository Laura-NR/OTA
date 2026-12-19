# OTA project status report — 2026-12-19

- **Reader:** the owner.
- **Written:** 2026-12-18 evening, filed 2026-12-19. Section 5 lists what was checked and when.
  This is a snapshot: for the live checklist, read `production-readiness.md`.
- **Sources:** the specification (`OTA - Specifications Document.pdf`), the ADRs,
  `production-readiness.md`, `deployment-plan.md`, `development-plan.md`,
  `design-v1.1-plan.md`, `handoff/vereda.md`, `decision-log.md`, `known-limitations.md`,
  `tenant/README.md`, and the code and git history.

**What the project is:** a white-label booking platform for community-based tourism in Cuba,
run first for Vereda Expeditions. It has three parts that share one core: a public website for
travelers (es/en/fr), a back-office (the "desk") for the Havana operations team, and an Android
app for field workers.

**Short verdict:** the software is close to complete and well tested. It does more than the spec
in several areas. What stands between the project and its first real booking is now almost
entirely the owner's work and outside parties: the legal entity, counsel, real content,
accounts, a server and a phone test. The project is on the right track for quality. The risk
now is direction: engineering is running ahead of the business, and some of it is no longer on
the critical path.

---

## 1. What has been completed

**Scale:** about 3 months of work (19 Sep to 18 Dec 2026). That is 1,058 commits and about 172k
lines of TypeScript, across 4 apps and 15 shared packages. The database has 68 tables and 34
migrations, and the API has about 285 routes.

**Tests:** 1,862 unit tests, 106 live database/Redis tests (25 files) and about 245 browser
(e2e) tests (69 spec files).

**Coverage against the specification:**

| Spec area | Status |
|---|---|
| §2 Roles and access control (5 roles) | **Done, and more:** staff passkeys, recovery codes, IP allowlist, idle lock, new-device emails, permission overrides, two-person approvals |
| §3.2 Content hub, event banner, interactive Cuba map | **Done** (the map filters the catalog by province) |
| §3.3 Curated packages and custom builder | **Done.** Packages have tiers, departures, extras and translations. The custom builder became a "request a proposal" flow that the desk prices. |
| §3.4 Supplier recruitment portal | **Done** (`/join-our-network`, then desk approval) |
| §3.5 Traveler login, dashboard, documents, messaging, GDPR retention | **Done.** 6-month notice, keep-alive link, anonymization, and PII cleanup Tiers 1–3 |
| §4.1–4.3 Dispatch, state machine, amber/red escalation, click-to-call, re-dispatch | **Done.** Recording a worker's answer given by phone was added in December as a fallback to the app |
| §4.4 Vouchers, work orders, invoices (PDF) | **Done**, with the MINTUR licence included |
| §4.5 Supplier compliance and document expiry | **Done** |
| §4.6–4.7 Catalog management, pricing, Excel/CSV import | **Done** |
| §4.8 AI assistant | **Built on a mock.** Production keeps it switched off until a real provider is chosen |
| §4.9 Business intelligence, MINTUR report, fiscal export, quality, weekly digests | **Mostly done.** The fiscal export is a plain ledger, not the ONAT format. The reinvestment ledger (Resolución 193/2026) and NPS are not built. |
| §5.2 Worker mobile app | **Built, but only ever run in a browser**, never on a real phone |
| §5.4 Admin mobile app (Ops Lite) | **Done** as phone-sized pages in the back-office (ADR 0007) |
| §5.3 Traveler mobile app | **Not built.** ADR 0007 says the mobile website plays this role for now |
| §7.1 Payments | **Wire transfer works**, including deposits, balances and refunds. The card rail (TropiPay) waits on the agency's legal documents |
| §8 Compliance (passports encrypted with AES-256, OFAC affidavits, duty of care) | **Done** |
| §10 White-label (design tokens, `tenant/`, feature flags, fork tooling) | **Done** |

**Added beyond the spec:**
- events and a ticket concierge
- travel advisories
- disruption handling
- display currencies
- business terms editable on the desk
- worker earnings and payouts
- accessibility audits
- privacy-respecting analytics (Plausible)

**Deployment:**
- The production stack is built: Docker images, Caddy, encrypted backups and a release
  workflow.
- It has been rehearsed and load-tested on the dev machine.
- Release `v0.1.0` is published: all four images are on GitHub's container registry.
- Nothing is deployed yet, because there is no server.

## 2. What is still left to do

### Software work (small)

- **Worker app on a real Android phone:** build the APK, then a field test with 2–3 suppliers.
  This needs a machine with the Android SDK.
- **Real AI provider:** waits on counsel's answer and the owner's choice.
- **TropiPay card payments:** wait on the agency's legal documents.
- **SMS and push notifications:** need a provider.
- **Load test (D24):** must run on the real server.
- **Reaches production only through the owner's PR review:** 180 commits on `vereda` are not
  in `main`.
- **Gaps found in this review that the status docs do not mention:**
  - **6-digit email sign-in code (Q5):** approved on 13 Oct, but travelers still sign in with
    a magic link. This matters for spam filters and `nauta.cu` addresses.
  - **Core Web Vitals:** the spec sets speed targets (LCP < 1.8 s). No evidence was found that
    they were ever measured.
  - **Spec §4.9 items not built:** the reinvestment ledger, the ONAT-formatted export and NPS.
  - **Test dates about to break:** the sample data's departure on 13 Feb 2027 will break two
    browser tests (`storefront-packages.spec.ts`, `travel-party.spec.ts`) once that date
    passes or its booking lead time closes. The same problem already broke two other tests on
    14 Dec.

### Blocked on the owner or outside parties (most of the remaining work)

- The agency's legal entity, then all accounts in its name.
- Counsel-approved texts: terms, privacy notice, cookie wording, OFAC statement, sanctions
  position, how long fiscal documents must be kept, and the deletion periods for supplier data.
- Real business values. Today all of these are placeholders: child pricing, the €25 tourist
  card, the €100 service fee, deposit and cancellation rules, worker pay rules, and the
  currency spread.
- Real content: the catalog, suppliers, packages and departures. Spanish and French text exists
  only for the Join page. Only the Viñales destination page is complete. The MINTUR licence,
  bank details and emergency numbers are placeholders.
- Hosting, storage, transactional email, an uptime checker and a password manager.

## 3. Actions for the owner, in order

**This week (no money needed):**
1. ~~**Push `vereda`.**~~ *Done 2026-12-19 (13:06).* Next, open the pull request from `vereda`
   to `main`, review it, and merge with "Create a merge commit".
2. **Back up the passport key and the login secret** (`PASSPORT_ENCRYPTION_KEY`,
   `AUTH_SECRET`) into a password manager plus an offline copy (step 4 in
   `production-readiness.md`). Skip this if already done; the doc doesn't mark it.
3. **Secure the domain** (step 5): two-factor sign-in, transfer lock, and check the
   registrar's terms on Cuba.
4. **Add the 19 proposed AGENTS.md lines.** They are waiting in the "Next" section of
   `handoff/vereda.md`, and agents may not edit that file.

**Next few weeks (in parallel):**

5. **Send counsel one package** (step 2): the sanctions question first, because it decides which
   providers can be used, including the AI one. Add every question listed in §4 of
   `production-readiness.md`.
6. **Go through the business terms** with `tenant/README.md` "Placeholders to replace before
   launch" (step 3).
7. **Set up the Android build machine** (Android SDK + JDK), then find 2–3 suppliers for the
   field test (step 10).
8. **Pick an SMS provider.** Shortlist: LINK Mobility, Messente or Bird. Registering a Cubacel
   sender needs the legal entity.
9. **Find a second trusted person** who can reach the keys and accounts. The deployment plan
   rates "one person holds every key" as a high risk today.

**When the legal entity exists:** accounts, trial server, the load test, 4–6 weeks of real data
and rehearsal, then the go/no-go checklist in §8 of `deployment-plan.md`.

## 4. Is the project on the right track?

**What is going well:**
- The build follows the spec closely, and the hard parts are solved and tested: dispatch
  timeouts, concurrency, sanctions-safe payments and GDPR retention.
- Decisions are recorded (ADRs, decision log). Database changes and new dependencies were
  approved before being built. Security patches are kept current.
- The fallback for supplier confirmations (answers recorded by phone) means the agency can
  launch without the worker app.

**Concerns:**
1. **Engineering has outrun the business.** Since late November, most sessions have prepared for
   scale and edge cases that don't exist yet: several API copies (`API_REPLICAS`), two services
   accepted at the same moment, polish on the Booking form's error messages. Every new feature
   is built on placeholder terms that counsel or finance may change, and it adds upkeep. The
   recommendation is to freeze features and switch to launch-readiness work until the outside
   answers arrive.
2. **The most important unknown is untested.** The worker app has never run on a phone in Cuban
   network conditions. The field test matters more than any desk feature.
3. **Too much paperwork.** There are 60+ docs. The branch handoff is 967 lines, while the
   project's own rule says about one screen. The status paragraph in `production-readiness.md`
   is a single wall of text. Its "Not built" line still lists the admin mobile app, which Ops
   Lite already covers. The header of `AGENTS.md` still says `<PROJECT NAME>` and its status
   notes date from September. One session spent condensing would make these docs easier to act
   on.
4. **The test suite is getting heavy.** The full browser test run takes about 2 hours and fails
   late in the run, because the dev web servers run out of memory (one reached about 10 GB).
   CI on GitHub runs lint, typecheck, unit tests and build, but no browser tests, so those run
   only locally.

**Recommended next agent tasks** that don't need the owner:
- condense the handoff and the production-readiness doc;
- fix the 2027-02-13 test dates;
- build the 6-digit email code if it is still wanted;
- measure Core Web Vitals on the production build.

## 5. What this review checked itself

- **Git (2026-12-18):** 58 commits not pushed, 180 not in `main`. The push was then done by the
  owner on 2026-12-19.
- **Counts:** code and test counts as given above.
- **Typecheck and unit tests:** 34/34 and 31/31 tasks green, from the build cache on this exact
  code.
- **`pnpm audit --prod`:** the same 7 deferred advisories.
- **Dev stack:** running (ports 3000–3002).
- **Not run:** lint, the build and the browser tests.
- Everything else comes from the documents listed under Sources.
