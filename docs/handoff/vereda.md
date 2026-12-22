# Handoff — vereda — updated 2026-12-22 (past arrivals refused)

## Goal

`vereda` carries the work since the 2026-11-20 merge into `main`. Nothing is in progress: the
owner picks each item (readiness §4 and §5, the status report's §4). Today's pick: refuse a
custom request whose arrival is before today (found 2026-12-20). Built and verified.

## State

- **Built:** readiness §1 lists everything, by area. As-built detail lives in each feature's
  plan doc (`docs/*-plan.md`, `docs/schema-*.md`), the decision log and the code. The last
  long version of this file is `git show ee52922:docs/handoff/vereda.md`.
- **Past arrivals (2026-12-22):** `isPastArrival` (`packages/domain/src/proposals/
  request-dates.ts`) compares the arrival with Havana's calendar day; the request schema
  (`packages/schemas/src/proposal.ts`, shared by `POST /me/custom-requests` and
  `PUT /me/proposals/:id/request`) refuses an earlier one with 400 on `startDate`; the
  builder shows the error under "Arrival in Cuba" and holds Continue; `/custom`'s `todayIso`
  is Havana's day. Commits `fbb7aef`, `f5644ce`, `bb086ea`, the e2e specs `322fcf1`, then docs. No
  migration, no dependency, no route change.
- **Not covered:** accepting a proposal does not compare the arrival with today, and an
  event-derived request (`event-requests.service.ts`) is written without the schema (Next).
- **Git:** `origin/vereda` is `1f38b25` (pushed by the owner, 2026-12-19); the later commits
  are local. Over 180 commits since the merge, none in `main`.
- **Dev stack:** the owner's, restarted at the end of this session (detached `pnpm dev`,
  Task 0 settings), with Docker's four services up.

## Verified

2026-12-22 (Article 7: Gate 1 was the 2026-12-20 run, in which a past arrival went through):

- Unit, scoped: domain `request-dates.test.ts` 3/3, schemas `custom-request.test.ts` 6/6,
  i18n parity 4/4. With the refine reverted (`git checkout` of `proposal.ts`, rebuilt), the
  schema test and `feature-flags.e2e.test.ts`'s new test each failed 1; restored, both pass.
- `pnpm lint`, `pnpm format:check`: exit 0. `TURBO_FORCE=true pnpm typecheck` 34/34,
  `TURBO_FORCE=true pnpm test` 31/31 tasks, 1868 passed, 107 skipped (106 gated API live
  tests, one storage), 0 failed; `TURBO_FORCE=true pnpm build` 19/19.
- `pnpm e2e --project=default` on the builder and keep-building specs, fresh stack: 2 passed.
- Browser (scratch probe, fresh stack): `/en/custom` at 390, 1024, 1280 and es, fr at 390;
  the error is 14/20 px, `error-600`, `role="alert"`, input `aria-invalid`, no sideways
  scroll; the French line wraps at 390.
- `pnpm audit --prod`: 7 entries; two new ids (Decisions).
- Full `pnpm e2e` (seven projects, 1.9 h): 239 passed, 3 skipped, 3 failed, all in
  `[ds07-1024] responsive.spec.ts` (two timeouts, one `ERR_ABORTED`; the late-run stall). Rerun
  alone on a fresh stack: `pnpm e2e --project=ds07-1024 e2e/responsive.spec.ts`, 7 passed.
- From `apps/api`, `RUN_DB_INTEGRATION=1 REDIS_URL=redis://localhost:6379 pnpm exec vitest run
  test/*.integration.test.ts`: 25 files, 106/106.

## Assumptions & unknowns

- Open assumptions: `docs/known-limitations.md`. Questions for the owner and counsel:
  readiness §4.

## Traps

Read `docs/dev-traps.md` before e2e, the dev stack, a raw-SQL test fake or a migration; its
first block holds the traps of 2026-11-21 to 2026-12-18. The ones the next session meets first:

