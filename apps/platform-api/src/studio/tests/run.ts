/** The tests of projects are read and run in a process of their own (EVL-4), so that nobody waits for a file of 10,000 rows. */
import { ApiError } from '../../http/errors.ts'
import { ChecksStopped, ChecksUnavailable } from '../../specs/checks/runner.ts'
import { needPlace } from '../reading/places.ts'
import { packageProcesses } from '../reading/pool.ts'
import type { TestsResult, TestsTask } from './tasks.ts'

/** The result, or null when it took too much time or memory. 503 when no process is free. */
export async function runTests<T extends TestsTask>(task: T, processes = packageProcesses()): Promise<TestsResult<T> | null> {
  needPlace()
  try {
    return (await processes.run({ of: 'tests', ...task })) as TestsResult<T>
  } catch (error) {
    if (error instanceof ChecksStopped) return null
    if (error instanceof ChecksUnavailable) throw new ApiError('unavailable', 'The tests could not be read just now. Try again in a moment.', { details: { reason: 'reading_unavailable', retryAfterSeconds: 2 }, headers: { 'Retry-After': '2' } })
    throw error
  }
}
