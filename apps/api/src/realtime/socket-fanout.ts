import { Logger } from '@nestjs/common';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';

import { parseRedisUrl } from '../common/redis';

/** The gateways' namespaces; each has its own channel. */
export type SocketNamespace = 'ops' | 'conversations';

/** One room broadcast, as a gateway made it on its own sockets. */
export interface SocketEmit {
  room: string;
  event: string;
  data: unknown;
}

export type RemoteEmitHandler = (emit: SocketEmit) => void;

/**
 * Carries the gateways' room broadcasts between API processes
 * (`docs/socket-fanout-plan.md` S1c). A gateway emits to its own sockets
 * first, then hands the same emit to `send`; every other process receives it
 * through `onRemote` and emits it to its own sockets. `send` never throws and
 * never waits, so a service that raises an event is never held up by Redis.
 */
export interface SocketFanout {
  send(namespace: SocketNamespace, emit: SocketEmit): void;
  onRemote(namespace: SocketNamespace, handler: RemoteEmitHandler): void;
  close(): Promise<void>;
}

/** One process (the default): its own emits already reach every socket. */
export class LocalSocketFanout implements SocketFanout {
  send(): void {
    // no other process to reach
  }

  onRemote(): void {
    // nothing arrives from elsewhere
  }

  async close(): Promise<void> {
    // nothing to close
  }
}

/** The publisher side of an ioredis client, as the fanout uses it. */
export interface FanoutPublisher {
  publish(channel: string, message: string): Promise<unknown>;
  quit(): Promise<unknown>;
  disconnect(): void;
}

/** The subscriber side of an ioredis client (its own connection). */
export interface FanoutSubscriber {
  subscribe(channel: string): Promise<unknown>;
  on(event: 'message', listener: (channel: string, message: string) => void): unknown;
  quit(): Promise<unknown>;
  disconnect(): void;
}

export const SOCKET_FANOUT_CHANNEL_PREFIX = 'ota:socket:';

/** A failure is logged at most this often (S3a), like the rate-limit store's. */
export const SOCKET_FANOUT_WARN_INTERVAL_MS = 60_000;

export interface RedisSocketFanoutOptions {
  /** Channel prefix; tests use their own so they never cross a running API. */
  prefix?: string;
  logger?: Pick<Logger, 'warn'>;
  now?: () => number;
}

export class RedisSocketFanout implements SocketFanout {
  /** This process's id; a message carrying it is our own, already emitted. */
  readonly origin = randomUUID();
  private readonly prefix: string;
  private readonly logger: Pick<Logger, 'warn'>;
  private readonly now: () => number;
  private readonly handlers = new Map<string, RemoteEmitHandler>();
  private lastWarnAt = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly publisher: FanoutPublisher,
    private readonly subscriber: FanoutSubscriber,
    options: RedisSocketFanoutOptions = {},
  ) {
    this.prefix = options.prefix ?? SOCKET_FANOUT_CHANNEL_PREFIX;
    this.logger = options.logger ?? new Logger(RedisSocketFanout.name);
    this.now = options.now ?? Date.now;
    subscriber.on('message', (channel, message) => this.receive(channel, message));
  }

  send(namespace: SocketNamespace, emit: SocketEmit): void {
    try {
      const message = JSON.stringify({ origin: this.origin, ...emit });
      this.publisher
        .publish(this.channel(namespace), message)
        .catch((error: unknown) => this.warn('send', error));
    } catch (error) {
      this.warn('send', error);
    }
  }

  onRemote(namespace: SocketNamespace, handler: RemoteEmitHandler): void {
    const channel = this.channel(namespace);
    this.handlers.set(channel, handler);
    // ioredis queues the subscription until it connects and renews it after
    // every reconnect, so a Redis that comes back later is picked up.
    this.subscriber
      .subscribe(channel)
      .catch((error: unknown) => this.warn('subscribe', error));
  }

  async close(): Promise<void> {
    await Promise.all([closeClient(this.publisher), closeClient(this.subscriber)]);
  }

  private channel(namespace: SocketNamespace): string {
    return `${this.prefix}${namespace}`;
  }

  private receive(channel: string, message: string): void {
    const handler = this.handlers.get(channel);
    if (!handler) {
      return;
    }
    const emit = parseEnvelope(message);
    if (!emit) {
      this.warn('receive', new Error(`malformed message on ${channel}`));
      return;
    }
    if (emit.origin === this.origin) {
      return;
    }
    handler({ room: emit.room, event: emit.event, data: emit.data });
  }

  private warn(step: string, error: unknown): void {
    const now = this.now();
    if (now - this.lastWarnAt < SOCKET_FANOUT_WARN_INTERVAL_MS) {
      return;
    }
    this.lastWarnAt = now;
    this.logger.warn(
      `Live updates between API processes failed (${step}); this process's own sockets still get them: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

function parseEnvelope(message: string): (SocketEmit & { origin: string }) | null {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { origin, room, event, data } = value as Record<string, unknown>;
  if (
    typeof origin !== 'string' ||
    typeof room !== 'string' ||
    typeof event !== 'string'
  ) {
    return null;
  }
  return { origin, room, event, data };
}

async function closeClient(client: FanoutPublisher | FanoutSubscriber): Promise<void> {
  try {
    await client.quit();
  } catch {
    // QUIT times out on a stalled Redis; a rejection would end the shutdown
    // sequence early, so drop the socket instead.
    client.disconnect();
  }
}

export type SocketFanoutSetting = { kind: 'local' } | { kind: 'redis'; url: string };

/**
 * `SOCKET_FANOUT`: `local` (the default) or `redis`, which needs `REDIS_URL`.
 * Anything else refuses to start, so a typo never leaves several API processes
 * each serving only their own desks without anyone knowing (S2a).
 */
export function socketFanoutSettingFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): SocketFanoutSetting {
  const kind = env.SOCKET_FANOUT ?? 'local';
  if (kind === 'local') {
    return { kind: 'local' };
  }
  if (kind === 'redis') {
    const url = env.REDIS_URL?.trim();
    if (!url) {
      throw new Error('SOCKET_FANOUT=redis needs REDIS_URL');
    }
    return { kind: 'redis', url };
  }
  throw new Error(`SOCKET_FANOUT must be "local" or "redis", not "${kind}"`);
}

export function createSocketFanout(
  setting: SocketFanoutSetting,
  options: RedisSocketFanoutOptions = {},
): SocketFanout {
  if (setting.kind === 'local') {
    return new LocalSocketFanout();
  }
  const connection = parseRedisUrl(setting.url);
  // The publisher fails fast (no offline queue, a short command timeout), so a
  // slow or absent Redis costs a cross-process emit, never a wait (S3a).
  const publisher = new Redis({
    ...connection,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 1500,
    commandTimeout: 500,
  });
  // The subscriber holds its own connection and resubscribes after a reconnect.
  const subscriber = new Redis({ ...connection, connectTimeout: 1500 });
  // Failures surface per command (and are logged); keep the event streams from throwing.
  publisher.on('error', () => undefined);
  subscriber.on('error', () => undefined);
  return new RedisSocketFanout(publisher, subscriber, options);
}
