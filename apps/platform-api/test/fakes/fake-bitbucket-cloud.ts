/**
 * A made-up Bitbucket Cloud (RPO-4, #973), for the tests and the local stack. It answers as `serveSources`
 * (`source-server.ts`) sends requests to it, for two hosts:
 *
 * - `api.bitbucket.org/2.0`: the repositories of a workspace (with `q=project.key="…"`, pages by an opaque address), one
 *   repository, commits by their id or its beginning, the last commit of a path, comparisons (`diffstat`, `diff`, `merge-base`), a commit
 *   from a form (`src`), branches, pull requests with their comments, and build statuses;
 * - `bitbucket.org/<workspace>/<repository>.git`: the repositories themselves over Git's smart HTTP.
 *
 * Each repository is a real Git repository from the first file that is written into it. Who asks: an access token of a
 * repository, a project or a workspace, or a person's API token, as `Bearer`, or in Git also as the password of
 * `x-token-auth`. An unknown or ended one gets 401, a missing scope 403 with `error.detail`; a token never sees what it is
 * not for (404), and one of a repository cannot list the workspace.
 *
 * Shapes and behaviour are of https://developer.atlassian.com/cloud/bitbucket/rest/ and of what the real API answered
 * for a public repository on 2026-12-23: the commits of a pull request have 12 characters, `fields` gives only what it
 * names, a comparison has the commit with the changes first, a repository without the index of its pull requests answers
 * 202. What needs an account was not compared with a real one: the steps are in #1104.
 */
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { gitHttpBackend, isPushRequest } from '../../../../infra/dev/fake-github/git-http.ts'
import { basicOf } from './fake-git-http.ts'
import { FakeGitRepository, type FileContent } from './git-repository.ts'
import { countOf, pageOf, type SourceAnswer, type SourceFake, type SourceRequest } from './source-server.ts'

export const API_HOST = 'api.bitbucket.org'
export const WEB_HOST = 'bitbucket.org'

const guidOf = (text: string) => {
  const h = createHash('sha256').update(text).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}
const short = (sha: string) => sha.slice(0, 12)

export interface FakeAccount {
  /** `user`: a person. `app_user`: the account of an access token. */
  type: 'user' | 'app_user'
  uuid: string
  displayName: string
  nickname: string
}

export interface FakeBitbucketComment {
  id: number
  user: FakeAccount
  body: string
  createdAt: number
  updatedAt: number
  deleted: boolean
}

export interface FakeBitbucketPullRequest {
  id: number
  title: string
  description: string
  state: 'OPEN' | 'MERGED' | 'DECLINED' | 'SUPERSEDED'
  draft: boolean
  source: string
  destination: string
  /** `<workspace>/<repository>` of a fork. */
  fork: string | null
  /** The head, once the pull request is closed or its branch is gone. */
  head: string
  author: FakeAccount
  reviewers: FakeAccount[]
  mergeCommit: string | null
  closedAt: number | null
  createdAt: number
  comments: FakeBitbucketComment[]
}

export interface FakeBuildStatus {
  key: string
  state: string
  name: string
  url: string
  description: string
  refname: string | null
  updates: number
}

export interface FakeBitbucketRepository {
  readonly id: string
  slug: string
  /** Its project's key. */
  project: string
  readonly fullName: string
  mainBranch: string | null
  private: boolean
  /** An old Mercurial repository, which has no Git address. */
  scm: 'git' | 'hg'
  updatedAt: number
  /** Branches that take changes from pull requests only. */
  readonly guarded: Set<string>
  /** Whether Bitbucket has looked for the pull requests of the commits. */
  indexed: 'yes' | 'running' | 'never'
  readonly git: FakeGitRepository
  /** One commit with these files on a branch, which is made when it is not there (from the main branch); the commit. */
  write(branch: string, files: Record<string, FileContent>, options?: { message?: string; at?: Date; from?: string }): string
  readonly pullRequests: readonly FakeBitbucketPullRequest[]
  pullRequest(seed: { source: string; destination?: string; title?: string; description?: string; draft?: boolean; fork?: string; author?: FakeAccount; reviewers?: FakeAccount[] }): FakeBitbucketPullRequest
  comment(pullRequest: number, body: string, user?: FakeAccount): FakeBitbucketComment
  /** Presses the button of a pull request; false when it conflicts. */
  merge(id: number, options?: { squash?: boolean; message?: string }): boolean
  decline(id: number): void
  /** The build statuses of a commit. */
  statuses(commit: string): readonly FakeBuildStatus[]
}

export type FakeTokenKind = 'repository' | 'project' | 'workspace' | 'person'

