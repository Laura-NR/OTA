# The desk's socket polling with more than one API copy (S4): plan for review

- **Date:** 2026-12-14
- **Status:** Approved 2026-12-14 by the owner: R1a, R2a, R3a as recommended. Built and proven
  on 2026-12-15 on a throwaway two-copy rig. The reproduction confirmed §1, with one
  correction: polls in series never switched copies, because they reuse one upstream
  connection; only concurrent desks did (up to 21 of 40 polls lost per round). The smoke check is
  therefore a cookie check plus 16 desks at once. Before the change it missed in 10 of 12
  runs, and the cookie check failed in all 12. After the change it passed every run. Caddy
  sets the cookie `SameSite=None`, and on the owner's choice the Caddyfile rewrites it to
  `Lax`. Its value is an unkeyed hash of the copy's internal address, which the owner
  chose to leave as it is.
- **Reader:** the owner. The owner picked S4 of `docs/socket-fanout-plan.md` (deployment plan
  §12.3, the last item before a second API copy) as the next item on 2026-12-14.
- **Migration:** none. **Data change:** none. **New dependency:** none. **New route, DTO or
  screen:** none. **App code:** none with R1a (R1b changes one line of the desk).

## 1. Today

- The desk opens two Socket.IO namespaces on the API, `/ops` and `/conversations`
  (`apps/backoffice/src/lib/socket.ts`). The client starts with HTTP long-polling: a handshake
  `GET /socket.io/?EIO=4&transport=polling` returns a session id (`sid`), and every later
  request carries it. It then upgrades to a WebSocket if the network allows. If the network
  blocks WebSockets, it keeps polling.
- In production, the desk reaches the socket through its own host: Caddy's
  `reverse_proxy /socket.io/* api:3001` (`deploy/caddy/Caddyfile`). That is one upstream name.
  With `docker compose up --scale api=2`, Docker's DNS answers `api` with both copies.
- A `sid` exists only in the copy that issued it. If a later polling request reaches the other
  copy, that copy answers 400 "Session ID unknown". The client drops the connection and starts
  over, and the same thing can happen again. The desk's live updates then come and go. The
  build reproduces this first (§4) rather than assuming it.
- Once the connection has moved to a WebSocket, it stays on one copy. Only the polling phase,
  and a desk that never leaves polling, is at risk.
- Everything else that reaches the API is plain HTTP with no per-copy state: the desk's and
  the storefront's Next servers (`API_URL`), the worker app (`app.<domain>`), and Caddy's other
  API routes. Those may go to any copy. The rate limits (2026-12-02), the live updates
  (2026-12-09) and the scheduled jobs (2026-12-11) are already shared between copies.

## 2. Decisions (options and recommendation)

**R1. How a desk's polling stays on one copy.**
- **(a) Recommended: a Caddy cookie on `/socket.io/*` only.** Caddy looks up the API copies
  itself (`dynamic a api 3001`, refreshed every 5 s) and picks one for the first request. It
  sets a cookie, `ota_lb`, naming that copy, and sends every later request with the cookie to
  the same copy (`lb_policy cookie ota_lb`). If that copy has gone (a deploy, a crash), Caddy
  picks another and resets the cookie, and the client reconnects once. The desk does not
  change and keeps its polling fallback. Cost: one more cookie on the desk's host, for staff
  only, holding a hash of an internal address and nothing about the person. It is strictly
  necessary, but it belongs in the cookie list for counsel (readiness §4). All three settings
  were checked against Caddy 2.11.9's parser on 2026-12-14.
- (b) The desk connects by WebSocket only (`transports: ['websocket']`). Each connection is
  one request, so no routing is needed, and there is no cookie. But a network that blocks
  WebSockets (some hotel, office or mobile proxies) gets no live updates at all: no red
  alert cue until a reload. This changes the desk in dev and e2e today, with one copy.
- (c) Caddy routes by the visitor's address (`lb_policy client_ip_hash`). There is no cookie.
  A phone that changes network mid-session reconnects. Adding or removing a copy moves most
  desks. Staff behind one office address all land on one copy, which is fine at our size.

**R2. When the Caddyfile changes.**
- **(a) Recommended: now.** With one copy, the cookie always names that copy, so nothing
  changes for the desk. The second copy's deploy is then only R3's setting.
- (b) Keep the block in the runbook and paste it in on the second copy's deploy. The live
  Caddyfile stays as today, but that step is easy to forget.

**R3. How a second copy is started.**
- **(a) Recommended: `API_REPLICAS` in `deploy/.env` (default 1)**, read by `deploy.replicas`
  in `compose.prod.yml`. `deploy.sh` does not change: `up --wait` waits for every copy, and the
  migration and the CLI commands use `run --rm api`, one container. The runbook says when to
  raise it: after the D24 load test on the trial server, and only if the VM has the memory for
  it (`docs/production-memory-check.md`).
- (b) Nothing in the files. The runbook gives `--scale api=2` for the day it is needed. Then
  `deploy.sh` (which runs `up` without `--scale`) brings it back to one copy on the next
  release.

## 3. What would be built (with R1a, R2a, R3a)

- `deploy/caddy/Caddyfile`: the `/socket.io/*` route on the desk's host becomes a
  `reverse_proxy` block with `dynamic a api 3001 { refresh 5s }`, `lb_policy cookie ota_lb`
  and passive health checks (`fail_duration`), so a copy that refuses a dial is skipped at
  once. The other API routes and the 502 handling stay as they are.
- `deploy/compose.prod.yml`: `deploy.replicas: ${API_REPLICAS:-1}` on `api`;
  `deploy/.env.production.example` documents `API_REPLICAS`, commented out.
- `deploy/smoke.sh`: a sticky-polling check through the desk's host: ten pairs of handshake
  plus `POST` on the same `sid`, each with the cookie Caddy set. Every `POST` must answer `ok`.
  It passes trivially with one copy. With two copies and no stickiness, all ten pairs pass
  by chance only about once in a thousand runs.
- Docs: the runbook (service map, raising `API_REPLICAS`), deployment plan §12.3 (S4 built),
  `docs/socket-fanout-plan.md` (S4's status), readiness §1 and §4 (the cookie for counsel's
  list), known limitations, the decision log and the handoff.

## 4. How it would be proved

- **Reproduce first**, on the rehearsal stack (`compose.prod.yml` + `compose.rehearsal.yml`,
  `desk.localhost`) with two API copies and today's Caddyfile: the smoke check's handshake +
  `POST` pairs, and a polling-only `socket.io-client` signed in as staff, show "Session ID
  unknown". This is recorded before anything changes.
- **With the change**, same stack and two copies: the smoke check passes. A polling-only
  client and a default client both stay connected for several minutes. An alert acknowledged
  through the desk reaches both, wherever Caddy sent the write (the fan-out). Stopping the
  copy a client is pinned to: it reconnects to the other within seconds and gets a new
  cookie. Back to one copy: the smoke check still passes.
- The cookie's attributes as Caddy sets them (path, `Secure`, `HttpOnly`, `SameSite`) are
  recorded from the response headers. If they fall short of what the desk's own cookies use,
  that is raised before the build goes on.
- The usual full verify (lint, format, typecheck, test, build, `pnpm e2e`, the live tests),
  although only `deploy/` changes. The desk in a browser through the rehearsal at 390, 1024
  and 1280: the dashboard's live updates arrive with two copies.
