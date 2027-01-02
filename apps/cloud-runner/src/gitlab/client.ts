/**
 * The runner's GitLab client (RUN-19 step 2): GitLab's REST API v4 over `fetch` (no CLI), with the token of the
 * project's connection from `GitHostTokens` (the runner's memory; never asked of the credential socket).
 *
 * - `PRIVATE-TOKEN` header; `:id` is the URL-encoded project path (`group%2Fsub%2Fproject`, encoded once).
 * - Timeouts, tries after 429 and 5xx, and at most 4 calls in flight per runner: `host-rest.ts`.
 * - Errors are `GitLabApiError` with GitLab's status and its `message` or `error` text, never the token.
 * - Each call is one `gitlab.request` line (`op`, `host`, `status`, `seconds`, `attempt`), never the token, a path
 *   beyond the operation's name or a body; counted in `runner_gitlab_requests_total{op,result}` and
 *   `runner_gitlab_request_seconds`.
 *
 * GitLab's documentation of each call is listed in `apps/cloud-runner/README.md`, "GitLab" (checked 2026-12-04).
 */
import { gitlabCheckAt, type CheckAt } from '@nexgile/shared/threads/check-at'
import { gitlabApprovalsOf, isGitlabProgram, type GitLabApprovals } from '@nexgile/shared/threads/host-checks'
import { failedTestsOfGitLab, gitlabChildrenOf, gitlabJobsOf, type GitLabChild } from '@nexgile/shared/threads/host-jobs'
import type { FailedTest, HostJob } from '@nexgile/shared/threads/failed-jobs'
import { withoutDecidingActions, withoutQuickActions } from '@nexgile/shared/threads/quick-actions'
import { HostRest, type HostAnswer, type HostRestOptions, type HostRules, type HostStreamed, type HostTextReader } from '../host-rest.ts'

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
  head_pipeline?: { id: number; status: string; web_url?: string | null; updated_at?: string | null } | null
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
  /** `bot`: a program's account (`isGitlabProgram`). */
  author: { username: string; bot?: boolean; id?: number }
  system: boolean
  resolvable?: boolean
  resolved?: boolean
  created_at?: string
  position?: { new_path?: string | null; old_path?: string | null; new_line?: number | null; old_line?: number | null } | null
  /** The discussion it belongs to. */
  discussionId: string
}

export type { GitLabApprovals }

/** GitLab's role from which on somebody may push. */
const DEVELOPER = 30

