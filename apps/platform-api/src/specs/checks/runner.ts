/**
 * Runs the checks of SPC-08 step 8 off the event loop: a few worker threads (`worker.ts`), one run each at a time.
 * A run that takes longer than {@link CHECKS_RUN_TIMEOUT_MS} is stopped (its thread is ended and a new one started),
 * so a crafted document can neither hold a request for PLT-01's 30 s nor slow the API for everyone else. Results are
 * kept per set of document revisions ({@link ChecksCache}): findings, never document text beyond what a finding
 * quotes, and a revision that changes is simply never asked for again.
 *
 * The threads themselves know nothing of the checks ({@link createThreadRunner}): the readings and comparisons of API
 * contracts (DSI-1, `../contracts/runner.ts`) run on threads of their own the same way.
 */
import { openTransaction } from '@nexgile/db'
import type { SpecCheckFile, SpecChecksOptions, SpecChecksResult } from '@nexgile/spec-model/checks'
import type { ChecksWorkerRequest } from './worker.ts'

/** One run's longest time (Proposed in the issue: 2 s). */
export const CHECKS_RUN_TIMEOUT_MS = 2000
/** Worker threads. Each takes one run at a time. */
export const CHECKS_WORKERS = 2
/** Runs that may wait for a thread; more answer 503 at once. */
export const CHECKS_MAX_QUEUED = 32
/** Results kept (each a few KB of findings). */
export const CHECKS_CACHE_ENTRIES = 256

/** The run took more time or memory than it may and was stopped. */
export class ChecksStopped extends Error {
  constructor(readonly durationMs: number) {
    super('The checks took too long and were stopped.')
    this.name = 'ChecksStopped'
  }
}

/** The checks could not run: the thread failed, or too many runs are waiting. */
export class ChecksUnavailable extends Error {
  constructor(readonly reason: 'failed' | 'busy' | 'closed') {
    super(`The checks are unavailable (${reason}).`)
    this.name = 'ChecksUnavailable'
  }
}

export interface ChecksRunner {
  run(files: SpecCheckFile[], options: Omit<SpecChecksOptions, 'secrets' | 'compareMeanings'>, test?: { fault?: 'throw' | 'hang' }): Promise<SpecChecksResult>
  close(): void
}

/** What does the work of a slot: a worker thread, or something that looks like one (`studio/reading/process.ts`). */
export interface RunnerWorker {
  postMessage(request: unknown): void
  terminate(): void
  /** False: it has to start first, before it can take a request. A thread has started as soon as it is there. */
  readonly isWarm?: boolean
  onmessage: ((event: MessageEvent) => void) | null
  /** With the message `TOO_MUCH`: this request needs more than it may have, so asking again does not help. */
  onerror: ((event: ErrorEvent) => void) | null
}
export const TOO_MUCH = 'too much'

/** Runs requests on worker threads: the request's `id` comes back with `{ ok: true, result }` or `{ ok: false }`. */
export interface ThreadRunner<Request extends { id: number }, Result> {
  run(request: Omit<Request, 'id'>): Promise<Result>
  close(): void
}

interface Job<Request, Result> {
  request: Request
  resolve: (result: Result) => void
  reject: (error: Error) => void
}

interface Slot<Request, Result> {
  worker: RunnerWorker | null
  job: Job<Request, Result> | null
  timer: ReturnType<typeof setTimeout> | null
  startedAt: number
}

export interface ChecksRunnerOptions {
  timeoutMs?: number
  workers?: number
  maxQueued?: number
  /** For tests: the worker to start (default: `worker.ts`). */
  createWorker?: () => Worker
}

interface ThreadRunnerOptions extends Required<Omit<ChecksRunnerOptions, 'createWorker'>> {
  createWorker: () => RunnerWorker
  /**
   * Whether the caller may wait for a thread although its transaction is open. By default nobody may: the wait holds one of the connections
   * that all organisations share, and a few dozen people at once leave none for anybody else (#1554). Read, close, then wait.
   */
  mayHoldConnection?: () => boolean
}

export function createChecksRunner(options: ChecksRunnerOptions = {}): ChecksRunner {
  const threads = createThreadRunner<ChecksWorkerRequest, SpecChecksResult>({
    timeoutMs: options.timeoutMs ?? CHECKS_RUN_TIMEOUT_MS,
    maxQueued: options.maxQueued ?? CHECKS_MAX_QUEUED,
    workers: options.workers ?? CHECKS_WORKERS,
    createWorker: options.createWorker ?? (() => new Worker(new URL('./worker.ts', import.meta.url).href)),
  })
  return {
    run: (files, runOptions, test) => threads.run({ files, options: runOptions, ...(test?.fault ? { fault: test.fault } : {}) }),
    close: threads.close,
  }
}

