import type { Worker } from 'bullmq';

/**
 * BullMQ connection options parsed from a Redis URL. `maxRetriesPerRequest`
 * must be null so blocking commands are not aborted by ioredis.
 */
export function parseRedisUrl(redisUrl: string) {
  const url = new URL(redisUrl);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    username: url.username || undefined,
    password: url.password || undefined,
    maxRetriesPerRequest: null as null,
  };
}

/**
 * Start a worker built with `autorun: false`, once its handler is registered: a
 * worker that runs before that takes due jobs and drops them. A failed loop
 * surfaces as the worker's `error` event, as with BullMQ's own autorun.
 */
export function startWorker(worker: Worker): void {
  worker.run().catch((error: Error) => worker.emit('error', error));
}
