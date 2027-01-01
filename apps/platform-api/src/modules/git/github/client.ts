/**
 * A small `fetch` client for GitHub's REST API (PLT-05 step 6): GitHub's media type and API version, a 10 s
 * timeout, pagination through `Link` headers, and errors sorted into four classes:
 *
 * - `GitHubAuthError`: 401, or 403 that is not a rate limit (bad JWT, revoked token, missing permission);
 * - `GitHubRateLimitError`: 403 or 429 with `x-ratelimit-remaining: 0` or `retry-after` (carries the reset time);
 * - `GitHubNotFoundError`: 404, and 409 "Git Repository is empty.": no branch and no commit is there yet;
 * - `GitHubRequestError`: everything else, `retryable` for 5xx, timeouts and network errors (not for 4xx).
 *
 * Credentials are passed per call and never logged: errors carry the endpoint id and GitHub's status and message,
 * redacted. Jobs reschedule at a rate limit's reset time; interactive requests answer 503 with `retryAfterSeconds`.
 */
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { HttpMetrics } from '../../../observability/metrics.ts'
import { fetchOut } from '../../installation/gate.ts'

/** The REST API version every call pins (GitHub Docs, "API Versions": 2026-03-10 is the latest). */
export const GITHUB_API_VERSION = '2026-03-10'
export const GITHUB_USER_AGENT = 'nexgile-platform-api'
export const GITHUB_TIMEOUT_MS = 10_000
/** Most pages one paginated read follows (100 items each). */
export const GITHUB_MAX_PAGES = 100

/** "Clients should assume that any request may result in a redirection"; the request is repeated as it is. */
const REDIRECTS = new Set([301, 302, 307, 308])
const GITHUB_MAX_REDIRECTS = 3

export class GitHubError extends Error {
  constructor(
    readonly endpoint: string,
    readonly status: number | null,
    message: string,
  ) {
    super(redactSecretsInText(message).slice(0, 500))
    this.name = 'GitHubError'
  }
}

export class GitHubAuthError extends GitHubError {
  override readonly name = 'GitHubAuthError'
}

export class GitHubNotFoundError extends GitHubError {
  override readonly name = 'GitHubNotFoundError'
}

export class GitHubRateLimitError extends GitHubError {
  override readonly name = 'GitHubRateLimitError'
  constructor(
    endpoint: string,
    status: number,
    message: string,
    /** When GitHub accepts calls again, in epoch milliseconds. */
    readonly resetAt: number,
  ) {
    super(endpoint, status, message)
  }

  retryAfterSeconds(now: number): number {
    return Math.max(1, Math.ceil((this.resetAt - now) / 1000))
  }
}

export class GitHubRequestError extends GitHubError {
  override readonly name = 'GitHubRequestError'
  constructor(
    endpoint: string,
    status: number | null,
    message: string,
    /** 5xx, a timeout or no answer: worth trying again later. */
    readonly retryable: boolean,
    /** What GitHub says about each field that it refused (422), of which `message` names none. */
    readonly reasons: readonly string[] = [],
  ) {
    super(endpoint, status, message)
  }
}

/** True for the errors that mean "GitHub did not answer usefully now" (callers answer 503 or retry the job). */
export function isGitHubUnavailable(err: unknown): err is GitHubRateLimitError | GitHubRequestError {
  return err instanceof GitHubRateLimitError || (err instanceof GitHubRequestError && err.retryable)
}

export type GitHubAuth = { kind: 'jwt'; jwt: string; /** Another one by the host's time, when it refused this one (`AppJwtSigner.auth`). */ again?: (hostTime: number) => Promise<string | null> } | { kind: 'token'; token: string } | /** The App's own client id and secret, for what it does with a person's token. */ { kind: 'app'; clientId: string; clientSecret: string } | { kind: 'none' }

