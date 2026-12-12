import { Queue, Worker } from 'bullmq';
import { afterEach, describe, expect, it } from 'vitest';

import { parseRedisUrl } from '../src/common/redis';
import { BullmqFxRateScheduler } from '../src/currencies/bullmq-fx-rate.scheduler';
import { BullmqDispatchScheduler } from '../src/dispatch/bullmq-dispatch.scheduler';
import { BullmqReminderScheduler } from '../src/payments/bullmq-reminders.scheduler';
import { BullmqReportsScheduler } from '../src/reports/bullmq-reports.scheduler';
import { BullmqRetentionScheduler } from '../src/retention/bullmq-retention.scheduler';
import { BullmqExpiryAlertScheduler } from '../src/suppliers/bullmq-expiry-alert.scheduler';

const redisUrl = process.env.REDIS_URL;

interface ScanScheduler {
  schedule(handler: () => Promise<void>): Promise<void>;
  close(): Promise<void>;
}

const SCANS: Record<string, (queueName: string, everyMs: number) => ScanScheduler> = {
  'payment and notification reminders': (queueName, repeatEveryMs) =>
    new BullmqReminderScheduler(redisUrl as string, { queueName, repeatEveryMs }),
  retention: (queueName, repeatEveryMs) =>
    new BullmqRetentionScheduler(redisUrl as string, { queueName, repeatEveryMs }),
  'credential expiry': (queueName, repeatEveryMs) =>
    new BullmqExpiryAlertScheduler(redisUrl as string, { queueName, repeatEveryMs }),
  'analytics digest': (queueName, repeatEveryMs) =>
    new BullmqReportsScheduler(redisUrl as string, { queueName, repeatEveryMs }),
  'exchange rates': (queueName, repeatEveryMs) =>
    new BullmqFxRateScheduler(redisUrl as string, { queueName, repeatEveryMs }),
};

const inMs = (ms: number) => new Date(Date.now() + ms);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Live proof that the scheduled jobs are safe with several API copies on one
 * Redis (deployment plan §12.3): two schedulers on the same queue stand for two
 * copies. Skipped unless REDIS_URL is set; each test has its own queue, so the
 * running API's jobs are never touched.
 */
