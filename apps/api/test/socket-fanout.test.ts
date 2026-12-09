import { describe, expect, it, vi } from 'vitest';

import {
  LocalSocketFanout,
  RedisSocketFanout,
  SOCKET_FANOUT_WARN_INTERVAL_MS,
  socketFanoutSettingFromEnv,
  type FanoutPublisher,
  type FanoutSubscriber,
  type SocketEmit,
} from '../src/realtime/socket-fanout';

/** One in-memory pub/sub bus that several fake clients share, like one Redis. */
class FakeBus {
  private readonly listeners: ((channel: string, message: string) => void)[] = [];
  subscriptions = new Set<string>();
  failPublish = false;

  publisher(): FanoutPublisher & { published: string[] } {
    const published: string[] = [];
    return {
      published,
      publish: async (channel, message) => {
        if (this.failPublish) throw new Error("Stream isn't writeable");
        published.push(message);
        for (const listener of this.listeners) listener(channel, message);
        return 1;
      },
      quit: async () => 'OK',
      disconnect: () => undefined,
    };
  }

  subscriber(): FanoutSubscriber & {
    quit: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  } {
    const channels = new Set<string>();
    return {
      subscribe: async (channel) => {
        channels.add(channel);
        this.subscriptions.add(channel);
        return 1;
      },
      on: (_event, listener) => {
        this.listeners.push((channel, message) => {
          if (channels.has(channel)) listener(channel, message);
        });
      },
      quit: vi.fn(async () => 'OK'),
      disconnect: vi.fn(),
    };
  }

  /** A raw message on a channel, as anything with access to Redis could send. */
  raw(channel: string, message: string): void {
    for (const listener of this.listeners) listener(channel, message);
  }
}

function copy(bus: FakeBus, logger = { warn: vi.fn() }, now = () => 0) {
  const received: SocketEmit[] = [];
  const publisher = bus.publisher();
  const subscriber = bus.subscriber();
  const fanout = new RedisSocketFanout(publisher, subscriber, { logger, now });
  fanout.onRemote('ops', (emit) => received.push(emit));
  return { fanout, received, publisher, subscriber, logger };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('socketFanoutSettingFromEnv (S2a)', () => {
  it('defaults to local, so dev and e2e keep one process’s sockets', () => {
    expect(socketFanoutSettingFromEnv({})).toEqual({ kind: 'local' });
    expect(
      socketFanoutSettingFromEnv({ SOCKET_FANOUT: 'local', REDIS_URL: 'redis://r' }),
    ).toEqual({
      kind: 'local',
    });
  });

  it('takes redis only with REDIS_URL', () => {
    expect(
      socketFanoutSettingFromEnv({
        SOCKET_FANOUT: 'redis',
        REDIS_URL: ' redis://r:6379 ',
      }),
    ).toEqual({ kind: 'redis', url: 'redis://r:6379' });
    expect(() => socketFanoutSettingFromEnv({ SOCKET_FANOUT: 'redis' })).toThrow(
      'SOCKET_FANOUT=redis needs REDIS_URL',
    );
  });

  it('refuses any other value rather than silently staying per process', () => {
    expect(() => socketFanoutSettingFromEnv({ SOCKET_FANOUT: 'Redis' })).toThrow(
      'SOCKET_FANOUT must be "local" or "redis"',
    );
  });
});

describe('LocalSocketFanout', () => {
  it('sends nowhere and never calls a remote handler', async () => {
    const fanout = new LocalSocketFanout();
    const handler = vi.fn();
    fanout.onRemote('ops', handler);
    fanout.send('ops', { room: 'ops', event: 'escalation', data: {} });
    await fanout.close();
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('RedisSocketFanout (S1c, S3a)', () => {
  it('delivers an emit to every other process once, and never back to its sender', async () => {
    const bus = new FakeBus();
    const a = copy(bus);
    const b = copy(bus);
    const c = copy(bus);

    a.fanout.send('ops', { room: 'ops', event: 'escalation', data: { id: 1 } });
    await flush();

    expect(a.received).toEqual([]);
    expect(b.received).toEqual([{ room: 'ops', event: 'escalation', data: { id: 1 } }]);
    expect(c.received).toEqual(b.received);
    expect(bus.subscriptions).toEqual(new Set(['ota:socket:ops']));
  });

  it('keeps namespaces apart: a conversations emit never reaches an ops handler', async () => {
    const bus = new FakeBus();
    const a = copy(bus);
    const b = copy(bus);
    const conversations: SocketEmit[] = [];
    b.fanout.onRemote('conversations', (emit) => conversations.push(emit));

    a.fanout.send('conversations', {
      room: 'reservation:r-1',
      event: 'message',
      data: 'x',
    });
    await flush();

    expect(b.received).toEqual([]);
    expect(conversations).toEqual([
      { room: 'reservation:r-1', event: 'message', data: 'x' },
    ]);
  });

  it('drops a malformed message and logs it', async () => {
    const bus = new FakeBus();
    const b = copy(bus);

    bus.raw('ota:socket:ops', 'not json');
    bus.raw('ota:socket:ops', JSON.stringify({ origin: 'other', room: 1, event: 'x' }));
    bus.raw('ota:socket:ops', 'null');

    expect(b.received).toEqual([]);
    expect(b.logger.warn).toHaveBeenCalledTimes(1);
  });

  it('never throws when Redis refuses, and logs at most once a minute', async () => {
    const bus = new FakeBus();
    bus.failPublish = true;
    let now = 0;
    const logger = { warn: vi.fn() };
    const a = copy(bus, logger, () => now);

    expect(() =>
      a.fanout.send('ops', { room: 'ops', event: 'escalation', data: {} }),
    ).not.toThrow();
    a.fanout.send('ops', { room: 'ops', event: 'escalation', data: {} });
    await flush();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0]?.[0]).toContain(
      "this process's own sockets still get them",
    );

    now = SOCKET_FANOUT_WARN_INTERVAL_MS;
    a.fanout.send('ops', { room: 'ops', event: 'escalation', data: {} });
    await flush();
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it('never throws on data that cannot be serialised', () => {
    const bus = new FakeBus();
    const a = copy(bus);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;

    expect(() =>
      a.fanout.send('ops', { room: 'ops', event: 'escalation', data: cyclic }),
    ).not.toThrow();
    expect(a.logger.warn).toHaveBeenCalledTimes(1);
  });

  it('drops the connections when QUIT fails on a stalled Redis', async () => {
    const bus = new FakeBus();
    const a = copy(bus);
    a.subscriber.quit.mockRejectedValueOnce(new Error('Command timed out'));

    await expect(a.fanout.close()).resolves.toBeUndefined();
    expect(a.subscriber.disconnect).toHaveBeenCalled();
  });
});
