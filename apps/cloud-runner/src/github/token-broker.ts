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
 * installation token covers the repositories it was minted for), keeping the cached one if that fails. While repositories
 * are open on demand (RPO-5.1) the list has their ids too, and the token is asked for exactly those. Several are opened side by
 * side, so the list can change while a token is on its way: whoever waits then gets the one after it, which covers them too.
 *
 * A token can end before its hour is over: somebody took the App off the account and installed it again, or GitHub
 * revoked a token that it found in public. Git then says that its password was refused (`erase`), and `refused` makes the
 * next `get()` ask for a new one, at most once a minute.
 *
 * A project's repositories can be of several GitHub accounts: the platform answers one token for each installation of
 * the App. All are kept and refreshed together, and Git gets the one of the repository it asks for
 * (`tokenForRepository`); what names no repository (`gh`, the PR watcher) gets the first.
 */
import { GitCredentialsResponse, WorkspaceInfo, type GitCredential, type GitHubCredential } from '@nexgile/platform-client/internal'
import { logEvent, registerSecretValue } from '../log.ts'
import { PlatformApiError, type PlatformApi } from '../platform-api.ts'
import type { GitHubHost } from './host.ts'

export const UNAVAILABLE_MESSAGE = 'GitHub access is not available right now (the platform could not be reached). Try again in a minute.'
/** The platform answered, with no credential for this runner's GitHub host (no repository connected). */
export const NO_CREDENTIALS_MESSAGE = 'This cloud workspace has no GitHub access: connect a repository to it first.'
/** The same for a workspace with code that was uploaded (RPO-17), where connecting a repository would not help. */
export const NO_CREDENTIALS_COPY_MESSAGE = 'This cloud workspace has no GitHub access: it has a read-only copy of code that was uploaded. Nothing can be pushed to it, and it has no pull requests.'
/** Refresh when less than this is left. */
export const REFRESH_BEFORE_MS = 5 * 60 * 1000
export const MIN_BACKOFF_MS = 1_000
export const MAX_BACKOFF_MS = 60_000
/** A token that GitHub refuses is asked for again at most this often: the platform may answer the same one. */
export const REFUSED_AGAIN_MS = 60_000

export interface GitHubAccess {
  /** The first installation's token: what is asked for without naming a repository (`gh`) gets this one. */
  token: string
  /** Milliseconds since the epoch: when the first of the tokens ends. */
  expiresAt: number
  /** `owner/name` values the tokens cover together. */
  repositories: string[]
  /** One token for each installation of the App (RPO-5.1: a project's repositories can be of several GitHub accounts). */
  installations: Array<{ token: string; repositories: string[] }>
  botLogin: string
  commitIdentity: { name: string; email: string }
}


