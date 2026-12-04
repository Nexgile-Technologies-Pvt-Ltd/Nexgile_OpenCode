/**
 * The GitHub token broker (RUN-03 step 2): the one place the runner gets its GitHub App installation token, from
 * PLT-15's `POST /internal/v1/runner/git-credentials` (PLT-05 mints it). Git (through the credential socket), the
 * `gh` wrapper and the engine's PR watcher all ask it.
 *
 * - Cached; refreshed when less than 5 minutes remain; one request in flight at a time.
 * - On failure the cached token is kept while it is valid, and the next try waits a jittered backoff from 1 s to
 *   60 s; when no valid token remains, callers get `GitHubAccessError` with the text people see in Git's output.
 * - The token is never logged: `github.token_refresh` carries the result, `expiresAt` and the repository count, and
 *   every token is registered with the log redaction (`registerSecretValue`) as soon as it arrives.
 * - No length is assumed for a token (GitHub's stateless `ghs_<app id>_<JWT>` tokens are longer than 40).
 *
 * `allows(owner/name)` answers from the workspace's connected list (PLT-15's `register` and `workspace` answers),
 * case-insensitive: the credential socket gives a token only for those, even when the token would allow more.
 * A new list naming a repository the cached token does not cover makes the next `get()` ask for a new token (an
 * installation token covers the repositories it was minted for), keeping the cached one if that fails.
 */
import { GitCredentialsResponse, WorkspaceInfo, type GitCredential, type GitHubCredential } from '@nexgile/platform-client/internal'
import { logEvent, registerSecretValue } from '../log.ts'
import { PlatformApiError, type PlatformApi } from '../platform-api.ts'
import type { GitHubHost } from './host.ts'

export const UNAVAILABLE_MESSAGE = 'GitHub access is not available right now (the platform could not be reached). Try again in a minute.'
/** The platform answered, with no credential for this runner's GitHub host (no repository connected). */
export const NO_CREDENTIALS_MESSAGE = 'This cloud workspace has no GitHub access: connect a repository to it first.'
/** Refresh when less than this is left. */
export const REFRESH_BEFORE_MS = 5 * 60 * 1000
export const MIN_BACKOFF_MS = 1_000
export const MAX_BACKOFF_MS = 60_000

export interface GitHubAccess {
  token: string
  /** Milliseconds since the epoch. */
  expiresAt: number
  /** `owner/name` values the token covers. */
  repositories: string[]
  botLogin: string
  commitIdentity: { name: string; email: string }
}


/** A GitHub entry of `git-credentials` (the others are GitLab's and generic hosts', PLT-06). */
export function isGitHubCredential(c: GitCredential): c is GitHubCredential {
  return c.provider === 'github'
}

export class GitHubAccessError extends Error {
  constructor(message: string, readonly code: 'platform_unavailable' | 'no_credentials') {
    super(message)
    this.name = 'GitHubAccessError'
  }
}

export interface TokenBrokerOptions {
  api: PlatformApi
  /** The runner's session token (PLT-15). */
  sessionToken: () => string
  host: GitHubHost
  now?: () => number
  random?: () => number
  /** Called after each new token (the gitconfig identity and the PR watcher's bot login follow it). */
  onAccess?: (access: GitHubAccess) => void
  /** RUN-19: every answer, GitLab's and generic hosts' entries included (`GitHostTokens.accept`). */
  onAnswer?: (answer: GitCredentialsResponse) => void
}

export class GitHubTokenBroker {
  private access: GitHubAccess | null = null
  private inflight: Promise<GitHubAccess> | null = null
  private failures = 0
  private nextTryAt = 0
  private lastError = new GitHubAccessError(UNAVAILABLE_MESSAGE, 'platform_unavailable')
  private connected = new Set<string>()
  /** The connected list changed to one the cached token does not cover. */
  private stale = false
  private readonly now: () => number
  private readonly random: () => number

  constructor(private readonly opts: TokenBrokerOptions) {
    this.now = opts.now ?? Date.now
    this.random = opts.random ?? Math.random
  }

