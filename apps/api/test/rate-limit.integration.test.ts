import { randomUUID } from 'node:crypto';

import type { Redis } from 'ioredis';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { MemoryAuthRateLimit, RedisAuthRateLimit } from '../src/common/auth-rate-limit';
import {
  createRateLimitRedis,
  MemoryRateLimitStore,
  RedisRateLimitStore,
} from '../src/common/rate-limit-store';

const redisUrl = process.env.REDIS_URL;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The shared rate-limit store against a real Redis
 * (docs/rate-limit-store-plan.md §4): two connections stand for two API
 * processes. Skipped unless REDIS_URL is set; every key carries this run's
 * prefix and is deleted at the end.
 */
describe.skipIf(!redisUrl)('the rate-limit store (live Redis)', () => {
  const prefix = `ota:rl:test:${randomUUID()}:`;
  const clients: Redis[] = [];
  const connect = (): Redis => {
    const client = createRateLimitRedis(redisUrl!);
    clients.push(client);
    return client;
  };
  const ready = async (client: Redis) => {
    if (client.status !== 'ready') {
      await new Promise((resolve) => client.once('ready', resolve));
    }
  };

  afterAll(async () => {
    const [first] = clients;
    if (first) {
      const keys = await first.keys(`${prefix}*`);
      if (keys.length > 0) await first.del(...keys);
    }
    clients.forEach((client) => client.disconnect());
  });

  it('shares one count between two processes, and the key expires with its window', async () => {
    const [a, b] = [connect(), connect()];
    await Promise.all([ready(a), ready(b)]);
    const warn = vi.fn();
    const first = new RedisRateLimitStore(a, new MemoryRateLimitStore(), warn, prefix);
    const second = new RedisRateLimitStore(b, new MemoryRateLimitStore(), warn, prefix);

    const counts: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const store = i % 2 === 0 ? first : second;
      counts.push((await store.hit('203.0.113.7:auth', 1_000, Date.now())).count);
    }

    expect(counts).toEqual([1, 2, 3, 4]);
    expect(warn).not.toHaveBeenCalled();
    const ttl = await a.pttl(`${prefix}203.0.113.7:auth`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(1_000);

    await sleep(1_100);
    expect(await a.exists(`${prefix}203.0.113.7:auth`)).toBe(0);
    expect((await second.hit('203.0.113.7:auth', 1_000, Date.now())).count).toBe(1);
  });

  it("runs Better Auth's rule in Redis as it runs in memory", async () => {
    const [a, b] = [connect(), connect()];
    await Promise.all([ready(a), ready(b)]);
    const warn = vi.fn();
    const first = new RedisAuthRateLimit(a, new MemoryAuthRateLimit(), warn, prefix);
    const second = new RedisAuthRateLimit(b, new MemoryAuthRateLimit(), warn, prefix);
    const rule = { window: 2, max: 3 };

    const allowed: boolean[] = [];
    for (let i = 0; i < 4; i += 1) {
      allowed.push(
        (await (i % 2 === 0 ? first : second).consume('ip|/sign-in', rule)).allowed,
      );
    }
    expect(allowed).toEqual([true, true, true, false]);
    const refused = await first.consume('ip|/sign-in', rule);
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfter).toBeGreaterThanOrEqual(1);
    expect(refused.retryAfter).toBeLessThanOrEqual(2);
    // A refusal is not counted, so the count is still the max.
    expect(await a.hget(`${prefix}ip|/sign-in`, 'count')).toBe('3');

    await sleep(2_100);
    expect((await second.consume('ip|/sign-in', rule)).allowed).toBe(true);
    expect(await a.hget(`${prefix}ip|/sign-in`, 'count')).toBe('1');
    expect(warn).not.toHaveBeenCalled();
  });

  it('counts in this process once the connection is gone, without waiting', async () => {
    const client = connect();
    await ready(client);
    client.disconnect();
    const warn = vi.fn();
    const store = new RedisRateLimitStore(
      client,
      new MemoryRateLimitStore(),
      warn,
      prefix,
    );
    const auth = new RedisAuthRateLimit(client, new MemoryAuthRateLimit(), warn, prefix);

    const started = Date.now();
    expect((await store.hit('k', 60_000, Date.now())).count).toBe(1);
    expect((await store.hit('k', 60_000, Date.now())).count).toBe(2);
    expect((await auth.consume('k', { window: 10, max: 1 })).allowed).toBe(true);
    expect((await auth.consume('k', { window: 10, max: 1 })).allowed).toBe(false);

    expect(Date.now() - started).toBeLessThan(500);
    expect(warn).toHaveBeenCalled();
  });
});
