/**
 * GitLab through a project or group access token (PLT-06 steps 4 and 6): gitlab.com or a self-managed server, also
 * under a sub-path (`<baseUrl>/api/v4`). Every call goes through `safeFetch` with `PRIVATE-TOKEN`.
 *
 * Validation (`validateGitLabToken`):
 * 1. `GET /personal_access_tokens/self`: `active`, not `revoked`, `scopes`, `expires_at`. The scopes must include
 *    `read_api` (or `api`, which includes it) and `read_repository`; `write_repository` gives `canPush`. A server that
 *    does not have the endpoint for this token (404) takes the fallback below, and `path` says which one worked.
 * 2. `GET /user`: the token must belong to a bot (a project or group access token), not to a person.
 * 3. `GET /groups?min_access_level=10`: a group token's bot is a member of its group, then the projects of the group
 *    and its subgroups are listed; otherwise `GET /projects?membership=true` gives a project token's one project.
 *
 * Fallback (no self endpoint): read access is proven by Git smart HTTP on the project's clone URL with the token
 * (`read_repository`), push access by `git-receive-pack` (`write_repository`), and `read_api` by the reads above.
 */
import { GIT_CONNECTION_REPOSITORIES_MAX } from '@nexgile/platform-client'
import { safeFetch, SafeFetchError, type SafeFetchOptions } from '../../http/safe-fetch.ts'
import { probeRepository, SmartHttpError } from './smart-http.ts'

/** The fixed Git user name of GitLab tokens (Git over HTTPS takes any non-blank one). */
export const GITLAB_GIT_USERNAME = 'nexgile'
/** Most projects one group connection lists (newest activity first). */
export const GITLAB_PROJECTS_MAX = GIT_CONNECTION_REPOSITORIES_MAX
const PER_PAGE = 100

export type FetchRules = Omit<SafeFetchOptions, 'headers' | 'method' | 'body' | 'out'>

/** A refusal of the input, answered 400 `validation_failed` with this path and message. */
export class ConnectionInputError extends Error {
  override readonly name = 'ConnectionInputError'
  constructor(
    readonly path: 'baseUrl' | 'token' | 'username' | 'cloneUrls' | 'label' | 'expiresAt' | 'signIn' | `signIn.${string}` | 'relay' | 'connectionId' | 'source',
    message: string,
    /** For the audit row and the log (`git.connection.validation_failed`). */
    readonly reason: string,
    /** The refused range of an `address_blocked` refusal (`loopback`, `private`, …), for `git_ssrf_refused`; the refused one of several clone URLs. */
    readonly detail?: string,
  ) {
    super(message)
  }
}

/** The host is down, answered 5xx or asks to slow down: the token is not proven bad (the daily job keeps the state). */
export class HostUnavailableError extends Error {
  override readonly name = 'HostUnavailableError'
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super(message)
  }
}

export interface GitLabProject {
  id: number
  pathWithNamespace: string
  defaultBranch: string | null
  visibility: string
  archived: boolean
  webUrl: string
  httpUrlToRepo: string
  lastActivityAt: string | null
}

export interface GitLabConnectionInfo {
  kind: 'project' | 'group'
  /** The group's or project's full path (`account_login`). */
  namespace: string
  /** The project (project token) or group (group token) id. */
  targetId: number
  scopes: string[]
  /** `expires_at` (a date) as the end of that day, UTC; null when it never expires. */
  expiresAt: Date | null
  canPush: boolean
  /** Which validation path worked (the PR records it). */
  path: 'self' | 'fallback'
  botUsername: string
}

/** Maps the network rules' refusals to the input they are about. */
export function hostProblem(err: unknown): never {
  if (err instanceof SafeFetchError) {
    if (err.reason === 'timeout') throw new ConnectionInputError('baseUrl', 'host did not answer within 10 s', 'timeout')
    if (err.reason === 'address_blocked') throw new ConnectionInputError('baseUrl', `host resolves to an address that may not be called (${err.detail})`, 'address_blocked', err.detail)
    if (err.reason === 'redirect') throw new ConnectionInputError('baseUrl', 'host answered with a redirect; give the final URL', 'redirect')
    if (err.reason === 'dns_failed') throw new ConnectionInputError('baseUrl', 'host name does not resolve', 'dns_failed')
    if (err.reason === 'too_large') throw new ConnectionInputError('baseUrl', 'host answered more than 5 MiB', 'too_large')
    if (err.reason === 'scheme' || err.reason === 'userinfo' || err.reason === 'invalid_url') throw new ConnectionInputError('baseUrl', err.message, err.reason)
    throw new ConnectionInputError('baseUrl', 'host could not be reached', err.reason)
  }
  throw err
}

