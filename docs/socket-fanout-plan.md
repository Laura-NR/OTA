# Live updates across API copies (the Socket.IO Redis adapter): plan for review

- **Date:** 2026-12-09
- **Status:** Approved 2026-12-09 by the owner, S1c–S4a as recommended. Built 2026-12-09 as
  §3 lists. The gateways also accept from other processes only their own rooms and events
  (`/ops`: room `ops`, `escalation`/`worker-message`; `/conversations`: `reservation:*`,
  `message`), and a remote event is never sent on again. Proven as §4 lists, plus Redis paused
  on the two real APIs (the writes still answered and their own desk got every event; one
  warning; delivery resumed after the unpause) and both bad settings refusing to start.
  S4 was decided and built on 2026-12-15 (`docs/socket-polling-plan.md`: a Caddy cookie).
- **Reader:** the owner. The owner picked "the Socket.IO Redis adapter" (deployment plan §12.3)
  as the next item. The usual way to do it is a new dependency, so the plan comes first.
- **Migration:** none. **New route, DTO or screen:** none. **Data change:** none (Redis
  pub/sub keeps nothing). **New dependency:** only with S1a or S1b. The recommended S1c uses
  `ioredis`, which `apps/api` already depends on directly.

## 1. Today

- The desk's live updates use two Socket.IO namespaces on the API. `/ops` (room `ops`) carries
  the events `escalation` (dispatch offers, accepts, declines and timeouts; alert
  acknowledgements and mutes; worker emergencies) and `worker-message`. `/conversations`
  (room `reservation:<id>`) carries traveler messages as `message`. Only the desk connects
  (`apps/backoffice/src/lib/socket.ts`). Its client starts with HTTP polling, then upgrades to a
  WebSocket. The storefront and the worker app open no socket.
- Every server emit goes through one of two methods: `EscalationGateway.publish` and
  `MessagingGateway.publish`, behind `ESCALATION_PUBLISHER` / `MESSAGE_PUBLISHER`. Six
  services call them: dispatch, desk alerts, quality, jobs, worker messages and messages.
- Socket.IO's default adapter lives in memory, so an emit reaches only the sockets connected
  to **the same process**. With one API process (the launch plan), that is every desk. With two
  copies, a desk on copy B misses everything raised on copy A. The cause can be an HTTP write
  that Caddy sent to A, or a BullMQ job that A's worker picked up. The dispatch timeout,
  the red alert itself, is a BullMQ job, and any copy can run it.
- What a missed event costs: `escalation` is a trigger to re-read (the board calls
  `refresh()`). A missed one leaves the board stale until the next event or a reload, and it
  can delay a red alert's cue. `message` carries the message. A missed one appears only when
  the thread is reopened. The traveler-message email fallback always sends
  (`MessagesService`), so it does not depend on who is connected.
- Each gateway re-checks its sockets every minute (`dropRefusedSockets`,
  `apps/api/src/auth/socket-recheck.ts`) through `server.fetchSockets()`. With the default
  adapter, that lists only this copy's sockets, which is what the re-check wants.

## 2. Decisions (options and recommendation)

**S1. How the copies share events.**
- (a) `@socket.io/redis-adapter` 8.3.0, the official adapter. It brings a new dependency and
  three transitive ones (`debug ~4.3.1`, `notepack.io`, `uid2`). The last release was
  2024-03-13. Whether it works with our ioredis 6.0.0 is not checked. It also
  makes `fetchSockets()` cluster-wide, so the re-check would need `server.local.fetchSockets()`.
  Otherwise every copy would re-check every socket in the cluster every minute. That call is
  also a request that waits on the other copies, with a 5 s timeout.
- (b) `@socket.io/redis-streams-adapter` 0.3.1 (2026-03). It is pre-1.0 and brings
  `@msgpack/msgpack` and `debug`. Because it uses Redis Streams, a copy that was briefly
  disconnected catches up. It has the same cluster-wide `fetchSockets()` change as (a).
- **(c) Recommended: no new dependency. Add a relay in the two `publish()` methods over
  `ioredis` pub/sub.** Each `publish()` emits to its own sockets first, exactly as today.
  It then publishes `{origin, room, event, data}` on a channel per namespace
  (`ota:socket:ops`, `ota:socket:conversations`). Each copy subscribes and ignores its own
  `origin` (a random id per process); whatever another copy sent, it emits to the same room
  on its own sockets. Our emits are only room broadcasts of JSON, which is all this needs to
  carry. The adapter stays
  in memory, so the re-check needs no change. The cost: about a hundred lines that we
  maintain, and no cluster-wide `fetchSockets` or `serverSideEmit` if a later feature wants them.
  If that day comes, (a) can replace the relay behind the same setting.

