import {
  Global,
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';

import { SOCKET_FANOUT } from './realtime.tokens';
import {
  createSocketFanout,
  socketFanoutSettingFromEnv,
  type SocketFanout,
} from './socket-fanout';

/**
 * Closes the fanout's Redis connections after the HTTP server and the gateways
 * have drained; never from a SIGTERM listener (`common/graceful-shutdown.ts`).
 */
@Injectable()
export class SocketFanoutShutdown implements OnApplicationShutdown {
  constructor(@Inject(SOCKET_FANOUT) private readonly fanout: SocketFanout) {}

  async onApplicationShutdown(): Promise<void> {
    await this.fanout.close();
  }
}

/**
 * Live updates across API processes (`docs/socket-fanout-plan.md`). A bad
 * `SOCKET_FANOUT` throws while Nest builds the app, so the API refuses to start.
 */
@Global()
@Module({
  providers: [
    {
      provide: SOCKET_FANOUT,
      useFactory: (): SocketFanout => createSocketFanout(socketFanoutSettingFromEnv()),
    },
    SocketFanoutShutdown,
  ],
  exports: [SOCKET_FANOUT],
})
export class RealtimeModule {}
