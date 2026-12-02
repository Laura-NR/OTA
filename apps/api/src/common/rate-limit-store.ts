import { Logger } from '@nestjs/common';
import { Redis } from 'ioredis';

import { parseRedisUrl } from './redis';

/** One counted request: the window's count so far, including this one. */
export interface RateLimitHit {
  count: number;
  /** When the window ends, in epoch milliseconds. */
  resetAt: number;
}

/**
 * Where the API's fixed-window counters live. `hit` counts one request against
 * `key` and starts a window of `windowMs` when none is running; check and count
 * are one step, so concurrent requests cannot slip past a stale read.
 */
export interface RateLimitStore {
  hit(key: string, windowMs: number, at: number): Promise<RateLimitHit>;
  /** Drop expired in-process counters; returns the number still held here. */
  sweep(at: number): number;
  /** Clear the in-process counters (tests). */
  reset(): void;
}

/** This process's counters (`RATE_LIMIT_STORE=memory`, and R2a's fallback). */
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly counters = new Map<string, RateLimitHit>();

  async hit(key: string, windowMs: number, at: number): Promise<RateLimitHit> {
    return this.hitNow(key, windowMs, at);
  }

  hitNow(key: string, windowMs: number, at: number): RateLimitHit {
    let counter = this.counters.get(key);
    if (!counter || counter.resetAt <= at) {
      counter = { count: 0, resetAt: at + windowMs };
      this.counters.set(key, counter);
    }
    counter.count += 1;
    return { ...counter };
  }

  sweep(at: number): number {
    for (const [key, counter] of this.counters) {
      if (counter.resetAt <= at) {
        this.counters.delete(key);
      }
    }
    return this.counters.size;
  }

  reset(): void {
    this.counters.clear();
  }
}

/** The part of an ioredis client the store uses, so tests can pass a fake. */
export interface RateLimitRedis {
  multi(): RateLimitMulti;
}

export interface RateLimitMulti {
  set(key: string, value: number, px: 'PX', ms: number, nx: 'NX'): RateLimitMulti;
  incr(key: string): RateLimitMulti;
  pexpire(key: string, ms: number, nx: 'NX'): RateLimitMulti;
  pttl(key: string): RateLimitMulti;
  exec(): Promise<Array<[Error | null, unknown]> | null>;
}

/** Logs a Redis failure at most once per `everyMs`, so an outage does not flood the log. */
export function throttledWarning(
  logger: Pick<Logger, 'warn'>,
  everyMs = 60_000,
  now: () => number = Date.now,
): (error: unknown) => void {
  let last = -Infinity;
  return (error) => {
    const at = now();
    if (at - last < everyMs) return;
    last = at;
    const reason = error instanceof Error ? error.message : String(error);
    logger.warn(
      `Redis did not answer (${reason}); counting rate limits in this process until it does`,
    );
  };
}

/**
 * Counters shared by every API process through Redis
 * (`docs/rate-limit-store-plan.md` R1a). When Redis does not answer, the
 * request is counted in this process instead and the failure is logged (R2a):
 * the limits hold per process, as before, and nobody is locked out.
 */
export class RedisRateLimitStore implements RateLimitStore {
  constructor(
    private readonly client: RateLimitRedis,
    private readonly fallback: MemoryRateLimitStore = new MemoryRateLimitStore(),
    private readonly warn: (error: unknown) => void = throttledWarning(
      new Logger('RateLimit'),
    ),
    private readonly prefix = 'ota:rl:',
  ) {}

  async hit(key: string, windowMs: number, at: number): Promise<RateLimitHit> {
    const redisKey = `${this.prefix}${key}`;
    try {
      const replies = await this.client
        .multi()
        .set(redisKey, 0, 'PX', windowMs, 'NX')
        .incr(redisKey)
        // A key that somehow lost its expiry would never reset; give it one.
        .pexpire(redisKey, windowMs, 'NX')
        .pttl(redisKey)
        .exec();
      if (!replies) throw new Error('the transaction was discarded');
      const failed = replies.find(([error]) => error);
      if (failed) throw failed[0];
      const count = Number(replies[1]?.[1]);
      const ttl = Number(replies[3]?.[1]);
      if (!Number.isInteger(count) || !Number.isInteger(ttl)) {
        throw new Error('unexpected reply from Redis');
      }
      return { count, resetAt: at + (ttl > 0 ? ttl : windowMs) };
    } catch (error) {
      this.warn(error);
      return this.fallback.hitNow(key, windowMs, at);
    }
  }

  sweep(at: number): number {
    return this.fallback.sweep(at);
  }

  reset(): void {
    this.fallback.reset();
  }
}

export type RateLimitStoreSetting = { kind: 'memory' } | { kind: 'redis'; url: string };

/**
 * `RATE_LIMIT_STORE`: `memory` (the default) or `redis`, which needs
 * `REDIS_URL`. Anything else refuses to start, so a typo never leaves a
 * multi-process deploy counting per process without anyone knowing (R1a).
 */
export function rateLimitStoreSettingFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): RateLimitStoreSetting {
  const kind = env.RATE_LIMIT_STORE ?? 'memory';
  if (kind === 'memory') {
    return { kind: 'memory' };
  }
  if (kind === 'redis') {
    const url = env.REDIS_URL?.trim();
    if (!url) {
      throw new Error('RATE_LIMIT_STORE=redis needs REDIS_URL');
    }
    return { kind: 'redis', url };
  }
  throw new Error(`RATE_LIMIT_STORE must be "memory" or "redis", not "${kind}"`);
}

/**
 * A client for the request path: it fails fast (no offline queue, one try, a
 * short command timeout) so a slow or absent Redis costs a request a fallback,
 * not a wait, and it reconnects on its own.
 */
export function createRateLimitRedis(url: string): Redis {
  const client = new Redis({
    ...parseRedisUrl(url),
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 1500,
    commandTimeout: 500,
  });
  // Failures surface per command (and fall back); keep the event stream from throwing.
  client.on('error', () => undefined);
  return client;
}