export interface FakeBitbucketToken {
  kind: FakeTokenKind
  /** `<workspace>/<repository>`, `<workspace>/<PROJECT>` or `<workspace>`; a person's: the workspaces they are in, separated by commas. */
  target: string
  /** By the names of access tokens; a person's token has the longer ones in its answers. */
  scopes: string[]
  expiresAt?: number
  name?: string
}

export interface FakeBitbucketWorkspace {
  readonly slug: string
  project(key: string): void
  repository(slug: string, options?: { project?: string; private?: boolean; mainBranch?: string | null; scm?: 'git' | 'hg'; updatedAt?: Date }): FakeBitbucketRepository
  removeRepository(slug: string): void
  /** `count` empty repositories `r-0001`, … */
  fill(count: number, project?: string): void
}

export interface FakeBitbucketCloud extends SourceFake {
  workspace(slug: string): FakeBitbucketWorkspace
  person(name: string): FakeAccount
  token(value: string, token: FakeBitbucketToken): FakeAccount
  revoke(value: string): void
  /** Whether answers say which scopes a token has (true). */
  tellScopes(tells: boolean): void
  /** Every answer says that less than a fifth of the hour's calls is left, of `limit`; null: none does. */
  nearLimit(limit: number | null): void
}

interface Repository extends FakeBitbucketRepository {
  workspace: string
}
interface Held extends FakeBitbucketToken {
  account: FakeAccount
  revoked: boolean
  /** Of a repository's token: the repository that had its name when it was made, whatever the name is now. */
  repositoryId?: string
}

const READ = 'repository'
const IMPLIED: Record<string, string[]> = { 'repository:write': [READ], pullrequest: [READ], 'pullrequest:write': ['pullrequest', 'repository:write', READ] }
const error = (status: number, message: string, detail?: object): SourceAnswer => ({ status, body: { type: 'error', error: { message, ...(detail ? { detail } : {}) } } })
const noRepository = (name: string) => error(404, `Repository ${name} not found`)

/** Only what `fields` names, as Bitbucket gives it. */
function selected(value: unknown, fields: readonly string[][]): unknown {
  if (fields.some((f) => f.length === 0)) return value
  if (Array.isArray(value)) return value.map((v) => selected(v, fields))
  if (value === null || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const name of new Set(fields.map((f) => f[0]!))) {
    if (name in value) out[name] = selected((value as Record<string, unknown>)[name], fields.filter((f) => f[0] === name).map((f) => f.slice(1)))
  }
  return out
}

export interface FormPart {
  name: string
  fileName: string | null
  attributes: string | null
  content: Buffer
}

/** The parts of a `multipart/form-data` body. */
export function formParts(type: string, body: Uint8Array): FormPart[] {
  const boundary = /boundary="?([^";]+)/.exec(type)?.[1]
  if (!boundary) return []
  const bytes = Buffer.from(body)
  const mark = Buffer.from(`--${boundary}`)
  const out: FormPart[] = []
  const decoded = (name: string) => name.replace(/%22/g, '"').replace(/%0D/gi, '\r').replace(/%0A/gi, '\n')
  for (let at = bytes.indexOf(mark); at >= 0; ) {
    const start = at + mark.length
    const next = bytes.indexOf(mark, start)
    if (next < 0) break
    const part = bytes.subarray(start + 2, next - 2)
    const head = part.indexOf('\r\n\r\n')
    const headers = part.subarray(0, head).toString()
    const name = / name="([^"]*)"/.exec(headers)?.[1]
    if (name !== undefined) out.push({ name: decoded(name), fileName: / filename="([^"]*)"/.exec(headers)?.[1] ?? null, attributes: / x-attributes="([^"]*)"/.exec(headers)?.[1] ?? null, content: Buffer.from(part.subarray(head + 4)) })
    at = next
  }
  return out
}

