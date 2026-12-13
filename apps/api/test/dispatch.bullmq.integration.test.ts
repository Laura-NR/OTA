import { Queue } from 'bullmq';
import { describe, expect, it } from 'vitest';

import { parseRedisUrl } from '../src/common/redis';
import { BullmqDispatchScheduler } from '../src/dispatch/bullmq-dispatch.scheduler';

const redisUrl = process.env.REDIS_URL;

/**
 * Live proof that a delayed BullMQ job actually fires the dispatch timeout
 * handler (not just that it was scheduled). Skipped unless REDIS_URL is set, so
 * the default unit suite still runs without Redis. The test's own queue is
 * removed from Redis afterwards, pass or fail.
 */
describe.skipIf(!redisUrl)('BullmqDispatchScheduler (live Redis)', () => {
  it('fires the timeout handler when the delayed job becomes due', async () => {
    const queueName = `dispatch-test-${Date.now()}`;
    const scheduler = new BullmqDispatchScheduler(redisUrl as string, queueName);

    try {
      const fired = new Promise<string>((resolve) => {
        scheduler.setTimeoutHandler(async (serviceItemId) => {
          resolve(serviceItemId);
        });
      });

      await scheduler.scheduleTimeout('svc-timeout-1', new Date(Date.now() + 150));

      const result = await Promise.race([
        fired,
        new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error('timeout job never fired')), 8000),
        ),
      ]);

      expect(result).toBe('svc-timeout-1');
    } finally {
      await scheduler.close();
      const queue = new Queue(queueName, {
        connection: parseRedisUrl(redisUrl as string),
      });
      await queue.obliterate({ force: true });
      await queue.close();
    }
  }, 15_000);
});
