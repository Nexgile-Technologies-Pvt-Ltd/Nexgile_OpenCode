/**
 * The tokens of the workspace's GitLab, generic, Azure DevOps and Bitbucket Git connections in the runner (RUN-19 step 1; PLT-06
 * hands them out through PLT-15's `git-credentials`, beside GitHub's entry, which `GitHubTokenBroker` keeps). Only the
 * runner's memory holds them: the credential socket answers Git with them, the runner's clients call the hosts' APIs with them.
 *
 * - Every entry is kept by host and sub-path: `baseUrl` `https://git.example.com/gitlab` serves only paths under
 *   `gitlab/` on `git.example.com`, compared case-sensitively (the server's own path), with `.`/`..` segments, `%`,
 *   backslashes and empty segments refused. GitLab's repositories (`group/sub/project`) are the path after the sub-path,
 *   compared case-insensitively as GitLab does; a generic server's are the whole path, or the path after the sub-path of
 *   its connection (DBR-1.2: the platform's imported databases, `/api/v1/git/database/shop`), compared exactly.
 *   Azure DevOps' (RPO-3.3) are `organisation/project/repository`, which its paths write as
 *   `<organisation>/<project>/_git/<repository>` (`@nexgile/shared/threads/azure-devops`), all compared case-insensitively; their names
 *   may have spaces and letters of any script.
 *   Bitbucket's (RPO-4) are `workspace/repository`, below the connection's workspace, or on a server of one's own
 *   `PROJECT/repository`, which its clone addresses write as `scm/<project>/<repository>` after the server's sub-path
 *   (`@nexgile/shared/threads/bitbucket`), all compared case-insensitively.
 * - Two connections on one host (two project tokens) are told apart by their repositories, and two servers behind relays
 *   (RPO-9), which the platform stands for at one host of its own, by their sub-paths: `/api/v1/git-relay/<connection>`.
 * - Read again when the last answer is older than 15 minutes, when a token expires within 5 minutes, when the
 *   connected list names a repository no entry covers, or after `invalidate()` (a clone or push the host refused, or the
 *   heartbeat says that a connection has another token, `gitTokensVersion`): a
 *   token replaced in PLT-06 reaches the runner without a restart. One request at a time; on failure the entries still
 *   valid are kept and the next try waits a jittered backoff from 1 s to 60 s.
 * - A connection PLT-06 marked invalid (the answer's `unavailable`) fails its repositories with PLT-06's message. One
 *   whose sign-in Microsoft did not answer (RPO-3.3) is asked for again after a minute.
 * - A token past its `expiresAt` is never handed out; `expiresAt: null` never expires.
 * - The tokens are registered with the log redaction as they arrive; `git.host_tokens` lines carry hosts and counts.
 */
import { GitCredentialsResponse, type GitCredential, type GitTokenCredential } from '@nexgile/platform-client/internal'
import { azureAddressOf } from '@nexgile/shared/threads/azure-devops'
import { BITBUCKET_CLOUD_HOST, bitbucketAddressOf } from '@nexgile/shared/threads/bitbucket'
import { isHttpAllowed, type PlainHttp } from '../github/plain-http.ts'
import { logEvent, registerSecretValue } from '../log.ts'
import { PlatformApiError, type PlatformApi } from '../platform-api.ts'

export const HOST_TOKENS_UNAVAILABLE_MESSAGE = 'Git access to this host is not available right now (the platform could not be reached). Try again in a minute.'
/** Read the entries again when the last answer is older than this. */
export const HOST_TOKENS_MAX_AGE_MS = 15 * 60 * 1000
/** Read them again when a token expires within this. */
export const HOST_TOKENS_REFRESH_BEFORE_MS = 5 * 60 * 1000
/** How often a token about to expire is asked for again. */
export const EXPIRING_RETRY_MS = 60_000
/** A host that refuses whatever it is given makes the platform be asked no more often than this: it answers 60 times an hour. */
export const REFUSED_AGAIN_MS = 5 * 60 * 1000
export const MIN_BACKOFF_MS = 1_000
export const MAX_BACKOFF_MS = 60_000

export type HostTokenProvider = GitTokenCredential['provider']