export interface GitHubRequest {
  /** Stable id for metrics and errors ('app.installation', 'installation.repositories', ...). */
  endpoint: string
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  /** A path of the API (`/app/installations/1`), or an absolute URL from a `Link` header. */
  path: string
  auth: GitHubAuth
  query?: Record<string, string | number | undefined>
  json?: unknown
  /** Another media type than GitHub's JSON (`application/vnd.github.object+json`). */
  accept?: string
  /** `web`: the web host (`/login/oauth/access_token`); `api` by default. */
  base?: 'api' | 'web'
  /** Rate-limit gauge label (GitHub's installation id, or `app`). */
  rateLimitKey?: string
}

export interface GitHubResponse<T> {
  status: number
  data: T
  headers: Headers
}

export interface GitHubClientOptions {
  apiUrl: string
  webUrl: string
  metrics?: Pick<HttpMetrics, 'githubApiRequests' | 'githubRateLimitRemaining'>
  now?: () => number
  timeoutMs?: number
  fetch?: typeof fetch
}

interface GitHubErrorBody {
  message?: string
  error?: string
  error_description?: string
  errors?: unknown
}

/** `errors` of a refusal: each is a text, or an object with a `message`. */
function reasonsOf(body: GitHubErrorBody | undefined): string[] {
  const errors = Array.isArray(body?.errors) ? body.errors : []
  return errors.flatMap((e: unknown) => {
    const text = typeof e === 'string' ? e : (e as { message?: unknown } | null)?.message
    return typeof text === 'string' && text ? [redactSecretsInText(text).slice(0, 300)] : []
  }).slice(0, 10)
}

/** `<url>; rel="next"` of a `Link` header, or null. */
export function nextLink(header: string | null): string | null {
  if (!header) return null
  for (const part of header.split(',')) {
    const m = /<([^>]+)>\s*;\s*rel="?next"?/.exec(part)
    if (m) return m[1]!
  }
  return null
}

/**
 * The rate limit of an answer, or null when it is not one: 403 or 429 with `x-ratelimit-remaining: 0` (reset at
 * `x-ratelimit-reset`) or with `retry-after` (seconds; GitHub's secondary limits). A 429 without either waits 60 s.
 */
export function rateLimitOf(status: number, headers: Headers, now: number): number | null {
  if (status !== 403 && status !== 429) return null
  const retryAfter = headers.get('retry-after')
  if (retryAfter !== null && /^\d+$/.test(retryAfter.trim())) return now + Number(retryAfter.trim()) * 1000
  if (headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(headers.get('x-ratelimit-reset'))
    return Number.isFinite(reset) && reset > 0 ? Math.max(now, reset * 1000) : now + 60_000
  }
  return status === 429 ? now + 60_000 : null
}

export class GitHubClient {
  readonly apiUrl: string
  readonly webUrl: string
  private readonly now: () => number
  private readonly timeoutMs: number
  private readonly fetchImpl: typeof fetch

  constructor(private readonly options: GitHubClientOptions) {
    this.apiUrl = options.apiUrl.replace(/\/+$/, '')
    this.webUrl = options.webUrl.replace(/\/+$/, '')
    this.now = options.now ?? Date.now
    this.timeoutMs = options.timeoutMs ?? GITHUB_TIMEOUT_MS
    this.fetchImpl = options.fetch ?? fetchOut('git_host')
  }