export function createFakeBitbucketCloud(options: { now?: () => number } = {}): FakeBitbucketCloud {
  const now = options.now ?? Date.now
  let root: string | null = null
  const folder = () => {
    if (!root) {
      const made = (root = mkdtempSync(join(tmpdir(), 'fake-bitbucket-')))
      process.on('exit', () => rmSync(made, { recursive: true, force: true }))
    }
    return join(root, crypto.randomUUID())
  }
  const workspaces = new Map<string, { slug: string; projects: Set<string>; repositories: Repository[] }>()
  const tokens = new Map<string, Held>()
  let ids = 1000
  let tells = true
  let near: number | null = null

  const account = (type: FakeAccount['type'], name: string): FakeAccount => ({ type, uuid: `{${guidOf(`${type}:${name}`)}}`, displayName: name, nickname: name.split(' ')[0]!.toLowerCase() })
  const accountJson = (a: FakeAccount) => ({
    type: a.type, uuid: a.uuid, display_name: a.displayName,
    ...(a.type === 'user' ? { nickname: a.nickname, account_id: `557058:${a.uuid.slice(1, -1)}` } : { kind: 'repository_access_token', account_status: 'active' }),
    links: { self: { href: `https://${API_HOST}/2.0/users/${encodeURIComponent(a.uuid)}` } },
  })

  // ── who asks ─────────────────────────────────────────────────────────────

  const heldBy = (value: string | undefined): Held | null => {
    const token = value === undefined ? undefined : tokens.get(value)
    return token && !token.revoked && (token.expiresAt === undefined || token.expiresAt > now()) ? token : null
  }
  /** What a token may do: an access token's scopes bring others along, a person's stand for themselves. */
  const granted = (t: Held) => (t.kind === 'person' ? t.scopes : [...new Set(t.scopes.flatMap((s) => [s, ...(IMPLIED[s] ?? [])]))])
  const sees = (t: Held, r: Repository): boolean => {
    if (t.kind === 'person') return t.target.split(',').includes(r.workspace)
    if (t.kind === 'workspace') return t.target === r.workspace
    if (t.repositoryId) return t.repositoryId === r.id
    return t.target.toLowerCase() === `${r.workspace}/${t.kind === 'project' ? r.project : r.slug}`.toLowerCase()
  }
  const scopeNames = (t: Held) => (t.kind === 'person' ? t.scopes.map((s) => (s.includes(':') ? `${s.split(':')[1]}:${s.split(':')[0]}:bitbucket` : `read:${s}:bitbucket`)) : t.scopes)
  /** Null when it may. */
  const lacks = (t: Held, scope: string): SourceAnswer | null => (granted(t).includes(scope) ? null : error(403, 'Your credentials lack one or more required privilege scopes.', { required: [scope], granted: scopeNames(t) }))

  // ── answers ──────────────────────────────────────────────────────────────

  const apiOf = (r: Repository) => `https://${API_HOST}/2.0/repositories/${r.fullName}`
  const repositoryJson = (r: Repository) => ({
    type: 'repository', uuid: `{${r.id}}`, full_name: r.fullName, name: r.slug, slug: r.slug, scm: r.scm, is_private: r.private,
    project: { type: 'project', key: r.project }, workspace: { type: 'workspace', slug: r.workspace },
    mainbranch: r.mainBranch === null ? null : { type: 'branch', name: r.mainBranch },
    created_on: '2026-10-01T08:00:00.000000+00:00', updated_on: new Date(r.updatedAt).toISOString().replace('Z', '000+00:00'),
    links: { self: { href: apiOf(r) }, html: { href: `https://${WEB_HOST}/${r.fullName}` }, clone: [{ name: 'https', href: `https://${WEB_HOST}/${r.fullName}.git` }] },
  })
  const commitJson = (r: Repository, sha: string) => {
    const c = r.git.commit(sha)!
    return { type: 'commit', hash: sha, date: new Date(c.committer.date).toISOString().replace('.000Z', '+00:00'), message: c.message, author: { type: 'author', raw: 'A Person <person@example.test>' }, parents: c.parents.map((p) => ({ type: 'commit', hash: p })), links: { html: { href: `https://${WEB_HOST}/${r.fullName}/commits/${sha}` } } }
  }
  const headOf = (r: Repository, p: FakeBitbucketPullRequest) => (p.state === 'OPEN' && p.fork === null ? (r.git.head(p.source) ?? p.head) : p.head)
  const pullRequestJson = (r: Repository, p: FakeBitbucketPullRequest, whole: boolean) => {
    const end = (branch: string, sha: string | null, repository: string) => ({ branch: { name: branch }, commit: sha === null ? null : { type: 'commit', hash: short(sha) }, repository: { type: 'repository', full_name: repository, uuid: `{${repository === r.fullName ? r.id : guidOf(`repository:${repository}`)}}` } })
    return {
      type: 'pullrequest', id: p.id, title: p.title, description: p.description, summary: { type: 'rendered', raw: p.description, markup: 'markdown' }, state: p.state, draft: p.draft, close_source_branch: false,
      author: accountJson(p.author), source: end(p.source, headOf(r, p), p.fork ?? r.fullName), destination: end(p.destination, r.git.head(p.destination), r.fullName),
      merge_commit: p.mergeCommit === null ? null : { type: 'commit', hash: short(p.mergeCommit) },
      created_on: new Date(p.createdAt).toISOString(), updated_on: new Date(p.closedAt ?? p.createdAt).toISOString(), closed_on: p.closedAt === null ? null : new Date(p.closedAt).toISOString(),
      comment_count: p.comments.length, links: { html: { href: `https://${WEB_HOST}/${r.fullName}/pull-requests/${p.id}` } },
      // a list has them not
      ...(whole ? { reviewers: p.reviewers.map(accountJson), participants: [] } : {}),
    }
  }
  const commentJson = (r: Repository, p: FakeBitbucketPullRequest, c: FakeBitbucketComment) => ({
    type: 'pullrequest_comment', id: c.id, created_on: new Date(c.createdAt).toISOString(), updated_on: new Date(c.updatedAt).toISOString(), deleted: c.deleted, pending: false,
    content: { type: 'rendered', raw: c.deleted ? '' : c.body, markup: 'markdown' }, user: accountJson(c.user), links: { html: { href: `https://${WEB_HOST}/${r.fullName}/pull-requests/${p.id}/_/diff#comment-${c.id}` } },
  })

  /** A page of a list; the next one's address says nothing about where it starts. */
  function listOf(request: SourceRequest, items: readonly object[], max = 100, standard = 10): SourceAnswer {
    const query = request.url.searchParams
    const asked = query.get('pagelen')
    if (asked !== null && Number(asked) > max) return error(400, 'Invalid pagelen')
    const size = countOf(asked, standard, max)
    const start = query.has('page') ? Number.parseInt(Buffer.from(query.get('page')!, 'base64url').toString(), 10) : 0
    if (!Number.isInteger(start) || start < 0) return error(404, 'Invalid page')
    const { page, next } = pageOf(items, start, size)
    const to = new URL(request.url.href)
    if (next !== null) to.searchParams.set('page', Buffer.from(String(next)).toString('base64url'))
    return { status: 200, body: { pagelen: size, values: page, ...(next === null ? {} : { next: to.href }) } }
  }

  /** The commit with this id, or the one whose id begins so. */
  const commitOf = (r: Repository, id: string): string | null => (/^[0-9a-f]{7,40}$/.test(id) ? r.git.commitOf(id) : null)
  const noCommit = (id: string) => error(404, 'Commit not found', { shas: [id] })

  /** The two commits of `<with the changes>..<compared to>`, or the refusal. */
  function comparisonOf(r: Repository, request: SourceRequest, spec: string): { from: string; to: string } | SourceAnswer {
    const [first, second] = spec.split('..')
    const [head, base] = [commitOf(r, first ?? ''), commitOf(r, second ?? '')]
    if (!head || !base) return error(404, `The source or destination could not be found for spec: ${spec}.`)
    return { from: request.url.searchParams.get('topic') === 'false' ? base : (r.git.mergeBase(base, head) ?? base), to: head }
  }
  function diffstat(request: SourceRequest, r: Repository, c: { from: string; to: string }): SourceAnswer {
    const lines = r.git.lineCounts(c.from, c.to)
    const file = (path: string | null) => (path === null ? null : { type: 'commit_file', path, escaped_path: encodeURI(path) })
    const paths = request.url.searchParams.getAll('path')
    const items = r.git.changes(c.from, c.to).filter((f) => paths.length === 0 || paths.includes(f.path) || paths.includes(f.previous ?? f.path))
    return listOf(request, items.map((f) => ({
      type: 'diffstat', status: { A: 'added', D: 'removed', M: 'modified', T: 'modified', R: 'renamed' }[f.status], lines_added: lines.get(f.path)?.added ?? 0, lines_removed: lines.get(f.path)?.removed ?? 0,
      old: file(f.status === 'A' ? null : (f.previous ?? f.path)), new: file(f.status === 'D' ? null : f.path),
    })), 5_000, 500)
  }
  const diff = (request: SourceRequest, r: Repository, c: { from: string; to: string }): SourceAnswer => ({ status: 200, headers: { 'content-type': 'text/plain' }, body: r.git.diff(c.from, c.to, request.url.searchParams.getAll('path')) })

  function answer(request: SourceRequest, token: Held, parts: string[]): SourceAnswer {
    const { method, url } = request
    const query = url.searchParams
    if (parts[0] === 'user' && parts.length === 1) return lacks(token, 'account') ?? { status: 200, body: accountJson(token.account) }
    if (parts[0] !== 'repositories' || !parts[1]) return error(404, 'Resource not found')
    const workspace = workspaces.get(parts[1].toLowerCase())
    if (!parts[2]) {
      const refused = lacks(token, READ)
      if (refused) return refused
      if (token.kind === 'repository') return error(403, 'This API is not accessible by this authentication mechanism.')
      const mine = workspace?.repositories.filter((r) => sees(token, r)) ?? []
      if (!workspace || (token.kind === 'person' ? !token.target.split(',').includes(workspace.slug) : token.target.split('/')[0] !== workspace.slug)) return error(404, `No workspace with identifier '${parts[1]}'.`)
      const only = /^project\.key\s*=\s*"([^"]+)"$/.exec(query.get('q') ?? '')?.[1]
      const sorted = mine.filter((r) => only === undefined || r.project === only).sort((a, b) => b.updatedAt - a.updatedAt)
      return listOf(request, sorted.map(repositoryJson))
    }
    const r = workspace?.repositories.find((x) => x.slug === parts[2]!.toLowerCase() || `{${x.id}}` === parts[2])
    if (!r || !sees(token, r)) return noRepository(`${parts[1]}/${parts[2]}`)
    const [area, id, sub, third] = parts.slice(3)
    const needs = area === 'pullrequests' ? (method === 'GET' || sub === 'comments' ? 'pullrequest' : 'pullrequest:write') : area === 'commit' && sub === 'pullrequests' ? 'pullrequest' : method === 'GET' || sub === 'statuses' ? READ : 'repository:write'
    const refused = lacks(token, needs)
    if (refused) return refused
    const body = () => JSON.parse(Buffer.from(request.body).toString()) as Record<string, any>
    if (!area) return { status: 200, body: repositoryJson(r) }

    if (area === 'commit' && id) {
      const sha = commitOf(r, id)
      if (!sha) return noCommit(id)
      if (!sub) return { status: 200, body: commitJson(r, sha) }
      if (sub === 'pullrequests') {
        if (r.indexed === 'never') return error(404, 'Pull request links have not been indexed.')
        if (r.indexed === 'running') return { status: 202, body: { type: 'paginated_pullrequests', repo_indexed: false, values: [] } }
        const with_ = pulls(r).filter((p) => p.fork === null && (p.mergeCommit === sha || (r.git.isAncestor(sha, headOf(r, p)) && !r.git.isAncestor(sha, baseOf(r, p)))))
        return listOf(request, with_.map((p) => ({ type: 'pullrequest', id: p.id, title: p.title, draft: p.draft, state: p.state })))
      }
      if (sub === 'statuses') {
        const kept = statusesOf(r, sha)
        if (method === 'GET' && !third) return listOf(request, kept.map((s) => ({ type: 'build', ...s })))
        if (method === 'POST' && third === 'build') {
          const { key, state, name = '', url: address, description = '', refname = null } = body()
          if (typeof key !== 'string' || typeof address !== 'string' || !['FAILED', 'INPROGRESS', 'STOPPED', 'SUCCESSFUL'].includes(state)) return error(400, 'Bad request', { key: ['required'], url: ['required'] })
          const known = kept.find((s) => s.key === key)
          const next = { key, state, name, url: address, description, refname, updates: (known?.updates ?? 0) + 1 }
          if (known) Object.assign(known, next)
          else kept.push(next)
          return { status: 201, body: { type: 'build', ...next } }
        }
      }
    }
    if (area === 'commits' && method === 'GET') {
      const from = query.get('include') ?? id ?? r.mainBranch ?? ''
      const sha = r.git.commitOf(`refs/heads/${from}`) ?? commitOf(r, from)
      if (!sha) return noCommit(from)
      const path = query.get('path')
      const last = path === null ? r.git.commit(sha) : r.git.lastCommitOf(sha, path)
      return listOf(request, last ? [commitJson(r, last.sha)] : [])
    }
    if ((area === 'diffstat' || area === 'diff') && id && method === 'GET') {
      const c = comparisonOf(r, request, id)
      if ('status' in c) return c
      return area === 'diff' ? diff(request, r, c) : diffstat(request, r, c)
    }
    if (area === 'merge-base' && id && method === 'GET') {
      const [a, b] = id.split('..').map((sha) => commitOf(r, sha))
      const common = a && b ? r.git.mergeBase(a, b) : null
      return common ? { status: 200, body: commitJson(r, common) } : error(404, `The source or destination could not be found for spec: ${id}.`)
    }
    if (area === 'src' && method === 'POST' && !id) return upload(request, r, token)
    if (area === 'refs' && id === 'branches' && method === 'POST') {
      const { name, target } = body()
      const sha = commitOf(r, String(target?.hash ?? ''))
      if (!sha) return error(400, `Changeset ${target?.hash} not found`)
      if (r.git.head(name)) return error(400, `Branch "${name}" already exists.`)
      if (!r.git.setRef(`refs/heads/${name}`, sha, null)) return error(400, 'Invalid branch name')
      return { status: 201, body: { type: 'branch', name, target: commitJson(r, sha) } }
    }
    if (area === 'pullrequests') return pullRequests(request, r, token, { id, sub, third }, body)
    return error(404, 'Resource not found')
  }

  function upload(request: SourceRequest, r: Repository, token: Held): SourceAnswer {
    const field: Record<string, string> = {}
    const files: Record<string, FileContent> = {}
    for (const part of formParts(request.headers['content-type'] ?? '', request.body)) {
      if (part.fileName === null) field[part.name] = part.content.toString()
      else files[part.name.replace(/^\/+/, '')] = part.attributes === 'executable' ? { executable: part.content.toString() } : part.content
    }
    const branch = field.branch ?? r.mainBranch ?? 'main'
    if (r.guarded.has(branch)) return error(403, `You are not allowed to push to ${branch}: it takes changes from pull requests only.`)
    const head = r.git.head(branch)
    const parent = field.parents ?? head ?? (r.mainBranch ? r.git.head(r.mainBranch) : null)
    if (head && parent !== head) return error(409, 'The parent is not the head of the branch.')
    const sha = r.git.write(branch, files, { message: field.message, parent, at: new Date(now()), author: { name: token.account.displayName, email: `${token.account.uuid.slice(1, -1)}@bots.bitbucket.org` } })
    if (!sha) return error(409, 'The parent is not the head of the branch.')
    r.updatedAt = now()
    return { status: 201, headers: { location: `${apiOf(r)}/commit/${sha}` }, body: '' }
  }

  // ── pull requests ────────────────────────────────────────────────────────

  const pullsByRepository = new Map<Repository, FakeBitbucketPullRequest[]>()
  const pulls = (r: Repository) => {
    if (!pullsByRepository.has(r)) pullsByRepository.set(r, [])
    return pullsByRepository.get(r)!
  }
  const statusesByCommit = new Map<string, FakeBuildStatus[]>()
  const statusesOf = (r: Repository, sha: string) => {
    const key = `${r.id}:${sha}`
    if (!statusesByCommit.has(key)) statusesByCommit.set(key, [])
    return statusesByCommit.get(key)!
  }
  const baseOf = (r: Repository, p: FakeBitbucketPullRequest) => (p.mergeCommit ? r.git.commit(p.mergeCommit)!.parents[0]! : (r.git.head(p.destination) ?? p.head))

  function makePullRequest(r: Repository, seed: Parameters<FakeBitbucketRepository['pullRequest']>[0]): FakeBitbucketPullRequest {
    const pr: FakeBitbucketPullRequest = {
      id: pulls(r).length + 1, title: seed.title ?? `Merge ${seed.source}`, description: seed.description ?? '', state: 'OPEN', draft: seed.draft ?? false, source: seed.source, destination: seed.destination ?? r.mainBranch ?? 'main', fork: seed.fork ?? null,
      head: r.git.head(seed.source)!, author: seed.author ?? account('user', 'Ada Example'), reviewers: seed.reviewers ?? [], mergeCommit: null, closedAt: null, createdAt: now(), comments: [],
    }
    pulls(r).push(pr)
    return pr
  }

  function pullRequests(request: SourceRequest, r: Repository, token: Held, at: { id?: string; sub?: string; third?: string }, body: () => Record<string, any>): SourceAnswer {
    const { method, url } = request
    if (!at.id) {
      if (method === 'POST') {
        const { title, description = '', source, destination, draft = false } = body()
        const [from, to] = [source?.branch?.name, destination?.branch?.name ?? r.mainBranch]
        if (!title || title.length > 255) return error(400, 'title: Ensure this value has between 1 and 255 characters.')
        if (!r.git.head(from) || !r.git.head(to)) return error(400, 'source: branch not found')
        if (r.git.isAncestor(r.git.head(from)!, r.git.head(to)!)) return error(400, 'There are no changes to be pulled')
        if (pulls(r).some((p) => p.state === 'OPEN' && p.source === from && p.destination === to)) return error(400, 'There is already an open pull request of this branch.')
        return { status: 201, body: pullRequestJson(r, makePullRequest(r, { title, description, source: from, destination: to, draft, author: token.account }), true) }
      }
      const conditions = [...(url.searchParams.get('q') ?? '').matchAll(/([\w.]+)\s*=\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => [m[1]!, m[2]!.replace(/\\(.)/g, '$1')] as const)
      const valueOf = (p: FakeBitbucketPullRequest, field: string) => ({ state: p.state, 'source.branch.name': p.source, 'destination.branch.name': p.destination })[field]
      // without a condition only the open ones
      const all = pulls(r).filter((p) => (conditions.length === 0 ? p.state === 'OPEN' : conditions.every(([field, value]) => valueOf(p, field) === value)))
      return listOf(request, [...all].reverse().map((p) => pullRequestJson(r, p, false)), 50)
    }
    const pr = pulls(r).find((p) => String(p.id) === at.id)
    if (!pr) return error(404, 'Resource not found')
    if (!at.sub) {
      if (method === 'PUT') {
        if (pr.state !== 'OPEN') return error(400, 'This pull request is already closed.')
        const given = body()
        if (given.title !== undefined && !given.title) return error(400, 'title: This field is required.')
        pr.title = given.title ?? pr.title
        pr.description = given.description ?? pr.description
        // what is not sent is taken away
        pr.reviewers = pr.reviewers.filter((x) => (given.reviewers ?? []).some((y: { uuid: string }) => y.uuid === x.uuid))
      }
      return { status: 200, body: pullRequestJson(r, pr, true) }
    }
    if (at.sub === 'diffstat' || at.sub === 'diff') {
      return { status: 302, headers: { location: `${apiOf(r)}/${at.sub}/${r.fullName}:${short(headOf(r, pr))}%0D${short(r.git.head(pr.destination)!)}?from_pullrequest_id=${pr.id}&topic=true` }, body: '' }
    }
    if (at.sub === 'comments') {
      if (!at.third) {
        if (method === 'POST') return { status: 201, body: commentJson(r, pr, addComment(pr, String(body().content?.raw ?? ''), token.account)) }
        return listOf(request, pr.comments.map((c) => commentJson(r, pr, c)))
      }
      const comment = pr.comments.find((c) => String(c.id) === at.third)
      if (!comment || (comment.deleted && method !== 'GET')) return error(404, 'Resource not found')
      if (method === 'PUT' || method === 'DELETE') {
        if (comment.user.uuid !== token.account.uuid) return error(403, 'You can only edit your own comments.')
        if (method === 'PUT') comment.body = String(body().content?.raw ?? '')
        else comment.deleted = true
        comment.updatedAt = now()
        if (method === 'DELETE') return { status: 204 }
      }
      return { status: 200, body: commentJson(r, pr, comment) }
    }
    return error(404, 'Resource not found')
  }
  const addComment = (pr: FakeBitbucketPullRequest, text: string, user: FakeAccount): FakeBitbucketComment => {
    const comment = { id: ++ids, user, body: text, createdAt: now(), updatedAt: now(), deleted: false }
    pr.comments.push(comment)
    return comment
  }

  // ── Git ──────────────────────────────────────────────────────────────────

  async function gitOver(request: SourceRequest): Promise<SourceAnswer> {
    const plain = (status: number, text: string, headers: Record<string, string> = {}): SourceAnswer => ({ status, headers: { 'content-type': 'text/plain', ...headers }, body: text })
    const [, ws, slug, rest] = /^\/([^/]+)\/([^/]+?)(?:\.git)?\/(info\/refs|git-upload-pack|git-receive-pack)$/.exec(decodeURIComponent(request.url.pathname)) ?? []
    const header = request.headers.authorization ?? null
    const basic = basicOf(header)
    const token = heldBy(/^Bearer (.+)$/i.exec(header ?? '')?.[1] ?? (basic?.user === 'x-token-auth' ? basic.token : undefined))
    if (!token) return plain(401, 'Unauthorized', { 'www-authenticate': 'Basic realm="Bitbucket.org HTTP"' })
    const r = workspaces.get(ws?.toLowerCase() ?? '')?.repositories.find((x) => x.slug === slug?.toLowerCase())
    if (!r || !sees(token, r) || r.scm !== 'git') return plain(404, 'Repository not found')
    const push = isPushRequest(request.url.pathname, request.url.searchParams)
    if (!granted(token).includes(push ? 'repository:write' : READ)) return plain(403, 'Your credentials lack one or more required privilege scopes.')
    if (r.mainBranch) r.git.pointHeadAt(r.mainBranch)
    const { dir } = r.git
    const answered = await gitHttpBackend(new Request(request.url.href, { method: request.method, headers: request.headers, ...(request.method === 'GET' ? {} : { body: request.body }) }), { gitRoot: dirname(dir), pathInfo: `/${basename(dir)}/${rest}`, remoteUser: token.account.displayName })
    return { status: answered.status, headers: Object.fromEntries(answered.headers), body: new Uint8Array(await answered.arrayBuffer()) }
  }

  // ── what a test makes ────────────────────────────────────────────────────

  function workspaceHandle(slug: string): FakeBitbucketWorkspace {
    const name = slug.toLowerCase()
    if (!workspaces.has(name)) workspaces.set(name, { slug: name, projects: new Set(), repositories: [] })
    const w = workspaces.get(name)!
    const handle: FakeBitbucketWorkspace = {
      slug: name,
      project: (key) => void w.projects.add(key),
      repository(repositorySlug, o = {}) {
        const known = w.repositories.find((r) => r.slug === repositorySlug)
        if (known) return known
        const id = guidOf(`repository:${name}/${repositorySlug}`)
        let git: FakeGitRepository | null = null
        const pullOf = (number: number) => {
          const found = pulls(repo).find((p) => p.id === number)
          if (!found) throw new Error(`fake Bitbucket: no pull request ${number}`)
          return found
        }
        const repo: Repository = {
          id, workspace: name, slug: repositorySlug, project: o.project ?? 'MAIN',
          get fullName() {
            return `${name}/${repo.slug}`
          },
          mainBranch: o.mainBranch === undefined ? 'main' : o.mainBranch, private: o.private ?? true, scm: o.scm ?? 'git', updatedAt: o.updatedAt?.getTime() ?? now(), guarded: new Set<string>(), indexed: 'yes',
          get git() {
            return (git ??= new FakeGitRepository(folder()))
          },
          write(branch, files, x = {}) {
            const from = repo.git.head(branch) ?? repo.git.head(x.from ?? repo.mainBranch ?? 'main')
            const sha = repo.git.write(branch, files, { message: x.message, at: x.at ?? new Date(now()), parent: from })
            if (!sha) throw new Error(`fake Bitbucket: ${branch} moved`)
            repo.updatedAt = now()
            return sha
          },
          get pullRequests() {
            return pulls(repo)
          },
          pullRequest: (seed) => makePullRequest(repo, seed),
          comment: (number, body, user = account('user', 'Ada Example')) => addComment(pullOf(number), body, user),
          merge(number, m = {}) {
            const pr = pullOf(number)
            const head = headOf(repo, pr)
            const merged = repo.git.merge(pr.destination, head, { message: m.message ?? `Merged in ${pr.source} (pull request #${pr.id})\n\n${pr.title}`, ...(m.squash ? { squash: true } : {}) })
            if (!merged) return false
            Object.assign(pr, { head, mergeCommit: merged, state: 'MERGED', closedAt: now() })
            return true
          },
          decline(number) {
            const pr = pullOf(number)
            Object.assign(pr, { head: headOf(repo, pr), state: 'DECLINED', closedAt: now() })
          },
          statuses: (commit) => statusesOf(repo, commit),
        }
        w.projects.add(repo.project)
        w.repositories.push(repo)
        return repo
      },
      removeRepository(repositorySlug) {
        w.repositories = w.repositories.filter((r) => r.slug !== repositorySlug)
      },
      fill(count, project) {
        for (let i = 1; i <= count; i++) handle.repository(`r-${String(i).padStart(4, '0')}`, { mainBranch: null, ...(project ? { project } : {}) })
      },
    }
    return handle
  }

  return {
    answersFor: (host) => host === API_HOST || host === WEB_HOST,
    async handle(request) {
      if (request.host === WEB_HOST) return gitOver(request)
      const [version, ...parts] = request.url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
      const token = heldBy(/^Bearer (.+)$/i.exec(request.headers.authorization ?? '')?.[1])
      if (!token) return { ...error(401, 'Token is invalid, expired, or not supported for this endpoint.'), headers: { 'www-authenticate': 'OAuth realm="Bitbucket.org HTTP"' } }
      const found = version === '2.0' ? answer(request, token, parts) : error(404, 'Resource not found')
      const fields = request.url.searchParams.get('fields')
      const body = fields !== null && found.status < 300 && found.body && typeof found.body === 'object' && !(found.body instanceof Uint8Array) ? (selected(found.body, fields.split(',').map((f) => f.split('.'))) as object) : found.body
      return {
        ...found,
        ...(body === undefined ? {} : { body }),
        headers: {
          ...(tells ? { 'x-oauth-scopes': scopeNames(token).join(', ') } : {}),
          ...(near === null ? {} : { 'x-ratelimit-limit': String(near), 'x-ratelimit-resource': 'api-repositories', 'x-ratelimit-nearlimit': 'true' }),
          ...found.headers,
        },
      }
    },
    failure: (status) => error(status, status === 429 ? 'Rate limit for this resource has been exceeded' : status === 401 ? 'Token is invalid, expired, or not supported for this endpoint.' : status >= 500 ? 'Something went wrong' : 'Refused'),
    workspace: workspaceHandle,
    person: (name) => account('user', name),
    token(value, token) {
      const [workspace, slug] = token.target.toLowerCase().split('/')
      const own = token.kind === 'repository' ? workspaces.get(workspace!)?.repositories.find((r) => r.slug === slug) : undefined
      const held = { ...token, ...(own ? { repositoryId: own.id } : {}), account: account(token.kind === 'person' ? 'user' : 'app_user', token.name ?? (token.kind === 'person' ? 'Ada Example' : 'Nexgile')), revoked: false }
      tokens.set(value, held)
      return held.account
    },
    revoke(value) {
      const token = tokens.get(value)
      if (token) token.revoked = true
    },
    tellScopes(value) {
      tells = value
    },
    nearLimit(limit) {
      near = limit
    },
  }
}
