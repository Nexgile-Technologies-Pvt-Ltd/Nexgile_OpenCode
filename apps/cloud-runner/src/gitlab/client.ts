/**
 * The runner's GitLab client (RUN-19 step 2): GitLab's REST API v4 over `fetch` (no CLI), with the token of the
 * project's connection from `GitHostTokens` (the runner's memory; never asked of the credential socket).
 *
 * - `PRIVATE-TOKEN` header; `:id` is the URL-encoded project path (`group%2Fsub%2Fproject`, encoded once).
 * - 15 s per call; at most 4 calls in flight per runner (later ones wait their turn); a call answered 429 or 5xx is
 *   tried again at most 3 more times, after `Retry-After` (seconds or an HTTP date, at most 30 s) or a backoff of
 *   1, 2 and 4 s; nothing else is retried. A timeout or a refused connection counts as a 5xx.
 * - Errors are `GitLabApiError` with GitLab's status and its `message` or `error` text, never the token.
 * - Each call is one `gitlab.request` line (`op`, `host`, `status`, `seconds`, `attempt`), never the token, a path
 *   beyond the operation's name or a body; counted in `runner_gitlab_requests_total{op,result}` and
 *   `runner_gitlab_request_seconds`.
 *
 * GitLab's documentation of each call is listed in `apps/cloud-runner/README.md`, "GitLab" (checked 2026-12-04).
 */
import { logEvent } from '../log.ts'

export const GITLAB_TIMEOUT_MS = 15_000
export const GITLAB_MAX_IN_FLIGHT = 4
/** Retries after the first call (429 and 5xx only). */
export const GITLAB_RETRIES = 3
export const GITLAB_MAX_RETRY_AFTER_MS = 30_000

/** A project as the client addresses it. */
export interface GitLabProjectRef {
  /** `https://gitlab.com/api/v4` (with a sub-path install's path). */
  apiBase: string
  /** `https://gitlab.com` (with the sub-path). */
  webBase: string
  /** `group/sub/project`. */
  projectPath: string
}

export class GitLabApiError extends Error {
  constructor(
    readonly op: string,
    /** GitLab's status; null when it never answered (timeout, connection refused). */
    readonly status: number | null,
    message: string,
    /** GitLab's `error` field (`insufficient_scope`), when it sent one. */
    readonly code?: string,
  ) {
    super(message)
    this.name = 'GitLabApiError'
  }
}

export interface GitLabAnswer {
  status: number
  headers: Headers
  json: unknown
}

export interface GitLabClientOptions {
  fetch?: typeof fetch
  timeoutMs?: number
  maxInFlight?: number
  retries?: number
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  random?: () => number
}

/** `Retry-After` (seconds or an HTTP date) in milliseconds, at most 30 s; null when absent or unreadable. */
export function retryAfterMs(value: string | null, now: number): number | null {
  if (!value) return null
  const trimmed = value.trim()
  if (/^\d+$/.test(trimmed)) return Math.min(GITLAB_MAX_RETRY_AFTER_MS, Number(trimmed) * 1000)
  const at = Date.parse(trimmed)
  if (Number.isNaN(at)) return null
  return Math.min(GITLAB_MAX_RETRY_AFTER_MS, Math.max(0, at - now))
}

/** `/projects/<group%2Fsub%2Fproject>`. */
export function projectPathOf(p: Pick<GitLabProjectRef, 'projectPath'>): string {
  return `/projects/${encodeURIComponent(p.projectPath)}`
}

