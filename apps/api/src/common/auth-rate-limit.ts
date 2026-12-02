import { Logger } from '@nestjs/common';

import { throttledWarning } from './rate-limit-store';

/** Better Auth's rule for a path: `max` requests per `window` seconds. */
export interface AuthRateLimitRule {
  window: number;
  max: number;
}

export interface AuthRateLimitDecision {
  allowed: boolean;
  /** Seconds until the window frees up, when refused. */
  retryAfter: number | null;
}

/** The shape of Better Auth's `rateLimit.customStorage` (one atomic step). */
export interface AuthRateLimitStorage {
  consume(key: string, rule: AuthRateLimitRule): Promise<AuthRateLimitDecision>;
}

interface Entry {
  count: number;
  last: number;
  expiresAt: number;
}

const PRUNE_EVERY_MS = 60_000;

/**
 * Better Auth's own memory rule, kept in this process: a window restarts only
 * once a full window has passed since the last allowed request, and a refused
 * request is not counted. It is the fallback while Redis does not answer.
 */
export class MemoryAuthRateLimit implements AuthRateLimitStorage {
  private readonly entries = new Map<string, Entry>();
  private prunedAt = -Infinity;

  constructor(private readonly now: () => number = Date.now) {}

  async consume(key: string, rule: AuthRateLimitRule): Promise<AuthRateLimitDecision> {
    return this.consumeNow(key, rule);
  }

  consumeNow(key: string, rule: AuthRateLimitRule): AuthRateLimitDecision {
    const at = this.now();
    this.prune(at);
    const windowMs = rule.window * 1000;
    const entry = this.entries.get(key);
    if (!entry || at - entry.last >= windowMs) {
      this.entries.set(key, { count: 1, last: at, expiresAt: at + windowMs });
      return { allowed: true, retryAfter: null };
    }
    if (entry.count >= rule.max) {
      return {
        allowed: false,
        retryAfter: retryAfterSeconds(entry.last + windowMs - at),
      };
    }
    this.entries.set(key, { count: entry.count + 1, last: at, expiresAt: at + windowMs });
    return { allowed: true, retryAfter: null };
  }

  /** Entries still held (tests). */
  get size(): number {
    return this.entries.size;
  }

  private prune(at: number): void {
    if (at - this.prunedAt < PRUNE_EVERY_MS) return;
    this.prunedAt = at;
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= at) this.entries.delete(key);
    }
  }
}

function retryAfterSeconds(ms: number): number {
  return Math.max(1, Math.ceil(ms / 1000));
}

/**
 * The same rule as `MemoryAuthRateLimit`, run in Redis as one script so every
 * API process shares the count and the check and the count cannot be split.
 * It reads Redis's own clock, so the processes' clocks need not agree.
 * Returns {1, 0} when allowed, {0, ms until the window frees} when refused.
 */
export const AUTH_RATE_LIMIT_SCRIPT = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local w = tonumber(ARGV[1])
local max = tonumber(ARGV[2])
local d = redis.call('HMGET', KEYS[1], 'count', 'last')
local count = tonumber(d[1])
local last = tonumber(d[2])
if count == nil or last == nil or now - last >= w then
  redis.call('HSET', KEYS[1], 'count', 1, 'last', now)
  redis.call('PEXPIRE', KEYS[1], w)
  return {1, 0}
end
if count >= max then
  return {0, last + w - now}
end
redis.call('HSET', KEYS[1], 'count', count + 1, 'last', now)
redis.call('PEXPIRE', KEYS[1], w)
return {1, 0}
`;

/** The part of an ioredis client the storage uses, so tests can pass a fake. */
export interface AuthRateLimitRedis {
  eval(
    script: string,
    numKeys: number,
    ...args: Array<string | number>
  ): Promise<unknown>;
}

/**
 * Better Auth's limiter counted in Redis (`docs/rate-limit-store-plan.md` R3a),
 * with its own rules and window behaviour unchanged. When Redis does not
 * answer, the request is decided by this process's memory instead (R2a).
 */
export class RedisAuthRateLimit implements AuthRateLimitStorage {
  constructor(
    private readonly client: AuthRateLimitRedis,
    private readonly fallback: MemoryAuthRateLimit = new MemoryAuthRateLimit(),
    private readonly warn: (error: unknown) => void = throttledWarning(
      new Logger('RateLimit'),
    ),
    private readonly prefix = 'ota:rl:ba:',
  ) {}

  async consume(key: string, rule: AuthRateLimitRule): Promise<AuthRateLimitDecision> {
    try {
      const reply = await this.client.eval(
        AUTH_RATE_LIMIT_SCRIPT,
        1,
        `${this.prefix}${key}`,
        rule.window * 1000,
        rule.max,
      );
      if (!Array.isArray(reply) || reply.length !== 2) {
        throw new Error('unexpected reply from the rate-limit script');
      }
      if (Number(reply[0]) === 1) {
        return { allowed: true, retryAfter: null };
      }
      return { allowed: false, retryAfter: retryAfterSeconds(Number(reply[1])) };
    } catch (error) {
      this.warn(error);
      return this.fallback.consumeNow(key, rule);
    }
  }
}
