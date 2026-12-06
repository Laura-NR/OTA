import { Redis } from 'ioredis';

import { parseRedisUrl } from '../common/redis';

export const REDIS_HEALTH = 'ota:redis-health';

/**
 * How long one readiness command may wait for Redis. A stalled Redis (paused, or
 * a connection nothing answers on) accepts commands and never replies, and
 * `connectTimeout` bounds only the TCP connect, so without this the probe would
 * wait until Redis answers. With the 1.5 s connect timeout it stays inside the
 * production healthcheck's 5 s.
 */
export const REDIS_HEALTH_COMMAND_TIMEOUT_MS = 1_000;

/**
 * A quick liveness check against Redis. `enabled` is false when no queue backend
 * is configured (tests, local runs without Redis), so readiness reports the
 * check as skipped rather than failed.
 */
export interface RedisHealth {
  readonly enabled: boolean;
  ping(): Promise<void>;
  close(): Promise<void>;
}

export class NoopRedisHealth implements RedisHealth {
  readonly enabled = false;

  async ping(): Promise<void> {
    // no-op
  }

  async close(): Promise<void> {
    // no-op
  }
}

export class IoredisHealth implements RedisHealth {
  readonly enabled = true;
  private readonly client: Redis;

  constructor(redisUrl: string) {
    this.client = new Redis({
      ...parseRedisUrl(redisUrl),
      lazyConnect: true,
      connectTimeout: 1500,
      commandTimeout: REDIS_HEALTH_COMMAND_TIMEOUT_MS,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    // Readiness reports failures as a 503; keep the event stream from throwing.
    this.client.on('error', () => undefined);
  }

  async ping(): Promise<void> {
    if (this.client.status === 'wait') {
      await this.client.connect();
    }
    await this.client.ping();
  }

  async close(): Promise<void> {
    try {
      await this.client.quit();
    } catch {
      // QUIT times out on a stalled Redis like any command; a rejection here
      // would end the shutdown sequence early, so drop the socket instead.
      this.client.disconnect();
    }
  }
}

export function createRedisHealth(env: NodeJS.ProcessEnv = process.env): RedisHealth {
  const redisUrl = env.REDIS_URL;
  if (env.NODE_ENV === 'test' || !redisUrl) {
    return new NoopRedisHealth();
  }
  return new IoredisHealth(redisUrl);
}
