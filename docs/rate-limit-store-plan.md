# A shared rate-limit store (F7): plan for review

- **Date:** 2026-12-02
- **Status:** Approved 2026-12-02 by the owner, R1a–R3a as recommended. Built 2026-12-02 as
  §3 lists, with two differences: keys are `ota:rl:<address>:<bucket>` (the limiter's existing
  key under the prefix), and the transaction also runs `PEXPIRE … NX`, so a key can never be
  left without an expiry. One finding against R2a: a *stalled* Redis (paused, not refusing
  connections) makes `/health/ready` hang rather than answer 503, because its Redis ping has no
  command timeout (`apps/api/src/health/redis-health.ts`, unchanged); a refused connection
  does answer 503. The rate limits themselves fall back within 0.5 s either way. *Fixed
  2026-12-06 (the owner's pick): the readiness ping has a 1 s command timeout, so a stalled
  Redis answers 503 in about 1 s.*
- **Reader:** the owner. This plan changes how the API's rate limits are counted in production,
  which is a security control, so it is planned first.
- **Migration:** none. **New dependency:** none (`ioredis` is already a direct dependency of
  `apps/api`, and production already runs Redis for BullMQ). **New route:** none. **Data
  change:** none (counters are short-lived Redis keys that expire on their own).

## 1. Today

- The API's limiter (`apps/api/src/common/rate-limit.ts`) is Express middleware mounted in
  `main.ts` before Better Auth. It keeps a fixed one-minute window per address in a `Map` in
  the process: 600 requests a minute normally (`RATE_LIMIT_MAX`), 30 on the credential routes
  and the Support form (`RATE_LIMIT_AUTH_MAX`). A throttled client gets 429 with `Retry-After`.
- Better Auth has its **own** limiter on `/api/auth/*`, on in production only, also kept in the
  process's memory. Its rules are stricter and shorter: sign-in, sign-up and password/email
  changes 3 per 10 s, password reset and verification emails 3 per 60 s, everything else 100
  per 10 s. Its window restarts only after a full window with no allowed request.
- Both are **per process**. With one API process (the launch plan) that is exactly right. With
  two or more (deployment plan F7, §12.3), each copy counts on its own: a visitor gets N times
  every limit, and a password guesser N times the sign-in limit. A restart also forgets
  every counter.
- Redis already runs in production (`compose.prod.yml`, `noeviction`, append-only, password),
  and the API already talks to it (BullMQ queues, the readiness ping).

## 2. Decisions (options and recommendation)

**R1. How the API chooses the store.**
- **(a) Recommended: an explicit setting.** `RATE_LIMIT_STORE=memory` (the default, today) or
  `RATE_LIMIT_STORE=redis`. With `redis` the API **refuses to start** without `REDIS_URL`;
  any other value also refuses to start. `compose.prod.yml` sets `redis`. Dev and e2e stay on
  `memory`, so a dev Redis never carries counters between runs.
- (b) Automatic: Redis whenever `REDIS_URL` is set. Less to configure, but dev and e2e (which
  run with Redis) would change behaviour too, and counters would survive dev restarts.

**R2. When Redis does not answer.**
- **(a) Recommended: fall back to this process's memory counter for that request,** and log
  it (at most once a minute). Protection stays at today's level, nobody is locked out, and
  `/health/ready` already reports Redis as down (503), so the failure is visible.
- (b) Fail closed: 503 for every request while Redis is down. The strictest, but a Redis
  blip would stop all browsing and all sign-ins.
- (c) Fail open: let every request through unlimited while Redis is down. The simplest, but
  then a Redis outage turns the limits off.

**R3. Better Auth's own limiter.**
- **(a) Recommended: the same Redis store.** Better Auth 1.7 accepts a custom store with one
  atomic step (`rateLimit.customStorage.consume`). It would get its own key prefix, the same
  R2 fallback, and keep its own rules and window behaviour exactly (a short Redis script, so
  the check and the count are one step). Without this, two API copies would allow 6 sign-in
  attempts per 10 s instead of 3.
- (b) Leave it per process. Ours still caps the credential routes at 30 a minute across all
  copies, but Better Auth's tighter 10-second rules would multiply by the number of copies.

## 3. What would be built (with R1a–R3a)

- `apps/api/src/common/rate-limit-store.ts`: a `RateLimitStore` with one atomic step,
  `consume(key, windowMs, limit)` → count, reset time, allowed. It has two implementations:
  memory (today's `Map` and sweep, moved behind the interface) and Redis. The Redis one does
  `SET key 0 PX window NX`, `INCR`, `PTTL` in one `MULTI`. If that fails it uses the memory
  store for the request and logs (R2a). Keys are `ota:rl:<bucket>:<address>` and expire with
  their window.
- `createRateLimiter` takes the store; its middleware awaits it. Behaviour, headers, buckets
  and `skip` stay the same. `rateLimitStoreFromEnv` decides R1a and refuses a bad setting at
  startup.
- `packages/auth`: `createAuth` takes an optional `rateLimitStorage` and passes it to Better
  Auth as `rateLimit.customStorage`; the API gives it a Redis adapter (Better Auth's
  window-since-last-allowed-request rule as one Lua script, keys `ota:rl:ba:<key>`) with the
  same fallback to Better Auth's memory behaviour. Unset (dev, tests), Better Auth is
  unchanged.
- `main.ts` builds the store before `createAuth` (Better Auth is created before Nest). Its
  Redis client closes after the HTTP drain, in a provider's `onApplicationShutdown`, never in
  a `process.on('SIGTERM')` listener (AGENTS.md §C, 2026-10-19).
- `deploy/compose.prod.yml`: the API gets `RATE_LIMIT_STORE: redis`. `turbo.json` passes the
  setting through like the other `RATE_LIMIT_*`.
- Docs: runbook "Rate limiting", deployment plan F7 and §12.3, known limitations, the decision
  log and readiness §4 ("more than one API instance": what remains is the Socket.IO Redis
  adapter, a new dependency, and the BullMQ check).

## 4. How it would be proved

- Unit (`apps/api/test/rate-limit.test.ts`, extended): every existing case against both stores
  (the Redis one through a fake client), R1a's settings, and R2a's fallback when the client
  throws. `packages/auth`: the custom storage reaches Better Auth only when given.
- Live (`apps/api/test/rate-limit.integration.test.ts`, gated on `REDIS_URL` like the BullMQ
  test, unique key prefix per run): two limiters on two Redis connections, standing in for two
  API copies, share one count. The keys expire. Better Auth's script matches its memory rule
  (3 per 10 s, the restart after a quiet window, `retryAfter`). A stopped connection falls
  back.
- Two real API processes on one dev Redis (`RATE_LIMIT_STORE=redis`, a low
  `RATE_LIMIT_AUTH_MAX`, ports 3001 and 3011): alternating requests to `/contact` hit 429 at
  the shared limit, not at twice it. Then the same against `NODE_ENV=production`'s Better Auth
  sign-in rule.
- The usual full verify (lint, format, typecheck, test, build, `pnpm e2e`, the live tests).
  There is no screen to check in a browser.
