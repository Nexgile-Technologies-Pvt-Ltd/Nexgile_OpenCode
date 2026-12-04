/**
 * A GitLab for tests (PLT-06): the parts of the REST API v4 a connection uses, with project and group access tokens,
 * and Git smart HTTP for the projects' clone URLs (`info/refs` with Basic authentication, any user name and the token
 * as password, as GitLab does). Served over plain HTTP on 127.0.0.1; `fake-network.ts` routes the test host name to it.
 *
 * - `GET /api/v4/personal_access_tokens/self`: the token's `scopes`, `expires_at`, `active`, `revoked`;
 *   `selfEndpoint: 'not_found'` answers 404 as a GitLab that refuses it for project tokens would.
 * - `GET /api/v4/user` (the token's bot user), `/groups`, `/projects?membership=true`, `/projects/:id`,
 *   `/groups/:id/projects?include_subgroups=true` (pages of `per_page`, `x-next-page`, newest activity first),
 *   `/projects/:id/repository/branches`.
 * - A token without `api` or `read_api` gets 403 `insufficient_scope` from the API; an unknown, revoked or expired one
 *   401. Clone needs `read_repository`, push `write_repository`.
 * - `latencyMs` delays every answer (an 11 s one outlasts the platform's 10 s timeout); `redirectTo` answers 302.
 * - `gitlabWebhook` builds a delivery as GitLab sends it, signed with a signing token or carrying a secret token.
 * - RUN-19: `seedRepository` gives a project a real bare repository (one commit of the files given) under the fake's
 *   own folder: its clone URL then serves Git smart HTTP for real (`git http-backend`, as OPS-01's fake GitHub does),
 *   so a runner clones, fetches and pushes; the branches the API lists are the repository's. `startFakeGitLab({ port })`
 *   serves on 127.0.0.1 with the base URL `http://127.0.0.1:<port>` (and a sub-path when given), for the runner's tests
 *   (one fake GitLab for the platform's and the runner's tests).
 * - RUN-19 merge requests: `/projects/:id` (`:id` the number or the URL-encoded path, as GitLab takes either) with
 *   `squash_option`; `/projects/:id/merge_requests` (`source_branch`, `state`; `POST` opens one, 409 when the branch has
 *   an open one), `/merge_requests/:iid` (`head_pipeline`, `detailed_merge_status`, `sha`, `diff_refs`; `PUT` changes the
 *   title or description), `/approvals`, `/discussions` (pages), and `PUT /merge_requests/:iid/merge` with `sha` and
 *   `squash`: 409 when `sha` is not the source branch's head, 405 when it is not open or is a draft, 406 when it
 *   conflicts or GitLab's status says it cannot merge; a seeded repository's target branch then gets a real merge commit.
 *   Writing needs the `api` scope (`read_api` gets 403 `insufficient_scope`). The tests set the pipeline, approvals,
 *   notes and merge status (`setPipeline`, `approve`, `addNote`, `setMergeStatus`), make the next answers fail
 *   (`failNext`), and read what the API saw at most at once (`maxConcurrentApi`).
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { gitHttpBackend } from '../../../../infra/dev/fake-github/git-http.ts'
import { git, gitEnv, isAncestor, listBranches, revParse } from '../../../../infra/dev/fake-github/repos.ts'
import { signatureEntry } from '../../src/modules/git/gitlab-webhook-signature.ts'
import { advertisement, basicOf, type FakeRepository } from './fake-git-http.ts'

/** A new signing token as GitLab shows it (`whsec_` and base64 of 32 bytes), with its key. */
export function newSigningToken(): { text: string; key: Uint8Array } {
  const key = new Uint8Array(randomBytes(32))
  return { text: `whsec_${Buffer.from(key).toString('base64')}`, key }
}

/**
 * The headers and body of one GitLab webhook delivery (GitLab's "Webhooks" page): `X-Gitlab-Event`,
 * `X-Gitlab-Instance`, `X-Gitlab-Webhook-UUID`, `X-Gitlab-Event-UUID`, `Idempotency-Key`, `webhook-id`,
 * `webhook-timestamp`, and `webhook-signature` with a signing key or `X-Gitlab-Token` with a secret token.
 */
export function gitlabWebhook(o: {
  event: string
  body: unknown
  signingKey?: Uint8Array
  /** More `v1,` entries before the real one (a key being rotated). */
  extraSignatures?: string[]
  secretToken?: string
  webhookId?: string
  /** Seconds. */
  timestamp?: number
  instance?: string
}): { headers: Record<string, string>; body: string } {
  const body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body)
  const id = o.webhookId ?? `msg_${randomBytes(12).toString('hex')}`
  const ts = String(o.timestamp ?? Math.floor(Date.now() / 1000))
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-gitlab-event': o.event,
    'x-gitlab-instance': o.instance ?? 'https://gitlab.test',
    'x-gitlab-webhook-uuid': randomUUID(),
    'x-gitlab-event-uuid': randomUUID(),
    'idempotency-key': id,
    'webhook-id': id,
    'webhook-timestamp': ts,
    'user-agent': 'GitLab/19.1.0',
  }
  if (o.signingKey) headers['webhook-signature'] = [...(o.extraSignatures ?? []), signatureEntry(o.signingKey, id, ts, new TextEncoder().encode(body))].join(' ')
  if (o.secretToken !== undefined) headers['x-gitlab-token'] = o.secretToken
  return { headers, body }
}

