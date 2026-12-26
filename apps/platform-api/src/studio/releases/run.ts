/** The check of a package, the reading of a report and the packing of a release (STU-8), in a process of their own. */
import { ApiError } from '../../http/errors.ts'
import { ChecksStopped, ChecksUnavailable } from '../../specs/checks/runner.ts'
import { needPlace } from '../reading/places.ts'
import { packageProcesses } from '../reading/pool.ts'
import type { ReleaseResult, ReleaseTask } from './tasks.ts'

/** The result. 400 when it takes too much time or memory, 503 when no process is free. */
export async function runRelease<T extends ReleaseTask>(task: T, processes = packageProcesses()): Promise<ReleaseResult<T>> {
  needPlace()
  try {
    return (await processes.run({ of: 'releases', ...task })) as ReleaseResult<T>
  } catch (error) {
    if (error instanceof ChecksStopped) throw new ApiError('validation_failed', 'Checking this package takes too much time or memory. Make its largest files smaller, or make two packages of it.', { details: { reason: 'too_long' } })
    if (error instanceof ChecksUnavailable) throw new ApiError('unavailable', 'The package could not be checked just now. Try again in a moment.', { details: { reason: 'reading_unavailable', retryAfterSeconds: 2 }, headers: { 'Retry-After': '2' } })
    throw error
  }
}