  /** A valid token, refreshed when less than 5 minutes remain. */
  async get(): Promise<GitHubAccess> {
    const now = this.now()
    const cached = this.access
    if (cached && !this.stale && cached.expiresAt - now > REFRESH_BEFORE_MS) return cached
    if (this.inflight) return this.inflight
    if (now < this.nextTryAt) {
      if (cached && cached.expiresAt > now) return cached
      throw this.lastError
    }
    const attempt = this.refresh().finally(() => { this.inflight = null })
    this.inflight = attempt
    return attempt
  }

  /** The last token, if any, without a request (for the status's `tokenExpiresAt`). */
  current(): GitHubAccess | null {
    return this.access
  }

  /** Whether `owner/name` is in the workspace's connected list (case-insensitive). */
  allows(nameWithOwner: string): boolean {
    return this.connected.has(nameWithOwner.toLowerCase())
  }

  /** Sets the connected list (from `register`, or a `workspace` answer). */
  setConnected(names: Iterable<string>): void {
    const next = new Set([...names].map(n => n.toLowerCase()))
    const changed = next.size !== this.connected.size || [...next].some(n => !this.connected.has(n))
    this.connected = next
    if (changed && this.access) {
      const covered = new Set(this.access.repositories.map(r => r.toLowerCase()))
      if ([...next].some(n => !covered.has(n))) this.stale = true
    }
  }

  /** `GET /internal/v1/runner/workspace` (PLT-15): the workspace's repositories now; updates the connected list. */
  async refreshRepositories(): Promise<WorkspaceInfo> {
    const info = await this.opts.api.call({ method: 'GET', route: 'workspace', token: this.opts.sessionToken(), schema: WorkspaceInfo })
    this.setConnected(info.repositories.map(r => r.fullName))
    return info
  }

  private async refresh(): Promise<GitHubAccess> {
    const started = this.now()
    let entry: GitHubCredential | undefined
    try {
      const answer = await this.opts.api.call({ method: 'POST', route: 'git-credentials', token: this.opts.sessionToken(), body: {}, schema: GitCredentialsResponse })
      for (const c of answer.credentials) registerSecretValue(c.token)
      // RUN-19: GitLab's and generic hosts' entries go to GitHostTokens; this broker serves GitHub's host only
      try {
        this.opts.onAnswer?.(answer)
      } catch { /* the GitHub entry is still used */ }
      entry = answer.credentials.find((c): c is GitHubCredential => isGitHubCredential(c) && c.host.toLowerCase() === this.opts.host.host)
    } catch (error) {
      return this.failed(error instanceof PlatformApiError ? (error.status ?? error.code ?? 'error') : 'error')
    }
    if (!entry) return this.failed('no_entry_for_host', new GitHubAccessError(NO_CREDENTIALS_MESSAGE, 'no_credentials'))
    const expiresAt = Date.parse(entry.expiresAt)
    if (!(expiresAt > this.now())) return this.failed('expired_on_arrival')
    const access: GitHubAccess = {
      token: entry.token,
      expiresAt,
      repositories: entry.repositories,
      botLogin: entry.botLogin,
      commitIdentity: entry.commitIdentity,
    }
    this.access = access
    this.stale = false
    this.failures = 0
    this.nextTryAt = 0
    logEvent('github.token_refresh', { result: 'ok', expiresAt: new Date(expiresAt).toISOString(), repositoryCount: access.repositories.length, ms: this.now() - started })
    try {
      this.opts.onAccess?.(access)
    } catch (error) {
      logEvent('github.token_refresh', { result: 'ok', onAccessFailed: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
    return access
  }

  private failed(reason: string | number, error = new GitHubAccessError(UNAVAILABLE_MESSAGE, 'platform_unavailable')): GitHubAccess {
    this.failures++
    const base = Math.min(MAX_BACKOFF_MS, MIN_BACKOFF_MS * 2 ** (this.failures - 1))
    // Jitter in [base/2, base], never under 1 s.
    const wait = Math.max(MIN_BACKOFF_MS, Math.round(base * (0.5 + this.random() / 2)))
    this.nextTryAt = this.now() + wait
    const cached = this.access
    const keep = !!cached && cached.expiresAt > this.now()
    logEvent('github.token_refresh', {
      result: 'error',
      reason: String(reason),
      failures: this.failures,
      retryInMs: wait,
      keptToken: keep,
      ...(keep ? { expiresAt: new Date(cached!.expiresAt).toISOString() } : {}),
    }, 'warn')
    if (keep) return cached!
    this.lastError = error
    throw error
  }
}