**S2. How the API chooses (the rate-limit store's R1 pattern).**
- **(a) Recommended: an explicit setting.** `SOCKET_FANOUT=local` (the default, today) or
  `SOCKET_FANOUT=redis`. With `redis`, the API refuses to start without `REDIS_URL`, and any
  other value also refuses to start. `compose.prod.yml` sets `redis`, and `turbo.json` passes
  it through. Dev and e2e stay `local`.
- (b) Automatic: Redis whenever `REDIS_URL` is set. Dev and e2e run with Redis, so they would
  change too.

**S3. When Redis does not answer.**
- **(a) Recommended: the copy's own desks still get every event at once,** because the local
  emit happens before the publish. The cross-copy publish is dropped, with a log at most once a
  minute, and the API never blocks or throws into the service that raised the event. The
  publisher uses a 500 ms command timeout and no offline queue, like the rate-limit store.
  The subscriber reconnects and resubscribes on its own. Events sent while a copy's subscriber
  is down are lost to that copy, because pub/sub keeps nothing. Its desks re-read on the next
  event or a reload, as after a socket blip today, and `/health/ready` already shows Redis as
  down.
- (b) A durable relay (Redis Streams with replay, or S1b). It is more to build and run. The
  `escalation` events are re-read triggers, so replaying them buys little.

**S4. Polling across copies.** This is not part of this build, but it blocks a second copy
whatever S1 picks. With two copies behind Caddy (`reverse_proxy /socket.io/* api:3001`), the
desk client's polling requests can reach different copies, and Socket.IO refuses them with
"Session ID unknown".
- **(a) Recommended: record it as a prerequisite in deployment plan §12.3** and decide it with
  the second copy's deploy. The choices then: sticky routing in Caddy (`lb_policy cookie`),
  which keeps the polling fallback, or a desk client that connects by WebSocket only.
- (b) Decide now: switch the desk to `transports: ['websocket']`. This changes the desk today,
  with one copy, and drops the polling fallback for networks that block WebSockets.

## 3. What would be built (with S1c, S2a, S3a, S4a)

- `apps/api/src/realtime/socket-fanout.ts`: a `SocketFanout` with `send(namespace, room,
  event, data)` and `onRemote(namespace, handler)`. There are two implementations. The local
  one does nothing beyond the gateway's own emit. The Redis one uses two `ioredis` clients
  (publisher and subscriber; pub/sub needs its own connection), tags each message with the
  process's origin, and drops malformed messages and its own. `socketFanoutSettingFromEnv`
  decides S2a.
- `apps/api/src/realtime/realtime.tokens.ts` (`SOCKET_FANOUT`, kept in its own file because of
  the circular-import trap noted for `PAYMENT_PROVIDERS`) and a global `RealtimeModule`. Its
  clients close in `onApplicationShutdown`, after the HTTP drain, and fall back to
  `disconnect()` when `QUIT` times out, as `IoredisHealth` does.
- The two gateways: `publish()` emits locally, then calls `send`. `afterInit` registers
  `onRemote`, which emits to the named room on its own server. Event names, rooms and payloads
  stay the same, so the desk does not change. The services and their fakes do not change
  either.
- `deploy/compose.prod.yml`: `SOCKET_FANOUT: redis`. `turbo.json`: pass the setting through.
- Docs: runbook (service map and a "Live updates" note), deployment plan §12.3 (adapter built;
  S4 and the BullMQ check remain), readiness §4, known limitations (S3a's loss window), the
  decision log and the handoff.

## 4. How it would be proved

- Unit (`apps/api/test/socket-fanout.test.ts`): S2a's settings and refusals. The Redis fanout
  through a fake client: it sends the envelope, ignores its own origin and malformed messages,
  hands others' messages to the handler, logs at most once a minute when publish fails, and
  never throws. Gateways (`escalation.gateway.test.ts`, `messaging.gateway.test.ts`
  extended): `publish()` emits locally even when the fanout fails, and a remote message
  emits to the right room and event.
- Live (`apps/api/test/socket-fanout.integration.test.ts`, gated on `REDIS_URL` like the
  BullMQ test, unique channel prefix per run): two fanouts on separate connections stand in
  for two copies. A message sent on one arrives once on the other and never echoes back to
  its sender. Delivery resumes after the subscriber's connection is dropped.
- Two real API processes on the dev Redis (`SOCKET_FANOUT=redis`, ports 3001 and 3011): a
  signed-in desk socket (`socket.io-client`) on 3011 receives `escalation` when an alert is
  acknowledged through 3001, and `message` on `/conversations` when a message is posted
  through 3001. With `SOCKET_FANOUT=local`, the same test shows neither (the reason for the
  change).
- The usual full verify (lint, format, typecheck, test, build, `pnpm e2e`, the live tests).
  The e2e socket specs (escalation, messaging, desk alerts) run on `local`. There is no screen
  to check in a browser.