  async request<T>(req: GitHubRequest): Promise<GitHubResponse<T>> {
    const base = req.base === 'web' ? this.webUrl : this.apiUrl
    const url = new URL(/^https?:\/\//.test(req.path) ? req.path : `${base}${req.path}`)
    // A Link header URL must stay on GitHub's own host.
    if (url.origin !== new URL(base).origin) throw new GitHubRequestError(req.endpoint, null, `refusing to follow a link to another host (${url.origin})`, false)
    for (const [k, v] of Object.entries(req.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v))
    const headers: Record<string, string> = {
      accept: req.accept ?? (req.base === 'web' ? 'application/json' : 'application/vnd.github+json'),
      'user-agent': GITHUB_USER_AGENT,
      'x-github-api-version': GITHUB_API_VERSION,
    }
    if (req.auth.kind === 'jwt') headers.authorization = `Bearer ${req.auth.jwt}`
    else if (req.auth.kind === 'token') headers.authorization = `token ${req.auth.token}`
    else if (req.auth.kind === 'app') headers.authorization = `Basic ${Buffer.from(`${req.auth.clientId}:${req.auth.clientSecret}`).toString('base64')}`
    if (req.json !== undefined) headers['content-type'] = 'application/json'
    let res: Response
    let at = url
    try {
      const signal = AbortSignal.timeout(this.timeoutMs)
      const init = { method: req.method ?? 'GET', headers, body: req.json !== undefined ? JSON.stringify(req.json) : undefined, redirect: 'manual' as const, signal }
      res = await this.fetchImpl(at, init)
      // a repository that was renamed or moved, before anybody told us: GitHub leads to it, and wants the same request there
      for (let hops = 0; req.base !== 'web' && hops < GITHUB_MAX_REDIRECTS && REDIRECTS.has(res.status); hops++) {
        const to = res.headers.get('location')
        const next = to ? new URL(to, at) : null
        if (!next || next.origin !== url.origin) break
        await res.body?.cancel().catch(() => {})
        at = next
        res = await this.fetchImpl(at, init)
      }
    } catch (err) {
      this.options.metrics?.githubApiRequests.inc({ endpoint: req.endpoint, status: 'error' })
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
      throw new GitHubRequestError(req.endpoint, null, timedOut ? `GitHub did not answer within ${this.timeoutMs} ms` : `GitHub could not be reached (${err instanceof Error ? err.message : String(err)})`, true)
    }
    this.options.metrics?.githubApiRequests.inc({ endpoint: req.endpoint, status: String(res.status) })
    const remaining = res.headers.get('x-ratelimit-remaining')
    if (remaining !== null && /^\d+$/.test(remaining)) this.options.metrics?.githubRateLimitRemaining.set(Number(remaining), { installation: req.rateLimitKey ?? 'none' })
    const text = await res.text().catch(() => '')
    let body: unknown = undefined
    if (text) {
      try {
        body = JSON.parse(text)
      } catch {
        body = undefined
      }
    }
    if (res.status >= 200 && res.status < 300) {
      if (body === undefined && text && res.status !== 204) throw new GitHubRequestError(req.endpoint, res.status, 'GitHub answered with a body that is not JSON', true)
      return { status: res.status, data: body as T, headers: res.headers }
    }
    if (res.status === 401 && req.auth.kind === 'jwt' && req.auth.again) {
      const jwt = await req.auth.again(Date.parse(res.headers.get('date') ?? ''))
      if (jwt !== null) return this.request<T>({ ...req, auth: { kind: 'jwt', jwt } })
    }
    const message = (body as GitHubErrorBody | undefined)?.message ?? `HTTP ${res.status}`
    const resetAt = rateLimitOf(res.status, res.headers, this.now())
    if (resetAt !== null) throw new GitHubRateLimitError(req.endpoint, res.status, message, resetAt)
    if (res.status === 401 || res.status === 403) throw new GitHubAuthError(req.endpoint, res.status, message)
    if (res.status === 404 || (res.status === 409 && /^Git Repository is empty/i.test(message))) throw new GitHubNotFoundError(req.endpoint, res.status, message)
    throw new GitHubRequestError(req.endpoint, res.status, message, res.status >= 500 || res.status === 408, reasonsOf(body as GitHubErrorBody | undefined))
  }

  /**
   * Every page of a list, following `Link: rel="next"` (at most `GITHUB_MAX_PAGES`). `pick` takes the items out of a
   * page (`(b) => b.repositories` for `GET /installation/repositories`).
   */
  async paginate<P, T>(req: GitHubRequest, pick: (page: P) => T[] | undefined, maxPages = GITHUB_MAX_PAGES): Promise<T[]> {
    const items: T[] = []
    let next: string | null = null
    for (let page = 0; page < maxPages; page++) {
      const res: GitHubResponse<P> = await this.request<P>(next ? { ...req, path: next, query: undefined } : req)
      items.push(...(pick(res.data) ?? []))
      next = nextLink(res.headers.get('link'))
      if (!next) return items
    }
    throw new GitHubRequestError(req.endpoint, null, `more than ${maxPages} pages`, false)
  }
}

// ── compare (BRN-3.2) ───────────────────────────────────────────────────────

/** GitHub lists at most this many files of a comparison ("Compare two commits": the first page, for the whole comparison). */
export const COMPARE_MAX_FILES = 300

export type ComparedFileStatus = 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'changed' | 'unchanged'

export interface ComparedFile {
  path: string
  status: ComparedFileStatus
  /** The path before a rename (or the source of a copy); null otherwise. */
  previousPath: string | null
}

export interface CommitComparison {
  /** `identical`, `ahead`, `behind` or `diverged`: where `head` stands against `base`. */
  status: string
  files: ComparedFile[]
  /** True when GitHub listed its maximum (300): more files may have changed than are listed. */
  truncated: boolean
}

/** A file of a comparison with its line counts and diff (SYNC-1.1's `get_push_changes`). */
export interface ComparedFileChanges extends ComparedFile {
  additions: number
  deletions: number
  /** The unified diff; null when GitHub gives none (a binary file, or one too large to show). */
  patch: string | null
  /** RPO-3.2: a renamed file whose text changed too, from a host that counts no lines. */
  edited?: true
}

/** A comparison with the number of commits from the merge base to `head`, and each file's line counts and diff. */
export interface CommitChanges extends CommitComparison {
  totalCommits: number
  files: ComparedFileChanges[]
}

const COMPARED_STATUSES = new Set<string>(['added', 'removed', 'modified', 'renamed', 'copied', 'changed', 'unchanged'])

/**
 * The answer of `GET /repos/{owner}/{repo}/compare/{base}...{head}` as the link checks read it: each file's path,
 * status and previous path (a rename's). Entries that are not a file with a path are left out; a status GitHub adds
 * later reads as `changed`. With `details` (SYNC-1.1), also the commits counted and each file's line counts and diff.
 */
export function parseComparison(endpoint: string, body: unknown): CommitComparison
export function parseComparison(endpoint: string, body: unknown, opts: { details: true }): CommitChanges
export function parseComparison(endpoint: string, body: unknown, opts: { details?: boolean } = {}): CommitComparison | CommitChanges {
  const b = body as { status?: unknown; files?: unknown; total_commits?: unknown } | null
  if (!b || typeof b !== 'object' || typeof b.status !== 'string') throw new GitHubRequestError(endpoint, 200, 'the comparison has no status', false)
  const raw = Array.isArray(b.files) ? b.files : []
  const count = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0)
  const files: Array<ComparedFile | ComparedFileChanges> = []
  for (const f of raw as Array<{ filename?: unknown; status?: unknown; previous_filename?: unknown; additions?: unknown; deletions?: unknown; patch?: unknown }>) {
    if (!f || typeof f.filename !== 'string' || f.filename.length === 0) continue
    const status = typeof f.status === 'string' && COMPARED_STATUSES.has(f.status) ? (f.status as ComparedFileStatus) : 'changed'
    const previousPath = (status === 'renamed' || status === 'copied') && typeof f.previous_filename === 'string' && f.previous_filename.length > 0 ? f.previous_filename : null
    files.push(opts.details ? { path: f.filename, status, previousPath, additions: count(f.additions), deletions: count(f.deletions), patch: typeof f.patch === 'string' ? f.patch : null } : { path: f.filename, status, previousPath })
  }
  const truncated = raw.length >= COMPARE_MAX_FILES
  return opts.details ? { status: b.status, files: files as ComparedFileChanges[], truncated, totalCommits: count(b.total_commits) } : { status: b.status, files, truncated }
}
