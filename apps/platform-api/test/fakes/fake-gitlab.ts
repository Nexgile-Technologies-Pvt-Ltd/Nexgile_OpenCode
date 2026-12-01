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
 */
import { randomBytes, randomUUID } from 'node:crypto'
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

export function createFakeGitLab(opts: { baseUrl: string }): FakeGitLab {
  const baseUrl = opts.baseUrl.replace(/\/+$/, '')
  const basePath = new URL(baseUrl).pathname.replace(/\/+$/, '')
  const tokens = new Map<string, FakeGitLabToken>()
  const groups = new Map<number, { id: number; fullPath: string; parentId: number | null }>()
  const projects = new Map<number, FakeGitLabProject>()
  const requests: string[] = []
  let latencyMs = 0
  let redirectTo: string | null = null
  let selfEndpoint: 'ok' | 'not_found' = 'ok'
  let failWith: number | null = null

  const groupPath = (id: number | null) => (id === null ? 'users' : (groups.get(id)?.fullPath ?? `group-${id}`))
  const fullPathOf = (p: FakeGitLabProject) => `${groupPath(p.groupId)}/${p.path}`
  const projectJson = (p: FakeGitLabProject) => ({
    id: p.id,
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
    const url = new URL(req.url)
    if (latencyMs > 0) await Bun.sleep(latencyMs)
    if (failWith !== null) return json({ message: 'failing' }, { status: failWith })
    if (redirectTo) return new Response(null, { status: 302, headers: { location: redirectTo } })
    const path = url.pathname.startsWith(basePath) ? url.pathname.slice(basePath.length) : url.pathname
    requests.push(`${req.method} ${path}`)
    const today = new Date().toISOString().slice(0, 10)

    // Git smart HTTP for the projects
    const git = /^\/(.+)\.git\/info\/refs$/.exec(path)
    if (git) {
      const service = url.searchParams.get('service') ?? ''
      const project = [...projects.values()].find((p) => fullPathOf(p) === git[1])
      const cred = basicOf(req.headers.get('authorization'))
      if (!cred) return new Response('HTTP Basic: Access denied', { status: 401, headers: { 'www-authenticate': 'Basic realm="GitLab"' } })
      const t = tokens.get(cred.token)
      const push = service === 'git-receive-pack'
      if (!usable(t, today) || !project || !reached(t!).includes(project) || !t!.scopes.includes(push ? 'write_repository' : 'read_repository')) {
        if (push && usable(t, today) && project && reached(t!).includes(project) && t!.scopes.includes('read_repository')) return new Response('You are not allowed to push code to this project.', { status: 403 })
        return new Response('HTTP Basic: Access denied', { status: 401, headers: { 'www-authenticate': 'Basic realm="GitLab"' } })
      }
      const repo: FakeRepository = { branches: project.branches, head: project.defaultBranch, readers: new Set(), pushers: new Set() }
      return new Response(advertisement(service, repo), { headers: { 'content-type': `application/x-${service}-advertisement` } })
    }

    if (!path.startsWith('/api/v4/')) return notFound('Page')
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
    let m = /^\/projects\/(\d+)$/.exec(api)
    if (m) {
      const p = projects.get(Number(m[1]))
      return p && reached(tok).includes(p) ? json(projectJson(p)) : notFound()
    }
    m = /^\/groups\/(\d+)\/projects$/.exec(api)
    if (m) {
      if (tok.kind !== 'group' || !subtree(tok.targetId).includes(Number(m[1]))) return notFound('Group')
      const ids = new Set(url.searchParams.get('include_subgroups') === 'true' ? subtree(Number(m[1])) : [Number(m[1])])
      const list = reached(tok).filter((p) => p.groupId !== null && ids.has(p.groupId) && (url.searchParams.get('archived') !== 'false' || !p.archived))
      return page(list.map(projectJson), url)
    }
    m = /^\/projects\/(\d+)\/repository\/branches$/.exec(api)
    if (m) {
      const p = projects.get(Number(m[1]))
      if (!p || !reached(tok).includes(p)) return notFound()
      const search = url.searchParams.get('search') ?? ''
      const names = Object.keys(p.branches).sort().filter((n) => (search.startsWith('^') ? n.startsWith(search.slice(1)) : n.includes(search)))
      return page(names.map((n) => ({ name: n, commit: { id: p.branches[n] }, protected: n === p.defaultBranch, default: n === p.defaultBranch })), url)
    }
    return notFound('Not')
  }

  // GitLab's answers can take longer than Bun's default 10 s idle timeout in the timeout test
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 60, fetch: answer })

  return {
    port: server.port!,
    baseUrl,
    requests,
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
    },
  }
}
