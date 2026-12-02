import { Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';

import { RedisAuthRateLimit, type AuthRateLimitStorage } from './auth-rate-limit';
import {
  createRateLimitRedis,
  RedisRateLimitStore,
  type RateLimitStore,
  type RateLimitStoreSetting,
} from './rate-limit-store';

/** The stores `main.ts` hands to the limiter and to Better Auth. */
export interface RateLimitStores {
  /** Undefined: the limiter's own memory counters. */
  store?: RateLimitStore;
  /** Undefined: Better Auth's own memory counters. */
  authStorage?: AuthRateLimitStorage;
  /** Ends the Redis connection, if any. */
  close(): void;
}

/**
 * Builds the stores for `RATE_LIMIT_STORE` (`docs/rate-limit-store-plan.md`).
 * `main.ts` calls it before Nest starts, because Better Auth is created first.
 */
export function createRateLimitStores(setting: RateLimitStoreSetting): RateLimitStores {
  if (setting.kind === 'memory') {
    return { close: () => undefined };
  }
  const client = createRateLimitRedis(setting.url);
  return {
    store: new RedisRateLimitStore(client),
    authStorage: new RedisAuthRateLimit(client),
    close: () => client.disconnect(),
  };
}

/**
 * Closes the stores `main.ts` adopted after the HTTP server has drained, so no
 * request loses its counter mid-flight; never from a SIGTERM listener
 * (`common/graceful-shutdown.ts`).
 */
@Injectable()
export class RateLimitShutdown implements OnApplicationShutdown {
  private readonly adopted: RateLimitStores[] = [];

  adopt(stores: RateLimitStores): void {
    this.adopted.push(stores);
  }

  onApplicationShutdown(): void {
    for (const stores of this.adopted.splice(0)) {
      stores.close();
    }
  }
}

@Module({ providers: [RateLimitShutdown] })
export class RateLimitModule {}
