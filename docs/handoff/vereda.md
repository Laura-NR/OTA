# Handoff — vereda — updated 2026-12-20 (builder spec date: not a failure)

## Goal

`vereda` carries the work since the 2026-11-20 merge into `main`. Nothing is in progress: the
owner picks each item (readiness §4 and §5, the status report's §4). Earlier today: condense
this handoff and readiness §1. Then the owner's pick: the builder spec's fixed arrival date. It
did not reproduce as a failure (Verified), so no code changed; the docs were corrected.

## State

- **Built:** readiness §1 lists everything, by area. As-built detail lives in each feature's
  plan doc (`docs/*-plan.md`, `docs/schema-*.md`), the decision log and the code. The last
  long version of this file is `git show ee52922:docs/handoff/vereda.md`.
- **Latest items:** e2e specs own their departures (`4beb5d4`, 2026-12-19); "Load the changes"
  on the Booking form's refusals (`79d8b5b`, `f922a61`, 2026-12-18); the refusals in es/en/fr
  (`2f21fa3`, `9b84db5`, `8e6b7a6`, 2026-12-15); PII Tier 2 (`a3b4e79`…`b3d3d30`, 2026-12-15).
- **Moved out on 2026-12-20:** the traps of 2026-11-21 to 2026-12-18 to the top of
  `docs/dev-traps.md`; the open assumptions not yet there to the top of
  `docs/known-limitations.md`; the Decisions of 2026-11-20 to 2026-12-19, verbatim, to the
  end of `docs/decision-log.md`; the proposed AGENTS.md §C lines to
  `docs/agents-md-proposals.md` (readiness §3 B lists it for the owner).
- **Git:** `origin/vereda` is `1f38b25` (pushed by the owner, 2026-12-19); the later commits
  are local. Over 180 commits since the merge, none in `main`.
- **Dev stack:** the owner's, restarted 2026-12-20 after the reproduction run (detached
  `pnpm dev`, Task 0 settings), with Docker's four services up.
- **Found, not built:** a custom request accepts an arrival in the past end to end. The
  builder's date input has `min={todayIso}` but no `<form>`, so a typed past date goes through;
  `createCustomRequestSchema` (`packages/schemas/src/proposal.ts`) and
  `ProposalsService` never compare the start with today. Question for the owner (Next).

## Verified

2026-12-20, the builder spec date (Article 7, Gate 1):

- With `fill('2026-12-01')` (an arrival already past) in place of `2027-03-01`,
  `pnpm e2e --project=default e2e/storefront-builder.spec.ts` on a fresh stack: 1 passed
  (54.2 s). The temporary edit was reverted (`git checkout`), the run's servers killed by PID.
- `pnpm audit --prod`: the same 7 deferred entries, nothing new.

2026-12-20 earlier, docs only:

- `pnpm audit --prod`: the 7 deferred entries by GHSA id (deepmerge-ts, uuid, Expo's glob and
  minimatch, minimatch c859, glob c6wh, unzipper); nothing new.
- `pnpm format:check` and `pnpm lint` exit 0, but `.prettierignore` excludes `*.md`, so
  neither checks a doc. Every path the rewritten text names exists (`test -e`; the old
  handoff via `git cat-file`). Against `ee52922`'s handoff: the 57 decisions are identical by
  `diff`; 22 of 22 proposals moved; 71 trap entries (75, less the five merged or dropped, plus
  the merged one).
- Not run: typecheck, test, build, e2e and the live tests (no code changed).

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
- **A full `pnpm e2e` (about 2 h) stalls late** when the dev servers run out of memory (the
  desk's `next-server` reached about 10 GB): rerun the failed specs alone on a fresh stack.
- **The builder spec's fixed arrival is not a time bomb** (2026-12-20): a past date passes
  (Verified). It becomes one if a past-arrival guard is built; make it `daysFromToday` then.

## Next

0. The owner decides whether to refuse a past arrival on a custom request (State, "Found");
   if yes, a schema refine plus the builder's check, an API test, and the builder spec's date
   made relative. Otherwise the owner picks: Core Web Vitals on a production build; the
   approved traveler email code (Q5, never built; against the freeze). Once the outside answers come: the fiscal age (counsel; then the
   owner sets it on the desk, no code); MINTUR's definitions; telling the worker by SMS once a
   provider exists. D24 waits for the server; `API_REPLICAS=2` waits for D24.
1. Re-run `pnpm audit --prod` each session; 7 entries are deferred (decision log).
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
