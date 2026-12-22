/**
 * RPO-2.1: the answer of a route that asked a repository's Git host and got a failure (host-errors.ts), for the routes that
 * only read: 503 `unavailable` with `retryAfterSeconds` for "not now" (`details.reason`: `github_unavailable`,
 * `host_unavailable`, or `reading_files` while GitLab's list of files is being read), 404 when the repository or its default
 * branch is gone, 409 for a credential that cannot read it (`installation_suspended`, `installation_removed`,
 * `gitlab_access_unavailable`, or `missing_scope` with the scope's name). GitHub's are PLT-05's `githubUnavailable`.
 */
import { ApiError } from '../../http/errors.ts'
import { githubUnavailable } from '../../modules/git/handlers.ts'
import { TreeFailedError, TreeReadingError } from '../design-docs/tree-store.ts'
import { hostFailureOf } from './host-errors.ts'

const RETRY_AFTER_SECONDS = 30

const notNow = (reason: string, message: string, seconds: number) =>
  new ApiError('unavailable', message, { headers: { 'Retry-After': String(seconds) }, details: { reason, retryAfterSeconds: seconds } })

/** Seconds from `now` until `at` (at least 1), or the usual wait. */
const secondsUntil = (at: number | null, now: number) => (at === null ? RETRY_AFTER_SECONDS : Math.max(1, Math.ceil((at - now) / 1000)))

const gone = () => new ApiError('not_found', 'The repository or its default branch is not on its Git host.')
const missingScope = (scope: string) =>
  new ApiError('conflict', `The connection's token cannot read the repository (needs the ${scope} scope).`, { details: { reason: 'missing_scope', scope } })
const accessRefused = (message: string) => new ApiError('conflict', message, { details: { reason: 'gitlab_access_unavailable' } })

export function hostUnavailable(err: unknown, now: number): never {
  if (err instanceof ApiError) throw err
  if (err instanceof TreeReadingError) throw notNow('reading_files', 'The list of files of the repository is still being read. Try again in a moment.', secondsUntil(err.resumeAt, now))
  // the host was asked a moment ago: the same answer, without asking it again
  if (err instanceof TreeFailedError) {
    if (err.error === 'repository_removed') throw gone()
    if (err.error === 'missing_scope') throw missingScope('read_api')
    if (err.error === 'access_refused') throw accessRefused("GitLab refused the connection's token.")
    throw notNow('host_unavailable', 'The list of files of the repository could not be read. Try again later.', RETRY_AFTER_SECONDS)
  }
  const f = hostFailureOf(err)
  if (f?.kind === 'gone') throw gone()
  if (!f || f.provider === 'github') githubUnavailable(err, now)
  if (f.kind === 'scope') throw missingScope(f.scope)
  if (f.kind === 'access') throw accessRefused((err as Error).message)
  if (f.kind === 'rate_limited') throw notNow('host_unavailable', 'GitLab is limiting calls. Try again later.', secondsUntil(f.retryAt, now))
  if (f.kind === 'unavailable' && f.retry) throw notNow('host_unavailable', 'GitLab is not answering. Try again later.', secondsUntil(f.retryAt, now))
  throw err
}
