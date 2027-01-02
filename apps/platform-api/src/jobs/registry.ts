/**
 * Job kinds of the worker role. Each kind is registered once with its handler and a sample payload; a recurring
 * kind also gives `schedule`. Later issues register their own kinds here (for example PLT-10's `audit.seal`):
 *
 *   registerJobKind('audit.seal', { handler: async (payload, ctx) => { ... }, samplePayload: { org_id: '…' } })
 *
 * Payloads hold ids, never secrets: registry.test.ts passes every sample payload through `redactSensitiveValues`
 * and expects no change. A handler that throws is retried with backoff (`min(2^attempts × 10 s, 1 h)`) and the
 * job is `dead` after its last attempt. Delivery is at least once: a handler must be safe to run twice.
 */
import { JOB_KIND, type Db, type JobQueue } from '@nexgile/db'
import type { Logger } from '../observability/logger.ts'

export interface JobContext {
  jobId: string
  kind: string
  /** The job's organisation; null for a platform job. Use `db.withOrg(orgId, …)` for its rows. */
  orgId: string | null
  /** 1 for the first run. */
  attempt: number
  maxAttempts: number
  /** Bound to job_id and kind. */
  log: Logger
  /** Aborted when this worker lost the job (its lock passed to another worker). */
  signal: AbortSignal
  db: Db
  queue: JobQueue
  /** The worker's clock (a fake one in tests). */
  now(): Date
}

export type JobHandler = (payload: Record<string, unknown>, ctx: JobContext) => Promise<void>

/**
 * Thrown by a handler that must wait until a known time before its next attempt (a GitHub rate limit's reset time,
 * PLT-05): the job fails like any other (it counts as an attempt), and runs again at `retryAt` (at most 24 hours
 * ahead) instead of after the usual backoff. `isNotCounted`: it did nothing wrong and waits for something that ends by
 * itself, so this was no attempt; from the job's second day on it is one.
 */
export class RetryJobAt extends Error {
  constructor(
    readonly retryAt: Date,
    message: string,
    readonly isNotCounted = false,
  ) {
    super(message)
    this.name = 'RetryJobAt'
  }
}

/**
 * Places that kinds share, for long work in the background (SRC-5): a worker runs at most `most(concurrency)` of their
 * jobs at a time, and takes them only after every other job that is due, so the rest of its places stay free; where the
 * others never end, they have one place of eight (LATER_MS of worker.ts). Kinds share places by giving the same object.
 */
export interface JobPlaces {
  /** Of the worker's PLATFORM_JOBS_CONCURRENCY places. */
  most(concurrency: number): number
  /**
   * EAS-4: these are no work for later. They are taken before the others, while they leave them a place: a job that could only wait for
   * something that few can have at a time (a converter) then waits in the queue, where whoever comes with one is not behind a hundred.
   */
  isFirst?: boolean
  /**
   * LST-4: somebody waits for these as for a job without places of its own, and only their length keeps them to some of the places: of both, those go
   * first that got nothing for longer. Behind all others they would stand still for as long as a noisy sender keeps the line of those full.
   */
  isInTurn?: boolean
  /**
   * LST: these jobs wait for somebody outside (a customer's machine, Git server or address, a model), and nothing of this computer keeps them to their places.
   * Where slow ones hold them all, the other organisations get places beside them (worker.ts).
   */
  isWaiting?: boolean
}

export interface JobKindDefinition {
  handler: JobHandler
  /** A realistic payload, checked by the redaction test. */
  samplePayload: Record<string, unknown>
  /** A recurring kind: enqueued once per period across every worker instance. */
  schedule?: { everySeconds: number; payload?: Record<string, unknown> }
  /** Attempts before the job is dead (default 8). */
  maxAttempts?: number
  /** Absent: the kind takes any free place of the worker. */
  places?: JobPlaces
  /**
   * CTL-9: this work is done also for an organisation that took its own key away, because it reads nothing of it: it stops a machine, or deletes. All
   * other work of such an organisation waits until the key is back.
   */
  evenLocked?: true
}

export class JobRegistry {
  private readonly kinds = new Map<string, JobKindDefinition>()

  register(kind: string, definition: JobKindDefinition): void {
    if (!JOB_KIND.test(kind)) throw new Error(`Job kind must look like "area.action": ${kind}`)
    if (this.kinds.has(kind)) throw new Error(`Job kind registered twice: ${kind}`)
    if (typeof definition.handler !== 'function') throw new Error(`Job kind ${kind} has no handler`)
    if (!definition.samplePayload || typeof definition.samplePayload !== 'object') throw new Error(`Job kind ${kind} has no samplePayload`)
    if (definition.schedule && (!Number.isInteger(definition.schedule.everySeconds) || definition.schedule.everySeconds < 1)) {
      throw new Error(`Job kind ${kind}: schedule.everySeconds must be a whole number of at least 1`)
    }
    this.kinds.set(kind, definition)
  }

  get(kind: string): JobKindDefinition | undefined {
    return this.kinds.get(kind)
  }

  has(kind: string): boolean {
    return this.kinds.has(kind)
  }

  get names(): string[] {
    return [...this.kinds.keys()]
  }

  entries(): Array<[string, JobKindDefinition]> {
    return [...this.kinds.entries()]
  }
}

/** The process-wide registry the worker role runs. */
export const defaultJobRegistry = new JobRegistry()

export function registerJobKind(kind: string, definition: JobKindDefinition): void {
  defaultJobRegistry.register(kind, definition)
}
