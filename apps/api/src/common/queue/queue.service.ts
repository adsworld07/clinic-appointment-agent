import { Global, Inject, Injectable, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { DelayedError, Queue, Worker, type Job, type JobsOptions } from 'bullmq';
import { ENV, type Env } from '../../config/env.js';

/** The background job queues. Each is processed by workers registered by the owning module. */
export const QUEUES = {
  /** Raw WhatsApp webhook deliveries → stored messages and status updates. */
  webhooks: 'webhooks',
  /** Messages to send to patients (retried with backoff). */
  outbound: 'outbound',
  /** A patient wrote something: let the AI receptionist answer (one at a time per conversation). */
  conversation: 'conversation',
  /** Appointment confirmations and reminders, scheduled for a future time. */
  notifications: 'notifications',
  /** Daily housekeeping: message retention, old webhook payloads. */
  maintenance: 'maintenance',
  /** Emails to clinic staff when a patient needs a person. */
  alerts: 'alerts',
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

const DEFAULTS: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 2_000 },
  removeOnComplete: { age: 24 * 3600, count: 5_000 },
  removeOnFail: { age: 14 * 24 * 3600 }, // failed jobs stay visible for two weeks (dead-letter view)
};

/**
 * Thin wrapper around BullMQ + Redis. Jobs survive restarts, retry with exponential backoff,
 * and can be de-duplicated with a job ID. Workers only start when RUN_WORKERS is true,
 * so the API and the workers can be scaled separately later.
 */
@Injectable()
export class QueueService implements OnApplicationShutdown {
  private readonly log = new Logger('Queue');
  private readonly queues = new Map<string, Queue>();
  private readonly workers: Worker[] = [];
  private readonly connections: Redis[] = [];

  constructor(@Inject(ENV) private readonly env: Env) {}

  private connection() {
    const c = new Redis(this.env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: false });
    c.on('error', (e) => this.log.error(`Redis: ${e.message}`));
    this.connections.push(c);
    return c;
  }

  queue(name: QueueName): Queue {
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, { connection: this.connection(), prefix: this.env.QUEUE_PREFIX!, defaultJobOptions: DEFAULTS });
      this.queues.set(name, q);
    }
    return q;
  }

  add<T extends object>(name: QueueName, jobName: string, data: T, opts: JobsOptions = {}) {
    return this.queue(name).add(jobName, data, opts);
  }

  /** Registers the processor for a queue (no-op when this process does not run workers). */
  process<T>(name: QueueName, handler: (job: Job<T>, token?: string) => Promise<unknown>, concurrency = 5) {
    if (!this.env.RUN_WORKERS) return;
    const w = new Worker<T>(name, handler, { connection: this.connection(), prefix: this.env.QUEUE_PREFIX!, concurrency });
    w.on('failed', (job, err) => this.log.warn(`${name}/${job?.name} failed (attempt ${job?.attemptsMade}): ${err.message}`));
    w.on('error', (err) => this.log.error(`${name} worker: ${err.message}`));
    this.workers.push(w);
  }

  /** Puts a running job back for later. Waiting for its turn is not a failure, so it does not use up an attempt. */
  async postpone(job: Job, token: string | undefined, delayMs: number): Promise<never> {
    await job.moveToDelayed(Date.now() + delayMs, token);
    throw new DelayedError();
  }

  private lockClient?: Redis;

  /**
   * Runs `fn` only if no other worker holds `key` (e.g. one AI reply at a time per conversation).
   * Returns false without running when the lock is still taken after `waitMs`. The lock is renewed while
   * `fn` runs, so a slow reply keeps it; it expires on its own only if this process dies.
   */
  async withLock(key: string, ttlMs: number, fn: () => Promise<void>, waitMs = 0): Promise<boolean> {
    this.lockClient ??= this.connection();
    const k = `${this.env.QUEUE_PREFIX}:lock:${key}`;
    const token = Math.random().toString(36).slice(2);
    const until = Date.now() + waitMs;
    while (!(await this.lockClient.set(k, token, 'PX', ttlMs, 'NX'))) {
      if (Date.now() >= until) return false;
      await new Promise((r) => setTimeout(r, 50));
    }
    const renew = setInterval(() => {
      this.lockClient!.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end", 1, k, token, ttlMs).catch((e: Error) => this.log.warn(`Lock not renewed: ${e.message}`));
    }, ttlMs / 3);
    try {
      await fn();
    } finally {
      clearInterval(renew);
      // Release only our own lock (it may have expired and been taken by someone else).
      await this.lockClient.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, k, token);
    }
    return true;
  }

  /** Counts per state, for the admin health view. */
  async stats() {
    const out: Record<string, Record<string, number>> = {};
    for (const name of Object.values(QUEUES)) {
      out[name] = await this.queue(name).getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed');
    }
    return out;
  }

  /** Waits until every queue is idle (used by tests). */
  async drain(timeoutMs = 15_000) {
    const until = Date.now() + timeoutMs;
    for (;;) {
      let busy = 0;
      for (const q of this.queues.values()) {
        const c = await q.getJobCounts('waiting', 'active', 'prioritized', 'waiting-children');
        busy += Object.values(c).reduce((a, b) => a + b, 0);
      }
      if (!busy) return;
      if (Date.now() > until) throw new Error('Queues did not drain in time');
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  async onApplicationShutdown() {
    await Promise.allSettled(this.workers.map((w) => w.close()));
    await Promise.allSettled([...this.queues.values()].map((q) => q.close()));
    await Promise.allSettled(this.connections.map((c) => c.quit()));
  }
}

@Global()
@Module({ providers: [QueueService], exports: [QueueService] })
export class QueueModule {}