const errorText = (json: unknown, status: number): { message: string; code?: string } => {
  const o = json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
  const pick = (v: unknown): string | null => {
    if (typeof v === 'string') return v
    if (Array.isArray(v)) return v.filter(x => typeof x === 'string').join('; ') || null
    if (v && typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k} ${Array.isArray(x) ? x.join(', ') : String(x)}`).join('; ') || null
    return null
  }
  const message = pick(o.message) ?? pick(o.error_description) ?? pick(o.error) ?? `GitLab answered ${status}`
  return { message: message.slice(0, 500), ...(typeof o.error === 'string' ? { code: o.error } : {}) }
}

export class GitLabClient {
  private inFlight = 0
  private readonly waiting: Array<() => void> = []
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly maxInFlight: number
  private readonly retries: number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number
  private readonly random: () => number

  /** `getToken(apiBase, projectPath?)`: the connection's token for that API (and project), or null when there is none. */
  constructor(private readonly getToken: (apiBase: string, projectPath?: string) => Promise<string | null>, opts: GitLabClientOptions = {}) {
    this.fetchImpl = opts.fetch ?? fetch
    this.timeoutMs = opts.timeoutMs ?? GITLAB_TIMEOUT_MS
    this.maxInFlight = opts.maxInFlight ?? GITLAB_MAX_IN_FLIGHT
    this.retries = opts.retries ?? GITLAB_RETRIES
    this.sleep = opts.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
    this.now = opts.now ?? Date.now
    this.random = opts.random ?? Math.random
  }

  /** The calls in flight now (tests). */
  inFlightNow(): number {
    return this.inFlight
  }

  /** The token's user (`GET /user`): a project or group token's bot (`project_<id>_bot_<random>`). */
  async currentUser(apiBase: string): Promise<{ username: string; name: string; email: string | null }> {
    const a = await this.request('current_user', apiBase, 'GET', '/user')
    const o = (a.json ?? {}) as Record<string, unknown>
    if (typeof o.username !== 'string' || o.username.length === 0) throw new GitLabApiError('current_user', a.status, 'GitLab did not say who the token belongs to.')
    const email = typeof o.email === 'string' && o.email.includes('@') ? o.email : typeof o.public_email === 'string' && o.public_email.includes('@') ? o.public_email : null
    return { username: o.username, name: typeof o.name === 'string' && o.name ? o.name : o.username, email }
  }

  /**
   * One call: `path` below `apiBase` (with its query), JSON `body` for POST and PUT. Answers 2xx with the parsed body;
   * anything else throws `GitLabApiError` after the retries above.
   */
  async request(op: string, apiBase: string, method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, projectPath?: string): Promise<GitLabAnswer> {
    const token = await this.getToken(apiBase, projectPath)
    if (!token) throw new GitLabApiError(op, null, 'GitLab access is not available for this project.', 'no_token')
    const url = `${apiBase.replace(/\/+$/, '')}${path}`
    const host = (() => {
      try {
        return new URL(url).host
      } catch {
        return ''
      }
    })()
    for (let attempt = 1; ; attempt++) {
      await this.acquire()
      const started = this.now()
      let status: number | null = null
      let answer: GitLabAnswer | null = null
      let failure: GitLabApiError | null = null
      let retryAfter: string | null = null
      try {
        const res = await this.fetchImpl(url, {
          method,
          headers: { 'PRIVATE-TOKEN': token, accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          redirect: 'manual',
          signal: AbortSignal.timeout(this.timeoutMs),
        })
        status = res.status
        retryAfter = res.headers.get('retry-after')
        const text = await res.text()
        let json: unknown = null
        if (text) {
          try {
            json = JSON.parse(text)
          } catch {
            json = text.slice(0, 500)
          }
        }
        if (res.status >= 200 && res.status < 300) answer = { status: res.status, headers: res.headers, json }
        else {
          const e = errorText(json, res.status)
          failure = new GitLabApiError(op, res.status, e.message, e.code)
        }
      } catch (error) {
        const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
        failure = new GitLabApiError(op, null, timedOut ? `GitLab did not answer within ${Math.round(this.timeoutMs / 1000)} s.` : 'GitLab could not be reached.', timedOut ? 'timeout' : 'unreachable')
      } finally {
        this.release()
      }
      const seconds = Math.round((this.now() - started) / 10) / 100
      const result = answer ? 'ok' : status === 429 ? 'rate_limited' : status === null ? (failure?.code === 'timeout' ? 'timeout' : 'unreachable') : status >= 500 ? 'server_error' : 'refused'
      logEvent('gitlab.request', { op, host, status, seconds, attempt, result }, answer ? 'info' : 'warn')
      if (answer) return answer
      const retriable = status === null || status === 429 || status >= 500
      if (!retriable || attempt > this.retries) throw failure!
      const base = 1000 * 2 ** (attempt - 1)
      await this.sleep(retryAfterMs(retryAfter, this.now()) ?? Math.round(base * (0.5 + this.random() / 2)))
    }
  }

  private acquire(): Promise<void> {
    if (this.inFlight < this.maxInFlight) {
      this.inFlight++
      return Promise.resolve()
    }
    return new Promise(resolve => this.waiting.push(() => { this.inFlight++; resolve() }))
  }

  private release(): void {
    this.inFlight--
    this.waiting.shift()?.()
  }
}