/** The token of `owner/name`'s own installation (case-insensitive); the first one when no installation names it. */
export function tokenForRepository(access: Pick<GitHubAccess, 'token' | 'installations'>, nameWithOwner: string): string {
  const wanted = nameWithOwner.toLowerCase()
  return access.installations.find(i => i.repositories.some(r => r.toLowerCase() === wanted))?.token ?? access.token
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
  /** RPO-17: the workspace has a read-only copy of uploaded code (`readOnlyCopy`), which `gh` can do nothing with. */
  hasCopy?: boolean
  /** PRQ-6: tokens for less than the runner may do, GitHub's alone (`GitCredentialsRequest`). */
  use?: 'read' | 'talk'
  now?: () => number
  random?: () => number
  /** Called after each new token (the gitconfig identity and the PR watcher's bot login follow it). */
  onAccess?: (access: GitHubAccess) => void
  /** Before each question to the platform: what is connected now is what its answer is for (`GitHostTokens.asking`). */
  onAsk?: () => void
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
  /** RPO-5.1: the ids a token is asked for while repositories are open on demand; null: all the platform lists. */
  private repositoryIds: string[] | null = null
  /** The connected list changed to one the cached token does not cover, or GitHub refused the token. */
  private stale = false
  private refusedAt = Number.NEGATIVE_INFINITY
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
    if (!this.inflight && now < this.nextTryAt) {
      if (cached && cached.expiresAt > now) return cached
      throw this.lastError
    }
    const attempt = this.inflight ??= this.refresh().finally(() => { this.inflight = null })
    const access = await attempt
    // A repository was opened while the token was on its way, and it may not cover that one
    return this.stale ? this.get() : access
  }

  /** The last token, if any, without a request (for the status's `tokenExpiresAt`). */
  current(): GitHubAccess | null {
    return this.access
  }

  /** GitHub refused this token: when it is still the one in use, the next `get()` asks for a new one. */
  refused(token: string): boolean {
    const access = this.access
    if (!access || !(access.token === token || access.installations.some(i => i.token === token))) return false
    if (this.now() - this.refusedAt < REFUSED_AGAIN_MS) return false
    this.refusedAt = this.now()
    this.stale = true
    logEvent('github.token_refused', { expiresAt: new Date(access.expiresAt).toISOString() }, 'warn')
    return true
  }

  /** Whether `owner/name` is in the workspace's connected list (case-insensitive). */
  allows(nameWithOwner: string): boolean {
    return this.connected.has(nameWithOwner.toLowerCase())
  }

  /** Sets the connected list (from `register`, or a `workspace` answer); with ids while some are open on demand. */
  setConnected(names: Iterable<string>, repositoryIds: string[] | null = null): void {
    this.repositoryIds = repositoryIds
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
    // With repositories open on demand the checkouts, which know them, set the list
    if (this.repositoryIds === null) this.setConnected(info.repositories.map(r => r.fullName))
    return info
  }

  private async refresh(): Promise<GitHubAccess> {
    const started = this.now()
    const asked = this.connected
    this.opts.onAsk?.()
    let entries: GitHubCredential[]
    try {
      const answer = await this.opts.api.call({ method: 'POST', route: 'git-credentials', token: this.opts.sessionToken(), body: { ...(this.repositoryIds ? { repositoryIds: this.repositoryIds } : {}), ...(this.opts.use ? { use: this.opts.use } : {}) }, schema: GitCredentialsResponse })
      for (const c of answer.credentials) registerSecretValue(c.token)
      // RUN-19: GitLab's and generic hosts' entries go to GitHostTokens; this broker serves GitHub's host only
      try {
        this.opts.onAnswer?.(answer)
      } catch { /* the GitHub entry is still used */ }
      entries = answer.credentials.filter((c): c is GitHubCredential => isGitHubCredential(c) && c.host.toLowerCase() === this.opts.host.host)
    } catch (error) {
      return this.failed(error instanceof PlatformApiError ? (error.status ?? error.code ?? 'error') : 'error')
    }
    const [entry] = entries
    if (!entry) return this.failed('no_entry_for_host', new GitHubAccessError(this.opts.hasCopy ? NO_CREDENTIALS_COPY_MESSAGE : NO_CREDENTIALS_MESSAGE, 'no_credentials'))
    const expiresAt = Math.min(...entries.map(c => Date.parse(c.expiresAt)))
    if (!(expiresAt > this.now())) return this.failed('expired_on_arrival')
    const access: GitHubAccess = {
      token: entry.token,
      expiresAt,
      repositories: entries.flatMap(c => c.repositories),
      installations: entries.map(c => ({ token: c.token, repositories: c.repositories })),
      botLogin: entry.botLogin,
      commitIdentity: entry.commitIdentity,
    }
    this.access = access
    const covered = new Set(access.repositories.map(r => r.toLowerCase()))
    this.stale = [...this.connected].some(n => !asked.has(n) && !covered.has(n))
    this.failures = 0
    this.nextTryAt = 0
    logEvent('github.token_refresh', { result: 'ok', ...(this.opts.use ? { use: this.opts.use } : {}), expiresAt: new Date(expiresAt).toISOString(), repositoryCount: access.repositories.length, installationCount: access.installations.length, ms: this.now() - started })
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