describe.skipIf(!redisUrl)('scheduled jobs with two API copies (live Redis)', () => {
  const open: { close(): Promise<void> }[] = [];
  const queues: string[] = [];

  function queueName(label: string): string {
    const name = `copies-${label}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    queues.push(name);
    return name;
  }

  function copy<T extends { close(): Promise<void> }>(scheduler: T): T {
    open.push(scheduler);
    return scheduler;
  }

  afterEach(async () => {
    await Promise.all(open.splice(0).map((scheduler) => scheduler.close()));
    for (const name of queues.splice(0)) {
      const queue = new Queue(name, { connection: parseRedisUrl(redisUrl as string) });
      await queue.obliterate({ force: true });
      await queue.close();
    }
  });

  describe.each(Object.entries(SCANS))('%s', (_label, create) => {
    it('never starts a scan while the other copy is still on the last one', async () => {
      const name = queueName('overlap');
      let running = 0;
      let most = 0;
      let runs = 0;
      const scan = async () => {
        running += 1;
        runs += 1;
        most = Math.max(most, running);
        await wait(500);
        running -= 1;
      };
      const first = copy(create(name, 200));
      const second = copy(create(name, 200));
      await Promise.all([first.schedule(scan), second.schedule(scan)]);

      await expect.poll(() => runs, { timeout: 10_000 }).toBeGreaterThanOrEqual(4);

      expect(most).toBe(1);
    }, 20_000);

    it('loses no scan to a copy that is still starting', async () => {
      const name = queueName('starting');
      const starts: number[] = [];
      const live = copy(create(name, 250));
      // Built, as Nest builds its providers, but not yet given its scan.
      copy(create(name, 250));
      await wait(300);
      await live.schedule(async () => {
        starts.push(Date.now());
      });

      await wait(3_000);

      // A lost scan shows as a gap of two intervals or more.
      const gaps = starts.slice(1).map((at, index) => at - starts[index]!);
      expect(starts.length).toBeGreaterThanOrEqual(10);
      expect(Math.max(...gaps)).toBeLessThan(450);
    }, 20_000);
  });

  it('takes the scan over from a copy that died in the middle of it', async () => {
    const name = queueName('crash');
    const connection = parseRedisUrl(redisUrl as string);
    const create = SCANS.retention!;
    const dead = create(name, 500);
    await dead.schedule(async () => undefined);
    await dead.close();
    // Takes the due scan and never finishes it or renews its lock, as a killed
    // process would; the scan stays in the queue's only running slot.
    const crashed = copy(new Worker(name, null, { connection, lockDuration: 1_000 }));
    await wait(600);
    expect(await crashed.getNextJob('crashed')).toBeDefined();

    let runs = 0;
    await copy(create(name, 500)).schedule(async () => {
      runs += 1;
    });

    // BullMQ looks for abandoned jobs every 30 s: the dead copy's pass holds off
    // this copy's first, the next marks the job and the one after frees it, at
    // about 61 s. A pass can also find the key its own copy set 30 s earlier
    // still in Redis (both clocks count whole milliseconds) and skip, so the job
    // may only be freed at about 91 s.
    await expect.poll(() => runs, { timeout: 105_000 }).toBeGreaterThanOrEqual(3);
  }, 120_000);

  describe('dispatch timeouts', () => {
    it('keeps a timeout that fell due while no copy was ready to handle it', async () => {
      const name = queueName('overdue');
      const before = new BullmqDispatchScheduler(redisUrl as string, name);
      const deadline = inMs(300);
      await before.scheduleTimeout('item-1', deadline);
      await before.close();
      await wait(400);

      const fired: [string, Date][] = [];
      const after = copy(new BullmqDispatchScheduler(redisUrl as string, name));
      await wait(700);
      after.setTimeoutHandler(async (serviceItemId, due) => {
        fired.push([serviceItemId, due]);
      });

      await expect.poll(() => fired, { timeout: 8_000 }).toEqual([['item-1', deadline]]);
    }, 20_000);

    it('fires each timeout once, whichever copy takes it', async () => {
      const name = queueName('once');
      const fired: string[] = [];
      const copies = [1, 2].map(() =>
        copy(new BullmqDispatchScheduler(redisUrl as string, name)),
      );
      for (const scheduler of copies) {
        scheduler.setTimeoutHandler(async (serviceItemId) => {
          fired.push(serviceItemId);
        });
      }
      const ids = Array.from({ length: 10 }, (_, index) => `item-${index}`);
      await Promise.all(
        ids.map((id, index) => copies[index % 2]!.scheduleTimeout(id, inMs(200))),
      );

      await expect
        .poll(() => fired.length, { timeout: 8_000 })
        .toBeGreaterThanOrEqual(10);
      await wait(300);

      expect([...fired].sort()).toEqual([...ids].sort());
    }, 20_000);

    it('lets one copy cancel a timeout the other is already handling', async () => {
      const name = queueName('cancel');
      const [one, two] = [1, 2].map(() =>
        copy(new BullmqDispatchScheduler(redisUrl as string, name)),
      ) as [BullmqDispatchScheduler, BullmqDispatchScheduler];
      let started = 0;
      const handler = async () => {
        started += 1;
        await wait(800);
      };
      one.setTimeoutHandler(handler);
      two.setTimeoutHandler(handler);
      const deadline = inMs(50);
      await one.scheduleTimeout('item-1', deadline);
      await expect.poll(() => started, { timeout: 8_000 }).toBe(1);

      await expect(one.cancelTimeout('item-1', deadline)).resolves.toBeUndefined();
      await expect(two.cancelTimeout('item-1', deadline)).resolves.toBeUndefined();

      // A re-dispatch at that moment must still get a timer of its own.
      await one.scheduleTimeout('item-1', inMs(100));
      await expect.poll(() => started, { timeout: 8_000 }).toBe(2);
    }, 20_000);
  });
});
