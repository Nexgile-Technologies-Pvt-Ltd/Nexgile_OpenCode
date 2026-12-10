/**
 * The runner's GitLab client (RUN-19 step 2): GitLab's REST API v4 over `fetch` (no CLI), with the token of the
 * project's connection from `GitHostTokens` (the runner's memory; never asked of the credential socket).
 *
 * - `PRIVATE-TOKEN` header; `:id` is the URL-encoded project path (`group%2Fsub%2Fproject`, encoded once).
 * - 15 s per call; at most 4 calls in flight per runner (later ones wait their turn); a call answered 429 or 5xx is
 *   tried again at most 3 more times, after `Retry-After` (seconds or an HTTP date, at most 30 s) or a backoff of
 *   1, 2 and 4 s; nothing else is retried. A timeout or a refused connection counts as a 5xx. A write (`POST`, `PUT`)
 *   is tried again only after a 429, which says GitLab did not do it.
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

/** RUN-19 M2: a merge request as GitLab answers it (the fields the runner reads). */
export interface GitLabMr {
  iid: number
  title: string
  description: string | null
  /** `opened`, `closed`, `locked` or `merged`. */
  state: string
  draft?: boolean
  work_in_progress?: boolean
  web_url: string
  source_branch: string
  target_branch: string
  /** The source branch's head. */
  sha: string | null
  head_pipeline?: { id: number; status: string; web_url?: string | null } | null
  detailed_merge_status?: string | null
  has_conflicts?: boolean
  diff_refs?: { base_sha?: string | null; head_sha?: string | null; start_sha?: string | null } | null
  merge_when_pipeline_succeeds?: boolean
  author?: { username?: string } | null
}

/** One note of a merge request's discussion. */
export interface GitLabNote {
  id: number
  /** `DiffNote` (on a line), `DiscussionNote` (a reply) or null. */
  type: string | null
  body: string
  author: { username: string; bot?: boolean }
  system: boolean
  resolvable?: boolean
  resolved?: boolean
  created_at?: string
  position?: { new_path?: string | null; old_path?: string | null; new_line?: number | null; old_line?: number | null } | null
  /** The discussion it belongs to. */
  discussionId: string
}

export interface GitLabApprovals {
  approved: boolean
  approvals_required: number
  approvals_left: number
  approved_by: Array<{ user: { username: string } }>
}