export interface FakeGitLabToken {
  kind: 'project' | 'group'
  /** The project or group the token belongs to. */
  targetId: number
  scopes: string[]
  /** `YYYY-MM-DD`, or null. */
  expiresAt?: string | null
  revoked?: boolean
  active?: boolean
  /** false: a personal access token (its user is not a bot). */
  bot?: boolean
}

export interface FakeGitLabProject {
  id: number
  path: string
  groupId: number | null
  defaultBranch: string | null
  visibility: 'private' | 'internal' | 'public'
  archived: boolean
  lastActivityAt: string
  branches: Record<string, string>
  /** RUN-19: GitLab's project setting (`default_off` unless set). */
  squashOption?: 'never' | 'always' | 'default_on' | 'default_off'
}

/** RUN-19: one note of a merge request's discussion. */
export interface FakeGitLabNote {
  id: number
  body: string
  /** The author's user name; `bot` for a bot user. */
  author: string
  bot?: boolean
  /** A diff note on a line of a file. */
  position?: { path: string; line: number }
  /** A system note (`added 1 commit`). */
  system?: boolean
  resolved?: boolean
  createdAt: string
}

/** RUN-19: a merge request as the fake keeps it. */
export interface FakeGitLabMergeRequest {
  iid: number
  projectId: number
  title: string
  description: string
  sourceBranch: string
  targetBranch: string
  state: 'opened' | 'closed' | 'locked' | 'merged'
  draft: boolean
  author: string
  /** The head when the project has no repository (else its source branch's head). */
  sha: string
  pipeline: { id: number; status: string } | null
  /** GitLab's `detailed_merge_status` when a test set it; else worked out (`not_open`, `draft_status`, `conflict`, `not_approved`, `mergeable`). */
  mergeStatus: string | null
  approvalsRequired: number
  approvedBy: string[]
  /** One discussion per note (`individual_note`) unless a note answers another. */
  discussions: Array<{ id: string; notes: FakeGitLabNote[] }>
  mergeCommitSha: string | null
  squash: boolean | null
  createdAt: string
  updatedAt: string
}

export interface FakeGitLab {
  readonly port: number
  /** `https://gitlab.test` (or with a sub-path): what the projects' URLs start with. */
  readonly baseUrl: string
  addToken(token: string, t: FakeGitLabToken): void
  revoke(token: string): void
  addGroup(g: { id: number; fullPath: string; parentId?: number | null }): void
  addProject(p: Partial<FakeGitLabProject> & { id: number; path: string }): FakeGitLabProject
  /** `count` projects `<group path>/p-0001`… in a group, newest activity first by id. */
  addProjects(groupId: number, count: number, firstId: number): void
  set(opts: { latencyMs?: number; redirectTo?: string | null; selfEndpoint?: 'ok' | 'not_found'; failWith?: number | null }): void
  /** Requests answered: `METHOD path` (no query, no token). */
  readonly requests: string[]
  /**
   * RUN-19: a real bare repository for the project, with one commit of `files` on its default branch (`main` when it
   * has none); Git smart HTTP on its clone URL then clones, fetches and pushes for real.
   */
  seedRepository(projectId: number, files?: Record<string, string>): void
  /** RUN-19: the bare repository's folder of a seeded project (tests read what was pushed). */
  repositoryPath(projectId: number): string
  /** RUN-19: the project's path with its namespace (`acme/platform/api`). */
  fullPath(projectId: number): string
  /** RUN-19: a project's merge requests, newest first. */
  mergeRequests(projectId: number): FakeGitLabMergeRequest[]
  /** RUN-19: one merge request (throws when there is none). */
  mergeRequest(projectId: number, iid: number): FakeGitLabMergeRequest
  /** RUN-19: opens a merge request as a person would (not through the API). */
  openMergeRequest(projectId: number, o: { source: string; target?: string; title: string; description?: string; draft?: boolean; author?: string }): FakeGitLabMergeRequest
  /** RUN-19: the head pipeline's status (`running`, `failed`, …), or null for none. */
  setPipeline(projectId: number, iid: number, status: string | null): void
  approve(projectId: number, iid: number, username: string): void
  setApprovalsRequired(projectId: number, iid: number, count: number): void
  /** RUN-19: a note on a merge request (a diff note with `position`); its id. */
  addNote(projectId: number, iid: number, note: Omit<FakeGitLabNote, 'id' | 'createdAt'> & { createdAt?: string }): number
  /** RUN-19: GitLab's `detailed_merge_status` from now on; null works it out again. */
  setMergeStatus(projectId: number, iid: number, status: string | null): void
  /** RUN-19: a commit on a branch of a seeded project (someone else's push); its id. */
  commitOnBranch(projectId: number, branch: string, message: string): string
  /** RUN-19: the next `count` API calls (matching `path`, when given) answer `status` (with `Retry-After` when given). */
  failNext(count: number, status: number, o?: { retryAfter?: string; path?: RegExp }): void
  /** RUN-19: the most API calls answered at once since the last reset; `reset` starts again. */
  maxConcurrentApi(reset?: boolean): number
  stop(): void
}

