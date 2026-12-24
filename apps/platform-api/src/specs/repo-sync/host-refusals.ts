/**
 * RPO-2.1: the answer of a route that asked a repository's Git host and got a failure (host-errors.ts), for the routes that
 * only read: 503 `unavailable` with `retryAfterSeconds` for "not now" (`details.reason`: `github_unavailable`,
 * `host_unavailable`, or `reading_files` while the list of files of such a repository is being read), 404
 * when the repository or its default branch is gone, 409 for a credential that cannot read it (`installation_suspended`,
 * `installation_removed`, `<host>_access_unavailable`, or `missing_scope` with the name of
 * the scope or permission). GitHub's are PLT-05's `githubUnavailable`.
 */
import { ApiError } from '../../http/errors.ts'
import { githubUnavailable } from '../../modules/git/handlers.ts'
import { TreeFailedError, TreeReadingError } from '../design-docs/tree-store.ts'
import { CLOUD_SCOPES } from '../../modules/git/bitbucket/cloud.ts'
import { READ_PERMISSION } from './azure-host-client.ts'
import { HOST_NAMES, isConnectedHost, type ConnectedHost } from './host-error-types.ts'
import { hostFailureOf } from './host-errors.ts'

const RETRY_AFTER_SECONDS = 30

const notNow = (reason: string, message: string, seconds: number) =>
  new ApiError('unavailable', message, { headers: { 'Retry-After': String(seconds) }, details: { reason, retryAfterSeconds: seconds } })

/** Seconds from `now` until `at` (at least 1), or the usual wait. */
const secondsUntil = (at: number | null, now: number) => (at === null ? RETRY_AFTER_SECONDS : Math.max(1, Math.ceil((at - now) / 1000)))

const gone = () => new ApiError('not_found', 'The repository or its default branch is not on its Git host, or is turned off there.')
/** GitHub's lists fail for neither reason: its App has permissions that every installation accepted. */
const hostOf = (err: TreeFailedError): ConnectedHost => (isConnectedHost(err.provider) ? err.provider : 'gitlab')
/** The scope of a GitLab or Bitbucket token, or the permission on Azure DevOps, that reads a repository. */
const READING: Readonly<Record<ConnectedHost, string>> = { gitlab: 'read_api', azure_devops: READ_PERMISSION, bitbucket: CLOUD_SCOPES.read }
const missingScope = (host: ConnectedHost, scope: string) =>
  new ApiError('conflict', host === 'gitlab' ? `The connection's token cannot read the repository (needs the ${scope} scope).` : `The connection may not read the repository (needs the permission "${scope}" in ${HOST_NAMES[host]}).`, {
    details: { reason: 'missing_scope', scope },
  })
const accessRefused = (host: ConnectedHost, message: string) => new ApiError('conflict', message, { details: { reason: `${host}_access_unavailable` } })

export function hostUnavailable(err: unknown, now: number): never {
  if (err instanceof ApiError) throw err
  if (err instanceof TreeReadingError) throw notNow('reading_files', 'The list of files of the repository is still being read. Try again in a moment.', secondsUntil(err.resumeAt, now))
  // the host was asked a moment ago: the same answer, without asking it again
  if (err instanceof TreeFailedError) {
    if (err.error === 'repository_removed') throw gone()
    if (err.error === 'missing_scope') throw missingScope(hostOf(err), READING[hostOf(err)])
    if (err.error === 'access_refused') throw accessRefused(hostOf(err), `${HOST_NAMES[hostOf(err)]} refused the connection's credential.`)
    throw notNow('host_unavailable', 'The list of files of the repository could not be read. Try again later.', RETRY_AFTER_SECONDS)
  }
  const f = hostFailureOf(err)
  if (f?.kind === 'gone') throw gone()
  if (!f || f.provider === 'github') githubUnavailable(err, now)
  if (f.kind === 'scope') throw missingScope(f.provider, f.scope)
  if (f.kind === 'access') throw accessRefused(f.provider, (err as Error).message)
  if (f.kind === 'rate_limited') throw notNow('host_unavailable', `${HOST_NAMES[f.provider]} is limiting calls. Try again later.`, secondsUntil(f.retryAt, now))
  if (f.kind === 'unavailable' && f.retry) throw notNow('host_unavailable', `${HOST_NAMES[f.provider]} is not answering. Try again later.`, secondsUntil(f.retryAt, now))
  throw err
}