interface Answer {
  status: number
  json: unknown
  nextPage: string | null
  /** A 403 that names the scope as the reason (`error="insufficient_scope"`), not a refused token. */
  insufficientScope: boolean
}

async function get(baseUrl: string, path: string, token: string, rules: FetchRules): Promise<Answer> {
  const res = await safeFetch(`${baseUrl}/api/v4${path}`, { out: 'git_host', ...rules, method: 'GET', headers: { 'private-token': token, accept: 'application/json', 'user-agent': 'nexgile-platform' } })
  if (res.status === 429) throw new HostUnavailableError('GitLab asks to slow down', 'http_429')
  if (res.status >= 500) throw new HostUnavailableError(`GitLab answered ${res.status}`, `http_${res.status}`)
  let json: unknown = null
  const insufficientScope = res.status === 403 && /insufficient_scope/.test(`${res.headers.get('www-authenticate') ?? ''} ${res.text().slice(0, 2000)}`)
  if (res.status < 300) {
    try {
      json = res.json()
    } catch {
      throw new ConnectionInputError('baseUrl', 'host does not answer like a GitLab API (not JSON)', 'not_gitlab')
    }
  }
  return { status: res.status, json, nextPage: res.headers.get('x-next-page') || null, insufficientScope }
}

/** GitLab's own words for an error: a text, or texts by the field that they are about. */
function wordsOf(json: unknown): string | null {
  const { message, error, error_description: more } = obj(json)
  const texts = (v: unknown, field = ''): string[] =>
    typeof v === 'string' ? [field ? `${field} ${v}` : v] : Array.isArray(v) ? v.flatMap((one) => texts(one, field)) : v && typeof v === 'object' ? Object.entries(v).flatMap(([name, one]) => texts(one, name)) : []
  const said = [...texts(message), ...texts(error), ...texts(more)].join('; ')
  return said ? said.slice(0, 300) : null
}