export function createThreadRunner<Request extends { id: number }, Result>(options: ThreadRunnerOptions): ThreadRunner<Request, Result> {
  const { timeoutMs, maxQueued, createWorker } = options
  const slots: Array<Slot<Request, Result>> = Array.from({ length: options.workers }, () => ({ worker: null, job: null, timer: null, startedAt: 0 }))
  const queue: Array<Job<Request, Result>> = []
  let nextId = 1
  let closed = false

  const stopped = (slot: Slot<Request, Result>) => new ChecksStopped(Math.round(performance.now() - slot.startedAt))
  const finish = (slot: Slot<Request, Result>) => {
    if (slot.timer) clearTimeout(slot.timer)
    slot.timer = null
    slot.job = null
    pump()
  }

  const end = (slot: Slot<Request, Result>) => {
    slot.worker?.terminate()
    slot.worker = null
  }

  const start = (slot: Slot<Request, Result>): RunnerWorker => {
    const worker = createWorker()
    // the threads never keep the process running on their own (shutdown, tests)
    ;(worker as RunnerWorker & { unref?: () => void }).unref?.()
    worker.onmessage = (event: MessageEvent) => {
      const message = event.data as { id: number; ok: boolean; result?: Result; error?: string }
      const job = slot.job
      if (!job || job.request.id !== message.id) return
      if (message.ok) job.resolve(message.result!)
      else job.reject(new ChecksUnavailable('failed'))
      finish(slot)
    }
    worker.onerror = ({ message }) => {
      const job = slot.job
      end(slot)
      if (job) {
        job.reject(message === TOO_MUCH ? stopped(slot) : new ChecksUnavailable('failed'))
        finish(slot)
      }
    }
    slot.worker = worker
    return worker
  }

  const isWarm = ({ worker }: Slot<Request, Result>): boolean => worker !== null && worker.isWarm !== false
  const pump = () => {
    // one that runs already takes the next request: to start another one takes longer than most requests
    for (const slot of [...slots.filter(isWarm), ...slots.filter((one) => !isWarm(one))]) {
      if (slot.job || queue.length === 0 || closed) continue
      const job = queue.shift()!
      slot.job = job
      slot.startedAt = performance.now()
      slot.timer = setTimeout(() => {
        // a thread busy in a run cannot be interrupted: end it and start another for the next run
        end(slot)
        job.reject(stopped(slot))
        finish(slot)
      }, timeoutMs)
      try {
        ;(slot.worker ?? start(slot)).postMessage(job.request)
      } catch {
        end(slot)
        job.reject(new ChecksUnavailable('failed'))
        finish(slot)
      }
    }
  }

  return {
    run(request) {
      const open = openTransaction()
      // a mistake of the program: a test finds it, and a customer's request goes on
      if (open !== null && process.env.NODE_ENV === 'test' && !options.mayHoldConnection?.()) return Promise.reject(new Error(`The transaction ${open} waits for a thread. Read first, and wait when it is closed.`))
      if (closed) return Promise.reject(new ChecksUnavailable('closed'))
      if (queue.length >= maxQueued) return Promise.reject(new ChecksUnavailable('busy'))
      return new Promise<Result>((resolve, reject) => {
        queue.push({ request: { ...request, id: nextId++ } as Request, resolve, reject })
        pump()
      })
    },
    close() {
      closed = true
      for (const job of queue.splice(0)) job.reject(new ChecksUnavailable('closed'))
      for (const slot of slots) {
        if (slot.timer) clearTimeout(slot.timer)
        slot.job?.reject(new ChecksUnavailable('closed'))
        slot.job = null
        end(slot)
      }
    },
  }
}

/** The last results by key (least recently used goes first). */
export class ResultCache<Result> {
  private readonly entries = new Map<string, Result>()
  private readonly running = new Map<string, Promise<Result>>()

  constructor(private readonly max: number) {}

  get(key: string): Result | undefined {
    const hit = this.entries.get(key)
    if (hit === undefined) return undefined
    this.entries.delete(key)
    this.entries.set(key, hit)
    return hit
  }

  set(key: string, result: Result): void {
    this.entries.delete(key)
    this.entries.set(key, result)
    while (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value!)
  }

  /** The result kept, or the one that somebody waits for already; undefined when nobody asked yet. */
  going(key: string): Promise<Result> | undefined {
    const kept = this.get(key)
    return kept === undefined ? this.running.get(key) : Promise.resolve(kept)
  }

  /** The result of one run for everybody who asks for it at the same time. A run that failed is not kept. */
  once(key: string, run: () => Promise<Result>): Promise<Result> {
    const going = this.going(key)
    if (going) return going
    const started = Promise.resolve()
      .then(run)
      .then((result) => {
        this.set(key, result)
        return result
      })
      .finally(() => this.running.delete(key))
    this.running.set(key, started)
    return started
  }

  get size(): number {
    return this.entries.size
  }
}

/** The checks' results per set of document revisions. */
export class ChecksCache extends ResultCache<SpecChecksResult> {
  constructor(max = CHECKS_CACHE_ENTRIES) {
    super(max)
  }
}