- **Another session may own the dev stack** (2026-12-13): two sessions in this checkout once
  stopped each other's servers. Before stopping a stack, check who started it (`ps -o
  etime,ppid` up the chain, `ListAgents`, `git log` for commits you did not make). Start the
  owner's with `setsid nohup pnpm dev > <log> 2>&1 < /dev/null & disown` and the Task 0
  variables, then check `/health/ready`, `/en` and `/login`.
- **`pgrep -f` matches its own shell** (2026-12-22): `kill $(pgrep -f 'turbo run dev')` also
  killed the Bash call running it (exit 144). Use `pgrep -f '[t]urbo run dev'` or take the PID
  from `ps`.
- **A full `pnpm e2e` (about 2 h) stalls late** when the dev servers run out of memory (the
  desk's `next-server` reached about 10 GB): rerun the failed specs alone on a fresh stack. A
  single-spec run's leftover storefront hung on the next page load (2026-12-22): kill
  3000–3003 by PID and start fresh before probing.
- **The seeded festival has fixed dates** (2027-01-18…, `packages/db/prisma/seed.ts`): public
  events end at `endsOn`, so `e2e/events.spec.ts`'s second test stops passing once it ends;
  its derived trip arrives 2027-01-16, and from 2027-01-17 (Havana) the builder's new check
  holds its Continue a few days sooner. Move the seed's festival (or the spec's own event) to
  relative dates before then.

## Next

0. The owner picks the next item. Open from today: should accepting a proposal also refuse an
   arrival already past (a proposal can be valid after the arrival day)? Otherwise: Core Web
   Vitals on a production build; the approved traveler email code (Q5, never built; against
   the freeze); the seeded festival's dates (Traps) before 2027-01-17. Once the outside
   answers come: the fiscal age (counsel; then the owner sets it on the desk, no code);
   MINTUR's definitions; telling the worker by SMS once a provider exists. D24 waits for the
   server; `API_REPLICAS=2` waits for D24.
1. Re-run `pnpm audit --prod` each session; 7 entries are deferred (Decisions, 2026-12-22).
2. The owner reviews and merges `vereda` into `main` (pull request, merge commit), after
   working through `docs/agents-md-proposals.md`. Push when the owner can (no GitHub
   credentials here).

## Decisions (append-only)

- Entries of 2026-11-20 to 2026-12-19 were moved verbatim to `docs/decision-log.md` on
  2026-12-20.
- 2026-12-20 — condensed by moving, not deleting: each section went to the doc that already
  holds its kind, so the handoff is a snapshot again. Two cuts: dev-traps already had the
  single-spec leftover servers, so that entry was dropped, and the four kill-by-pattern
  entries became one. The §C proposals got their own file over readiness §5, which they would
  have lengthened by about 140 lines.
- 2026-12-20 — the builder spec's fixed date was left as is: the predicted failure did not
  reproduce (a past arrival passes), so changing it would fix nothing (Article 7). The gap it
  exposed, a past arrival accepted by the builder and the API, goes to the owner rather than
  being fixed, since it changes what the API accepts during the freeze.
- 2026-12-22 — the owner deferred two new `pnpm audit --prod` ids, both only under the worker
  app's Expo build tooling: GHSA-qxr8-q827-836c (`glob` 13.0.7, moderate; GHSA-c6wh is no
  longer listed) and GHSA-rwwr-mcmf-whxp (`plist` 3.1.1, high, via `@expo/config-plugins >
  xcode > simple-plist`, the iOS tooling). Both fixes are new majors (glob 14, plist 5) under
  Expo's pins (`glob ^13`, `plist ^3.0.5`); take Expo's patch once it bumps them. The 7
  deferred ids now: deepmerge-ts ggr8, uuid w5hq, minimatch g3hv and c859, glob qxr8, plist
  rwwr, unzipper 2756.
- 2026-12-22 — the owner's pick: refuse a past arrival. "Today" is Havana's calendar day (the
  trip is in Cuba; the ops calendar already uses it), arriving today allowed. The rule is a
  refine on the shared request schema, after the date-of-birth precedent in `booking.ts`, so
  a new request and an edit both answer 400 before the builder flag's 409; no domain error or
  new code. The builder repeats it client-side because the input's `min` is not enforced on a
  typed date. The schema refine reads the clock, so every test that parses a request now uses
  relative dates (schemas, `feature-flags.e2e`, `proposals.integration`, two e2e specs).
