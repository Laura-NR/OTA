import { describe, expect, it, vi } from 'vitest';

import type { AuthService } from '../src/auth/auth.service';
import { MessagingGateway } from '../src/messages/messaging.gateway';
import type { PrismaService } from '../src/prisma/prisma.service';
import { LocalSocketFanout } from '../src/realtime/socket-fanout';
import { fakeSessionPolicy } from './fixtures/session-policy';
import { RecordingSocketFanout, recordingServer } from './fixtures/socket-fanout';

const local = new LocalSocketFanout();

function makeSocket() {
  return {
    handshake: {
      headers: { cookie: 'better-auth.session=abc' },
      query: { reservationId: 'r-1' },
    },
    join: vi.fn(async () => undefined),
    disconnect: vi.fn(),
  };
}

const prisma = {
  reservation: { findUnique: async () => ({ userId: 'traveler-1' }) },
} as unknown as PrismaService;

function auth(user: Record<string, unknown>, signInMethod = 'magic_link'): AuthService {
  return {
    getSession: vi.fn(async () => ({
      user: { email: 'x@example.test', deactivatedAt: null, ...user },
      session: { id: 's', userId: user.id, createdAt: new Date(), signInMethod },
    })),
  } as unknown as AuthService;
}

describe('MessagingGateway', () => {
  it('lets the booking owner join its conversation', async () => {
    const socket = makeSocket();
    await new MessagingGateway(
      auth({ id: 'traveler-1', role: 'TRAVELER' }),
      prisma,
      fakeSessionPolicy({ required: true }),
      local,
    ).handleConnection(socket as never);
    expect(socket.disconnect).not.toHaveBeenCalled();
  });

  it('refuses a deactivated user (M9 D5)', async () => {
    const socket = makeSocket();
    await new MessagingGateway(
      auth({ id: 'ops-1', role: 'OPERATIONS_ADMIN', deactivatedAt: new Date() }),
      prisma,
      fakeSessionPolicy(),
      local,
    ).handleConnection(socket as never);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });

  it('refuses a staff link session under the passkey rule, not a passkey one', async () => {
    const fromLink = makeSocket();
    await new MessagingGateway(
      auth({ id: 'ops-1', role: 'OPERATIONS_ADMIN' }),
      prisma,
      fakeSessionPolicy({ required: true, passkeys: 1 }),
      local,
    ).handleConnection(fromLink as never);
    expect(fromLink.disconnect).toHaveBeenCalledWith(true);

    const fromPasskey = makeSocket();
    await new MessagingGateway(
      auth({ id: 'ops-1', role: 'OPERATIONS_ADMIN' }, 'passkey'),
      prisma,
      fakeSessionPolicy({ required: true, passkeys: 1 }),
      local,
    ).handleConnection(fromPasskey as never);
    expect(fromPasskey.disconnect).not.toHaveBeenCalled();
  });

  it('hands each message to the other API processes and emits theirs to its own sockets', () => {
    const fanout = new RecordingSocketFanout();
    const gateway = new MessagingGateway(
      auth({ id: 'ops-1', role: 'OPERATIONS_ADMIN' }),
      prisma,
      fakeSessionPolicy(),
      fanout,
    );
    const { server, emits } = recordingServer();
    gateway.server = server as never;
    gateway.afterInit();
    try {
      const event = {
        reservationId: 'r-1',
        message: {
          id: 'm-1',
          reservationId: 'r-1',
          sender: 'OPERATIONS' as const,
          body: 'Hola',
          readAt: null,
          createdAt: new Date().toISOString(),
        },
      };
      gateway.publish(event);
      expect(fanout.sent).toEqual([
        {
          namespace: 'conversations',
          emit: { room: 'reservation:r-1', event: 'message', data: event },
        },
      ]);

      fanout.arrive('conversations', {
        room: 'reservation:r-2',
        event: 'message',
        data: 'b',
      });
      fanout.arrive('conversations', { room: 'ops', event: 'message', data: 'c' });
      fanout.arrive('conversations', {
        room: 'reservation:r-2',
        event: 'escalation',
        data: 'd',
      });

      expect(emits).toEqual([
        { room: 'reservation:r-1', event: 'message', data: event },
        { room: 'reservation:r-2', event: 'message', data: 'b' },
      ]);
      expect(fanout.sent).toHaveLength(1);
    } finally {
      gateway.onModuleDestroy();
    }
  });
});
