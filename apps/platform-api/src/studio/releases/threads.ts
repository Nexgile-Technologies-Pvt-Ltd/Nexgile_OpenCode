/** The threads on which packages are checked, reports are read and releases are packed (STU-8). They have their own, so that a save never waits for one. */
import { ApiError } from '../../http/errors.ts'
import { ChecksStopped, ChecksUnavailable, createThreadRunner, type ThreadRunner } from '../../specs/checks/runner.ts'
import { hasPlace, needPlace } from '../reading/places.ts'
import type { ReleaseResult, ReleaseTask } from './tasks.ts'

/** The check of a package of 20 MB takes about as long as reading it. */
const TIMEOUT_MS = 25_000

export interface ReleaseThreads {
  /** The result. 422 when it takes too long, 503 when no thread is free. */
  run<T extends ReleaseTask>(task: T): Promise<ReleaseResult<T>>
  close(): void
}

export function createReleaseThreads(options: { timeoutMs?: number; createWorker?: () => Worker } = {}): ReleaseThreads {
  const threads: ThreadRunner<ReleaseTask & { id: number }, unknown> = createThreadRunner({
    timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
    maxQueued: 32,
    workers: 2,
    createWorker: options.createWorker ?? (() => new Worker(new URL('./worker.ts', import.meta.url).href)),
    mayHoldConnection: hasPlace,
  })
  return {
    async run<T extends ReleaseTask>(task: T) {
      try {
        return (await threads.run(task)) as ReleaseResult<T>
      } catch (error) {
        if (error instanceof ChecksStopped) throw new ApiError('validation_failed', 'Checking this package takes too long. Make its largest files smaller.', { details: { reason: 'too_long' } })
        if (error instanceof ChecksUnavailable) throw new ApiError('unavailable', 'The package could not be checked just now. Try again in a moment.', { details: { reason: 'reading_unavailable', retryAfterSeconds: 2 }, headers: { 'Retry-After': '2' } })
        throw error
      }
    },
    close: () => threads.close(),
  }
}

let shared: ReleaseThreads | null = null
/** The threads of this process. They start with the first task. */
export function releaseThreads(): ReleaseThreads {
  needPlace()
  return (shared ??= createReleaseThreads())
}
/** Stops the threads (shutdown and tests). */
export function closeReleaseThreads(): void {
  shared?.close()
  shared = null
}
