import { Queue, Worker, type Job } from 'bullmq';

import { parseRedisUrl, startWorker } from '../common/redis';
import type { DispatchScheduler, DispatchTimeoutHandler } from './dispatch.scheduler';

const QUEUE_NAME = 'dispatch';
const TIMEOUT_JOB = 'dispatch-timeout';

interface TimeoutJobData {
  serviceItemId: string;
  /** ISO time of the offer's deadline. */
  deadline: string;
}

/** One timer per offer, so a re-offer never shares its predecessor's job. */
function timeoutJobId(serviceItemId: string, deadline: Date): string {
  return `${serviceItemId}-${deadline.getTime()}`;
}

/**
 * BullMQ-backed scheduler. The worker runs in-process, from the moment the
 * dispatch service registers its timeout handler: a timeout that fell due while
 * no API was up waits in the queue until then. The job id makes scheduling the
 * same offer twice idempotent.
 */
export class BullmqDispatchScheduler implements DispatchScheduler {
  private readonly queue: Queue<TimeoutJobData>;
  private readonly worker: Worker<TimeoutJobData>;
  private handler?: DispatchTimeoutHandler;

  constructor(redisUrl: string, queueName: string = QUEUE_NAME) {
    const connection = parseRedisUrl(redisUrl);
    this.queue = new Queue<TimeoutJobData>(queueName, { connection });
    this.worker = new Worker<TimeoutJobData>(
      queueName,
      async (job: Job<TimeoutJobData>) => {
        if (this.handler) {
          await this.handler(job.data.serviceItemId, new Date(job.data.deadline));
        }
      },
      { connection, autorun: false },
    );
  }

  setTimeoutHandler(handler: DispatchTimeoutHandler): void {
    this.handler = handler;
    startWorker(this.worker);
  }

  async scheduleTimeout(serviceItemId: string, deadline: Date): Promise<void> {
    await this.queue.add(
      TIMEOUT_JOB,
      { serviceItemId, deadline: deadline.toISOString() },
      {
        delay: Math.max(0, deadline.getTime() - Date.now()),
        jobId: timeoutJobId(serviceItemId, deadline),
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  }

  async cancelTimeout(serviceItemId: string, deadline: Date): Promise<void> {
    // Unlike `job.remove()`, this does not throw when a worker holds the job.
    await this.queue.remove(timeoutJobId(serviceItemId, deadline));
  }

  async close(): Promise<void> {
    await this.worker.close();
    await this.queue.close();
  }
}