export interface HostToken {
  provider: HostTokenProvider
  /** `hostname[:port]`, lower-case, as Git's credential protocol sends it. */
  host: string
  protocol: 'https' | 'http'
  /** The server's sub-path, without leading or trailing slash (`''` at the root). */
  pathPrefix: string
  /** The connection's URL without a trailing slash (`https://gitlab.com`, `https://git.example.com/gitlab`). */
  webBase: string
  /** The address that people use for the server: `webBase`, or its own inside a network that only a relay reaches (RPO-9). */
  webUrl: string
  /**
   * The REST API: GitLab's `<webBase>/api/v4`, Azure DevOps' `webBase`, which names its organisation, Bitbucket's own host
   * for Cloud or a path of the server; null for a generic server.
   */
  apiBase: string | null
  username: string
  token: string
  /** Milliseconds since the epoch; null: never expires. */
  expiresAt: number | null
  repositories: string[]
  /** The scopes PLT-06's validation recorded; null when the platform did not say (before RUN-19). */
  scopes: string[] | null
  /** RPO-3.3: how a call of the host's REST API sends the token (GitLab has a header of its own). */
  authScheme: 'basic' | 'bearer'
}

/** A connection whose token the platform did not hand out (PLT-06 marked it invalid). */
export interface HostTokenProblem {
  provider: HostTokenProvider
  host: string
  repositories: string[]
  message: string
  /** It may pass by itself: nobody has to replace anything (RPO-3.3). */
  passing: boolean
}

export type GitLookup =
  | { kind: 'ok'; entry: HostToken; repository: string }
  | { kind: 'not_connected'; reason: 'protocol' | 'host' | 'path' | 'repository'; repository: string | null }
  | { kind: 'unavailable'; message: string; repository: string | null }

export interface GitHostTokensOptions {
  api: PlatformApi
  sessionToken: () => string
  allowHttp: PlainHttp
  now?: () => number
  random?: () => number
  /** After each answer whose hosts changed (`~/.gitconfig` names each host). */
  onHostsChanged?: (entries: readonly HostToken[]) => void
}

/**
 * A Git path's segments (`gitlab/acme/x.git` → `['gitlab', 'acme', 'x']`), or null when it is not a plain path.
 * `anyName`: Azure DevOps' names, which may have spaces and any character but a slash, a backslash and control characters.
 */