/** Pages of `discussions` read at most (100 per page). */
export const GITLAB_MAX_PAGES = 20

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

  // ─── RUN-19 M2: merge requests (GitLab's "Merge requests API", "Merge request approvals API", "Discussions API",
  // "Projects API"; each checked 2026-12-04, listed in apps/cloud-runner/README.md) ───────────────────────────────

  /** `GET /projects/:id/merge_requests?source_branch=&state=all`: the open one, else the newest; undefined for none. */
  async mergeRequestForBranch(p: GitLabProjectRef, branch: string): Promise<GitLabMr | undefined> {
    const q = new URLSearchParams({ source_branch: branch, state: 'all', per_page: '20', order_by: 'created_at', sort: 'desc' })
    const a = await this.request('mr_for_branch', p.apiBase, 'GET', `${projectPathOf(p)}/merge_requests?${q}`, undefined, p.projectPath)
    const list = (Array.isArray(a.json) ? a.json : []).filter(isMr).filter(mr => mr.source_branch === branch)
    return list.find(mr => mr.state === 'opened' || mr.state === 'locked') ?? [...list].sort((x, y) => y.iid - x.iid)[0]
  }

  /**
   * `POST /projects/:id/merge_requests`. GitLab refuses a second open one for the same branches (409, "Another open
   * merge request already exists for this source branch: !N"): that one is answered instead.
   */
  async createMergeRequest(p: GitLabProjectRef, o: { source: string; target: string; title: string; description: string }): Promise<GitLabMr> {
    try {
      const a = await this.request('mr_create', p.apiBase, 'POST', `${projectPathOf(p)}/merge_requests`, { source_branch: o.source, target_branch: o.target, title: o.title, description: o.description, remove_source_branch: false }, p.projectPath)
      if (!isMr(a.json)) throw new GitLabApiError('mr_create', a.status, 'GitLab did not answer the new merge request.')
      return a.json
    } catch (error) {
      const iid = error instanceof GitLabApiError && error.status === 409 ? /already exists[^!]*!(\d+)/.exec(error.message)?.[1] : undefined
      if (iid) return this.getMergeRequest(p, Number(iid))
      throw error
    }
  }

  /** `GET /projects/:id/merge_requests/:iid` (with `head_pipeline`, `detailed_merge_status`, `sha`). */
  async getMergeRequest(p: GitLabProjectRef, iid: number): Promise<GitLabMr> {
    const a = await this.request('mr_get', p.apiBase, 'GET', `${projectPathOf(p)}/merge_requests/${iidOf(iid)}`, undefined, p.projectPath)
    if (!isMr(a.json)) throw new GitLabApiError('mr_get', a.status, `GitLab answered an unreadable merge request !${iid}.`)
    return a.json
  }

  /** `PUT /projects/:id/merge_requests/:iid` with `description`. */
  async updateDescription(p: GitLabProjectRef, iid: number, description: string): Promise<void> {
    await this.request('mr_update', p.apiBase, 'PUT', `${projectPathOf(p)}/merge_requests/${iidOf(iid)}`, { description }, p.projectPath)
  }

  /** `GET /projects/:id/merge_requests/:iid/approvals`. */
  async approvals(p: GitLabProjectRef, iid: number): Promise<GitLabApprovals> {
    const a = await this.request('mr_approvals', p.apiBase, 'GET', `${projectPathOf(p)}/merge_requests/${iidOf(iid)}/approvals`, undefined, p.projectPath)
    const o = (a.json ?? {}) as Record<string, unknown>
    const by = Array.isArray(o.approved_by) ? o.approved_by : []
    return {
      approved: o.approved === true,
      approvals_required: typeof o.approvals_required === 'number' ? o.approvals_required : 0,
      approvals_left: typeof o.approvals_left === 'number' ? o.approvals_left : 0,
      approved_by: by.flatMap(x => {
        const name = (x as { user?: { username?: unknown } })?.user?.username
        return typeof name === 'string' ? [{ user: { username: name } }] : []
      }),
    }
  }

  /** `GET /projects/:id/merge_requests/:iid/discussions`, every page (at most `GITLAB_MAX_PAGES`): the notes, oldest first. */
  async discussions(p: GitLabProjectRef, iid: number): Promise<GitLabNote[]> {
    const notes: GitLabNote[] = []
    for (let page = 1; page <= GITLAB_MAX_PAGES; page++) {
      const a = await this.request('mr_discussions', p.apiBase, 'GET', `${projectPathOf(p)}/merge_requests/${iidOf(iid)}/discussions?per_page=100&page=${page}`, undefined, p.projectPath)
      for (const d of Array.isArray(a.json) ? a.json : []) {
        const id = (d as { id?: unknown })?.id
        for (const n of Array.isArray((d as { notes?: unknown })?.notes) ? (d as { notes: unknown[] }).notes : []) {
          const note = noteOf(n, typeof id === 'string' ? id : '')
          if (note) notes.push(note)
        }
      }
      const next = a.headers.get('x-next-page')
      if (!next || Number(next) !== page + 1) break
    }
    return notes
  }

  /**
   * `GET /projects/:id`: how the project merges (`squash_option`: `always`, `default_on`, `default_off`, `never`), its
   * default branch and its visibility (`private`, `internal`, `public`).
   */
  async project(p: GitLabProjectRef): Promise<{ squashOption: string; defaultBranch: string | null; visibility: string | null }> {
    const a = await this.request('project', p.apiBase, 'GET', projectPathOf(p), undefined, p.projectPath)
    const o = (a.json ?? {}) as Record<string, unknown>
    return {
      squashOption: typeof o.squash_option === 'string' ? o.squash_option : 'default_off',
      defaultBranch: typeof o.default_branch === 'string' ? o.default_branch : null,
      visibility: typeof o.visibility === 'string' ? o.visibility : null,
    }
  }

  /**
   * `PUT /projects/:id/merge_requests/:iid/merge` with the head `sha` that was read (GitLab answers 409 when the branch
   * moved since) and `squash`. The source branch stays.
   */
  async merge(p: GitLabProjectRef, iid: number, o: { sha: string; squash: boolean }): Promise<GitLabMr> {
    const a = await this.request('mr_merge', p.apiBase, 'PUT', `${projectPathOf(p)}/merge_requests/${iidOf(iid)}/merge`, { sha: o.sha, squash: o.squash, should_remove_source_branch: false }, p.projectPath)
    if (!isMr(a.json)) throw new GitLabApiError('mr_merge', a.status, `GitLab answered an unreadable merge request !${iid}.`)
    return a.json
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
      // A write GitLab may have done before failing (a 5xx, a timeout) is not sent again: only 429 says it was not.
      const retriable = status === 429 || (method === 'GET' && (status === null || status >= 500))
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

function iidOf(iid: number): number {
  if (!Number.isInteger(iid) || iid <= 0) throw new GitLabApiError('mr', null, `!${iid} is not a merge request.`)
  return iid
}

function isMr(v: unknown): v is GitLabMr {
  const o = v as Record<string, unknown> | null
  return !!o && typeof o === 'object' && typeof o.iid === 'number' && typeof o.web_url === 'string' && typeof o.state === 'string' && typeof o.source_branch === 'string'
}

function noteOf(v: unknown, discussionId: string): GitLabNote | null {
  const o = v as Record<string, unknown> | null
  if (!o || typeof o !== 'object' || typeof o.id !== 'number') return null
  const author = o.author as { username?: unknown; bot?: unknown } | null
  const position = o.position && typeof o.position === 'object' ? (o.position as GitLabNote['position']) : null
  return {
    id: o.id,
    type: typeof o.type === 'string' ? o.type : null,
    body: typeof o.body === 'string' ? o.body : '',
    author: { username: typeof author?.username === 'string' ? author.username : '', ...(author?.bot === true ? { bot: true } : {}) },
    system: o.system === true,
    resolvable: o.resolvable === true,
    resolved: o.resolved === true,
    ...(typeof o.created_at === 'string' ? { created_at: o.created_at } : {}),
    position,
    discussionId,
  }
}
