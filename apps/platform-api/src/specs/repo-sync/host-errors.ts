/**
 * RPO-2.1: what a Git host's failure means, whichever host it is, so that the link checks, the coverage, the path search
 * and the routes treat GitHub's and GitLab's alike. `hostFailureOf` answers null for an error that is not a host's.
 *
 * - `rate_limited`: the host takes calls again at `retryAt`.
 * - `unavailable`: it did not answer, or answered with an error; `retry` when another attempt may work (`retryAt`: not
 *   before, a 5xx with `Retry-After`).
 * - `gone`: the repository, its branch or the commit is not there, or the credential does not see it (404).
 * - `access`: the credential is refused, expired, or missing. `scope`: it is good but lacks a right (`scope`).
 * - `suspended`, `removed`: the state of GitHub's App installation.
 */
import { GitHubError, GitHubNotFoundError, GitHubRateLimitError, isGitHubUnavailable } from '../../modules/git/github/client.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from '../../modules/git/github/tokens.ts'
import { GitLabAccessError, GitLabHostRateLimitError, GitLabHostRequestError, GitLabScopeError } from './gitlab-host-client.ts'

export type HostProvider = 'github' | 'gitlab'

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
  if (err instanceof GitLabAccessError) return { provider: 'gitlab', status: err.reason === 'token_refused' ? 401 : null, kind: 'access' }
  if (err instanceof GitLabScopeError) return { provider: 'gitlab', status: 403, kind: 'scope', scope: err.scope }
  if (err instanceof GitLabHostRateLimitError) return { provider: 'gitlab', status: err.status, kind: 'rate_limited', retryAt: err.resetAt }
  if (err instanceof GitLabHostRequestError) {
    if (err.status === 404) return { provider: 'gitlab', status: 404, kind: 'gone' }
    return { provider: 'gitlab', status: err.status, kind: 'unavailable', retry: err.retryable, retryAt: err.retryAt }
  }
  return null
}

/** What a host's 404 is thrown as when the client answered null for it (the default branch is gone). */
export function goneError(provider: string, message: string): Error {
  return provider === 'gitlab' ? new GitLabHostRequestError('branches.get', 404, message, false) : new GitHubNotFoundError('repos.branch', 404, message)
}
