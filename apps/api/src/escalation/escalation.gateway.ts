import { Inject, Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  OnGatewayConnection,
  WebSocketGateway,
  WebSocketServer,
  type OnGatewayInit,
} from '@nestjs/websockets';
import { UserRole } from '@ota/domain';
import type { IncomingHttpHeaders } from 'node:http';
import type { Server, Socket } from 'socket.io';

import { AuthService } from '../auth/auth.service';
import { SessionPolicy, sessionMayConnect } from '../auth/session-policy';
import { startSocketRecheck } from '../auth/socket-recheck';
import { SOCKET_ORIGIN_OPTIONS } from '../common/trusted-origins';
import { SOCKET_FANOUT } from '../realtime/realtime.tokens';
import type { SocketEmit, SocketFanout } from '../realtime/socket-fanout';
import type {
  DeskAlertEvent,
  EmergencyEvent,
  EscalationEvent,
  EscalationPublisher,
  WorkerMessageEvent,
} from './escalation.publisher';

const OPS_ROOM = 'ops';
const OPS_EVENTS: readonly string[] = ['escalation', 'worker-message'];
const OPS_ROLES: readonly string[] = [
  UserRole.OperationsAdmin,
  UserRole.AdministrativeSupport,
  UserRole.SuperAdmin,
];

/**
 * Real-time escalation channel for the operations desk. Clients connect to the
 * `ops` namespace from a trusted origin; the handshake is authenticated with
 * the Better Auth session cookie, and only operations roles whose session the guard would accept
 * (`SessionPolicy`, passkey rule included) may join, and a socket whose
 * session is refused later (idle lock, deactivation) is dropped within a
 * minute. Events mirror dispatch activity so
 * the dashboard can raise amber/red cues and offer click-to-call, and the desk's
 * acknowledgements and mutes so every open desk stops or resumes its cue.
 * Each event also goes to the other API processes' desks through the
 * `SocketFanout` (`docs/socket-fanout-plan.md`).
 */
@WebSocketGateway({ namespace: 'ops', ...SOCKET_ORIGIN_OPTIONS })
export class EscalationGateway
  implements EscalationPublisher, OnGatewayConnection, OnGatewayInit, OnModuleDestroy
{
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(EscalationGateway.name);
  private stopRecheck?: () => void;

  constructor(
    private readonly auth: AuthService,
    private readonly policy: SessionPolicy,
    @Inject(SOCKET_FANOUT) private readonly fanout: SocketFanout,
  ) {}

  afterInit(): void {
    this.fanout.onRemote('ops', (emit) => this.emitRemote(emit));
    this.stopRecheck = startSocketRecheck(
      this.server,
      this.auth,
      this.policy,
      this.logger,
    );
    this.logger.log('Escalation gateway ready on namespace /ops');
  }

  onModuleDestroy(): void {
    this.stopRecheck?.();
  }

  async handleConnection(client: Socket): Promise<void> {
    const session = await this.auth
      .getSession(client.handshake.headers as IncomingHttpHeaders)
      .catch(() => null);

    const role = session?.user.role ?? null;
    if (
      !session ||
      !role ||
      !OPS_ROLES.includes(role) ||
      !(await sessionMayConnect(this.policy, session, this.logger))
    ) {
      client.disconnect(true);
      return;
    }

    await client.join(OPS_ROOM);
  }

  publish(
    event: EscalationEvent | DeskAlertEvent | EmergencyEvent | WorkerMessageEvent,
  ): void {
    // A worker's message is not an alert: the alert strip re-reads on every
    // `escalation` event, so messages go out under their own name.
    const name = event.type === 'worker.message' ? 'worker-message' : 'escalation';
    this.server?.to(OPS_ROOM).emit(name, event);
    this.fanout.send('ops', { room: OPS_ROOM, event: name, data: event });
  }

  /** Another process's event, for this process's desks; only this gateway's own kinds. */
  private emitRemote({ room, event, data }: SocketEmit): void {
    if (room !== OPS_ROOM || !OPS_EVENTS.includes(event)) {
      return;
    }
    this.server?.to(room).emit(event, data);
  }
}
