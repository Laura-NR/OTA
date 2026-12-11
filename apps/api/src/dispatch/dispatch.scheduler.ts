export const DISPATCH_SCHEDULER = 'ota:dispatch-scheduler';

/** `deadline` is the deadline of the offer the timer was set for. */
export type DispatchTimeoutHandler = (
  serviceItemId: string,
  deadline: Date,
) => Promise<void>;

/**
 * Schedules and cancels dispatch timeout jobs, one per offer: a service item and
 * the deadline it was offered with. Cancelling a timer that is already being
 * handled does nothing, so the handler decides whether the offer still stands.
 * The dispatch service depends only on this interface, so tests run without
 * Redis and the queue implementation can change independently.
 */
export interface DispatchScheduler {
  setTimeoutHandler(handler: DispatchTimeoutHandler): void;
  scheduleTimeout(serviceItemId: string, deadline: Date): Promise<void>;
  cancelTimeout(serviceItemId: string, deadline: Date): Promise<void>;
  close(): Promise<void>;
}

/** Used in tests and when no queue backend is configured. */
export class NoopDispatchScheduler implements DispatchScheduler {
  setTimeoutHandler(): void {
    // no-op
  }

  async scheduleTimeout(): Promise<void> {
    // no-op
  }

  async cancelTimeout(): Promise<void> {
    // no-op
  }

  async close(): Promise<void> {
    // no-op
  }
}
