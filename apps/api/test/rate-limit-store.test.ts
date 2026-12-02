import { describe, expect, it, vi } from 'vitest';

import {
  AUTH_RATE_LIMIT_SCRIPT,
  MemoryAuthRateLimit,
  RedisAuthRateLimit,
  type AuthRateLimitRedis,
} from '../src/common/auth-rate-limit';
import { createRateLimiter } from '../src/common/rate-limit';
import {
  createRateLimitStores,
  RateLimitShutdown,
} from '../src/common/rate-limit.module';
import {
  MemoryRateLimitStore,
  rateLimitStoreSettingFromEnv,
  RedisRateLimitStore,
  throttledWarning,
} from '../src/common/rate-limit-store';
import { DownRateLimitRedis, FakeRateLimitRedis } from './fixtures/fake-rate-limit-redis';

const SIGN_IN = { window: 10, max: 3 };

describe('RATE_LIMIT_STORE (docs/rate-limit-store-plan.md R1a)', () => {
  it('counts in this process unless told otherwise', () => {
    expect(rateLimitStoreSettingFromEnv({})).toEqual({ kind: 'memory' });
    expect(rateLimitStoreSettingFromEnv({ RATE_LIMIT_STORE: 'memory' })).toEqual({
      kind: 'memory',
    });
  });

  it('shares the counts through Redis when set to redis', () => {
    expect(
      rateLimitStoreSettingFromEnv({
        RATE_LIMIT_STORE: 'redis',
        REDIS_URL: 'redis://localhost:6379',
      }),
    ).toEqual({ kind: 'redis', url: 'redis://localhost:6379' });
  });

  it('refuses to start on redis without REDIS_URL, so it never counts per process unnoticed', () => {
    expect(() => rateLimitStoreSettingFromEnv({ RATE_LIMIT_STORE: 'redis' })).toThrow(
      'RATE_LIMIT_STORE=redis needs REDIS_URL',
    );
    expect(() =>
      rateLimitStoreSettingFromEnv({ RATE_LIMIT_STORE: 'redis', REDIS_URL: ' ' }),
    ).toThrow('RATE_LIMIT_STORE=redis needs REDIS_URL');
  });

  it('refuses to start on any other value', () => {
    expect(() => rateLimitStoreSettingFromEnv({ RATE_LIMIT_STORE: 'Redis' })).toThrow(
      'RATE_LIMIT_STORE must be "memory" or "redis", not "Redis"',
    );
  });

  it('leaves both limiters on their own memory with the memory setting', () => {
    const stores = createRateLimitStores({ kind: 'memory' });
    expect(stores.store).toBeUndefined();
    expect(stores.authStorage).toBeUndefined();
  });
});

describe('the Redis store', () => {
  it('shares one count between API processes', async () => {
    const redis = new FakeRateLimitRedis(() => 1_000_000);
    const first = new RedisRateLimitStore(redis);
    const second = new RedisRateLimitStore(redis);

    expect((await first.hit('1.2.3.4:auth', 60_000, 1_000_000)).count).toBe(1);
    expect((await second.hit('1.2.3.4:auth', 60_000, 1_000_000)).count).toBe(2);
    expect((await first.hit('1.2.3.4:auth', 60_000, 1_000_000)).count).toBe(3);
    expect(redis.keys.has('ota:rl:1.2.3.4:auth')).toBe(true);
  });

  it('holds a client to one limit across two processes, not one limit each', async () => {
    const now = 1_000_000;
    const redis = new FakeRateLimitRedis(() => now);
    const limiters = [1, 2].map(() =>
      createRateLimiter({
        windowMs: 60_000,
        max: 10,
        authMax: 2,
        now: () => now,
        store: new RedisRateLimitStore(redis),
      }),
    );
    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      let status = 200;
      const res = {
        setHeader: () => undefined,
        status(code: number) {
          status = code;
          return res;
        },
        json: () => res,
      };
      await limiters[i % 2]!.middleware(
        { path: '/contact', ip: '1.2.3.4' } as never,
        res as never,
        () => undefined,
      );
      statuses.push(status);
    }
    limiters.forEach((limiter) => limiter.close());

    // Per process, each copy would have allowed two: 200, 200, 200, 200.
    expect(statuses).toEqual([200, 200, 429, 429]);
  });

  it('reports when the window ends from the key in Redis', async () => {
    let now = 1_000_000;
    const redis = new FakeRateLimitRedis(() => now);
    const store = new RedisRateLimitStore(redis);

    expect(await store.hit('k', 60_000, now)).toEqual({ count: 1, resetAt: 1_060_000 });
    now += 15_000;
    expect(await store.hit('k', 60_000, now)).toEqual({ count: 2, resetAt: 1_060_000 });
    now += 45_000;
    expect(await store.hit('k', 60_000, now)).toEqual({ count: 1, resetAt: 1_120_000 });
  });

  it('gives a key that lost its expiry a window again, so nobody is locked out for good', async () => {
    const redis = new FakeRateLimitRedis(() => 1_000_000);
    redis.keys.set('ota:rl:k', { value: 900, expiresAt: null });
    const store = new RedisRateLimitStore(redis);

    expect(await store.hit('k', 60_000, 1_000_000)).toEqual({
      count: 901,
      resetAt: 1_060_000,
    });
    expect(redis.keys.get('ota:rl:k')?.expiresAt).toBe(1_060_000);
  });

  it('counts in this process while Redis does not answer, and says so once a minute (R2a)', async () => {
    const warn = vi.fn();
    const store = new RedisRateLimitStore(
      new DownRateLimitRedis(),
      new MemoryRateLimitStore(),
      warn,
    );

    expect((await store.hit('k', 60_000, 1_000)).count).toBe(1);
    expect((await store.hit('k', 60_000, 1_000)).count).toBe(2);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(store.sweep(61_000)).toBe(0);
  });
});

