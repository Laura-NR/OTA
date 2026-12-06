import { createServer, type Server, type Socket } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { ReadinessService } from '../src/health/readiness.service';
import {
  IoredisHealth,
  REDIS_HEALTH_COMMAND_TIMEOUT_MS,
} from '../src/health/redis-health';
import type { PrismaService } from '../src/prisma/prisma.service';

/**
 * A stand-in Redis on a local socket. While `stalled` it reads commands and
 * answers none, holding them as a paused Redis's socket does, and answers them
 * in order once resumed. It speaks just enough RESP for ioredis's handshake
 * (HELLO, CLIENT SETINFO, the INFO ready check) and PING/QUIT.
 */
class FakeRedis {
  stalled = false;
  private readonly server: Server;
  private readonly sockets = new Set<Socket>();
  private readonly held: Array<[Socket, string]> = [];

  constructor() {
    this.server = createServer((socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
      socket.on('error', () => undefined);
      socket.on('data', (data) => {
        if (this.stalled) {
          this.held.push([socket, data.toString()]);
        } else {
          this.answer(socket, data.toString());
        }
      });
    });
  }

  listen(): Promise<string> {
    return new Promise((resolve) => {
      this.server.listen(0, '127.0.0.1', () => {
        const address = this.server.address();
        const port = typeof address === 'object' && address ? address.port : 0;
        resolve(`redis://127.0.0.1:${port}`);
      });
    });
  }

  resume(): void {
    this.stalled = false;
    for (const [socket, data] of this.held.splice(0)) {
      this.answer(socket, data);
    }
  }

  close(): Promise<void> {
    for (const socket of this.sockets) {
      socket.destroy();
    }
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  private answer(socket: Socket, data: string): void {
    const lines = data.split('\r\n');
    for (let index = 0; index < lines.length; index += 1) {
      if (!lines[index]?.startsWith('*')) {
        continue;
      }
      const command = (lines[index + 2] ?? '').toLowerCase();
      if (command === 'info') {
        const body = 'redis_version:7.0.0\r\nloading:0\r\n';
        socket.write(`$${body.length}\r\n${body}\r\n`);
      } else if (command === 'ping') {
        socket.write('+PONG\r\n');
      } else {
        socket.write('+OK\r\n');
      }
    }
  }
}

const PENDING = Symbol('pending');

/** Settles with the outcome, or PENDING when `promise` is still waiting after `ms`. */
async function within(promise: Promise<unknown>, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  const pending = new Promise<typeof PENDING>((resolve) => {
    timer = setTimeout(() => resolve(PENDING), ms);
  });
  try {
    return await Promise.race([
      promise.then(
        () => 'resolved' as const,
        () => 'rejected' as const,
      ),
      pending,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// The connect timeout (1.5 s) plus one command timeout, with room for a slow machine.
const BOUND_MS = 1_500 + REDIS_HEALTH_COMMAND_TIMEOUT_MS + 1_000;

describe('IoredisHealth on a stalled Redis', () => {
  const opened: Array<{ fake: FakeRedis; health: IoredisHealth }> = [];

  async function open(options: { stalled?: boolean } = {}) {
    const fake = new FakeRedis();
    fake.stalled = options.stalled ?? false;
    const health = new IoredisHealth(await fake.listen());
    opened.push({ fake, health });
    return { fake, health };
  }

  afterEach(async () => {
    for (const { fake, health } of opened.splice(0)) {
      fake.resume();
      await health.close();
      await fake.close();
    }
  });

  it('answers a ping while Redis replies', async () => {
    const { health } = await open();

    await expect(within(health.ping(), BOUND_MS)).resolves.toBe('resolved');
  });

  it('fails the ping within its bound when a connected Redis stops replying', async () => {
    const { fake, health } = await open();
    await health.ping();
    fake.stalled = true;

    await expect(within(health.ping(), BOUND_MS)).resolves.toBe('rejected');
  });

  it('fails the ping within its bound when Redis never replies from the first connect', async () => {
    const { health } = await open({ stalled: true });

    await expect(within(health.ping(), BOUND_MS)).resolves.toBe('rejected');
  });

  it('answers again once a stalled Redis resumes', async () => {
    const { fake, health } = await open();
    await health.ping();
    fake.stalled = true;
    await expect(within(health.ping(), BOUND_MS)).resolves.toBe('rejected');

    fake.resume();

    await expect(within(health.ping(), BOUND_MS)).resolves.toBe('resolved');
  });

  it('closes without failing when Redis is stalled, so shutdown carries on', async () => {
    const { fake, health } = await open();
    await health.ping();
    fake.stalled = true;

    await expect(within(health.close(), BOUND_MS)).resolves.toBe('resolved');
  });

  it('makes readiness report Redis down rather than wait for it', async () => {
    const { fake, health } = await open();
    await health.ping();
    fake.stalled = true;
    const prisma = { $queryRaw: async () => [] } as unknown as PrismaService;
    const readiness = new ReadinessService(prisma, health);

    const check = readiness.check();

    await expect(within(check, BOUND_MS)).resolves.toBe('resolved');
    await expect(check).resolves.toEqual({
      status: 'unavailable',
      checks: { database: { status: 'up' }, redis: { status: 'down' } },
    });
  });
});