const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined) } })
const unauthorized = () => json({ message: '401 Unauthorized' }, { status: 401 })
const insufficientScope = () =>
  json(
    { error: 'insufficient_scope', error_description: 'The request requires higher privileges than provided by the access token.', scope: 'api read_api' },
    { status: 403, headers: { 'www-authenticate': 'Bearer realm="", error="insufficient_scope", error_description="The request requires higher privileges than provided by the access token.", scope="api read_api"' } },
  )
const notFound = (what = 'Project') => json({ message: `404 ${what} Not Found` }, { status: 404 })

export function createFakeGitLab(opts: { baseUrl: string | ((port: number) => string); port?: number }): FakeGitLab {
  let baseUrl = ''
  let basePath = ''
  const setBase = (url: string) => {
    baseUrl = url.replace(/\/+$/, '')
    basePath = new URL(baseUrl).pathname.replace(/\/+$/, '')
  }
  if (typeof opts.baseUrl === 'string') setBase(opts.baseUrl)
  /** Seeded projects' bare repositories, under a folder of this fake's own. */
  let gitRoot: string | null = null
  const seeded = new Set<number>()
  const tokens = new Map<string, FakeGitLabToken>()
  const groups = new Map<number, { id: number; fullPath: string; parentId: number | null }>()
  const projects = new Map<number, FakeGitLabProject>()
  const requests: string[] = []
  let latencyMs = 0
  let redirectTo: string | null = null
  let selfEndpoint: 'ok' | 'not_found' = 'ok'
  let failWith: number | null = null
  /** RUN-19: merge requests by project; the next answers to fail; API calls answered at once. */
  const mergeRequestsOf = new Map<number, FakeGitLabMergeRequest[]>()
  const failures: Array<{ count: number; status: number; retryAfter?: string; path?: RegExp }> = []
  let apiNow = 0
  let apiMax = 0
  let nextNoteId = 1
  let nextPipelineId = 100

  const groupPath = (id: number | null) => (id === null ? 'users' : (groups.get(id)?.fullPath ?? `group-${id}`))
  const fullPathOf = (p: FakeGitLabProject) => `${groupPath(p.groupId)}/${p.path}`
  /** `:id` as GitLab takes it: the project's number or its URL-encoded path (any case). */
  const projectOf = (id: string): FakeGitLabProject | undefined => {
    if (/^\d+$/.test(id)) return projects.get(Number(id))
    let wanted: string
    try {
      wanted = decodeURIComponent(id).toLowerCase()
    } catch {
      return undefined
    }
    return [...projects.values()].find((p) => fullPathOf(p).toLowerCase() === wanted)
  }
  const projectJson = (p: FakeGitLabProject) => ({
    id: p.id,
    squash_option: p.squashOption ?? 'default_off',
    merge_method: 'merge',
    name: p.path,
    path: p.path,
    path_with_namespace: fullPathOf(p),
    default_branch: p.defaultBranch,
    visibility: p.visibility,
    archived: p.archived,
    web_url: `${baseUrl}/${fullPathOf(p)}`,
    http_url_to_repo: `${baseUrl}/${fullPathOf(p)}.git`,
    last_activity_at: p.lastActivityAt,
  })
  /** The group and its subgroups, at any depth. */
  const subtree = (id: number): number[] => {
    const out = [id]
    for (let i = 0; i < out.length; i++) for (const g of groups.values()) if (g.parentId === out[i] && !out.includes(g.id)) out.push(g.id)
    return out
  }
  const reached = (t: FakeGitLabToken): FakeGitLabProject[] => {
    if (t.kind === 'project') return projects.has(t.targetId) ? [projects.get(t.targetId)!] : []
    const ids = new Set(subtree(t.targetId))
    return [...projects.values()].filter((p) => p.groupId !== null && ids.has(p.groupId)).sort((a, b) => (a.lastActivityAt < b.lastActivityAt ? 1 : a.lastActivityAt > b.lastActivityAt ? -1 : b.id - a.id))
  }
  const usable = (t: FakeGitLabToken | undefined, today: string) => !!t && !t.revoked && t.active !== false && !(t.expiresAt && t.expiresAt < today)
  const page = <T>(items: T[], url: URL): Response => {
    const per = Math.min(100, Math.max(1, Number(url.searchParams.get('per_page') ?? 20)))
    const n = Math.max(1, Number(url.searchParams.get('page') ?? 1))
    const slice = items.slice((n - 1) * per, n * per)
    const more = n * per < items.length
    return json(slice, { headers: { 'x-page': String(n), 'x-per-page': String(per), 'x-next-page': more ? String(n + 1) : '', 'x-total': String(items.length) } })
  }

  async function answer(req: Request): Promise<Response> {
    const api = new URL(req.url).pathname.slice(basePath.length).startsWith('/api/v4/')
    if (api) apiMax = Math.max(apiMax, ++apiNow)
    try {
      return await answerOne(req)
    } finally {
      if (api) apiNow--
    }
  }

  async function answerOne(req: Request): Promise<Response> {
    const url = new URL(req.url)
    if (latencyMs > 0) await Bun.sleep(latencyMs)
    if (failWith !== null) return json({ message: 'failing' }, { status: failWith })
    if (redirectTo) return new Response(null, { status: 302, headers: { location: redirectTo } })
    const path = url.pathname.startsWith(basePath) ? url.pathname.slice(basePath.length) : url.pathname
    requests.push(`${req.method} ${path}`)
    const today = new Date().toISOString().slice(0, 10)

    // Git smart HTTP for the projects (seeded ones over their real repository: upload-pack and receive-pack too)
    const gitPath = /^\/(.+?)\.git\/(info\/refs|git-upload-pack|git-receive-pack)$/.exec(path)
    if (gitPath) {
      const [, projectPath, rest] = gitPath as unknown as [string, string, string]
      const service = rest === 'info/refs' ? (url.searchParams.get('service') ?? '') : rest
      // GitLab's paths are case-insensitive
      const project = [...projects.values()].find((p) => fullPathOf(p).toLowerCase() === projectPath.toLowerCase())
      const cred = basicOf(req.headers.get('authorization'))
      if (!cred) return new Response('HTTP Basic: Access denied', { status: 401, headers: { 'www-authenticate': 'Basic realm="GitLab"' } })
      const t = tokens.get(cred.token)
      const push = service === 'git-receive-pack'
      if (!usable(t, today) || !project || !reached(t!).includes(project) || !t!.scopes.includes(push ? 'write_repository' : 'read_repository')) {
        if (push && usable(t, today) && project && reached(t!).includes(project) && t!.scopes.includes('read_repository')) return new Response('You are not allowed to push code to this project.', { status: 403 })
        return new Response('HTTP Basic: Access denied', { status: 401, headers: { 'www-authenticate': 'Basic realm="GitLab"' } })
      }
      if (seeded.has(project.id) && gitRoot) {
        const response = await gitHttpBackend(req, { gitRoot, pathInfo: `/${fullPathOf(project)}.git/${rest}`, remoteUser: cred.user })
        if (push && rest === 'git-receive-pack') syncBranches(project)
        return response
      }
      if (rest !== 'info/refs') return notFound('Page')
      const repo: FakeRepository = { branches: project.branches, head: project.defaultBranch, readers: new Set(), pushers: new Set() }
      return new Response(advertisement(service, repo), { headers: { 'content-type': `application/x-${service}-advertisement` } })
    }

    if (!path.startsWith('/api/v4/')) return notFound('Page')
    const failing = failures.findIndex((f) => !f.path || f.path.test(path))
    if (failing >= 0) {
      const f = failures[failing]!
      if (--f.count <= 0) failures.splice(failing, 1)
      return json({ message: f.status === 429 ? 'Retry later' : `${f.status} failing` }, { status: f.status, headers: f.retryAfter ? { 'retry-after': f.retryAfter } : {} })
    }
    const token = req.headers.get('private-token') ?? ''
    const t = tokens.get(token)
    if (!usable(t, today)) return unauthorized()
    const tok = t!
    const api = path.slice('/api/v4'.length)
    if (api === '/personal_access_tokens/self') {
      if (selfEndpoint === 'not_found') return notFound('Not')
      return json({ id: 1, name: 'nexgile', revoked: tok.revoked === true, active: tok.active !== false, scopes: tok.scopes, user_id: 1000 + tok.targetId, expires_at: tok.expiresAt ?? null, created_at: '2026-11-01T00:00:00.000Z' })
    }
    if (!tok.scopes.includes('api') && !tok.scopes.includes('read_api')) return insufficientScope()
    if (api === '/user') {
      const bot = tok.bot !== false
      return json({ id: 1000 + tok.targetId, username: bot ? `${tok.kind}_${tok.targetId}_bot_${'0'.repeat(8)}` : 'a-person', name: bot ? 'nexgile' : 'A Person', bot, state: 'active' })
    }
    if (api === '/groups') {
      if (tok.kind !== 'group') return page([], url)
      return page(subtree(tok.targetId).map((id) => groups.get(id)!).filter(Boolean).map((g) => ({ id: g.id, full_path: g.fullPath, path: g.fullPath.split('/').pop() })), url)
    }
    if (api === '/projects') return page(reached(tok).filter((p) => !p.archived).map(projectJson), url)
    let m = /^\/projects\/([^/]+)$/.exec(api)
    if (m) {
      const p = projectOf(m[1]!)
      return p && reached(tok).includes(p) ? json(projectJson(p)) : notFound()
    }
    m = /^\/projects\/([^/]+)\/merge_requests(?:\/(\d+)(?:\/(approvals|discussions|merge))?)?$/.exec(api)
    if (m) {
      const p = projectOf(m[1]!)
      if (!p || !reached(tok).includes(p)) return notFound()
      return mergeRequestRoute(req, url, tok, p, m[2] === undefined ? null : Number(m[2]), m[3] ?? null)
    }
    m = /^\/groups\/(\d+)\/projects$/.exec(api)
    if (m) {
      if (tok.kind !== 'group' || !subtree(tok.targetId).includes(Number(m[1]))) return notFound('Group')
      const ids = new Set(url.searchParams.get('include_subgroups') === 'true' ? subtree(Number(m[1])) : [Number(m[1])])
      const list = reached(tok).filter((p) => p.groupId !== null && ids.has(p.groupId) && (url.searchParams.get('archived') !== 'false' || !p.archived))
      return page(list.map(projectJson), url)
    }
    m = /^\/projects\/([^/]+)\/repository\/branches$/.exec(api)
    if (m) {
      const p = projectOf(m[1]!)
      if (!p || !reached(tok).includes(p)) return notFound()
      const search = url.searchParams.get('search') ?? ''
      const names = Object.keys(p.branches).sort().filter((n) => (search.startsWith('^') ? n.startsWith(search.slice(1)) : n.includes(search)))
      return page(names.map((n) => ({ name: n, commit: { id: p.branches[n] }, protected: n === p.defaultBranch, default: n === p.defaultBranch })), url)
    }
    return notFound('Not')
  }

  // ─── RUN-19: merge requests ───────────────────────────────────────────────

  const mrsOf = (projectId: number) => {
    let list = mergeRequestsOf.get(projectId)
    if (!list) mergeRequestsOf.set(projectId, (list = []))
    return list
  }
  const findMr = (projectId: number, iid: number) => mrsOf(projectId).find((mr) => mr.iid === iid)
  const mrOrThrow = (projectId: number, iid: number) => {
    const mr = findMr(projectId, iid)
    if (!mr) throw new Error(`fake GitLab: project ${projectId} has no merge request !${iid}`)
    return mr
  }
  const branchHead = (p: FakeGitLabProject, branch: string): string | null =>
    seeded.has(p.id) ? revParse(repoDir(p), `refs/heads/${branch}`) : (p.branches[branch] ?? null)
  const headOf = (mr: FakeGitLabMergeRequest): string => {
    if (mr.state === 'merged') return mr.sha
    return branchHead(projects.get(mr.projectId)!, mr.sourceBranch) ?? mr.sha
  }
  /** Whether the source branch conflicts with the target (a seeded project's real merge). */
  const conflicts = (mr: FakeGitLabMergeRequest): boolean => {
    const p = projects.get(mr.projectId)!
    if (!seeded.has(p.id) || mr.state !== 'opened') return false
    const base = branchHead(p, mr.targetBranch)
    const head = branchHead(p, mr.sourceBranch)
    if (!base || !head) return false
    return git(['merge-tree', '--write-tree', '--quiet', base, head], { cwd: repoDir(p) }).code === 1
  }
  const mergeStatusOf = (mr: FakeGitLabMergeRequest): string =>
    mr.mergeStatus ??
    (mr.state !== 'opened' ? 'not_open' : mr.draft ? 'draft_status' : conflicts(mr) ? 'conflict' : mr.approvedBy.length < mr.approvalsRequired ? 'not_approved' : 'mergeable')
  const user = (username: string, bot = false) => ({ id: 2000 + [...username].reduce((n, c) => n + c.charCodeAt(0), 0), username, name: username, bot, state: 'active' })
  const mrJson = (mr: FakeGitLabMergeRequest) => {
    const p = projects.get(mr.projectId)!
    const head = headOf(mr)
    const base = branchHead(p, mr.targetBranch) ?? head
    const status = mergeStatusOf(mr)
    const web = `${baseUrl}/${fullPathOf(p)}`
    return {
      id: mr.projectId * 1000 + mr.iid,
      iid: mr.iid,
      project_id: mr.projectId,
      source_project_id: mr.projectId,
      target_project_id: mr.projectId,
      title: mr.title,
      description: mr.description,
      state: mr.state,
      draft: mr.draft,
      work_in_progress: mr.draft,
      source_branch: mr.sourceBranch,
      target_branch: mr.targetBranch,
      author: user(mr.author, /_bot_/.test(mr.author)),
      sha: head,
      merge_commit_sha: mr.mergeCommitSha,
      squash_commit_sha: null,
      squash: mr.squash ?? false,
      web_url: `${web}/-/merge_requests/${mr.iid}`,
      references: { short: `!${mr.iid}`, relative: `!${mr.iid}`, full: `${fullPathOf(p)}!${mr.iid}` },
      head_pipeline: mr.pipeline
        ? { id: mr.pipeline.id, iid: mr.pipeline.id, project_id: mr.projectId, sha: head, ref: mr.sourceBranch, status: mr.pipeline.status, source: 'push', web_url: `${web}/-/pipelines/${mr.pipeline.id}` }
        : null,
      detailed_merge_status: status,
      merge_status: status === 'mergeable' ? 'can_be_merged' : status === 'conflict' ? 'cannot_be_merged' : 'checking',
      has_conflicts: status === 'conflict',
      blocking_discussions_resolved: true,
      merge_when_pipeline_succeeds: false,
      diff_refs: { base_sha: base, head_sha: head, start_sha: base },
      created_at: mr.createdAt,
      updated_at: mr.updatedAt,
      merged_at: mr.state === 'merged' ? mr.updatedAt : null,
    }
  }
  const noteJson = (mr: FakeGitLabMergeRequest, n: FakeGitLabNote, reply: boolean) => {
    const head = headOf(mr)
    const base = branchHead(projects.get(mr.projectId)!, mr.targetBranch) ?? head
    return {
      id: n.id,
      type: n.position ? 'DiffNote' : reply ? 'DiscussionNote' : null,
      body: n.body,
      author: user(n.author, n.bot === true),
      created_at: n.createdAt,
      updated_at: n.createdAt,
      system: n.system === true,
      noteable_type: 'MergeRequest',
      noteable_iid: mr.iid,
      resolvable: n.system !== true,
      resolved: n.resolved === true,
      ...(n.position
        ? { position: { position_type: 'text', base_sha: base, start_sha: base, head_sha: head, old_path: n.position.path, new_path: n.position.path, old_line: null, new_line: n.position.line } }
        : {}),
    }
  }
  const touch = (mr: FakeGitLabMergeRequest) => {
    mr.updatedAt = new Date().toISOString()
  }
  const open = (p: FakeGitLabProject, o: { source: string; target: string; title: string; description: string; draft: boolean; author: string }) => {
    const list = mrsOf(p.id)
    const at = new Date().toISOString()
    const mr: FakeGitLabMergeRequest = {
      iid: list.reduce((n, x) => Math.max(n, x.iid), 0) + 1,
      projectId: p.id,
      title: o.title,
      description: o.description,
      sourceBranch: o.source,
      targetBranch: o.target,
      state: 'opened',
      draft: o.draft,
      author: o.author,
      sha: branchHead(p, o.source) ?? 'e'.repeat(40),
      pipeline: null,
      mergeStatus: null,
      approvalsRequired: 0,
      approvedBy: [],
      discussions: [],
      mergeCommitSha: null,
      squash: null,
      createdAt: at,
      updatedAt: at,
    }
    list.push(mr)
    return mr
  }
  /** A seeded project's target branch gets the merge (a merge commit, or one squashed commit); null when it conflicts. */
  const mergeInRepository = (p: FakeGitLabProject, mr: FakeGitLabMergeRequest, head: string, squash: boolean): string | null => {
    const dir = repoDir(p)
    const base = revParse(dir, `refs/heads/${mr.targetBranch}`)
    if (!base) return null
    let tree: string
    if (isAncestor(dir, base, head)) tree = git(['rev-parse', `${head}^{tree}`], { cwd: dir }).stdout.trim()
    else {
      const merged = git(['merge-tree', '--write-tree', base, head], { cwd: dir })
      if (merged.code !== 0) return null
      tree = merged.stdout.split('\n')[0]!.trim()
    }
    const env = gitEnv({ GIT_AUTHOR_NAME: 'Fake GitLab', GIT_AUTHOR_EMAIL: 'merge@gitlab.test', GIT_COMMITTER_NAME: 'Fake GitLab', GIT_COMMITTER_EMAIL: 'merge@gitlab.test' })
    const message = squash ? mr.title : `Merge branch '${mr.sourceBranch}' into '${mr.targetBranch}'\n\n${mr.title}\n\nSee merge request ${fullPathOf(p)}!${mr.iid}`
    const parents = squash ? ['-p', base] : ['-p', base, '-p', head]
    const commit = git(['commit-tree', tree, ...parents, '-F', '-'], { cwd: dir, env, input: message })
    if (commit.code !== 0) return null
    const sha = commit.stdout.trim()
    if (git(['update-ref', `refs/heads/${mr.targetBranch}`, sha, base], { cwd: dir }).code !== 0) return null
    syncBranches(p)
    return sha
  }
  const readBody = async (req: Request): Promise<Record<string, unknown>> => {
    const text = await req.text()
    if (!text) return Object.fromEntries(new URL(req.url).searchParams)
    try {
      const parsed = JSON.parse(text) as unknown
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
    } catch {
      return Object.fromEntries(new URLSearchParams(text))
    }
  }
  const asBool = (v: unknown) => v === true || v === 'true'

  async function mergeRequestRoute(req: Request, url: URL, tok: FakeGitLabToken, p: FakeGitLabProject, iid: number | null, rest: string | null): Promise<Response> {
    const writes = req.method !== 'GET'
    if (writes && !tok.scopes.includes('api')) return insufficientScope()
    if (iid === null) {
      if (req.method === 'GET') {
        const source = url.searchParams.get('source_branch')
        const state = url.searchParams.get('state') ?? 'all'
        const list = [...mrsOf(p.id)].reverse().filter((mr) => (!source || mr.sourceBranch === source) && (state === 'all' || mr.state === state))
        return page(list.map(mrJson), url)
      }
      if (req.method !== 'POST') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      const b = await readBody(req)
      for (const field of ['source_branch', 'target_branch', 'title']) {
        if (typeof b[field] !== 'string' || !(b[field] as string).trim()) return json({ error: `${field} is missing` }, { status: 400 })
      }
      const source = b.source_branch as string
      const target = b.target_branch as string
      if (seeded.has(p.id)) syncBranches(p)
      if (!(source in p.branches)) return json({ message: [`Source branch "${source}" does not exist`] }, { status: 422 })
      if (!(target in p.branches)) return json({ message: [`Target branch "${target}" does not exist`] }, { status: 422 })
      if (source === target) return json({ message: ['You can\'t use same project/branch for source and target'] }, { status: 422 })
      const existing = mrsOf(p.id).find((mr) => mr.state === 'opened' && mr.sourceBranch === source && mr.targetBranch === target)
      if (existing) return json({ message: [`Another open merge request already exists for this source branch: !${existing.iid}`] }, { status: 409 })
      const bot = tok.bot !== false
      const mr = open(p, { source, target, title: b.title as string, description: typeof b.description === 'string' ? b.description : '', draft: /^(draft:|\[draft\]|\(draft\))/i.test(b.title as string), author: bot ? `${tok.kind}_${tok.targetId}_bot_${'0'.repeat(8)}` : 'a-person' })
      return json(mrJson(mr), { status: 201 })
    }
    const mr = findMr(p.id, iid)
    if (!mr) return notFound('Not')
    if (rest === null) {
      if (req.method === 'GET') return json(mrJson(mr))
      if (req.method !== 'PUT') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      const b = await readBody(req)
      if (typeof b.title === 'string') mr.title = b.title
      if (typeof b.description === 'string') mr.description = b.description
      if (b.state_event === 'close') mr.state = 'closed'
      if (b.state_event === 'reopen' && mr.state === 'closed') mr.state = 'opened'
      touch(mr)
      return json(mrJson(mr))
    }
    if (rest === 'approvals') {
      if (req.method !== 'GET') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      return json({
        id: mr.projectId * 1000 + mr.iid,
        iid: mr.iid,
        project_id: mr.projectId,
        approved: mr.approvedBy.length >= mr.approvalsRequired,
        approvals_required: mr.approvalsRequired,
        approvals_left: Math.max(0, mr.approvalsRequired - mr.approvedBy.length),
        approved_by: mr.approvedBy.map((u) => ({ user: user(u) })),
      })
    }
    if (rest === 'discussions') {
      if (req.method !== 'GET') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      return page(mr.discussions.map((d) => ({ id: d.id, individual_note: d.notes.length === 1 && !d.notes[0]!.position, notes: d.notes.map((n, i) => noteJson(mr, n, i > 0)) })), url)
    }
    // merge
    if (req.method !== 'PUT') return json({ message: '405 Method Not Allowed' }, { status: 405 })
    const b = await readBody(req)
    if (mr.state !== 'opened' || mr.draft) return json({ message: '405 Method Not Allowed' }, { status: 405 })
    const head = headOf(mr)
    if (typeof b.sha === 'string' && b.sha !== head) return json({ message: `SHA does not match HEAD of source branch: ${head}` }, { status: 409 })
    const status = mergeStatusOf(mr)
    if (status === 'conflict') return json({ message: 'Branch cannot be merged' }, { status: 406 })
    if (status !== 'mergeable') return json({ message: '405 Method Not Allowed' }, { status: 405 })
    const squash = asBool(b.squash) || p.squashOption === 'always'
    if (seeded.has(p.id)) {
      const sha = mergeInRepository(p, mr, head, squash)
      if (!sha) return json({ message: 'Branch cannot be merged' }, { status: 406 })
      mr.mergeCommitSha = sha
    } else mr.mergeCommitSha = 'f'.repeat(40)
    mr.sha = head
    mr.squash = squash
    mr.state = 'merged'
    touch(mr)
    return json(mrJson(mr))
  }

  const repoDir = (p: FakeGitLabProject) => join(gitRoot!, `${fullPathOf(p)}.git`)
  /** A seeded project's branches are its repository's (after each push). */
  const syncBranches = (p: FakeGitLabProject) => {
    if (!seeded.has(p.id)) return
    p.branches = Object.fromEntries(listBranches(repoDir(p)).map((b) => [b.name, b.sha]))
  }

  // GitLab's answers can take longer than Bun's default 10 s idle timeout in the timeout test
  const server = Bun.serve({ port: opts.port ?? 0, hostname: '127.0.0.1', idleTimeout: 60, fetch: answer })
  if (typeof opts.baseUrl === 'function') setBase(opts.baseUrl(server.port!))

  return {
    port: server.port!,
    get baseUrl() {
      return baseUrl
    },
    requests,
    seedRepository(projectId, files = { 'README.md': '# A fake GitLab project\n' }) {
      const p = projects.get(projectId)
      if (!p) throw new Error(`fake GitLab: no project ${projectId}`)
      gitRoot ??= mkdtempSync(join(tmpdir(), 'fake-gitlab-git-'))
      const branch = p.defaultBranch ?? 'main'
      const work = mkdtempSync(join(tmpdir(), 'fake-gitlab-seed-'))
      const env = gitEnv({ GIT_AUTHOR_NAME: 'Fake GitLab', GIT_AUTHOR_EMAIL: 'seed@gitlab.test', GIT_COMMITTER_NAME: 'Fake GitLab', GIT_COMMITTER_EMAIL: 'seed@gitlab.test', GIT_AUTHOR_DATE: '2026-11-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-11-01T00:00:00Z' })
      const ok = (args: string[], cwd?: string) => {
        const r = git(args, { cwd, env })
        if (r.code !== 0) throw new Error(`fake GitLab: git ${args[0]} failed: ${r.stderr.trim()}`)
      }
      try {
        for (const [name, text] of Object.entries(files)) {
          mkdirSync(dirname(join(work, name)), { recursive: true })
          writeFileSync(join(work, name), text)
        }
        ok(['init', '-q', '-b', branch], work)
        ok(['add', '-A'], work)
        ok(['-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', `Initial commit of ${p.path}`], work)
        const dest = repoDir(p)
        rmSync(dest, { recursive: true, force: true })
        mkdirSync(dirname(dest), { recursive: true })
        ok(['clone', '-q', '--bare', work, dest])
        ok(['config', 'http.receivepack', 'true'], dest)
        // a partial clone (`--filter=blob:none`) asks for its blobs later, as GitLab allows
        ok(['config', 'uploadpack.allowFilter', 'true'], dest)
        ok(['config', 'uploadpack.allowAnySHA1InWant', 'true'], dest)
        ok(['remote', 'remove', 'origin'], dest)
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
      seeded.add(p.id)
      if (!p.defaultBranch) p.defaultBranch = branch
      syncBranches(p)
    },
    repositoryPath(projectId) {
      const p = projects.get(projectId)
      if (!p || !seeded.has(projectId)) throw new Error(`fake GitLab: project ${projectId} has no repository`)
      return repoDir(p)
    },
    fullPath(projectId) {
      const p = projects.get(projectId)
      if (!p) throw new Error(`fake GitLab: no project ${projectId}`)
      return fullPathOf(p)
    },
    mergeRequests(projectId) {
      return [...mrsOf(projectId)].reverse()
    },
    mergeRequest(projectId, iid) {
      return mrOrThrow(projectId, iid)
    },
    openMergeRequest(projectId, o) {
      const p = projects.get(projectId)
      if (!p) throw new Error(`fake GitLab: no project ${projectId}`)
      return open(p, { source: o.source, target: o.target ?? p.defaultBranch ?? 'main', title: o.title, description: o.description ?? '', draft: o.draft ?? false, author: o.author ?? 'a-person' })
    },
    setPipeline(projectId, iid, status) {
      const mr = mrOrThrow(projectId, iid)
      mr.pipeline = status === null ? null : { id: mr.pipeline?.id ?? nextPipelineId++, status }
      touch(mr)
    },
    approve(projectId, iid, username) {
      const mr = mrOrThrow(projectId, iid)
      if (!mr.approvedBy.includes(username)) mr.approvedBy.push(username)
      touch(mr)
    },
    setApprovalsRequired(projectId, iid, count) {
      mrOrThrow(projectId, iid).approvalsRequired = count
    },
    addNote(projectId, iid, note) {
      const mr = mrOrThrow(projectId, iid)
      const n: FakeGitLabNote = { ...note, id: nextNoteId++, createdAt: note.createdAt ?? new Date().toISOString() }
      mr.discussions.push({ id: randomBytes(20).toString('hex'), notes: [n] })
      touch(mr)
      return n.id
    },
    setMergeStatus(projectId, iid, status) {
      mrOrThrow(projectId, iid).mergeStatus = status
    },
    commitOnBranch(projectId, branch, message) {
      const p = projects.get(projectId)
      if (!p || !seeded.has(projectId)) throw new Error(`fake GitLab: project ${projectId} has no repository`)
      const dir = repoDir(p)
      const parent = revParse(dir, `refs/heads/${branch}`)
      if (!parent) throw new Error(`fake GitLab: no branch ${branch}`)
      const env = gitEnv({ GIT_AUTHOR_NAME: 'Someone Else', GIT_AUTHOR_EMAIL: 'someone@gitlab.test', GIT_COMMITTER_NAME: 'Someone Else', GIT_COMMITTER_EMAIL: 'someone@gitlab.test' })
      const tree = git(['rev-parse', `${parent}^{tree}`], { cwd: dir }).stdout.trim()
      const sha = git(['commit-tree', tree, '-p', parent, '-m', message], { cwd: dir, env }).stdout.trim()
      if (git(['update-ref', `refs/heads/${branch}`, sha, parent], { cwd: dir }).code !== 0) throw new Error('fake GitLab: the branch moved')
      syncBranches(p)
      return sha
    },
    failNext(count, status, o = {}) {
      failures.push({ count, status, ...o })
    },
    maxConcurrentApi(reset = false) {
      const max = apiMax
      if (reset) apiMax = apiNow
      return max
    },
    addToken(token, t) {
      tokens.set(token, t)
    },
    revoke(token) {
      const t = tokens.get(token)
      if (t) t.revoked = true
    },
    addGroup(g) {
      groups.set(g.id, { id: g.id, fullPath: g.fullPath, parentId: g.parentId ?? null })
    },
    addProject(p) {
      const project: FakeGitLabProject = {
        groupId: null,
        defaultBranch: 'main',
        visibility: 'private',
        archived: false,
        lastActivityAt: '2026-11-20T10:00:00.000Z',
        branches: { main: 'b'.repeat(40), develop: 'c'.repeat(40) },
        ...p,
      }
      projects.set(project.id, project)
      return project
    },
    addProjects(groupId, count, firstId) {
      for (let i = 0; i < count; i++) {
        const at = new Date(Date.UTC(2026, 10, 20) - i * 60_000).toISOString()
        this.addProject({ id: firstId + i, path: `p-${String(i + 1).padStart(4, '0')}`, groupId, lastActivityAt: at, branches: { main: 'd'.repeat(40) } })
      }
    },
    set(o) {
      if (o.latencyMs !== undefined) latencyMs = o.latencyMs
      if (o.redirectTo !== undefined) redirectTo = o.redirectTo
      if (o.selfEndpoint !== undefined) selfEndpoint = o.selfEndpoint
      if (o.failWith !== undefined) failWith = o.failWith
    },
    stop() {
      server.stop(true)
      if (gitRoot) rmSync(gitRoot, { recursive: true, force: true })
    },
  }
}

/**
 * RUN-19: the fake GitLab on 127.0.0.1 (`port` 0 picks one), its base URL `http://127.0.0.1:<port>` with `pathPrefix`
 * (`/gitlab` for a server installed under a sub-path). Plain HTTP: the runner allows it in development and test only.
 */
export function startFakeGitLab(opts: { port?: number; pathPrefix?: string } = {}): FakeGitLab {
  const prefix = opts.pathPrefix ? `/${opts.pathPrefix.replace(/^\/+|\/+$/g, '')}` : ''
  return createFakeGitLab({ port: opts.port ?? 0, baseUrl: (port) => `http://127.0.0.1:${port}${prefix}` })
}