/** BLD-8: one call whose answer is the caller's to read, a refusal too; with `json` it is a POST. */
export async function sendGitLab(baseUrl: string, path: string, token: string, rules: FetchRules, json?: unknown): Promise<{ status: number; json: unknown; said: string | null; insufficientScope: boolean }> {
  const res = await safeFetch(`${baseUrl}/api/v4${path}`, {
    out: 'git_host',
    ...rules,
    method: json === undefined ? 'GET' : 'POST',
    headers: { 'private-token': token, accept: 'application/json', 'user-agent': 'nexgile-platform', ...(json === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  })
  if (res.status === 429) throw new HostUnavailableError('GitLab asks to slow down', 'http_429')
  if (res.status >= 500) throw new HostUnavailableError(`GitLab answered ${res.status}`, `http_${res.status}`)
  let answer: unknown = null
  try {
    answer = res.json()
  } catch {
    // no JSON: nothing to say
  }
  return { status: res.status, json: answer, said: wordsOf(answer), insufficientScope: res.status === 403 && /insufficient_scope/.test(`${res.headers.get('www-authenticate') ?? ''} ${res.text().slice(0, 2000)}`) }
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

export function projectOf(v: unknown): GitLabProject | null {
  const p = obj(v)
  if (typeof p.id !== 'number' || typeof p.path_with_namespace !== 'string' || typeof p.http_url_to_repo !== 'string' || typeof p.web_url !== 'string') return null
  return {
    id: p.id,
    pathWithNamespace: p.path_with_namespace,
    defaultBranch: typeof p.default_branch === 'string' && p.default_branch ? p.default_branch : null,
    visibility: typeof p.visibility === 'string' ? p.visibility : 'private',
    archived: p.archived === true,
    webUrl: p.web_url,
    httpUrlToRepo: p.http_url_to_repo,
    lastActivityAt: typeof p.last_activity_at === 'string' ? p.last_activity_at : null,
  }
}

/** GitLab's `expires_at` date (`2027-01-31`): usable until the end of that day, UTC. */
export function expiryOf(value: unknown): Date | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null
  const d = new Date(`${value.slice(0, 10)}T23:59:59.999Z`)
  return Number.isNaN(d.getTime()) ? null : d
}

const refused = (status: number) => status === 401 || status === 403

/** Validates a token on save and on the daily run; `ConnectionInputError` names what is wrong. */
export async function validateGitLabToken(baseUrl: string, token: string, rules: FetchRules): Promise<GitLabConnectionInfo> {
  let self: Answer
  try {
    self = await get(baseUrl, '/personal_access_tokens/self', token, rules)
  } catch (err) {
    if (err instanceof ConnectionInputError || err instanceof HostUnavailableError) throw err
    return hostProblem(err)
  }
  // GitLab answers 403 `insufficient_scope` to a token without an API scope
  if (self.insufficientScope) throw new ConnectionInputError('token', 'missing scope read_api', 'missing_scope')
  if (refused(self.status)) throw new ConnectionInputError('token', 'the token was refused (revoked, expired or wrong)', 'token_refused')
  let path: 'self' | 'fallback' = 'self'
  let scopes: string[] = []
  let expiresAt: Date | null = null
  if (self.status === 200) {
    const s = obj(self.json)
    if (s.active === false || s.revoked === true) throw new ConnectionInputError('token', 'the token is revoked or not active', 'token_inactive')
    scopes = Array.isArray(s.scopes) ? s.scopes.filter((x): x is string => typeof x === 'string').slice(0, 50) : []
    expiresAt = expiryOf(s.expires_at)
    if (!scopes.includes('read_api') && !scopes.includes('api')) throw new ConnectionInputError('token', 'missing scope read_api', 'missing_scope')
    if (!scopes.includes('read_repository')) throw new ConnectionInputError('token', 'missing scope read_repository', 'missing_scope')
  } else if (self.status === 404) path = 'fallback'
  else throw new ConnectionInputError('baseUrl', `host does not answer like a GitLab API (${self.status})`, 'not_gitlab')

  const user = await get(baseUrl, '/user', token, rules).catch((e) => (e instanceof HostUnavailableError || e instanceof ConnectionInputError ? Promise.reject(e) : hostProblem(e)))
  if (user.insufficientScope) throw new ConnectionInputError('token', 'missing scope read_api', 'missing_scope')
  if (refused(user.status)) throw new ConnectionInputError('token', path === 'fallback' ? 'missing scope read_api' : 'the token was refused', path === 'fallback' ? 'missing_scope' : 'token_refused')
  const u = obj(user.json)
  // Every GitLab says who a token is. A group's or a project's page in place of the server's address has no API below it: 404
  if (user.status !== 200 || typeof u.username !== 'string') throw new ConnectionInputError('baseUrl', `host does not answer like a GitLab API (${user.status})`, 'not_gitlab')
  if (u.bot !== true) throw new ConnectionInputError('token', 'use a project or group access token, not a personal access token', 'personal_token')
  const botUsername = u.username.slice(0, 255)

  const groups = await get(baseUrl, `/groups?min_access_level=10&per_page=${PER_PAGE}&all_available=false`, token, rules)
  const groupList = Array.isArray(groups.json) ? groups.json.map(obj).filter((g) => typeof g.id === 'number' && typeof g.full_path === 'string') : []
  let info: Omit<GitLabConnectionInfo, 'scopes' | 'expiresAt' | 'canPush' | 'path' | 'botUsername'>
  let sampleProject: GitLabProject | null = null
  if (groupList.length > 0) {
    // the token's group: the one whose path is a prefix of every other (its subgroups)
    const top = groupList.sort((a, b) => String(a.full_path).length - String(b.full_path).length)[0]!
    info = { kind: 'group', namespace: String(top.full_path).slice(0, 255), targetId: top.id as number }
  } else {
    const projects = await get(baseUrl, `/projects?membership=true&archived=false&per_page=${PER_PAGE}&simple=false`, token, rules)
    const list = Array.isArray(projects.json) ? projects.json.map(projectOf).filter((p): p is GitLabProject => p !== null) : []
    if (list.length === 0) throw new ConnectionInputError('token', 'the token reaches no project or group', 'no_project')
    sampleProject = list[0]!
    info = { kind: 'project', namespace: sampleProject.pathWithNamespace.slice(0, 255), targetId: sampleProject.id }
  }

  let canPush = scopes.includes('write_repository')
  if (path === 'fallback') {
    // no self endpoint: Git smart HTTP proves read_repository, and receive-pack write_repository
    const project = sampleProject ?? (await listGitLabProjects(baseUrl, token, { kind: info.kind, targetId: info.targetId }, rules, 1)).projects[0]
    if (!project) throw new ConnectionInputError('token', 'the token reaches no project', 'no_project')
    try {
      const probe = await probeRepository(project.httpUrlToRepo, { username: GITLAB_GIT_USERNAME, token }, rules)
      canPush = probe.canPush
    } catch (err) {
      if (err instanceof SmartHttpError) throw new ConnectionInputError('token', 'missing scope read_repository', 'missing_scope')
      return hostProblem(err)
    }
    scopes = ['read_api', 'read_repository', ...(canPush ? ['write_repository'] : [])]
  }
  return { ...info, scopes, expiresAt, canPush, path, botUsername }
}

/** The connection's projects: one for a project token, the group's (and subgroups') for a group token, at most 2000. */
export async function listGitLabProjects(
  baseUrl: string,
  token: string,
  target: { kind: 'project' | 'group'; targetId: number },
  rules: FetchRules,
  max = GITLAB_PROJECTS_MAX,
): Promise<{ projects: GitLabProject[]; limitReached: boolean }> {
  if (target.kind === 'project') {
    const a = await get(baseUrl, `/projects/${target.targetId}`, token, rules)
    if (refused(a.status)) throw new ConnectionInputError('token', 'the token was refused', 'token_refused')
    const p = projectOf(a.json)
    return { projects: p ? [p] : [], limitReached: false }
  }
  const out: GitLabProject[] = []
  let page = '1'
  for (;;) {
    const a = await get(baseUrl, `/groups/${target.targetId}/projects?include_subgroups=true&archived=false&order_by=last_activity_at&sort=desc&per_page=${PER_PAGE}&page=${page}`, token, rules)
    if (refused(a.status)) throw new ConnectionInputError('token', 'the token was refused', 'token_refused')
    const items = Array.isArray(a.json) ? a.json.map(projectOf).filter((p): p is GitLabProject => p !== null) : []
    for (const p of items) {
      if (out.length >= max) return { projects: out, limitReached: true }
      out.push(p)
    }
    if (!a.nextPage || items.length === 0) return { projects: out, limitReached: false }
    if (out.length >= max) return { projects: out, limitReached: true }
    page = a.nextPage
  }
}

/** SCP-9: one project by its path (`group/name`); null when the token does not see it. */
export async function getGitLabProject(baseUrl: string, token: string, path: string, rules: FetchRules): Promise<GitLabProject | null> {
  const a = await get(baseUrl, `/projects/${encodeURIComponent(path)}`, token, rules)
  if (a.status === 401) throw new ConnectionInputError('token', 'the token was refused', 'token_refused')
  // a 403 for one path is a project the token may not read, not a refused token
  return a.status < 300 ? projectOf(a.json) : null
}

/** SCP-9: a group's id by its path; null when the token does not see it. */
export async function getGitLabGroupId(baseUrl: string, token: string, path: string, rules: FetchRules): Promise<string | null> {
  const a = await get(baseUrl, `/groups/${encodeURIComponent(path)}?with_projects=false`, token, rules)
  const id = obj(a.json).id
  return a.status < 300 && typeof id === 'number' ? String(id) : null
}

/** Branches of one project (`search` is a prefix filter on GitLab's side), at most 1000. */
export async function listGitLabBranches(baseUrl: string, token: string, projectId: number, rules: FetchRules, search?: string): Promise<Array<{ name: string; sha: string; protected: boolean }>> {
  const out: Array<{ name: string; sha: string; protected: boolean }> = []
  let page = '1'
  for (let i = 0; i < 10; i++) {
    const q = search ? `&search=${encodeURIComponent(`^${search}`)}` : ''
    const a = await get(baseUrl, `/projects/${projectId}/repository/branches?per_page=${PER_PAGE}&page=${page}${q}`, token, rules)
    if (refused(a.status)) throw new ConnectionInputError('token', 'the token was refused', 'token_refused')
    if (a.status === 404) return out
    for (const b of Array.isArray(a.json) ? a.json.map(obj) : []) {
      const commit = obj(b.commit)
      if (typeof b.name === 'string') out.push({ name: b.name.slice(0, 255), sha: typeof commit.id === 'string' ? commit.id.slice(0, 64) : '', protected: b.protected === true })
    }
    if (!a.nextPage) return out
    page = a.nextPage
  }
  return out
}
