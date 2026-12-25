/** The threads on which the tests of projects are read and run (EVL-4). They have their own, so that a save never waits for a file of 10,000 rows. */
import { ApiError } from '../../http/errors.ts'
import { ChecksStopped, ChecksUnavailable, createThreadRunner, type ThreadRunner } from '../../specs/checks/runner.ts'
import { hasPlace, needPlace } from '../reading/places.ts'
import type { TestsResult, TestsTask } from './tasks.ts'

/** 10,000 rows with letters take about five seconds. */
const TIMEOUT_MS = 25_000

export interface TestsThreads {
  /** The result, or null when it took too long. 503 when no thread is free. */
  run<T extends TestsTask>(task: T): Promise<TestsResult<T> | null>
  close(): void
}

export function createTestsThreads(options: { timeoutMs?: number; createWorker?: () => Worker } = {}): TestsThreads {
  const threads: ThreadRunner<TestsTask & { id: number }, unknown> = createThreadRunner({
    timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
    maxQueued: 32,
    workers: 2,
    createWorker: options.createWorker ?? (() => new Worker(new URL('./worker.ts', import.meta.url).href)),
    mayHoldConnection: hasPlace,
  })
  return {
    async run<T extends TestsTask>(task: T) {
      try {
        return (await threads.run(task)) as TestsResult<T>
      } catch (error) {
        if (error instanceof ChecksStopped) return null
        if (error instanceof ChecksUnavailable) throw new ApiError('unavailable', 'The tests could not be read just now. Try again in a moment.', { details: { reason: 'reading_unavailable', retryAfterSeconds: 2 }, headers: { 'Retry-After': '2' } })
        throw error
      }
    },
    close: () => threads.close(),
  }
}

let shared: TestsThreads | null = null
/** The threads of this process. They start with the first task. */
export function testsThreads(): TestsThreads {
  needPlace()
  return (shared ??= createTestsThreads())
}
/** Stops the threads (shutdown and tests). */
export function closeTestsThreads(): void {
  shared?.close()
  shared = null
}