/** A note as GitLab gets it: no line of it is an order (`/merge`), and it calls nobody but those it names: `@all` is everybody in the project. */
export const noteText = (body: string): string => withoutQuickActions(body).replace(/(^|[^\w`/@.])@(?=all\b)/gi, '$1@\u200b')

/** Pages of `discussions` read at most (100 per page). */
export const GITLAB_MAX_PAGES = 20
/** How long an open merge request stands for its branch before the list is asked again (`watchedMergeRequest`): another one can have been opened from it. */
export const OPEN_ONE_KEPT_MS = 2 * 60_000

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

/** `/projects/<group%2Fsub%2Fproject>`. */
export function projectPathOf(p: Pick<GitLabProjectRef, 'projectPath'>): string {
  return `/projects/${encodeURIComponent(p.projectPath)}`
}

/** A project by its path, or by the number that a child pipeline names it with. */
const projectAt = (project: string | number): string => (typeof project === 'number' ? `/projects/${project}` : projectPathOf({ projectPath: project }))
const pipelineAt = (project: string | number, pipeline: number): string => `${projectAt(project)}/pipelines/${pipeline}`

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

const RULES: HostRules<GitLabApiError> = {
  name: 'GitLab',
  event: 'gitlab.request',
  failed: (op, status, message, code) => new GitLabApiError(op, status, message, code),
  refusal: (status, json) => (status >= 200 && status < 300 ? null : errorText(json, status)),
}

export interface GitLabClientOptions extends HostRestOptions {
  /** GitLab refused this token. */
  onRefused?: (token: string) => void
}

export class GitLabClient {
  private readonly rest: HostRest<GitLabApiError>

  /** `getToken(apiBase, projectPath?)`: the connection's token for that API (and project), or null when there is none. */
  constructor(private readonly getToken: (apiBase: string, projectPath?: string) => Promise<string | null>, private readonly opts: GitLabClientOptions = {}) {
    this.rest = new HostRest(RULES, opts)
  }

  /** The calls in flight now (tests). */
  inFlightNow(): number {
    return this.rest.inFlightNow()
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

  /** `GET /projects/:id/merge_requests?source_branch=&state=all`: the open one, else the newest; undefined for none. A list says nothing of a pipeline (`head_pipeline`) or of the diff's commits, so the one that fits is asked for by its number. */
  async mergeRequestForBranch(p: GitLabProjectRef, branch: string): Promise<GitLabMr | undefined> {
    const q = new URLSearchParams({ source_branch: branch, state: 'all', per_page: '20', order_by: 'created_at', sort: 'desc' })
    const a = await this.request('mr_for_branch', p.apiBase, 'GET', `${projectPathOf(p)}/merge_requests?${q}`, undefined, p.projectPath)
    const list = (Array.isArray(a.json) ? a.json : []).filter(isMr).filter(mr => mr.source_branch === branch)
    const found = list.find(mr => mr.state === 'opened' || mr.state === 'locked') ?? [...list].sort((x, y) => y.iid - x.iid)[0]
    return found && this.getMergeRequest(p, found.iid)
  }

  private readonly openOnes = new Map<string, { iid: number; at: number }>()

  /** The same for a reader that asks every few seconds: the open one that it found is asked for by its number alone for a while, which saves the list. */
  async watchedMergeRequest(p: GitLabProjectRef, branch: string, now = Date.now()): Promise<GitLabMr | undefined> {
    const key = JSON.stringify([p.apiBase, p.projectPath, branch])
    const isOpen = (mr: GitLabMr) => mr.source_branch === branch && (mr.state === 'opened' || mr.state === 'locked')
    const known = this.openOnes.get(key)
    if (known && now - known.at < OPEN_ONE_KEPT_MS) {
      const mr = await this.getMergeRequest(p, known.iid).catch((error: unknown) => {
        if (error instanceof GitLabApiError && error.status === 404) return null
        throw error
      })
      if (mr && isOpen(mr)) return mr
    }
    for (const [k, { at }] of this.openOnes) if (k === key || now - at >= OPEN_ONE_KEPT_MS) this.openOnes.delete(k)
    const mr = await this.mergeRequestForBranch(p, branch)
    if (mr && isOpen(mr)) this.openOnes.set(key, { iid: mr.iid, at: now })
    return mr
  }

  /**
   * `POST /projects/:id/merge_requests`. GitLab refuses a second open one for the same branches (409, "Another open
   * merge request already exists for this source branch: !N"): that one is answered instead.
   */
  async createMergeRequest(p: GitLabProjectRef, o: { source: string; target: string; title: string; description: string }): Promise<GitLabMr> {
    try {
      const a = await this.request('mr_create', p.apiBase, 'POST', `${projectPathOf(p)}/merge_requests`, { source_branch: o.source, target_branch: o.target, title: o.title, description: withoutDecidingActions(o.description), remove_source_branch: false }, p.projectPath)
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
    await this.request('mr_update', p.apiBase, 'PUT', `${projectPathOf(p)}/merge_requests/${iidOf(iid)}`, { description: withoutDecidingActions(description) }, p.projectPath)
  }

  /** PRQ-10: `PUT /projects/:id/merge_requests/:iid` with `target_branch`. */
  async setTargetBranch(p: GitLabProjectRef, iid: number, branch: string): Promise<void> {
    await this.request('mr_update', p.apiBase, 'PUT', `${projectPathOf(p)}/merge_requests/${iidOf(iid)}`, { target_branch: branch }, p.projectPath)
  }

  /** PRQ-10: the same with `state_event=reopen`. */
  async reopenMergeRequest(p: GitLabProjectRef, iid: number): Promise<void> {
    await this.request('mr_update', p.apiBase, 'PUT', `${projectPathOf(p)}/merge_requests/${iidOf(iid)}`, { state_event: 'reopen' }, p.projectPath)
  }

  /** `GET /projects/:id/merge_requests/:iid/approvals`. */
  async approvals(p: GitLabProjectRef, iid: number): Promise<GitLabApprovals> {
    const a = await this.request('mr_approvals', p.apiBase, 'GET', `${projectPathOf(p)}/merge_requests/${iidOf(iid)}/approvals`, undefined, p.projectPath)
    return gitlabApprovalsOf(a.json)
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
   * #2305: `POST /projects/:id/merge_requests/:iid/discussions/:discussion_id/notes`, or `…/notes` below the merge request
   * (https://docs.gitlab.com/api/discussions/#add-note-to-existing-merge-request-thread, read 31 December 2026). Answers the note's id.
   */
  async addNote(p: GitLabProjectRef, iid: number, body: string, discussionId?: string): Promise<number | null> {
    const at = `${projectPathOf(p)}/merge_requests/${iidOf(iid)}`
    const a = await this.request('mr_note_create', p.apiBase, 'POST', discussionId === undefined ? `${at}/notes` : `${at}/discussions/${encodeURIComponent(discussionId)}/notes`, { body: noteText(body) }, p.projectPath)
    const id = (a.json as { id?: unknown } | null)?.id
    return typeof id === 'number' ? id : null
  }

  /**
   * #2305: whether this account may push to the project: Developers and above may
   * (https://docs.gitlab.com/api/project_members/#retrieve-a-member-of-a-project-including-inherited-and-invited-members). Null: GitLab did not say.
   */
  async mayPush(p: GitLabProjectRef, userId: number): Promise<boolean | null> {
    try {
      const { json } = await this.request('member', p.apiBase, 'GET', `${projectPathOf(p)}/members/all/${userId}`, undefined, p.projectPath)
      const { state, access_level } = (json ?? {}) as { state?: unknown; access_level?: unknown }
      return state === 'active' && typeof access_level === 'number' && access_level >= DEVELOPER
    } catch (error) {
      if (error instanceof GitLabApiError && error.status === 404) return false
      if (error instanceof GitLabApiError && error.status === 403) return null
      throw error
    }
  }

  /**
   * `GET /projects/:id`: how the project merges (`squash_option`: `always`, `default_on`, `default_off`, `never`), its
   * default branch, its visibility (`private`, `internal`, `public`) and the description that its settings give to a merge
   * request (`merge_requests_template`, which only those who may change the project get, on a paid plan).
   */
  async project(p: GitLabProjectRef): Promise<{ squashOption: string; defaultBranch: string | null; visibility: string | null; mergeRequestsTemplate: string | null; hasTrains: boolean }> {
    const a = await this.request('project', p.apiBase, 'GET', projectPathOf(p), undefined, p.projectPath)
    const o = (a.json ?? {}) as Record<string, unknown>
    return {
      squashOption: typeof o.squash_option === 'string' ? o.squash_option : 'default_off',
      defaultBranch: typeof o.default_branch === 'string' ? o.default_branch : null,
      visibility: typeof o.visibility === 'string' ? o.visibility : null,
      mergeRequestsTemplate: typeof o.merge_requests_template === 'string' && o.merge_requests_template.trim() ? o.merge_requests_template : null,
      hasTrains: o.merge_trains_enabled === true,
    }
  }

  /**
   * PRQ-11: `GET /projects/:id/templates/merge_requests`: the names of the templates that a merge request of the project can take,
   * those of its groups and of the instance too (https://docs.gitlab.com/api/project_templates/, read 31 December 2026).
   */
  async mergeRequestTemplates(p: GitLabProjectRef): Promise<string[]> {
    const { json } = await this.request('mr_templates', p.apiBase, 'GET', `${projectPathOf(p)}/templates/merge_requests?per_page=100`, undefined, p.projectPath)
    return Array.isArray(json) ? json.flatMap((t: unknown) => (typeof (t as { key?: unknown } | null)?.key === 'string' ? [(t as { key: string }).key] : [])) : []
  }

  /** The text of one of them. */
  async mergeRequestTemplate(p: GitLabProjectRef, key: string): Promise<string | null> {
    const { json } = await this.request('mr_template', p.apiBase, 'GET', `${projectPathOf(p)}/templates/merge_requests/${encodeURIComponent(key)}`, undefined, p.projectPath)
    const content = (json as { content?: unknown } | null)?.content
    return typeof content === 'string' ? content : null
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

  // ─── #2305: merge trains ("Merge trains API", https://docs.gitlab.com/api/merge_trains/, read 2 January 2027) ───────

  /**
   * `POST /projects/:id/merge_trains/merge_requests/:iid` at the head `sha` that was read. A plain merge goes past the train: it stops the pipelines
   * of everybody who waits there, and is refused where the project keeps everybody to the train.
   */
  async addToTrain(p: GitLabProjectRef, iid: number, o: { sha: string; squash: boolean }): Promise<void> {
    await this.request('merge_train_add', p.apiBase, 'POST', `${projectPathOf(p)}/merge_trains/merge_requests/${iidOf(iid)}`, { sha: o.sha, squash: o.squash }, p.projectPath)
  }

  /** Whether it waits in the train of its branch now. */
  async isInTrain(p: GitLabProjectRef, iid: number): Promise<boolean> {
    try {
      const { json } = await this.request('merge_train_status', p.apiBase, 'GET', `${projectPathOf(p)}/merge_trains/merge_requests/${iidOf(iid)}`, undefined, p.projectPath)
      return ['idle', 'fresh', 'stale', 'merging'].includes(String((json as { status?: unknown } | null)?.status))
    } catch (error) {
      if (error instanceof GitLabApiError && error.status === 404) return false
      throw error
    }
  }

  // ─── PRQ-8: the jobs of a pipeline ("Jobs API", "Pipelines API"; checked 2026-12-31) ────────────────────────────

  /** `GET /projects/:id/pipelines/:pipeline_id/jobs`: the newest try of each job, every page. `p` may be a child's project. */
  async jobs(p: GitLabProjectRef, project: string | number, pipeline: number): Promise<HostJob[]> {
    const jobs: HostJob[] = []
    for (let page = 1; page <= GITLAB_MAX_PAGES; page++) {
      const a = await this.request('pipeline_jobs', p.apiBase, 'GET', `${pipelineAt(project, pipeline)}/jobs?per_page=100&page=${page}`, undefined, p.projectPath)
      jobs.push(...gitlabJobsOf(a.json, project))
      if (Number(a.headers.get('x-next-page')) !== page + 1) break
    }
    return jobs
  }

  /** AUT-7: the newest try of one job of a commit, or of the status that a program outside posted (`GET …/repository/commits/:sha/statuses`). Without `ref` GitLab takes the default branch. */
  async checkAt(p: GitLabProjectRef, sha: string, name: string, ref?: string): Promise<CheckAt> {
    const q = new URLSearchParams({ name, per_page: '100', ...(ref ? { ref } : {}) })
    return gitlabCheckAt((await this.request('commit_statuses', p.apiBase, 'GET', `${projectPathOf(p)}/repository/commits/${encodeURIComponent(sha)}/statuses?${q}`, undefined, p.projectPath)).json, name)
  }

  /** The pipelines that a pipeline started: `GET …/trigger_jobs`, and `…/bridges` at a GitLab before 19.2. */
  async children(p: GitLabProjectRef, project: string | number, pipeline: number): Promise<GitLabChild[]> {
    const read = (list: string) => this.request('pipeline_children', p.apiBase, 'GET', `${pipelineAt(project, pipeline)}/${list}?per_page=100`, undefined, p.projectPath)
    let a: HostAnswer
    try {
      a = await read('trigger_jobs')
    } catch (error) {
      if (!(error instanceof GitLabApiError) || error.status !== 404) throw error
      a = await read('bridges')
    }
    return gitlabChildrenOf(a.json)
  }

  /** `GET /projects/:id/jobs/:job_id/trace`, read by what `open` makes. */
  async trace<T extends HostTextReader>(p: GitLabProjectRef, project: string | number, job: number, open: () => T): Promise<HostStreamed<T>> {
    const token = await this.tokenOf('job_log', p.apiBase, p.projectPath)
    return this.rest.stream('job_log', `${p.apiBase.replace(/\/+$/, '')}${projectAt(project)}/jobs/${job}/trace`, { 'PRIVATE-TOKEN': token }, open)
  }

  /** The failed tests of the report of one job: `GET /projects/:id/pipelines/:pipeline_id/test_report`, whose suites have the jobs' names. */
  async failedTests(p: GitLabProjectRef, project: string | number, pipeline: number, job: string): Promise<FailedTest[]> {
    const a = await this.request('test_report', p.apiBase, 'GET', `${pipelineAt(project, pipeline)}/test_report`, undefined, p.projectPath)
    return failedTestsOfGitLab(a.json, job)
  }

  private async tokenOf(op: string, apiBase: string, projectPath?: string): Promise<string> {
    const token = await this.getToken(apiBase, projectPath)
    if (!token) throw new GitLabApiError(op, null, 'GitLab access is not available for this project.', 'no_token')
    return token
  }

  /**
   * One call: `path` below `apiBase` (with its query), JSON `body` for POST and PUT. Answers 2xx with the parsed body;
   * anything else throws `GitLabApiError` after the tries of `host-rest.ts`.
   */
  async request(op: string, apiBase: string, method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, projectPath?: string): Promise<HostAnswer> {
    const token = await this.tokenOf(op, apiBase, projectPath)
    try {
      return await this.rest.request(op, method, `${apiBase.replace(/\/+$/, '')}${path}`, { 'PRIVATE-TOKEN': token }, body)
    } catch (error) {
      if (error instanceof GitLabApiError && error.status === 401) this.opts.onRefused?.(token)
      throw error
    }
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
  const author = o.author as { username?: unknown; bot?: unknown; id?: unknown } | null
  const position = o.position && typeof o.position === 'object' ? (o.position as GitLabNote['position']) : null
  return {
    id: o.id,
    type: typeof o.type === 'string' ? o.type : null,
    body: typeof o.body === 'string' ? o.body : '',
    author: { username: typeof author?.username === 'string' ? author.username : '', ...(isGitlabProgram(author) ? { bot: true } : {}), ...(typeof author?.id === 'number' ? { id: author.id } : {}) },
    system: o.system === true,
    resolvable: o.resolvable === true,
    resolved: o.resolved === true,
    ...(typeof o.created_at === 'string' ? { created_at: o.created_at } : {}),
    position,
    discussionId,
  }
}