describe('throttledWarning', () => {
  it('logs the first failure and then at most once per interval', () => {
    let now = 0;
    const logger = { warn: vi.fn() };
    const warn = throttledWarning(logger, 60_000, () => now);

    warn(new Error('Connection is closed.'));
    now = 59_999;
    warn(new Error('Connection is closed.'));
    now = 60_000;
    warn('timeout');

    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(logger.warn.mock.calls[0]?.[0]).toContain('Connection is closed.');
    expect(logger.warn.mock.calls[1]?.[0]).toContain('timeout');
  });
});

describe("Better Auth's own rule, kept exactly (R3a)", () => {
  it('allows the rule’s max per window and refuses the next without counting it', () => {
    let now = 0;
    const limit = new MemoryAuthRateLimit(() => now);

    for (let i = 0; i < 3; i += 1) {
      expect(limit.consumeNow('ip|/sign-in/email', SIGN_IN)).toEqual({
        allowed: true,
        retryAfter: null,
      });
      now += 1_000;
    }
    // The last allowed request was at 2 s, so the window frees at 12 s.
    expect(limit.consumeNow('ip|/sign-in/email', SIGN_IN)).toEqual({
      allowed: false,
      retryAfter: 9,
    });
    now = 11_500;
    expect(limit.consumeNow('ip|/sign-in/email', SIGN_IN).retryAfter).toBe(1);
  });

  it('starts again only after a full window since the last allowed request', () => {
    let now = 0;
    const limit = new MemoryAuthRateLimit(() => now);

    limit.consumeNow('k', SIGN_IN);
    now = 9_000;
    limit.consumeNow('k', SIGN_IN);
    limit.consumeNow('k', SIGN_IN);
    // 10 s after the first request, but not after the last allowed one.
    now = 10_000;
    expect(limit.consumeNow('k', SIGN_IN).allowed).toBe(false);
    now = 19_000;
    expect(limit.consumeNow('k', SIGN_IN).allowed).toBe(true);
  });

  it('keeps each key apart and forgets expired ones', () => {
    let now = 0;
    const limit = new MemoryAuthRateLimit(() => now);

    limit.consumeNow('a', { window: 10, max: 1 });
    expect(limit.consumeNow('a', { window: 10, max: 1 }).allowed).toBe(false);
    expect(limit.consumeNow('b', { window: 10, max: 1 }).allowed).toBe(true);
    now = 120_000;
    limit.consumeNow('c', { window: 10, max: 1 });
    expect(limit.size).toBe(1);
  });
});

describe('Better Auth counted in Redis', () => {
  function redisReplying(reply: unknown) {
    const calls: unknown[][] = [];
    const client: AuthRateLimitRedis = {
      eval: async (...args) => {
        calls.push(args);
        return reply;
      },
    };
    return { client, calls };
  }

  it('runs the rule as one script on the prefixed key, the window in milliseconds', async () => {
    const { client, calls } = redisReplying([1, 0]);
    const limit = new RedisAuthRateLimit(client);

    expect(await limit.consume('203.0.113.7|/sign-in/email', SIGN_IN)).toEqual({
      allowed: true,
      retryAfter: null,
    });
    expect(calls).toEqual([
      [AUTH_RATE_LIMIT_SCRIPT, 1, 'ota:rl:ba:203.0.113.7|/sign-in/email', 10_000, 3],
    ]);
  });

  it('turns a refusal into whole seconds to wait', async () => {
    const { client } = redisReplying([0, 4_200]);

    expect(await new RedisAuthRateLimit(client).consume('k', SIGN_IN)).toEqual({
      allowed: false,
      retryAfter: 5,
    });
  });

  it('decides in this process while Redis does not answer (R2a)', async () => {
    const warn = vi.fn();
    const client: AuthRateLimitRedis = {
      eval: async () => {
        throw new Error('Connection is closed.');
      },
    };
    const limit = new RedisAuthRateLimit(client, new MemoryAuthRateLimit(), warn);
    const rule = { window: 10, max: 1 };

    expect((await limit.consume('k', rule)).allowed).toBe(true);
    expect((await limit.consume('k', rule)).allowed).toBe(false);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('treats an unexpected reply as Redis not answering', async () => {
    const warn = vi.fn();
    const { client } = redisReplying('OK');
    const limit = new RedisAuthRateLimit(client, new MemoryAuthRateLimit(), warn);

    expect((await limit.consume('k', SIGN_IN)).allowed).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('RateLimitShutdown', () => {
  it('closes what main.ts adopted once, after the HTTP drain', () => {
    const shutdown = new RateLimitShutdown();
    const close = vi.fn();
    shutdown.adopt({ close });

    shutdown.onApplicationShutdown();
    shutdown.onApplicationShutdown();

    expect(close).toHaveBeenCalledTimes(1);
  });
});
