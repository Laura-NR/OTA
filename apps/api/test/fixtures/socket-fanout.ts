import type {
  RemoteEmitHandler,
  SocketEmit,
  SocketFanout,
  SocketNamespace,
} from '../../src/realtime/socket-fanout';

/** Records what a gateway sends and lets a test play another process's emit. */
export class RecordingSocketFanout implements SocketFanout {
  readonly sent: { namespace: SocketNamespace; emit: SocketEmit }[] = [];
  private readonly handlers = new Map<SocketNamespace, RemoteEmitHandler>();

  send(namespace: SocketNamespace, emit: SocketEmit): void {
    this.sent.push({ namespace, emit });
  }

  onRemote(namespace: SocketNamespace, handler: RemoteEmitHandler): void {
    this.handlers.set(namespace, handler);
  }

  async close(): Promise<void> {
    // nothing to close
  }

  /** Another API process's emit arriving in `namespace`. */
  arrive(namespace: SocketNamespace, emit: SocketEmit): void {
    this.handlers.get(namespace)?.(emit);
  }
}

/** A gateway server double: records room emits. */
export function recordingServer() {
  const emits: { room: string; event: string; data: unknown }[] = [];
  return {
    emits,
    server: {
      to: (room: string) => ({
        emit: (event: string, data: unknown) => {
          emits.push({ room, event, data });
          return true;
        },
      }),
      fetchSockets: async () => [],
    },
  };
}
