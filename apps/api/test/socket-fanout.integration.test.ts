import { randomUUID } from 'node:crypto';

import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';

import { parseRedisUrl } from '../src/common/redis';
import {
  createSocketFanout,
  RedisSocketFanout,
  type SocketEmit,
  type SocketFanout,
} from '../src/realtime/socket-fanout';

const redisUrl = process.env.REDIS_URL;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await sleep(20);
  }
}

/**
 * The socket fan-out against a real Redis (docs/socket-fanout-plan.md §4):
 * fanouts on separate connections stand for separate API processes. Skipped
 * unless REDIS_URL is set; every channel carries this run's prefix, and pub/sub
 * leaves nothing behind in Redis.
 */
describe.skipIf(!redisUrl)('the socket fan-out (live Redis)', () => {
  const prefix = `ota:socket:test:${randomUUID()}:`;
  const fanouts: SocketFanout[] = [];
  const quiet = { warn: () => undefined };

  afterAll(async () => {
    await Promise.all(fanouts.map((fanout) => fanout.close()));
  });

  function listen(fanout: SocketFanout): SocketEmit[] {
    const received: SocketEmit[] = [];
    fanout.onRemote('ops', (emit) => received.push(emit));
    return received;
  }

  it('delivers an emit once to every other process and never back to its sender', async () => {
    const make = () => {
      const fanout = createSocketFanout(
        { kind: 'redis', url: redisUrl! },
        { prefix, logger: quiet },
      );
      fanouts.push(fanout);
      return fanout;
    };
    const a = make();
    const b = make();
    const c = make();
    const [fromA, toB, toC] = [listen(a), listen(b), listen(c)];
    // Let the three subscriptions reach Redis before publishing.
    await sleep(200);

    a.send('ops', { room: 'ops', event: 'escalation', data: { n: 1 } });
    await until(() => toB.length === 1 && toC.length === 1);
    await sleep(200);

    expect(toB).toEqual([{ room: 'ops', event: 'escalation', data: { n: 1 } }]);
    expect(toC).toEqual(toB);
    expect(fromA).toEqual([]);
  });

  it('delivers again after the subscriber’s connection is dropped (ioredis resubscribes)', async () => {
    const name = `ota-fanout-test-${randomUUID()}`;
    const connection = parseRedisUrl(redisUrl!);
    const subscriber = new Redis({ ...connection, connectionName: name });
    subscriber.on('error', () => undefined);
    const receiver = new RedisSocketFanout(new Redis(connection), subscriber, {
      prefix,
      logger: quiet,
    });
    const sender = createSocketFanout(
      { kind: 'redis', url: redisUrl! },
      { prefix, logger: quiet },
    );
    fanouts.push(receiver, sender);
    const received = listen(receiver);
    await sleep(200);

    sender.send('ops', { room: 'ops', event: 'escalation', data: 'before' });
    await until(() => received.length === 1);

    // Kill exactly this test's subscriber connection from the outside.
    const admin = new Redis(connection);
    const list = (await admin.client('LIST')) as string;
    const id = list
      .split('\n')
      .find((line) => line.includes(`name=${name} `))
      ?.match(/id=(\d+)/)?.[1];
    expect(id).toBeDefined();
    const readyAgain = new Promise<void>((resolve) =>
      subscriber.once('close', () => subscriber.once('ready', () => resolve())),
    );
    await admin.client('KILL', 'ID', id!);
    await admin.quit();
    await readyAgain;
    // A message published while the subscriber was away is lost (S3a); once
    // it is back, delivery resumes.
    await until(() => {
      sender.send('ops', { room: 'ops', event: 'escalation', data: 'after' });
      return received.some((emit) => emit.data === 'after');
    }, 5000);
  });
});
