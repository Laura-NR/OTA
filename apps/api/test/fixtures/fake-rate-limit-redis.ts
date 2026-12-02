import type { RateLimitMulti, RateLimitRedis } from '../../src/common/rate-limit-store';

interface Key {
  value: number;
  /** Null: no expiry. */
  expiresAt: number | null;
}

/**
 * The Redis commands `RedisRateLimitStore` sends, on a Map and an injected
 * clock: SET NX PX, INCR, PEXPIRE NX, PTTL, run in order on `exec` as MULTI
 * does. Two stores on one fake stand for two API processes on one Redis.
 */
export class FakeRateLimitRedis implements RateLimitRedis {
  readonly keys = new Map<string, Key>();

  constructor(private readonly now: () => number = Date.now) {}

  multi(): RateLimitMulti {
    const ops: Array<() => [null, unknown]> = [];
    const multi: RateLimitMulti = {
      set: (key, value, _px, ms) => {
        ops.push(() => {
          if (this.live(key)) return [null, null];
          this.keys.set(key, { value, expiresAt: this.now() + ms });
          return [null, 'OK'];
        });
        return multi;
      },
      incr: (key) => {
        ops.push(() => {
          const entry = this.live(key) ?? { value: 0, expiresAt: null };
          entry.value += 1;
          this.keys.set(key, entry);
          return [null, entry.value];
        });
        return multi;
      },
      pexpire: (key, ms) => {
        ops.push(() => {
          const entry = this.live(key);
          if (!entry || entry.expiresAt !== null) return [null, 0];
          entry.expiresAt = this.now() + ms;
          return [null, 1];
        });
        return multi;
      },
      pttl: (key) => {
        ops.push(() => {
          const entry = this.live(key);
          if (!entry) return [null, -2];
          if (entry.expiresAt === null) return [null, -1];
          return [null, entry.expiresAt - this.now()];
        });
        return multi;
      },
      exec: async () => ops.map((op) => op()),
    };
    return multi;
  }

  private live(key: string): Key | undefined {
    const entry = this.keys.get(key);
    if (entry && entry.expiresAt !== null && entry.expiresAt <= this.now()) {
      this.keys.delete(key);
      return undefined;
    }
    return entry;
  }
}

/** A Redis that never answers: every transaction fails. */
export class DownRateLimitRedis implements RateLimitRedis {
  multi(): RateLimitMulti {
    const multi: RateLimitMulti = {
      set: () => multi,
      incr: () => multi,
      pexpire: () => multi,
      pttl: () => multi,
      exec: async () => {
        throw new Error('Connection is closed.');
      },
    };
    return multi;
  }
}