export function pathSegments(path: string, anyName = false): string[] | null {
  if (path.length === 0 || path.length > 1024 || (anyName ? /[\\\u0000-\u001f\u007f]/ : /[%\\\s?#]/).test(path)) return null
  const trimmed = path.replace(/^\/+/, '').replace(/\/+$/, '')
  const parts = (anyName ? trimmed : trimmed.replace(/\.git$/i, '')).split('/')
  if (parts.some(p => p === '' || p === '.' || p === '..')) return null
  return parts
}

const BITBUCKET_CLOUD_API = 'https://api.bitbucket.org/2.0'

function apiBaseOf(provider: HostTokenProvider, host: string, webBase: string): string | null {
  if (provider === 'gitlab') return `${webBase}/api/v4`
  if (provider === 'azure_devops') return webBase
  if (provider === 'bitbucket') return host === BITBUCKET_CLOUD_HOST ? BITBUCKET_CLOUD_API : `${webBase}/rest`
  return null
}

/** One `git-credentials` entry as the runner keeps it, or null when its URL cannot be used. */
export function hostTokenOf(c: GitTokenCredential, allowHttp: PlainHttp): HostToken | null {
  let base: URL
  try {
    base = new URL(c.baseUrl ?? `https://${c.host}`)
  } catch {
    return null
  }
  const protocol = !isHttpAllowed(allowHttp, base) ? null : base.protocol === 'https:' ? 'https' : 'http'
  if (!protocol || base.username || base.password || base.search || base.hash) return null
  if (base.host.toLowerCase() !== c.host.toLowerCase()) return null
  const prefix = base.pathname.replace(/^\/+/, '').replace(/\/+$/, '')
  if (prefix && !pathSegments(prefix)) return null
  const webBase = `${protocol}://${base.host.toLowerCase()}${prefix ? `/${prefix}` : ''}`
  const expiresAt = c.expiresAt === null ? null : Date.parse(c.expiresAt)
  return {
    provider: c.provider,
    host: base.host.toLowerCase(),
    protocol,
    pathPrefix: prefix,
    webBase,
    webUrl: c.webUrl?.replace(/\/+$/, '') ?? webBase,
    apiBase: apiBaseOf(c.provider, base.host.toLowerCase(), webBase),
    username: c.username,
    token: c.token,
    expiresAt: expiresAt === null || Number.isNaN(expiresAt) ? null : expiresAt,
    repositories: [...c.repositories],
    scopes: c.scopes ? [...c.scopes] : null,
    authScheme: c.authScheme ?? 'basic',
  }
}

/**
 * The ports that an HTTP(S) remote of a connection can have, `''` for the protocol's own: the one of its `host`, of its
 * URL and of the address people use for it. A remote of the same host name on another port belongs to another server
 * (#1839).
 */
export function webPortsOf(e: Pick<HostToken, 'host' | 'webBase' | 'webUrl'>): string[] {
  const ports = new Set<string>()
  for (const address of [`${e.webBase.startsWith('http:') ? 'http' : 'https'}://${e.host}`, e.webBase, e.webUrl]) {
    try {
      ports.add(new URL(address).port)
    } catch {
      // an address that is none names no port
    }
  }
  return [...ports]
}

const sameName = (provider: HostTokenProvider, a: string, b: string) => (provider === 'generic' ? a === b : a.toLowerCase() === b.toLowerCase())

export class GitHostTokens {
  private entries: HostToken[] = []
  private problems: HostTokenProblem[] = []
  private fetchedAt: number | null = null
  private inflight: Promise<void> | null = null
  private failures = 0
  private nextTryAt = 0
  private lastFailed = false
  /** `<host>/<path>` of the connected repositories that are not GitHub's, lower-case. */
  private connected = new Set<string>()
  private stale = false
  private refusedAt = Number.NEGATIVE_INFINITY
  /** RPO-5.1: the ids asked for while repositories are open on demand; null: all the platform lists. */
  private repositoryIds: string[] | null = null
  private readonly now: () => number
  private readonly random: () => number

  constructor(private readonly opts: GitHostTokensOptions) {
    this.now = opts.now ?? Date.now
    this.random = opts.random ?? Math.random
  }

  /** The entries now, without a request. */
  current(): readonly HostToken[] {
    return this.entries
  }

  /** Refreshes when due (see the file's comment); entries still valid are kept when the platform does not answer. */
  async refreshIfDue(): Promise<void> {
    if (!this.due()) return
    if (!this.inflight && this.now() < this.nextTryAt) return
    await (this.inflight ??= this.refresh().finally(() => { this.inflight = null }))
    // A repository was opened while the entries were on their way: they are read once more
    if (this.stale) return this.refreshIfDue()
  }

  /** The next lookup reads the entries again (a host refused a token). */
  invalidate(): void {
    this.fetchedAt = null
  }

  /** LST: Git or an API says that the host refused this token. When it is still the one in use, the next lookup asks whether there is another. */
  refused(token: string): boolean {
    if (!this.entries.some(e => e.token === token) || this.now() - this.refusedAt < REFUSED_AGAIN_MS) return false
    this.refusedAt = this.now()
    this.invalidate()
    logEvent('git.host_tokens', { result: 'refused', hosts: [...new Set(this.entries.filter(e => e.token === token).map(e => e.host))] }, 'warn')
    return true
  }

  /** The connected repositories that are not GitHub's (by the host of their clone URL): a new one makes the next lookup read the entries again. */
  setConnected(repos: Iterable<{ host: string; fullName: string }>, repositoryIds: string[] | null = null): void {
    this.repositoryIds = repositoryIds
    const next = new Set([...repos].map(r => `${r.host}/${r.fullName}`.toLowerCase()))
    const added = [...next].some(k => !this.connected.has(k))
    this.connected = next
    if (added) this.stale = true
  }

  /** What is connected now: what a question that begins at this moment is answered for. */
  asking(): ReadonlySet<string> {
    return this.connected
  }

  /** An answer, also one read by someone else (the GitHub broker's refresh); `asked`: what was connected when it was asked for. */
  accept(answer: GitCredentialsResponse, asked: ReadonlySet<string> = this.connected): void {
    for (const c of answer.credentials) registerSecretValue(c.token)
    const entries = answer.credentials.filter((c): c is GitTokenCredential => c.provider !== 'github').map(c => hostTokenOf(c, this.opts.allowHttp))
    const usable = entries.filter((e): e is HostToken => e !== null)
    const hostsBefore = this.hostKey(this.entries)
    this.entries = usable
    this.problems = (answer.unavailable ?? []).map(u => ({ provider: u.provider, host: u.host.toLowerCase(), repositories: [...u.repositories], message: u.message, passing: u.reason !== 'credential_invalid' }))
    this.fetchedAt = this.now()
    this.stale = [...this.connected].some(k => !asked.has(k))
    this.failures = 0
    this.nextTryAt = 0
    this.lastFailed = false
    logEvent('git.host_tokens', {
      result: 'ok',
      hosts: [...new Set(usable.map(e => e.host))],
      entries: usable.length,
      refused: entries.length - usable.length,
      unavailable: this.problems.map(p => p.host),
    }, entries.length > usable.length ? 'warn' : 'info')
    if (this.hostKey(usable) !== hostsBefore) {
      try {
        this.opts.onHostsChanged?.(usable)
      } catch (error) {
        logEvent('git.host_tokens', { result: 'ok', onHostsChangedFailed: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
      }
    }
  }

  /**
   * The token for one request of Git's credential protocol (`protocol`, `host` with its port, `path` with
   * `useHttpPath`), after a refresh when due.
   */
  async forGit(protocol: string, host: string, path: string | undefined): Promise<GitLookup> {
    const proto = protocol.toLowerCase()
    const h = host.toLowerCase()
    await this.refreshIfDue()
    const onHost = this.entries.filter(e => e.host === h)
    const problemsOnHost = this.problems.filter(p => p.host === h)
    if (onHost.length === 0 && problemsOnHost.length === 0) return this.lastFailed ? { kind: 'unavailable', message: HOST_TOKENS_UNAVAILABLE_MESSAGE, repository: null } : { kind: 'not_connected', reason: 'host', repository: null }
    const address = `${proto}://${h}`
    if (!URL.canParse(address) || !isHttpAllowed(this.opts.allowHttp, new URL(address))) return { kind: 'not_connected', reason: 'protocol', repository: null }
    let named: string | null = null
    for (const e of onHost) {
      if (e.protocol !== proto) continue
      const names = this.namesUnder(e.provider, h, e.pathPrefix, path)
      const name = names.find(n => e.repositories.some(r => sameName(e.provider, r, n)))
      named ??= name ?? names[0] ?? null
      if (name !== undefined) {
        if (e.expiresAt !== null && e.expiresAt <= this.now()) return { kind: 'unavailable', message: `The access token of the Git connection to ${e.host} has expired: an owner or admin must replace it.`, repository: name }
        return { kind: 'ok', entry: e, repository: name }
      }
    }
    for (const p of problemsOnHost) {
      const whole = (p.provider === 'azure_devops' || p.provider === 'bitbucket' ? this.namesUnder(p.provider, h, null, path)[0] : pathSegments(path ?? '')?.join('/'))?.toLowerCase()
      if (whole === undefined) continue
      const hit = p.repositories.find(r => whole === r.toLowerCase() || whole.endsWith(`/${r.toLowerCase()}`))
      if (hit) return { kind: 'unavailable', message: p.message, repository: hit }
    }
    return { kind: 'not_connected', reason: named === null ? 'path' : 'repository', repository: named }
  }

  /**
   * Whether a connected repository can be cloned or fetched now: its connection's entry (after a refresh when due),
   * or why not, with the text the checkout status shows. `cloneUrl` tells two servers at one host apart.
   */
  async forRepository(host: string, fullName: string, cloneUrl?: string): Promise<{ ok: true; entry: HostToken } | { ok: false; code: 'auth_failed' | 'platform_unavailable' | 'not_connected'; message: string }> {
    const h = host.toLowerCase()
    await this.refreshIfDue()
    const named = this.entries.filter(e => e.host === h && e.repositories.some(r => sameName(e.provider, r, fullName)))
    const entry = named.find(e => cloneUrl?.startsWith(`${e.webBase}/`)) ?? named[0]
    if (entry) {
      if (entry.expiresAt !== null && entry.expiresAt <= this.now()) return { ok: false, code: 'auth_failed', message: `The access token of the Git connection to ${entry.host} has expired: an owner or admin must replace it.` }
      return { ok: true, entry }
    }
    const problem = this.problems.find(p => p.host === h && p.repositories.some(r => r.toLowerCase() === fullName.toLowerCase()))
    if (problem) return { ok: false, code: problem.passing ? 'platform_unavailable' : 'auth_failed', message: problem.message }
    if (this.lastFailed || this.fetchedAt === null) return { ok: false, code: 'platform_unavailable', message: HOST_TOKENS_UNAVAILABLE_MESSAGE }
    return { ok: false, code: 'not_connected', message: 'The platform handed out no token for this repository: connect it to the workspace again.' }
  }

  /** The entry of a REST API for the runner's own calls (never answered to agent commands), after a refresh when due. */
  async forApi(provider: 'gitlab' | 'azure_devops' | 'bitbucket', apiBase: string, repository?: string): Promise<HostToken | null> {
    const base = apiBase.toLowerCase()
    await this.refreshIfDue()
    const live = this.entries.filter(e => e.provider === provider && e.apiBase?.toLowerCase() === base && (e.expiresAt === null || e.expiresAt > this.now()))
    if (repository === undefined) return live[0] ?? null
    return live.find(e => e.repositories.some(r => r.toLowerCase() === repository.toLowerCase())) ?? null
  }

  /** The message of a connection PLT-06 marked invalid, for this repository, or null. */
  problemFor(host: string, fullName: string): string | null {
    const h = host.toLowerCase()
    return this.problems.find(p => p.host === h && p.repositories.some(r => r.toLowerCase() === fullName.toLowerCase()))?.message ?? null
  }

  /** What the path may name on the entry's server: none when it is not a repository's, or not under the entry's sub-path (null: any). */
  private namesUnder(provider: HostTokenProvider, host: string, prefix: string | null, path: string | undefined): string[] {
    const segments = path === undefined ? null : pathSegments(path, provider === 'azure_devops')
    if (!segments) return []
    if (provider === 'azure_devops') {
      const at = azureAddressOf(segments.join('/'))
      return at && at.pullRequest === null && (!prefix || at.organisation.toLowerCase() === prefix.toLowerCase()) ? [at.fullName] : []
    }
    if (provider === 'bitbucket') {
      const at = bitbucketAddressOf(host, segments.join('/'))
      if (!at || at.pullRequest !== null) return []
      // Cloud's sub-path is the workspace, which the repository's name has too
      const within = host === BITBUCKET_CLOUD_HOST ? !prefix || at.fullName.toLowerCase().startsWith(`${prefix.toLowerCase()}/`) : at.pathPrefix === prefix
      return prefix === null || within ? [at.fullName] : []
    }
    const pre = prefix ? prefix.split('/') : []
    if (segments.length <= pre.length) return []
    for (let i = 0; i < pre.length; i++) if (segments[i] !== pre[i]) return []
    // GitLab's project path is what follows the sub-path; a generic server's repository is named by its whole path, or
    // by what follows the sub-path
    const after = segments.slice(pre.length).join('/')
    return provider === 'gitlab' ? [after] : pre.length > 0 ? [segments.join('/'), after] : [after]
  }

  private due(): boolean {
    const now = this.now()
    if (this.fetchedAt === null || this.stale) return true
    if (now - this.fetchedAt >= HOST_TOKENS_MAX_AGE_MS) return true
    // A token about to expire is asked for again, at most once a minute (GitLab's are replaced by a person, not renewed),
    // and so is one that Microsoft did not give
    return now - this.fetchedAt >= EXPIRING_RETRY_MS && (this.problems.some(p => p.passing) || this.entries.some(e => e.expiresAt !== null && e.expiresAt - now < HOST_TOKENS_REFRESH_BEFORE_MS))
  }

  private hostKey(entries: readonly HostToken[]): string {
    return [...new Set(entries.map(e => `${e.provider} ${e.webBase} ${e.webUrl}`))].sort().join('\n')
  }

  private async refresh(): Promise<void> {
    const asked = this.connected
    let answer: GitCredentialsResponse
    try {
      answer = await this.opts.api.call({ method: 'POST', route: 'git-credentials', token: this.opts.sessionToken(), body: this.repositoryIds ? { repositoryIds: this.repositoryIds } : {}, schema: GitCredentialsResponse })
    } catch (error) {
      this.failures++
      const base = Math.min(MAX_BACKOFF_MS, MIN_BACKOFF_MS * 2 ** (this.failures - 1))
      const wait = Math.max(MIN_BACKOFF_MS, Math.round(base * (0.5 + this.random() / 2)))
      this.nextTryAt = this.now() + wait
      const now = this.now()
      this.entries = this.entries.filter(e => e.expiresAt === null || e.expiresAt > now)
      this.lastFailed = true
      logEvent('git.host_tokens', {
        result: 'error',
        reason: error instanceof PlatformApiError ? String(error.status ?? error.code ?? 'error') : 'error',
        failures: this.failures,
        retryInMs: wait,
        keptEntries: this.entries.length,
      }, 'warn')
      return
    }
    this.accept(answer, asked)
  }
}

/** Whether a `git-credentials` entry is a connection's: not GitHub's. */
export function isHostTokenCredential(c: GitCredential): c is GitTokenCredential {
  return c.provider !== 'github'
}
