/**
 * RPO-9 (#983): the requests to a Git server that go through a customer's relay, and no others. The relay reads each order with
 * `readGitRequest` before it adds the credential, and platform-api reads what a workspace asks for with the same function, so
 * that a request that the relay would turn down is answered at once.
 *
 * - **Git itself**: the three requests of Git over HTTPS (gitprotocol-http), below a repository.
 * - **The REST API**: what this service and the workspaces call, by method and path, each below one repository. A credential can
 *   mostly do more: read variables with passwords, add webhooks, people or tokens. None of that is here.
 * - **`own`**: a few questions that name no repository: whose the credential is, and the builds of a commit. The relay tells of the first
 *   no more than a workspace needs to sign its commits.
 *
 * The path is made again from what was read (`path`), so the server cannot read another request in it than was read here.
 * Pure, and used in both programs.
 */
import type { RelayGitKind } from '@nexgile/platform-client/schemas/relay'

export type GitRequestMethod = 'GET' | 'HEAD' | 'POST' | 'PUT'
const METHODS: readonly string[] = ['GET', 'HEAD', 'POST', 'PUT'] satisfies GitRequestMethod[]
const changes = (method: GitRequestMethod) => method === 'POST' || method === 'PUT'
export type GitService = 'git-upload-pack' | 'git-receive-pack'

export type OwnQuestion = 'gitlab_user' | 'bitbucket_user' | 'bitbucket_builds'

export type GitRequest =
  | { about: 'repository'; /** `group/project`, `PROJECT/repository`, or the path of a server of another kind. */ repository: string; /** GitLab's number of the project, when the request names it by that; `repository` is empty then. */ projectId: number | null; git: GitService | null; writes: boolean; /** An approval of a pull request, or what takes it back (PRQ-9): for this service alone, never for a workspace. */ approves?: true; /** Makes the path from the repository's own, whose name the request may have in other letters. */ path: (repository: string) => string }
  | { about: 'own'; question: OwnQuestion; writes: false; path: string }

const CONTROL = /[\u0000-\u001f\u007f\\]/
/** Queries that sign in as somebody else, or in another way, or that name another repository besides the one of the path. */
const FORBIDDEN_QUERY = new Set(['private_token', 'access_token', 'job_token', 'token', 'sudo', 'os_authtype', 'from_project_id', 'start_project', 'target_project_id', 'source_project_id', 'fromrepo'])
/** Of a request that changes something: a server takes what it sends along from its query too. */
const WRITING_QUERY = /^(?:version=\d{1,10})?$/

const decoded = (part: string): string | null => {
  try {
    const text = decodeURIComponent(part)
    return CONTROL.test(text) ? null : text
  } catch {
    return null
  }
}

/** The parts of a path, decoded; null when one is empty, `.` or `..`, or has a slash in it that was written as `%2F`. */
function partsOf(path: string): string[] | null {
  const parts = path.split('/').map(decoded)
  return parts.every((p): p is string => p !== null && p !== '' && p !== '.' && p !== '..' && !p.includes('/')) ? parts : null
}

const encodedPath = (path: string) => path.split('/').map(encodeURIComponent).join('/')

