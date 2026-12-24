/**
 * RPO-2.1: what a Git host's failure means, whichever host it is, so that the link checks, the coverage, the path search
 * and the routes treat all hosts alike. `hostFailureOf` answers null for an error that is not a host's.
 *
 * - `rate_limited`: the host takes calls again at `retryAt`.
 * - `unavailable`: it did not answer, or answered with an error; `retry` when another attempt may work (`retryAt`: not
 *   before, a 5xx with `Retry-After`).
 * - `gone`: the repository, its branch or the commit is not there, or the credential does not see it (404); or the
 *   repository is turned off at Azure DevOps (403), which is the same to a reader until it is on again.
 * - `access`: the credential is refused, expired, or missing. `scope`: it is good but lacks a right (`scope`).
 * - `suspended`, `removed`: the state of GitHub's App installation.
 */
import { GitHubError, GitHubNotFoundError, GitHubRateLimitError, isGitHubUnavailable } from '../../modules/git/github/client.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from '../../modules/git/github/tokens.ts'
import { HostAccessError, HostRateLimitError, HostRequestError, HostScopeError, isConnectedHost, isRepositoryOff, type ConnectedHost } from './host-error-types.ts'

export type HostProvider = 'github' | ConnectedHost

export type HostFailure = { provider: HostProvider; status: number | null } & (
  | { kind: 'rate_limited'; retryAt: number }
  | { kind: 'unavailable'; retry: boolean; retryAt: number | null }
  | { kind: 'scope'; scope: string }
  | { kind: 'gone' | 'access' | 'suspended' | 'removed' }
)

export function hostFailureOf(err: unknown): HostFailure | null {
  if (err instanceof GitHubInstallationUnavailableError) return { provider: 'github', status: null, kind: err.reason === 'suspended' ? 'suspended' : 'removed' }
  if (err instanceof GitHubRateLimitError) return { provider: 'github', status: err.status, kind: 'rate_limited', retryAt: err.resetAt }
  if (err instanceof GitHubNotFoundError) return { provider: 'github', status: err.status, kind: 'gone' }
  if (err instanceof GitHubTokenRefusedError) return { provider: 'github', status: null, kind: 'unavailable', retry: false, retryAt: null }
  if (err instanceof GitHubError) return { provider: 'github', status: err.status, kind: 'unavailable', retry: isGitHubUnavailable(err), retryAt: null }
  if (err instanceof HostAccessError) return { provider: err.provider, status: err.reason === 'token_refused' ? 401 : null, kind: 'access' }
  if (err instanceof HostScopeError) return { provider: err.provider, status: 403, kind: 'scope', scope: err.scope }
  if (err instanceof HostRateLimitError) return { provider: err.provider, status: err.status, kind: 'rate_limited', retryAt: err.resetAt }
  if (err instanceof HostRequestError) {
    if (err.status === 404 || isRepositoryOff(err)) return { provider: err.provider, status: err.status, kind: 'gone' }
    return { provider: err.provider, status: err.status, kind: 'unavailable', retry: err.retryable, retryAt: err.retryAt }
  }
  return null
}

/** What a host's 404 is thrown as when the client answered null for it (the default branch is gone). */
export function goneError(provider: string, message: string): Error {
  return isConnectedHost(provider) ? new HostRequestError(provider, 'branches.get', 404, message, false) : new GitHubNotFoundError('repos.branch', 404, message)
}