function allowedQuery(query: string): boolean {
  return [...new URLSearchParams(query).keys()].every((key) => !FORBIDDEN_QUERY.has(key.replace(/\[.*$/, '').trim().toLowerCase()))
}

// ── Git ──────────────────────────────────────────────────────────────────────

/** Where the repositories are below the address: Bitbucket has a folder of its own for Git. */
const gitFolder = (kind: RelayGitKind) => (kind === 'bitbucket' ? 'scm/' : '')
/** The path that Git clones, below the server's address. GitLab and Bitbucket answer without `.git` with a redirect only. */
export const clonePathOf = (kind: RelayGitKind, repository: string): string => {
  if (kind === 'generic') return `/${encodedPath(repository)}`
  const [project = '', ...rest] = repository.split('/')
  return kind === 'bitbucket' ? `/scm/${encodeURIComponent(project.toLowerCase())}/${encodedPath(rest.join('/'))}.git` : `/${encodedPath(repository)}.git`
}

function gitRequest(kind: RelayGitKind, method: GitRequestMethod, path: string, query: string): GitRequest | null {
  const found = /^\/(.+)\/(info\/refs|git-upload-pack|git-receive-pack)$/.exec(path)
  if (!found) return null
  const [, where = '', what = ''] = found
  let service: GitService
  if (what === 'info/refs') {
    const asked = /^service=(git-upload-pack|git-receive-pack)$/.exec(query)?.[1]
    if (method !== 'GET' || !asked) return null
    service = asked as GitService
  } else {
    if (method !== 'POST' || query !== '') return null
    service = what as GitService
  }
  const folder = gitFolder(kind)
  const parts = where.startsWith(folder) ? partsOf(where.slice(folder.length)) : null
  if (!parts || (kind === 'bitbucket' && parts.length !== 2) || (kind === 'gitlab' && parts.length < 2)) return null
  const named = parts.join('/')
  return {
    about: 'repository',
    repository: kind === 'generic' ? named : named.replace(/\.git$/i, ''),
    projectId: null,
    git: service,
    writes: service === 'git-receive-pack',
    path: (repository) => `${clonePathOf(kind, repository)}/${what}${what === 'info/refs' ? `?service=${service}` : ''}`,
  }
}

// ── the REST APIs ────────────────────────────────────────────────────────────

interface Rule {
  method: GitRequestMethod
  /** What follows the repository. */
  rest: RegExp
  approves?: true
}
const N = String.raw`\d{1,15}`
const SHA = '[0-9a-fA-F]{4,64}'

const GITLAB_RULES: readonly Rule[] = [
  { method: 'GET', rest: /^$/ },
  { method: 'GET', rest: /^\/repository\/(?:branches|commits|tags|tree|compare|merge_base|files|blobs)(?:\/.+)?$/ },
  // the blob and the size of a file, which no other answer tells
  { method: 'HEAD', rest: /^\/repository\/files\/.+$/ },
  // an export of Specs, which writes nothing that a push could not
  { method: 'POST', rest: /^\/repository\/(?:commits|branches)$/ },
  { method: 'GET', rest: /^\/merge_requests(?:\/.+)?$/ },
  { method: 'GET', rest: new RegExp(`^/issues/${N}$`) },
  // why a check failed (PRQ-8): the jobs of a pipeline and the log of one; no artefact, no variable, and nothing that starts one
  { method: 'GET', rest: new RegExp(`^/pipelines/${N}/(?:jobs|trigger_jobs|bridges|test_report)$`) },
  { method: 'GET', rest: new RegExp(`^/jobs/${N}/trace$`) },
  // the team's text for a new merge request (PRQ-11)
  { method: 'GET', rest: /^\/templates\/merge_requests(?:\/[^/]+)?$/ },
  { method: 'POST', rest: /^\/merge_requests$/ },
  { method: 'PUT', rest: new RegExp(`^/merge_requests/${N}(?:/merge)?$`) },
  { method: 'POST', rest: new RegExp(`^/merge_requests/${N}/notes$`) },
  { method: 'PUT', rest: new RegExp(`^/merge_requests/${N}/notes/${N}$`) },
  // the automatic review (PRQ-3): its comments beside the lines, their conversations, and the 👀 at a command. Nothing of a merge
  { method: 'POST', rest: new RegExp(`^/merge_requests/${N}/discussions$`) },
  { method: 'PUT', rest: new RegExp(`^/merge_requests/${N}/discussions/${SHA}$`) },
  { method: 'POST', rest: new RegExp(`^/merge_requests/${N}/discussions/${SHA}/notes$`) },
  { method: 'POST', rest: new RegExp(`^/merge_requests/${N}/notes/${N}/award_emoji$`) },
  // whether one account may push, which a repair by a comment needs: one member by the number, never the list
  { method: 'GET', rest: new RegExp(`^/members/all/${N}$`) },
  { method: 'POST', rest: new RegExp(`^/statuses/${SHA}$`) },
  // who pushed to the branch, which an approval by a rule for certain accounts needs (PRQ-9)
  { method: 'GET', rest: /^\/events$/ },
  { method: 'POST', rest: new RegExp(`^/merge_requests/${N}/(?:approve|unapprove)$`), approves: true },
]
const BITBUCKET_RULES: readonly Rule[] = [
  { method: 'GET', rest: /^$/ },
  { method: 'GET', rest: /^\/(?:default-branch|branches|tags|settings\/pull-requests)$/ },
  { method: 'GET', rest: /^\/(?:commits|changes|compare|diff|files|browse|raw|pull-requests)(?:\/.+)?$/ },
  { method: 'POST', rest: /^\/branches$/ },
  { method: 'POST', rest: /^\/pull-requests$/ },
  { method: 'PUT', rest: new RegExp(`^/pull-requests/${N}$`) },
  // `reopen`: a part of a stack that the server closed with the branch below it (PRQ-10)
  { method: 'POST', rest: new RegExp(`^/pull-requests/${N}/(?:merge|reopen)$`) },
  { method: 'POST', rest: new RegExp(`^/pull-requests/${N}/comments$`) },
  { method: 'PUT', rest: new RegExp(`^/pull-requests/${N}/comments/${N}$`) },
  { method: 'POST', rest: new RegExp(`^/commits/${SHA}/builds$`) },
  { method: 'PUT', rest: new RegExp(`^/pull-requests/${N}/participants/[^/]{1,255}$`), approves: true },
]
/** Reactions have an API of their own, `/rest/comment-likes/latest`: the 👀 at a command of a comment (PRQ-3). */
const BITBUCKET_REACTION_RULES: readonly Rule[] = [{ method: 'PUT', rest: new RegExp(`^/pull-requests/${N}/comments/${N}/reactions/eyes$`) }]

/** Whether what follows a repository's name leads nowhere else: each part of it is one, and a `%2F` stays inside its part. */
const staysBelow = (rest: string) => rest.split('/').slice(1).every((part) => {
  const text = decoded(part)
  return text !== null && text !== '' && !text.split('/').some((p) => p === '.' || p === '..')
})

const ruleFor = (rules: readonly Rule[], method: GitRequestMethod, rest: string): Rule | undefined => (staysBelow(rest) ? rules.find((r) => r.method === method && r.rest.test(rest)) : undefined)
const withQuery = (path: string, query: string) => (query ? `${path}?${query}` : path)

function gitlabRequest(method: GitRequestMethod, path: string, query: string): GitRequest | null {
  if (method === 'GET' && path === '/user' && query === '') return { about: 'own', question: 'gitlab_user', writes: false, path: '/api/v4/user' }
  const [, project, rest] = /^\/projects\/([^/]+)(\/.*)?$/.exec(path) ?? []
  const rule = ruleFor(GITLAB_RULES, method, rest ?? '')
  if (!project || !rule) return null
  const more = { git: null, writes: changes(method), ...(rule.approves ? { approves: true as const } : {}) }
  const make = (id: string) => withQuery(`/api/v4/projects/${id}${rest ?? ''}`, query)
  if (/^\d{1,15}$/.test(project)) return { about: 'repository', repository: '', projectId: Number(project), ...more, path: () => make(project) }
  const named = decoded(project)
  if (!named || !named.includes('/') || !partsOf(encodedPath(named))) return null
  return { about: 'repository', repository: named, projectId: null, ...more, path: (repository) => make(encodeURIComponent(repository)) }
}

function bitbucketRequest(method: GitRequestMethod, path: string, query: string): GitRequest | null {
  if (method === 'GET') {
    if (path === '/api/latest/users') return { about: 'own', question: 'bitbucket_user', writes: false, path: withQuery(`/rest${path}`, query) }
    // the server has no list of a commit's builds below its repository
    if (new RegExp(`^/build-status/latest/commits/${SHA}$`).test(path)) return { about: 'own', question: 'bitbucket_builds', writes: false, path: withQuery(`/rest${path}`, query) }
  }
  const [, api = '', project, repository, rest] = /^\/(api|comment-likes)\/latest\/projects\/([^/]+)\/repos\/([^/]+)(\/.*)?$/.exec(path) ?? []
  const named = project && repository ? partsOf(`${project}/${repository}`) : null
  const rule = ruleFor(api === 'api' ? BITBUCKET_RULES : BITBUCKET_REACTION_RULES, method, rest ?? '')
  if (!named || !rule) return null
  return {
    about: 'repository',
    repository: named.join('/'),
    projectId: null,
    git: null,
    writes: changes(method),
    ...(rule.approves ? { approves: true as const } : {}),
    path: (own) => {
      const [key = '', slug = ''] = own.split('/')
      return withQuery(`/rest/${api}/latest/projects/${encodeURIComponent(key)}/repos/${encodeURIComponent(slug)}${rest ?? ''}`, query)
    },
  }
}

const isMethod = (method: string): method is GitRequestMethod => METHODS.includes(method)

/**
 * What a request to a server of this kind is about; null: it is none that goes through a relay. `target`: the path below the server's address,
 * with the query. A `;` that is not written as `%3B` is refused: some servers cut a part of a path off there, so that `..;` is `..`, and some
 * begin a new query with it.
 */
export function readGitRequest(kind: RelayGitKind, method: string, target: string): GitRequest | null {
  if (!isMethod(method) || !/^\/[\x21-\x7e]*$/.test(target) || /[#;]/.test(target)) return null
  const at = target.indexOf('?')
  const [path, query] = at < 0 ? [target, ''] : [target.slice(0, at), target.slice(at + 1)]
  if (!allowedQuery(query) || (changes(method) && !WRITING_QUERY.test(query))) return null
  const api = kind === 'gitlab' ? '/api/v4' : kind === 'bitbucket' ? '/rest' : null
  if (api && (path === api || path.startsWith(`${api}/`))) return kind === 'gitlab' ? gitlabRequest(method, path.slice(api.length), query) : bitbucketRequest(method, path.slice(api.length), query)
  return gitRequest(kind, method, path, query)
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Whether what a request of the REST API sends along stays with its repository: a merge request can be made in another project,
 * and a branch begin with a commit of one, by a field of its body. Only JSON is read, so nothing else is passed on.
 */
export function bodyStays(contentType: string | undefined, body: Uint8Array | null): boolean {
  if (body === null || body.byteLength === 0) return true
  if (!/^application\/json(?:;|$)/i.test(contentType ?? '')) return false
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
  } catch {
    return false
  }
  if (!isObject(value)) return false
  if (['target_project_id', 'source_project_id', 'start_project', 'sudo', 'private_token', 'access_token', 'job_token'].some((key) => key in value)) return false
  return [value.fromRef, value.toRef].every((ref) => !isObject(ref) || !('repository' in ref))
}

// ── the list of the relay's file ─────────────────────────────────────────────

/** A line of the list: a repository, or `group/*` for all below a group. */
export interface RepositoryRule {
  path: string
  push: boolean
}

const sameLetters = (kind: RelayGitKind, text: string) => (kind === 'generic' ? text : text.toLowerCase())

/** The line of the list for a repository: its own before that of its group, and the nearest group's first. Null: it is not listed. */
export function ruleOf(kind: RelayGitKind, rules: readonly RepositoryRule[], repository: string): RepositoryRule | null {
  const name = sameLetters(kind, repository)
  let best: { rule: RepositoryRule; length: number } | null = null
  for (const rule of rules) {
    const path = sameLetters(kind, rule.path)
    const group = path.endsWith('/*') ? path.slice(0, -1) : null
    const length = group === null ? (path === name ? Infinity : -1) : name.startsWith(group) && name.length > group.length ? group.length : -1
    if (length > (best?.length ?? -1)) best = { rule, length }
  }
  return best?.rule ?? null
}
