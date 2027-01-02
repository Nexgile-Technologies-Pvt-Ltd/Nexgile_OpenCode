/**
 * A made-up server of Bitbucket Data Center (RPO-4, #973), for the tests and the local stack. It answers as `serveSources`
 * (`source-server.ts`) sends requests to it, for one host, perhaps below a path of it:
 *
 * - `/rest/api/latest` and `/rest/build-status/latest`: its version, the repositories of the server and of a project,
 *   commits by their id or its beginning, the last commit of a path, `compare/changes`, `merge-base`, branches, a repository made in a project, its first file (`browse`), pull requests
 *   with their activities, comments, reviewers and merge checks, their merge, and builds;
 * - `/rest/branch-utils/latest`: a branch taken away (BLD-8);
 * - `/scm/<key>/<repository>.git`: the repositories themselves over Git's smart HTTP.
 *
 * Each repository is a real Git repository from the first file that is written into it. Who asks: an HTTP access token of
 * a person, a project or a repository, as `Bearer`, or in Git also as the password of the person's name, or of
 * `x-token-auth` for the other two. An unknown or ended one gets 401; so does, with another `exceptionName`, a call that the
 * token's permission is not enough for. What a token is not for is not there (404).
 *
 * People sign in at `/rest/oauth2/latest` (PRQ-6, #2320, `fake-people-oauth.ts`) through an incoming application link: with PKCE, an
 * access of 2 hours, taken as `Bearer`. An answer about users names no address to somebody whom it does not know. The
 * branching model is at `/rest/branch-utils/latest/projects/<key>/repos/<repository>/branchmodel`.
 *
 * For a review by a person (PRQ-5, #2319): comments with `state: PENDING`, `GET` and `PUT …/review` and `PUT …/participants/<slug>`
 * (https://developer.atlassian.com/server/bitbucket/rest/v1005/api-group-pull-requests/, read 2026-12-31).
 * For the automatic review (PRQ-3, #2317): comments at an anchor, answers, tasks (`BLOCKER`), conversations that are resolved, comments that
 * are taken away, and reactions at `/rest/comment-likes/latest`.
 *
 * Shapes and behaviour are of Atlassian's description of the REST API of 8.19, 9.4 and 10.0 and of
 * https://confluence.atlassian.com/bitbucketserver/event-payload-938025882.html, read on 2026-12-23. Nothing of it was compared
 * with a real server: the steps are in #1104.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { writtenInPlace } from '../../../../infra/dev/exchanges.ts'
import { gitHttpBackend, isPushRequest } from '../../../../infra/dev/fake-github/git-http.ts'
import { movedTo, rowAt, rowsOf, type FakeSpot } from './comment-places.ts'
import { basicOf } from './fake-git-http.ts'
import { formParts, type FakeRefChange } from './fake-bitbucket-cloud.ts'
import { createFakePeopleOAuth, type FakePeopleOAuth } from './fake-people-oauth.ts'
import { FakeGitRepository, type FileContent } from './git-repository.ts'
import { countOf, pageOf, type SourceAnswer, type SourceFake, type SourceRequest } from './source-server.ts'

const ZERO = '0'.repeat(40)

export interface FakeServerUser {
  id: number
  name: string
  displayName: string
  emailAddress: string
  /** `SERVICE`: whom the token of a project or a repository acts as. */
  type: 'NORMAL' | 'SERVICE'
}

export interface FakeServerComment {
  id: number
  version: number
  author: FakeServerUser
  text: string
  createdAt: number
  updatedAt: number
  resolved: boolean
  /** On a line of a file. */
  anchor: { path: string; line: number | null; lineType?: 'ADDED' | 'REMOVED' | 'CONTEXT'; fileType?: 'FROM' | 'TO' } | null
  /** PRQ-3: where it stood when it was written, with the text of the line. */
  spot?: FakeSpot
  /** PRQ-3: a task (`BLOCKER`) and whether it is done; who resolved it and its conversation; the reactions to it. */
  severity?: 'NORMAL' | 'BLOCKER'
  isDone?: boolean
  resolver?: FakeServerUser
  threadResolver?: FakeServerUser
  reactions?: string[]
  answers: FakeServerComment[]
  /** PRQ-5: written, and not published yet: only its author sees it. */
  isPending?: boolean
}

export interface FakeServerPullRequest {
  id: number
  version: number
  title: string
  description: string
  state: 'OPEN' | 'MERGED' | 'DECLINED'
  draft: boolean
  source: string
  target: string
  /** `KEY/repository` of the fork it comes from: listed here as incoming, there as outgoing. */
  fork: string | null
  /** `KEY/repository` this one was forked from, where it goes to: listed here as outgoing, with the number that it has there. */
  into: string | null
  /** The head, once it is closed or its branch is gone. */
  head: string
  author: FakeServerUser
  reviewers: Array<{ user: FakeServerUser; status: 'UNAPPROVED' | 'APPROVED' | 'NEEDS_WORK'; at?: string }>
  /** Who said something without being asked. */
  others?: Array<{ user: FakeServerUser; status: 'UNAPPROVED' | 'APPROVED' | 'NEEDS_WORK'; at?: string }>
  mergeCommit: string | null
  /** PRQ-9: the pushes to its branch before it was opened, which are in no activity. */
  pushesBefore: number
  createdAt: number
  updatedAt: number
  closedAt: number | null
  comments: FakeServerComment[]
  /** PRQ-5: how many messages those who follow it got. */
  messages: number
}

export interface FakeServerBuild {
  key: string
  state: string
  name: string
  url: string
  description: string
  ref: string | null
  /** How many times it was sent. */
  updates: number
}

export interface FakeServerRepository {
  readonly id: number
  slug: string
  project: string
  readonly fullName: string
  mainBranch: string
  public: boolean
  archived: boolean
  readonly git: FakeGitRepository
  /** One commit with these files on a branch, which is made when it is not there (from the main branch); the commit. */
  write(branch: string, files: Record<string, FileContent>, options?: { message?: string; at?: Date; from?: string }): string
  /** Branches that take changes from pull requests only, `*` at the end for any: a push is refused by a hook, with its words. */
  readonly guarded: Set<string>
  /** Its branching model; null: none. */
  branchingModel: { development: string; production: string | null; releasePrefix: string } | null
  /** What vetoes every merge. */
  readonly vetoes: Array<{ summaryMessage: string; detailedMessage: string }>
  mergeStrategies: string[]
  readonly pullRequests: readonly FakeServerPullRequest[]
  pullRequest(seed: { source: string; target?: string; title?: string; description?: string; draft?: boolean; fork?: string; into?: string; author?: FakeServerUser; reviewers?: FakeServerUser[] }): FakeServerPullRequest
  comment(pullRequest: number, text: string, user?: FakeServerUser, more?: { anchor?: FakeServerComment['anchor']; answers?: FakeServerComment; resolved?: boolean }): FakeServerComment
  /** Presses the button of a pull request; false when it conflicts. */
  merge(id: number, options?: { squash?: boolean }): boolean
  decline(id: number): void
  builds(commit: string): readonly FakeServerBuild[]
  /** What a webhook is sent for a push, or for a pull request as it is now (`bitbucket-webhook.ts` signs it). */
  event(about: { changes: readonly FakeRefChange[] } | { pullRequest: number; key: string }): Record<string, unknown>
}

export interface FakeServerToken {
  kind: 'person' | 'project' | 'repository'
  /** `KEY/repository` or `KEY`; a person's: the projects they are in, separated by commas, or `*`. */
  target: string
  permission: 'read' | 'write' | 'admin'
  /** The account of a person's token. */
  user?: FakeServerUser
  expiresAt?: number
}

export interface FakeBitbucketServer extends SourceFake {
  readonly baseUrl: string
  version: string
  /** Repositories whose default branch the server does not answer. */
  readonly silent: Set<string>
  /** Keys of the projects that are public: everybody sees their repositories, which do not say so themselves. */
  readonly publicProjects: Set<string>
  user(name: string, displayName?: string): FakeServerUser
  /** Who signs in with OAuth 2.0: a user, and what they may in each project. */
  readonly oauth: FakePeopleOAuth
  signsIn(user: FakeServerUser, projects: Record<string, 'read' | 'write'>): void
  /** CTL-5: names of accounts with a repository (`olivia LEDGER/books`) that they may not read although they may read others of its project. */
  readonly without: Set<string>
  /** DOR-9: what somebody may in one repository, `<PROJECT>/<repository>`. */
  mayIn(user: FakeServerUser, fullName: string, permission: 'read' | 'write' | 'admin'): void
  repository(fullName: string, options?: { mainBranch?: string; public?: boolean; archived?: boolean }): FakeServerRepository
  /** The names of a project's repositories. */
  names(project: string): string[]
  removeRepository(fullName: string): void
  /** `count` empty repositories `r-0001`, … */
  fill(project: string, count: number): void
  token(value: string, token: FakeServerToken): FakeServerUser
  revoke(value: string): void
  /** Entries of one page at most, whatever is asked for. */
  pageMax: number
}

interface Held extends FakeServerToken {
  user: FakeServerUser
  revoked: boolean
  repositoryId?: number
  /** Of an OAuth access: what the person may, beside its own permission. */
  projects?: Record<string, 'read' | 'write'>
}

const error = (status: number, message: string, exceptionName: string): SourceAnswer => ({ status, body: { errors: [{ context: null, message, exceptionName: `com.atlassian.bitbucket.${exceptionName}` }] } })
const notAllowed = () => error(401, 'You are not permitted to access this resource', 'AuthorisationException')
const none = (what: string, exceptionName = 'NoSuchObjectException') => error(404, what, exceptionName)
const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-')

export function createFakeBitbucketServer(options: { host?: string; basePath?: string; now?: () => number } = {}): FakeBitbucketServer {
  const { host = 'bitbucket.contoso.test', basePath = '', now = Date.now } = options
  const baseUrl = `https://${host}${basePath}`
  let root: string | null = null
  const folder = () => {
    if (!root) {
      const made = (root = mkdtempSync(join(tmpdir(), 'fake-bitbucket-server-')))
      process.on('exit', () => rmSync(made, { recursive: true, force: true }))
    }
    return join(root, crypto.randomUUID())
  }
  let ids = 100
  const users = new Map<string, FakeServerUser>()
  const repositories: FakeServerRepository[] = []
  const publicProjects = new Set<string>()
  const without = new Set<string>()
  const tokens = new Map<string, Held>()
  const signedIn = new Map<string, { user: FakeServerUser; projects: Record<string, 'read' | 'write'> }>()
  const oauth = createFakePeopleOAuth({ now, lifetimeSeconds: 7200, renewingEnds: true, hasPkce: true, knows: (name) => signedIn.has(name) })
  const pulls = new Map<FakeServerRepository, FakeServerPullRequest[]>()
  const builds = new Map<string, FakeServerBuild[]>()
  const buildsOf = (r: FakeServerRepository, sha: string) => {
    const key = `${r.id}:${sha}`
    if (!builds.has(key)) builds.set(key, [])
    return builds.get(key)!
  }

  const userOf = (name: string, displayName = name, type: FakeServerUser['type'] = 'NORMAL'): FakeServerUser => {
    if (!users.has(name)) users.set(name, { id: ++ids, name, displayName, emailAddress: `${slugOf(name)}@contoso.test`, type })
    return users.get(name)!
  }
  const ada = () => userOf('ada', 'Ada Example')
  /** By the repository's id and the name of the account. */
  const permissions = new Map<FakeServerRepository['id'], Map<string, 'read' | 'write' | 'admin'>>()

  // ── who asks ─────────────────────────────────────────────────────────────

  const heldBy = (value: string | undefined): Held | null => {
    const grant = oauth.grantOf(value)
    const person = grant && signedIn.get(grant.login)
    if (person) return { kind: 'person', target: Object.keys(person.projects).join(','), permission: grant.scopes.includes('REPO_WRITE') ? 'write' : 'read', user: person.user, revoked: false, projects: person.projects }
    const token = value === undefined ? undefined : tokens.get(value)
    return token && !token.revoked && (token.expiresAt === undefined || token.expiresAt > now()) ? token : null
  }
  const isFor = (t: Held, r: FakeServerRepository): boolean => {
    if (t.kind === 'repository') return t.repositoryId === r.id
    if (t.kind === 'project') return t.target.toUpperCase() === r.project.toUpperCase()
    return (t.target === '*' || t.target.toUpperCase().split(',').includes(r.project.toUpperCase())) && !without.has(`${t.user.name} ${r.fullName}`)
  }
  /** Whoever has signed in sees a public repository, and each one of a public project. */
  const sees = (t: Held, r: FakeServerRepository) => r.public || publicProjects.has(r.project) || isFor(t, r)
  const writes = (t: Held, r: FakeServerRepository) => (t.projects === undefined || t.projects[r.project] === 'write') && t.permission !== 'read' && isFor(t, r) && !r.archived

  // ── answers ──────────────────────────────────────────────────────────────

  const userJson = (u: FakeServerUser) => ({ id: u.id, name: u.name, displayName: u.displayName, slug: slugOf(u.name), type: u.type, active: true, ...(u.type === 'NORMAL' ? { emailAddress: u.emailAddress } : {}), links: { self: [{ href: `${baseUrl}/users/${slugOf(u.name)}` }] } })
  const repositoryJson = (r: FakeServerRepository) => ({
    slug: r.slug, id: r.id, name: r.slug, hierarchyId: 'a1b2c3', scmId: 'git', state: 'AVAILABLE', statusMessage: 'Available', forkable: true, public: r.public, archived: r.archived,
    project: { key: r.project, id: 1, name: r.project, type: r.project.startsWith('~') ? 'PERSONAL' : 'NORMAL', public: publicProjects.has(r.project) },
    links: { clone: [{ href: `ssh://git@${host}:7999/${r.project.toLowerCase()}/${r.slug}.git`, name: 'ssh' }, { href: `${baseUrl}/scm/${r.project.toLowerCase()}/${r.slug}.git`, name: 'http' }], self: [{ href: `${baseUrl}/projects/${r.project}/repos/${r.slug}/browse` }] },
  })
  const commitJson = (r: FakeServerRepository, sha: string) => {
    const c = r.git.commit(sha)!
    const person = { name: 'A Person', emailAddress: 'person@example.test' }
    const at = new Date(c.committer.date).getTime()
    return { id: sha, displayId: sha.slice(0, 11), author: person, authorTimestamp: at, committer: person, committerTimestamp: at, message: c.message, parents: c.parents.map((p) => ({ id: p, displayId: p.slice(0, 11) })) }
  }
  const headOf = (r: FakeServerRepository, p: FakeServerPullRequest) => (p.state === 'OPEN' && p.fork === null ? (r.git.head(p.source) ?? p.head) : p.head)
  const baseOf = (r: FakeServerRepository, p: FakeServerPullRequest) => (p.mergeCommit ? r.git.commit(p.mergeCommit)!.parents[0]! : (r.git.head(p.target) ?? p.head))
  const pullRequestJson = (r: FakeServerRepository, p: FakeServerPullRequest) => {
    const ref = (branch: string, sha: string, repository: object) => ({ id: `refs/heads/${branch}`, displayId: branch, latestCommit: sha, type: 'BRANCH', repository })
    const participant = (user: FakeServerUser, role: string, status = 'UNAPPROVED', at?: string) => ({ user: userJson(user), role, approved: status === 'APPROVED', status, ...(at ? { lastReviewedCommit: at } : {}) })
    const elsewhere = (fullName: string) => ({ slug: fullName.split('/')[1], id: 9_000_001, project: { key: fullName.split('/')[0] } })
    return {
      id: p.id, version: p.version, title: p.title, description: p.description, state: p.state, open: p.state === 'OPEN', closed: p.state !== 'OPEN', draft: p.draft, createdDate: p.createdAt, updatedDate: p.updatedAt,
      ...(p.closedAt === null ? {} : { closedDate: p.closedAt }), locked: false,
      fromRef: ref(p.source, headOf(r, p), p.fork === null ? repositoryJson(r) : elsewhere(p.fork)), toRef: ref(p.target, r.git.head(p.target) ?? p.head, p.into === null ? repositoryJson(r) : elsewhere(p.into)),
      author: participant(p.author, 'AUTHOR'), reviewers: p.reviewers.map((x) => participant(x.user, 'REVIEWER', x.status, x.at)), participants: (p.others ?? []).map((x) => participant(x.user, 'PARTICIPANT', x.status, x.at)),
      properties: { commentCount: p.comments.length, openTaskCount: 0, ...(p.mergeCommit ? { mergeCommit: { id: p.mergeCommit, displayId: p.mergeCommit.slice(0, 11) } } : {}) },
      links: { self: [{ href: `${baseUrl}/projects/${r.project}/repos/${r.slug}/pull-requests/${p.id}` }] },
    }
  }
  /** PRQ-5: an anchor moves along with its line; `orphaned`: the line is gone. */
  const anchorJson = (c: FakeServerComment): object => {
    const { path, line, lineType, fileType = 'TO' } = c.anchor!
    const where = repositories.flatMap((r) => r.pullRequests.filter((p) => p.comments.includes(c)).map((p) => ({ r, p })))[0]
    const now = c.spot && where && fileType === 'TO' ? movedTo(where.r.git, c.spot, where.r.git.head(where.p.source)) : null
    return { path, line: now?.line ?? line, lineType, fileType, diffType: 'EFFECTIVE', ...(now && now.line === null && line !== null ? { orphaned: true } : {}) }
  }
  const commentJson = (c: FakeServerComment): object => ({
    id: c.id, version: c.version, text: c.text, author: userJson(c.author), createdDate: c.createdAt, updatedDate: c.updatedAt, comments: c.answers.filter((a) => !a.isPending).map(commentJson), threadResolved: c.resolved, severity: c.severity ?? 'NORMAL', state: c.isPending ? 'PENDING' : c.isDone ? 'RESOLVED' : 'OPEN',
    ...(c.resolver ? { resolver: userJson(c.resolver) } : {}), ...(c.threadResolver ? { threadResolver: userJson(c.threadResolver) } : {}),
    ...(c.anchor ? { anchor: anchorJson(c) } : {}), properties: { repositoryId: 1 },
  })

  function listOf(request: SourceRequest, items: readonly object[], standard = 25): SourceAnswer {
    const query = request.url.searchParams
    const size = countOf(query.get('limit'), standard, server.pageMax)
    const start = Number(query.get('start') ?? 0)
    if (!Number.isInteger(start) || start < 0) return error(400, 'start must be a number', 'ArgumentValidationException')
    const { page, next } = pageOf(items, start, size)
    return { status: 200, body: { size: page.length, limit: size, isLastPage: next === null, values: page, start, ...(next === null ? {} : { nextPageStart: next }) } }
  }

  const commitOf = (r: FakeServerRepository, id: string): string | null => (/^[0-9a-f]{7,40}$/.test(id) ? r.git.commitOf(id) : null)
  const noCommit = (id: string, r: FakeServerRepository) => none(`Commit '${id}' does not exist in repository '${r.slug}'.`, 'commit.NoSuchCommitException')
  const path = (p: string) => ({ components: p.split('/'), parent: p.split('/').slice(0, -1).join('/'), name: p.split('/').at(-1), toString: p })

  /** The files that `head` changed since `base`, as they are listed for a comparison and for a pull request. */
  function changes(request: SourceRequest, r: FakeServerRepository, base: string, head: string): SourceAnswer {
    return listOf(request, r.git.changes(base, head).map((c) => ({
      contentId: c.after ?? ZERO, fromContentId: c.before ?? ZERO, path: path(c.path), ...(c.previous ? { srcPath: path(c.previous) } : {}), executable: c.mode === '100755', percentUnchanged: -1,
      type: { A: 'ADD', D: 'DELETE', M: 'MODIFY', T: 'MODIFY', R: 'MOVE' }[c.status], nodeType: c.mode === '160000' ? 'SUBMODULE' : 'FILE', links: { self: [null] },
    })))
  }

  function answer(request: SourceRequest, token: Held | null, parts: string[]): SourceAnswer {
    const { method, url } = request
    const query = url.searchParams
    // who gives no token is told it; a wrong token is refused everywhere
    if (parts[0] === 'application-properties' && (token || !request.headers.authorization)) return { status: 200, body: { version: server.version, buildNumber: '9004000', buildDate: '1700000000000', displayName: 'Bitbucket' } }
    if (!token) return error(401, 'Authentication failed. Please check your credentials and try again.', 'auth.IncorrectPasswordAuthenticationException')
    if (parts[0] === 'users' && !parts[1]) {
      const wanted = (query.get('filter') ?? '').toLowerCase()
      // DOR-9: "Only users with this permission": the only one that anybody asks for
      if (query.has('permission.1')) {
        const [name, key, slug] = ['permission.1', 'permission.1.projectKey', 'permission.1.repositorySlug'].map((k) => query.get(k) ?? '')
        if (name !== 'REPO_WRITE') return error(400, `'${name}' is not a valid permission.`, 'java.lang.IllegalArgumentException')
        const asked = repositories.find((r) => r.project.toUpperCase() === key!.toUpperCase() && r.slug === slug!.toLowerCase())
        if (!asked || !sees(token, asked)) return none(`Repository ${key}/${slug} does not exist.`, 'repository.NoSuchRepositoryException')
        const may = permissions.get(asked.id)
        return listOf(request, [...users.values()].filter((u) => u.type === 'NORMAL' && ['write', 'admin'].includes(may?.get(u.name) ?? '') && [u.name, u.displayName, u.emailAddress].some((t) => t.toLowerCase().includes(wanted))).map(userJson))
      }
      return listOf(request, [...users.values()].filter((u) => u.type === 'NORMAL' && [u.name, u.displayName, u.emailAddress].some((t) => t.toLowerCase().includes(wanted))).map(userJson))
    }
    const listed = (items: FakeServerRepository[]) => listOf(request, items.filter((r) => (query.get('permission') === 'REPO_WRITE' ? writes(token, r) : sees(token, r))).sort((a, b) => (a.fullName < b.fullName ? -1 : 1)).map(repositoryJson))
    if (parts[0] === 'repos' && !parts[1]) return listed(repositories.filter((r) => !query.has('projectkey') || r.project.toUpperCase() === query.get('projectkey')!.toUpperCase()))
    if (parts[0] !== 'projects' || parts[2] !== 'repos') return none('null for uri')
    const inProject = repositories.filter((r) => r.project.toUpperCase() === parts[1]!.toUpperCase())
    if (!parts[3] && method === 'POST') return makeIn(token, parts[1]!.toUpperCase(), inProject, JSON.parse(Buffer.from(request.body).toString()))
    if (!parts[3]) return inProject.some((r) => sees(token, r)) ? listed(inProject) : none(`Project ${parts[1]} does not exist.`, 'project.NoSuchProjectException')
    const r = inProject.find((x) => x.slug === parts[3]!.toLowerCase())
    if (!r || !sees(token, r)) return none(`Repository ${parts[1]}/${parts[3]} does not exist.`, 'repository.NoSuchRepositoryException')
    const [area, id, sub, third] = parts.slice(4)
    const body = () => JSON.parse(Buffer.from(request.body).toString()) as Record<string, any>
    if (!area) return { status: 200, body: repositoryJson(r) }
    if (area === 'default-branch' && server.silent.has(r.fullName)) return none('No default branch is defined', 'repository.NoDefaultBranchException')
    if (area === 'default-branch' && method === 'GET') return { status: 200, body: { id: `refs/heads/${r.mainBranch}`, displayId: r.mainBranch, type: 'BRANCH' } }
    if (area === 'settings' && id === 'pull-requests') {
      const strategy = (name: string) => ({ id: name, name, enabled: true, flag: `--${name}` })
      return { status: 200, body: { mergeConfig: { defaultStrategy: strategy(r.mergeStrategies[0]!), strategies: [...r.mergeStrategies.map(strategy), { ...strategy('rebase-ff-only'), enabled: false }] }, requiredAllApprovers: false } }
    }
    if (area === 'browse' && method === 'PUT') return edited(request, token, r, parts.slice(5).join('/'))
    if (area === 'branches' && method === 'GET') return listOf(request, Object.entries(r.git.branches()).map(([name, sha]) => ({ id: `refs/heads/${name}`, displayId: name, type: 'BRANCH', latestCommit: sha, isDefault: name === r.mainBranch })))
    if (area === 'branches' && method === 'POST') {
      if (!writes(token, r)) return notAllowed()
      const { name, startPoint } = body()
      const sha = r.git.commitOf(`refs/heads/${startPoint}`) ?? commitOf(r, String(startPoint))
      if (!sha) return noCommit(String(startPoint), r)
      if (r.git.head(name)) return error(409, `Branch '${name}' already exists in repository '${r.slug}'.`, 'repository.DuplicateRefException')
      if (!r.git.setRef(`refs/heads/${name}`, sha, null)) return error(400, `'${name}' is an invalid branch name.`, 'repository.InvalidRefNameException')
      return { status: 200, body: { id: `refs/heads/${name}`, displayId: name, type: 'BRANCH', latestCommit: sha, isDefault: false } }
    }
    if (area === 'commits' && !id) {
      const until = query.get('until') ?? r.mainBranch
      const sha = r.git.commitOf(`refs/heads/${until}`) ?? commitOf(r, until)
      if (!sha) return noCommit(until, r)
      const at = query.get('path')
      const last = at === null ? r.git.commit(sha) : r.git.lastCommitOf(sha, at)
      return listOf(request, last ? [commitJson(r, last.sha)] : [])
    }
    if (area === 'commits') {
      const sha = commitOf(r, id!)
      if (!sha) return noCommit(id!, r)
      if (!sub) return { status: 200, body: commitJson(r, sha) }
      if (sub === 'merge-base') {
        const other = commitOf(r, query.get('otherCommitId') ?? '')
        if (!other) return noCommit(query.get('otherCommitId') ?? '', r)
        const common = r.git.mergeBase(sha, other)
        return common ? { status: 200, body: commitJson(r, common) } : { status: 204 }
      }
      if (sub === 'pull-requests') return listOf(request, pullsOf(r).filter((p) => p.mergeCommit === sha || (r.git.isAncestor(sha, headOf(r, p)) && !r.git.isAncestor(sha, baseOf(r, p)))).map((p) => pullRequestJson(r, p)))
      if (sub === 'builds' && method === 'POST') {
        const { key, state, name = '', url: address, description = '', ref = null } = body()
        if (!/^[0-9a-f]{40}$/.test(id!) || !key || !address || !['CANCELLED', 'FAILED', 'INPROGRESS', 'SUCCESSFUL', 'UNKNOWN'].includes(state) || [key, name, description].some((t) => String(t).length > 255) || String(address).length > 450) return error(400, 'The build status is invalid.', 'ArgumentValidationException')
        const kept = buildsOf(r, sha)
        const known = kept.find((b) => b.key === key)
        const next = { key, state, name, url: address, description, ref, updates: (known?.updates ?? 0) + 1 }
        if (known) Object.assign(known, next)
        else kept.push(next)
        writtenAt.set(known ?? next, now())
        return { status: 204 }
      }
    }
    if (area === 'compare' && id === 'changes') {
      const [head, base] = [commitOf(r, query.get('from') ?? ''), commitOf(r, query.get('to') ?? '')]
      return head && base ? changes(request, r, base, head) : noCommit(query.get(head ? 'to' : 'from') ?? '', r)
    }
    if (area === 'pull-requests') return pullRequests(request, r, token, { id, sub, third }, body)
    return none('null for uri')
  }

  function makeIn(token: Held, project: string, there: FakeServerRepository[], wanted: { name: string; public?: boolean }): SourceAnswer {
    const isIn = token.kind !== 'repository' && (token.target === '*' || token.target.toUpperCase().split(',').includes(project))
    if (!isIn && !there.some((r) => sees(token, r))) return none(`Project ${project} does not exist.`, 'project.NoSuchProjectException')
    if (!isIn || token.permission !== 'admin') return notAllowed()
    const slug = slugOf(wanted.name)
    if (there.some((r) => r.slug === slug)) return error(409, 'This repository URL is already taken.', 'DuplicateRepositoryException')
    return { status: 201, body: repositoryJson(makeRepository(`${project}/${slug}`, { public: wanted.public ?? false })) }
  }

  /** `PUT …/browse/<file>`: one file as a commit; in an empty repository the first one, whose branch is then the default one. */
  function edited(request: SourceRequest, token: Held, r: FakeServerRepository, path: string): SourceAnswer {
    if (!writes(token, r)) return notAllowed()
    const field = Object.fromEntries(formParts(request.headers['content-type'] ?? '', request.body).map((p) => [p.name, p.content.toString()]))
    const branches = Object.keys(r.git.branches())
    const branch = field.branch ?? r.mainBranch
    if (r.guarded.has(branch)) return error(403, `Branch refs/heads/${branch} can only be modified through pull requests.`, 'content.FileContentUnmodifiedException')
    const head = r.git.head(branch)
    if (branches.length > 0 && !head) return none(`Branch ${branch} does not exist.`, 'NoSuchBranchException')
    if (head && r.git.entry(head, path) && field.sourceCommitId === undefined) return error(409, `File editing canceled: the file ${path} already exists.`, 'content.FileAlreadyExistsException')
    const sha = r.git.write(branch, { [path]: field.content ?? '' }, { message: field.message, parent: head, at: new Date(now()), author: { name: token.user.displayName, email: token.user.emailAddress }, by: token.user.name })
    if (!sha) return error(409, `The branch ${branch} moved.`, 'content.FileOutOfDateException')
    if (branches.length === 0) r.mainBranch = branch
    return { status: 200, body: commitJson(r, sha) }
  }

  /** `branch-utils`: a branch is taken away while it is at `endPoint`; the default one never. */
  function branchUtils(request: SourceRequest, token: Held | null, parts: string[]): SourceAnswer {
    const r = repositories.find((x) => x.project.toUpperCase() === parts[1]?.toUpperCase() && x.slug === parts[3]?.toLowerCase())
    if (!token) return error(401, 'Authentication failed. Please check your credentials and try again.', 'auth.IncorrectPasswordAuthenticationException')
    if (r && sees(token, r) && parts[4] === 'branchmodel' && request.method === 'GET') {
      const m = r.branchingModel
      if (!m) return none('No branch model is configured', 'NoSuchBranchModelException')
      const branch = (name: string) => ({ id: `refs/heads/${name}`, displayId: name, type: 'BRANCH', latestCommit: r.git.head(name), isDefault: name === r.mainBranch })
      return { status: 200, body: { development: branch(m.development), ...(m.production ? { production: branch(m.production) } : {}), types: [{ id: 'RELEASE', displayName: 'Release', prefix: m.releasePrefix }, { id: 'FEATURE', displayName: 'Feature', prefix: 'feature/' }] } }
    }
    if (!r || !sees(token, r) || parts[4] !== 'branches' || request.method !== 'DELETE') return none(`Repository ${parts[1]}/${parts[3]} does not exist.`, 'repository.NoSuchRepositoryException')
    if (!writes(token, r)) return notAllowed()
    const { name, endPoint } = JSON.parse(Buffer.from(request.body).toString()) as { name: string; endPoint?: string }
    const branch = name.replace(/^refs\/heads\//, '')
    const head = r.git.head(branch)
    if (!head) return none(`Branch ${branch} does not exist.`, 'NoSuchBranchException')
    if (branch === r.mainBranch || r.guarded.has(branch)) return error(400, `The branch ${branch} cannot be deleted.`, 'repository.DefaultBranchDeletionException')
    if (endPoint !== undefined && endPoint !== head) return error(409, `The branch ${branch} is not at ${endPoint}.`, 'repository.RefOutOfDateException')
    r.git.setRef(name, null, head)
    return { status: 204 }
  }

  // ── pull requests ────────────────────────────────────────────────────────

  const pullsOf = (r: FakeServerRepository) => {
    if (!pulls.has(r)) pulls.set(r, [])
    return pulls.get(r)!
  }
  function makePullRequest(r: FakeServerRepository, seed: Parameters<FakeServerRepository['pullRequest']>[0]): FakeServerPullRequest {
    const pr: FakeServerPullRequest = {
      id: pullsOf(r).length + 1, version: 0, title: seed.title ?? `Merge ${seed.source}`, description: seed.description ?? '', state: 'OPEN', draft: seed.draft ?? false, source: seed.source, target: seed.target ?? r.mainBranch, fork: seed.fork ?? null, into: seed.into ?? null,
      head: r.git.head(seed.source)!, author: seed.author ?? ada(), reviewers: (seed.reviewers ?? []).map((user) => ({ user, status: 'UNAPPROVED' })), mergeCommit: null, pushesBefore: r.git.moves(seed.source).length, messages: 0, createdAt: now(), updatedAt: now(), closedAt: null, comments: [],
    }
    pullsOf(r).push(pr)
    return pr
  }
  /** PRQ-3: the place of a comment (https://developer.atlassian.com/server/bitbucket/rest/v1002/api-group-pull-requests/, read 2026-12-31). */
  const placeOf = (r: FakeServerRepository, pr: FakeServerPullRequest, given: Record<string, any>): SourceAnswer | Pick<FakeServerComment, 'anchor' | 'spot'> => {
    const [head, base] = [headOf(r, pr), r.git.mergeBase(baseOf(r, pr), headOf(r, pr)) ?? baseOf(r, pr)]
    const file = r.git.changes(base, head).find((f) => f.path === given.path && (given.srcPath ?? f.path) === (f.previous ?? f.path))
    if (!file) return error(400, `The path ${given.path} is not in the pull request.`, 'ArgumentValidationException')
    const at = { path: file.path, commit: head, startLine: null }
    if (given.line === undefined) return { anchor: { path: file.path, line: null }, spot: { ...at, side: 'new', line: null, text: null } }
    const side = given.fileType === 'FROM' ? 'old' : 'new'
    const row = rowAt(rowsOf(r.git.diff(base, head, [file.path, ...(file.previous ? [file.previous] : [])])), side, given.line)
    const kind = row && ({ '+': 'ADDED', '-': 'REMOVED', ' ': 'CONTEXT' } as const)[row.sign]
    if (!row || !kind || kind !== given.lineType) return error(400, 'The anchor is not a line of the difference.', 'ArgumentValidationException')
    return { anchor: { path: file.path, line: given.line, lineType: kind, fileType: side === 'old' ? 'FROM' : 'TO' }, spot: { ...at, side, line: given.line, text: row.text } }
  }
  const everyComment = (list: readonly FakeServerComment[]): FakeServerComment[] => list.flatMap((c) => [c, ...everyComment(c.answers)])
  const makeComment = (author: FakeServerUser, text: string, more: { anchor?: FakeServerComment['anchor']; resolved?: boolean } = {}): FakeServerComment => ({ id: ++ids, version: 0, author, text, createdAt: now(), updatedAt: now(), resolved: more.resolved ?? false, anchor: more.anchor ?? null, answers: [] })
  const conflictsIn = (r: FakeServerRepository, p: FakeServerPullRequest) => r.git.conflicts(r.git.head(p.target)!, headOf(r, p))
  const outOfDate = () => error(409, 'You are attempting to modify a pull request based on out-of-date information.', 'pull.PullRequestOutOfDateException')

  function merged(r: FakeServerRepository, p: FakeServerPullRequest, squash = false): boolean {
    const head = headOf(r, p)
    const commit = r.git.merge(p.target, head, { message: `Pull request #${p.id}: ${p.title}`, ...(squash ? { squash: true } : {}) })
    if (!commit) return false
    Object.assign(p, { head, mergeCommit: commit, state: 'MERGED', closedAt: now(), updatedAt: now(), version: p.version + 1 })
    return true
  }

  /** PRQ-5: what somebody says of a pull request as a whole; null: it is so now. */
  function decide(r: FakeServerRepository, pr: FakeServerPullRequest, user: FakeServerUser, status: unknown, commit: unknown): SourceAnswer | null {
    if (status !== 'APPROVED' && status !== 'NEEDS_WORK' && status !== 'UNAPPROVED') return error(400, 'The status is invalid.', 'ArgumentValidationException')
    if (pr.state !== 'OPEN') return error(409, 'This pull request has already been closed.', 'pull.IllegalPullRequestStateException')
    if (pr.author === user) return error(409, 'Authors may not update their status.', 'pull.InvalidPullRequestParticipantStatusException')
    if (commit !== undefined && commit !== headOf(r, pr)) return error(409, 'The pull request has changed.', 'pull.PullRequestOutOfDateException')
    const own: FakeServerPullRequest['reviewers'][number] = [...pr.reviewers, ...(pr.others ?? [])].find((x) => x.user === user) ?? { user, status }
    // whoever was not asked is a participant from then on
    if (!pr.reviewers.includes(own) && !pr.others?.includes(own)) (pr.others ??= []).push(own)
    Object.assign(own, { status, at: headOf(r, pr) })
    return null
  }

  function pullRequests(request: SourceRequest, r: FakeServerRepository, token: Held, at: { id?: string; sub?: string; third?: string }, body: () => Record<string, any>): SourceAnswer {
    const { method, url } = request
    const query = url.searchParams
    if (!at.id) {
      if (method === 'POST') {
        const { title, description = '', fromRef, toRef, draft = false } = body()
        const nameOf = (ref: { id?: string } | undefined) => String(ref?.id ?? '').replace(/^refs\/heads\//, '')
        const [from, to] = [nameOf(fromRef), nameOf(toRef)]
        if (!title || title.length > 255) return error(400, 'The title must be between 1 and 255 characters.', 'ArgumentValidationException')
        if (!r.git.head(from) || !r.git.head(to)) return none(`Repository "${r.slug}" of project with key "${r.project}" has no branch "${r.git.head(from) ? to : from}"`, 'repository.NoSuchBranchException')
        if (r.git.isAncestor(r.git.head(from)!, r.git.head(to)!)) return error(409, `Branch "refs/heads/${from}" is already up-to-date with branch "refs/heads/${to}" in repository "${r.fullName}".`, 'pull.EmptyPullRequestException')
        if (pullsOf(r).some((p) => p.state === 'OPEN' && p.fork === null && p.into === null && p.source === from && p.target === to)) return error(409, 'Only one pull request may be open for a given source and target branch', 'pull.DuplicatePullRequestException')
        return { status: 201, body: pullRequestJson(r, makePullRequest(r, { title, description, source: from, target: to, draft, author: token.user })) }
      }
      const [state, branch] = [query.get('state') ?? 'OPEN', query.get('at')]
      const outgoing = query.get('direction') === 'OUTGOING'
      const mine = pullsOf(r).filter((p) => (outgoing ? p.fork : p.into) === null && (state === 'ALL' || p.state === state) && (branch === null || `refs/heads/${outgoing ? p.source : p.target}` === branch))
      return listOf(request, [...mine].reverse().map((p) => pullRequestJson(r, p)))
    }
    const pr = pullsOf(r).find((p) => String(p.id) === at.id)
    if (!pr) return none(`Pull request ${at.id} does not exist in ${r.fullName}.`, 'pull.NoSuchPullRequestException')
    if (!at.sub) {
      if (method === 'PUT') {
        if (pr.author !== token.user && !writes(token, r)) return notAllowed()
        const given = body()
        if (given.version !== pr.version) return outOfDate()
        if (pr.state !== 'OPEN') return error(409, 'This pull request has already been closed.', 'pull.IllegalPullRequestStateException')
        // PRQ-10: it goes into another branch
        const into = given.toRef === undefined ? pr.target : String(given.toRef.id ?? '').replace(/^refs\/heads\//, '')
        if (!into || !r.git.head(into)) return none('The target branch does not exist.', 'commit.NoSuchBranchException')
        pr.target = into
        Object.assign(pr, { title: given.title ?? pr.title, description: given.description ?? '', version: pr.version + 1, updatedAt: now(), draft: given.draft ?? pr.draft })
        // what is not sent is taken away
        pr.reviewers = pr.reviewers.filter((x) => (given.reviewers ?? []).some((y: { user: { name: string } }) => y.user.name === x.user.name))
      }
      return { status: 200, body: pullRequestJson(r, pr) }
    }
    if (at.sub === 'changes') return changes(request, r, r.git.mergeBase(baseOf(r, pr), headOf(r, pr)) ?? baseOf(r, pr), headOf(r, pr))
    if (at.sub === 'commits' && method === 'GET') {
      const count = r.git.count(baseOf(r, pr), headOf(r, pr))
      return listOf(request, count === 0 ? [] : r.git.history(headOf(r, pr), count).map((c) => commitJson(r, c.sha)))
    }
    if (at.sub === 'activities') {
      const said = pr.comments.filter((c) => !c.isPending).map((c) => ({ id: c.id, createdDate: c.createdAt, user: userJson(c.author), action: 'COMMENTED', commentAction: 'ADDED', comment: commentJson(c), ...(c.anchor ? { commentAnchor: { path: c.anchor.path, line: c.anchor.line, lineType: c.anchor.lineType, orphaned: false } } : {}) }))
      // PRQ-9: a push to one of its two branches, with the commits of both before and after
      const [pushes, target] = [r.git.moves(pr.source), baseOf(r, pr)]
      const rescoped = pushes.slice(0, pushes.length - pr.pushesBefore).map((m, i) => ({
        id: 900_000 + i, createdDate: pr.createdAt + 1, ...(m.by === null ? {} : { user: userJson(userOf(m.by)) }), action: 'RESCOPED', fromHash: m.after, previousFromHash: m.before, toHash: target, previousToHash: target,
      }))
      return listOf(request, [...said.reverse(), ...rescoped, { id: 1, createdDate: pr.createdAt, user: userJson(pr.author), action: 'OPENED' }])
    }
    if (at.sub === 'comments') {
      if (!at.third && method === 'POST') {
        const given = body()
        const comment = makeComment(token.user, String(given.text ?? ''))
        if (!comment.text.trim() || comment.text.length > 32_768) return error(400, 'Please provide a non-empty comment.', 'ArgumentValidationException')
        if (given.severity !== undefined && !['NORMAL', 'BLOCKER'].includes(given.severity)) return error(400, 'The severity is invalid.', 'ArgumentValidationException')
        const above = given.parent ? everyComment(pr.comments).find((c) => c.id === given.parent.id) : undefined
        if (given.parent && !above) return none(`Comment ${given.parent.id} does not exist.`, 'comment.NoSuchCommentException')
        const place: ReturnType<typeof placeOf> = given.anchor ? placeOf(r, pr, given.anchor) : { anchor: null }
        if ('status' in place) return place
        Object.assign(comment, { ...place, ...(given.severity ? { severity: given.severity } : {}) })
        if (given.state !== undefined && !['OPEN', 'PENDING'].includes(given.state)) return error(400, 'The state is invalid.', 'ArgumentValidationException')
        if (given.state === 'PENDING') comment.isPending = true
        else pr.messages++
        ;(above?.answers ?? pr.comments).push(comment)
        return { status: 201, body: commentJson(comment) }
      }
      const comment = everyComment(pr.comments).find((c) => String(c.id) === at.third)
      if (!comment || (comment.isPending && comment.author !== token.user)) return none(`Comment ${at.third} does not exist.`, 'comment.NoSuchCommentException')
      const outdated = (version: unknown) => (Number(version) === comment.version ? null : error(409, 'You are attempting to modify a comment based on out-of-date information.', 'comment.CommentOutOfDateException'))
      if (method === 'PUT') {
        const { text, version, severity, state, threadResolved } = body()
        // only its author changes the text; who may write to the repository changes the rest
        if (text !== undefined ? comment.author !== token.user : comment.author !== token.user && !writes(token, r)) return notAllowed()
        if (version === undefined || outdated(version)) return outdated(version ?? -1)!
        if (state === 'RESOLVED' && (severity ?? comment.severity) !== 'BLOCKER') return error(400, 'Only a task can be resolved.', 'ArgumentValidationException')
        if (threadResolved !== undefined && !pr.comments.includes(comment)) return error(400, 'Only the first comment of a thread can be resolved.', 'ArgumentValidationException')
        Object.assign(comment, {
          ...(text === undefined ? {} : { text: String(text) }), ...(severity === undefined ? {} : { severity }),
          ...(state === undefined ? {} : { isDone: state === 'RESOLVED', resolver: state === 'RESOLVED' ? token.user : undefined }),
          ...(threadResolved === undefined ? {} : { resolved: threadResolved === true, threadResolver: threadResolved ? token.user : undefined }),
          version: comment.version + 1, updatedAt: now(),
        })
      }
      if (method === 'DELETE') {
        if (comment.author !== token.user && !writes(token, r)) return notAllowed()
        if (outdated(query.get('version'))) return outdated(query.get('version'))!
        if (comment.answers.length > 0) return error(409, 'The comment has replies.', 'comment.CommentDeletionException')
        pr.comments = pr.comments.filter((c) => c !== comment)
        for (const c of everyComment(pr.comments)) c.answers = c.answers.filter((a) => a !== comment)
        return { status: 204 }
      }
      return { status: 200, body: commentJson(comment) }
    }
    if (at.sub === 'review' && !at.third) {
      const mine = (c: FakeServerComment): boolean => (c.isPending === true && c.author === token.user) || c.answers.some(mine)
      const pending = everyComment(pr.comments).filter((c) => c.isPending && c.author === token.user)
      const shown = (c: FakeServerComment): object => ({ ...commentJson(c), comments: c.answers.filter((a) => !a.isPending || a.author === token.user).map(shown) })
      if (method === 'GET') return listOf(request, pr.comments.filter(mine).map(shown))
      if (method === 'DELETE') {
        for (const c of [{ answers: pr.comments }, ...everyComment(pr.comments)]) c.answers.splice(0, c.answers.length, ...c.answers.filter((a) => !pending.includes(a)))
        return { status: 204 }
      }
      if (method !== 'PUT') return error(405, 'Method not allowed', 'MethodNotAllowedException')
      if (pending.length === 0) return none('There is no review in progress.', 'pull.NoSuchPullRequestReviewException')
      const { commentText, lastReviewedCommit, participantStatus } = body()
      const refused = participantStatus === undefined ? null : decide(r, pr, token.user, participantStatus, lastReviewedCommit)
      if (refused) return refused
      for (const c of pending) c.isPending = false
      if (commentText) pr.comments.push(makeComment(token.user, String(commentText)))
      pr.messages++
      // with how many comments were published, in words that its description keeps to itself
      return { status: 200, body: {} }
    }
    // PRQ-5, PRQ-9 (https://developer.atlassian.com/server/bitbucket/rest/v1002/api-group-pull-requests/, read 2026-12-31): one's own status, never of one's own pull request
    if (at.sub === 'participants') {
      const all = [...pr.reviewers, ...(pr.others ?? [])]
      const roleOf = (user: FakeServerUser) => (user === pr.author ? 'AUTHOR' : pr.reviewers.some((x) => x.user === user) ? 'REVIEWER' : 'PARTICIPANT')
      if (method === 'GET' && !at.third) return listOf(request, [pr.author, ...all.map((x) => x.user)].map((user) => {
        const status = all.find((x) => x.user === user)?.status ?? 'UNAPPROVED'
        return { user: userJson(user), role: roleOf(user), status, approved: status === 'APPROVED' }
      }))
      if (method !== 'PUT' || !at.third) return error(405, 'Method not allowed', 'MethodNotAllowedException')
      if (at.third !== slugOf(token.user.name)) return error(400, 'The status of another user cannot be changed.', 'ArgumentValidationException')
      const { status, lastReviewedCommit } = body()
      const refused = decide(r, pr, token.user, status, lastReviewedCommit)
      if (refused) return refused
      pr.messages++
      return { status: 200, body: { user: userJson(token.user), role: roleOf(token.user), approved: status === 'APPROVED', status, lastReviewedCommit: headOf(r, pr) } }
    }
    if (at.sub === 'reopen' && !at.third && method === 'POST') {
      if (pr.state !== 'DECLINED' || Number(query.get('version')) !== pr.version) return error(409, 'This pull request is not declined, or somebody changed it.', 'pull.PullRequestOutOfDateException')
      Object.assign(pr, { state: 'OPEN', closedAt: null, version: pr.version + 1 })
      return { status: 200, body: pullRequestJson(r, pr) }
    }
    if (at.sub === 'decline' && !at.third && method === 'POST') {
      if (pr.state !== 'OPEN' || Number(query.get('version')) !== pr.version) return error(409, 'This pull request has already been closed, or somebody changed it.', 'pull.PullRequestOutOfDateException')
      Object.assign(pr, { head: headOf(r, pr), state: 'DECLINED', closedAt: now(), version: pr.version + 1 })
      return { status: 200, body: pullRequestJson(r, pr) }
    }
    if (at.sub === 'merge') {
      if (pr.state !== 'OPEN') return error(409, 'This pull request has already been closed.', 'pull.IllegalPullRequestStateException')
      const conflicted = conflictsIn(r, pr)
      if (method === 'GET') return { status: 200, body: { canMerge: !conflicted && r.vetoes.length === 0 && !pr.draft, conflicted, outcome: conflicted ? 'CONFLICTED' : 'CLEAN', vetoes: r.vetoes } }
      // "You can't use a token to merge a pull request": it would make a commit of nobody
      if (!writes(token, r) || token.kind !== 'person') return notAllowed()
      // one without a version is refused too, so that a client that forgets it is found out
      const { version = query.has('version') ? Number(query.get('version')) : null, strategyId } = request.body.length > 0 ? body() : {}
      if (version !== pr.version) return outOfDate()
      if (conflicted || r.vetoes.length > 0 || pr.draft) {
        const refused = { context: null, message: conflicted ? 'The pull request has conflicts and cannot be merged.' : 'The pull request cannot be merged: a merge check is in the way.', exceptionName: 'com.atlassian.bitbucket.pull.PullRequestMergeVetoedException', conflicted, vetoes: r.vetoes }
        return { status: 409, body: { errors: [refused] } }
      }
      if (strategyId && !r.mergeStrategies.includes(strategyId)) return error(400, `The merge strategy ${strategyId} is not enabled.`, 'ArgumentValidationException')
      merged(r, pr, String(strategyId ?? '').includes('squash'))
      return { status: 200, body: pullRequestJson(r, pr) }
    }
    return none('null for uri')
  }

  /** PRQ-3: `/rest/comment-likes/latest/projects/<key>/repos/<repository>/pull-requests/<n>/comments/<id>/reactions/<emoji>`. */
  function reaction(request: SourceRequest, token: Held | null, [, project, , slug, , number, , id, , emoji = '']: readonly string[]): SourceAnswer {
    if (!token) return error(401, 'Authentication failed.', 'auth.IncorrectPasswordAuthenticationException')
    const r = repositories.find((x) => sees(token, x) && x.project.toLowerCase() === project?.toLowerCase() && x.slug === slug)
    const comment = r && everyComment(pullsOf(r).find((p) => String(p.id) === number)?.comments ?? []).find((c) => String(c.id) === id)
    if (!comment) return none(`Comment ${id} does not exist.`, 'comment.NoSuchCommentException')
    if (request.method !== 'PUT') return error(405, 'Method not allowed', 'MethodNotAllowedException')
    if (!comment.reactions?.includes(emoji)) (comment.reactions ??= []).push(emoji)
    return { status: 200, body: { user: userJson(token.user), emoticon: { shortcut: emoji } } }
  }

  /** When a build was last written; one that a test put there: when it was first asked for. */
  const writtenAt = new WeakMap<FakeServerBuild, number>()
  const timeOf = (b: FakeServerBuild): number => writtenAt.get(b) ?? writtenAt.set(b, now()).get(b)!

  /** `/rest/build-status/latest/commits/<sha>`: the builds of a commit, whatever repository it is in. */
  function buildStatus(request: SourceRequest, token: Held | null, sha: string): SourceAnswer {
    if (!token) return error(401, 'Authentication failed.', 'auth.IncorrectPasswordAuthenticationException')
    const kept = repositories.filter((r) => sees(token, r)).flatMap((r) => buildsOf(r, sha))
    return listOf(request, kept.map((b) => ({ state: b.state, key: b.key, name: b.name, url: b.url, description: b.description, dateAdded: timeOf(b) })))
  }

  // ── Git ──────────────────────────────────────────────────────────────────

  async function gitOver(request: SourceRequest, token: Held | null): Promise<SourceAnswer> {
    const plain = (status: number, text: string, headers: Record<string, string> = {}): SourceAnswer => ({ status, headers: { 'content-type': 'text/plain', ...headers }, body: text })
    const [, key, slug, rest] = /^\/scm\/([^/]+)\/([^/]+?)(?:\.git)?\/(info\/refs|git-upload-pack|git-receive-pack)$/.exec(decodeURIComponent(request.url.pathname.slice(basePath.length))) ?? []
    if (!token) return plain(401, 'Authentication failed', { 'www-authenticate': 'Basic realm="Atlassian Bitbucket"' })
    const r = repositories.find((x) => x.project.toLowerCase() === key?.toLowerCase() && x.slug === slug?.toLowerCase())
    if (!r || !sees(token, r)) return plain(404, 'Repository not found')
    if (isPushRequest(request.url.pathname, request.url.searchParams)) {
      if (!writes(token, r)) return plain(403, 'You do not have permission to push to this repository')
      // as a hook does, whose words come beside the report
      const [, , ref] = /^[0-9a-f]{4}([0-9a-f]{40}) [0-9a-f]{40} ([^\0\n]+)/.exec(Buffer.from(request.body.subarray(0, 600)).toString('latin1')) ?? []
      const name = ref?.replace(/^refs\/heads\//, '')
      if (name !== undefined && [...r.guarded].some((g) => (g.endsWith('*') ? name.startsWith(g.slice(0, -1)) : name === g))) {
        const pkt = (bytes: Uint8Array) => Buffer.concat([Buffer.from((bytes.byteLength + 4).toString(16).padStart(4, '0')), bytes])
        const band = (n: number, text: string) => pkt(Buffer.concat([Buffer.from([n]), Buffer.from(text)]))
        const report = Buffer.concat([pkt(Buffer.from('unpack ok\n')), pkt(Buffer.from(`ng ${ref} pre-receive hook declined\n`)), Buffer.from('0000')]).toString('latin1')
        return { status: 200, headers: { 'content-type': 'application/x-git-receive-pack-result' }, body: new Uint8Array(Buffer.concat([band(2, `-----------------------------------------------------\nBranch ${ref} can only be modified through pull requests.\nCheck your branch permissions configuration with the project administrator.\n-----------------------------------------------------\n`), band(1, report), Buffer.from('0000')])) }
      }
    }
    if (r.git.head(r.mainBranch)) r.git.pointHeadAt(r.mainBranch)
    // the server keeps `refs/pull-requests/<id>/from` at each pull request's head
    for (const p of r.pullRequests) {
      const ref = `refs/pull-requests/${p.id}/from`
      if (r.git.commit(headOf(r, p))) r.git.setRef(ref, headOf(r, p), r.git.commitOf(ref))
    }
    const { dir } = r.git
    const answered = await gitHttpBackend(new Request(request.url.href, { method: request.method, headers: request.headers, ...(request.method === 'GET' ? {} : { body: request.body }) }), { gitRoot: dirname(dir), pathInfo: `/${basename(dir)}/${rest}`, remoteUser: token.user.name })
    return { status: answered.status, headers: Object.fromEntries(answered.headers), body: new Uint8Array(await answered.arrayBuffer()) }
  }

  function signIn(request: SourceRequest, what: string): SourceAnswer {
    if (what === 'authorize' && request.method === 'GET') {
      const end = oauth.authorize(request.url.searchParams)
      return 'location' in end ? { status: 302, headers: { location: end.location } } : { status: 400, headers: { 'content-type': 'text/html' }, body: end.error }
    }
    if (what !== 'token' || request.method !== 'POST') return none('null for uri')
    const form = new URLSearchParams(Buffer.from(request.body).toString())
    // it wants the address of the first request with every one
    if (!form.has('redirect_uri')) return { status: 400, body: { error: 'invalid_request', error_description: 'redirect_uri is missing' } }
    const given = oauth.token(form, { id: form.get('client_id') ?? '', secret: form.get('client_secret') ?? '' })
    if ('error' in given) {
      if (given.error === 'app' || given.error === 'secret') return { status: 401, body: { error: 'invalid_client', error_description: 'The client is not known, or its secret is wrong.' } }
      return { status: 400, body: { error: given.error === 'type' ? 'unsupported_grant_type' : 'invalid_grant', error_description: 'The code or the refresh token is not valid.' } }
    }
    return { status: 200, body: { access_token: given.access, token_type: 'bearer', expires_in: 7200, refresh_token: given.refresh, scope: given.grant.scopes.join(' '), created_at: Math.floor(now() / 1000) } }
  }

  // ── what a test makes ────────────────────────────────────────────────────

  /** "Event payload" (https://confluence.atlassian.com/bitbucketserver/event-payload-938025882.html). */
  function eventJson(r: FakeServerRepository, about: Parameters<FakeServerRepository['event']>[0]): Record<string, unknown> {
    const actor = userJson(userOf('paula', 'Paula Pusher'))
    const date = '2026-12-23T11:00:00+0000'
    if ('pullRequest' in about) return { eventKey: about.key, date, actor, pullRequest: pullRequestJson(r, pullsOf(r).find((p) => p.id === about.pullRequest)!) }
    const type = (name: string) => (name.startsWith('refs/tags/') ? 'TAG' : 'BRANCH')
    return {
      eventKey: 'repo:refs_changed', date, actor, repository: repositoryJson(r),
      commits: [{ id: ZERO, message: 'A secret plan in a commit message' }],
      changes: about.changes.map((c) => ({ ref: { id: c.name, displayId: c.name.replace(/^refs\/[a-z]+\//, ''), type: type(c.name) }, refId: c.name, fromHash: c.before ?? ZERO, toHash: c.after ?? ZERO, type: c.before === null ? 'ADD' : c.after === null ? 'DELETE' : 'UPDATE' })),
    }
  }

  function makeRepository(fullName: string, o: { mainBranch?: string; public?: boolean; archived?: boolean } = {}): FakeServerRepository {
    const [project, slug] = fullName.split('/') as [string, string]
    const known = repositories.find((r) => r.project === project && r.slug === slug)
    if (known) return known
    let git: FakeGitRepository | null = null
    const pullOf = (number: number) => {
      const found = pullsOf(repo).find((p) => p.id === number)
      if (!found) throw new Error(`fake Bitbucket server: no pull request ${number}`)
      return found
    }
    const repo: FakeServerRepository = {
      id: ++ids, slug, project,
      get fullName() {
        return `${repo.project}/${repo.slug}`
      },
      mainBranch: o.mainBranch ?? 'main', public: o.public ?? false, archived: o.archived ?? false, guarded: new Set(), branchingModel: null, vetoes: [], mergeStrategies: ['no-ff', 'squash', 'ff'],
      get git() {
        return (git ??= new FakeGitRepository(folder()))
      },
      write(branch, files, x = {}) {
        const from = repo.git.head(branch) ?? repo.git.head(x.from ?? repo.mainBranch)
        const sha = repo.git.write(branch, files, { message: x.message, at: x.at ?? new Date(now()), parent: from })
        if (!sha) throw new Error(`fake Bitbucket server: ${branch} moved`)
        return sha
      },
      get pullRequests() {
        return pullsOf(repo)
      },
      pullRequest: (seed) => makePullRequest(repo, seed),
      comment(number, text, user = ada(), { answers, ...more } = {}) {
        const comment = makeComment(user, text, more)
        ;(answers?.answers ?? pullOf(number).comments).push(comment)
        pullOf(number).updatedAt = now()
        return comment
      },
      merge: (number, m = {}) => merged(repo, pullOf(number), m.squash),
      decline(number) {
        const pr = pullOf(number)
        Object.assign(pr, { head: headOf(repo, pr), state: 'DECLINED', closedAt: now(), version: pr.version + 1 })
      },
      builds: (commit) => buildsOf(repo, commit),
      event: (about) => eventJson(repo, about),
    }
    repositories.push(repo)
    return repo
  }

  const server: FakeBitbucketServer = {
    baseUrl,
    version: '9.4.2',
    silent: new Set(),
    publicProjects,
    without,
    pageMax: 1000,
    answersFor: (name) => name === host,
    async handle(request) {
      const header = request.headers.authorization ?? null
      const basic = basicOf(header)
      const bearer = heldBy(/^Bearer (.+)$/i.exec(header ?? '')?.[1])
      const at = request.url.pathname.startsWith(`${basePath}/`) ? request.url.pathname.slice(basePath.length) : ''
      if (at.startsWith('/scm/')) {
        const held = heldBy(basic?.token)
        return gitOver(request, bearer ?? (held && basic?.user === (held.kind === 'person' ? held.user.name : 'x-token-auth') ? held : null))
      }
      if (at.startsWith('/rest/oauth2/latest/')) return signIn(request, at.slice('/rest/oauth2/latest/'.length))
      const [rest, api, version, ...parts] = at.split('/').filter(Boolean).map(decodeURIComponent)
      const known = rest === 'rest' && (version === 'latest' || version === '1.0')
      const found = !known ? { status: 404, headers: { 'content-type': 'text/html' }, body: '<html>Not here</html>' } : api === 'api' ? answer(request, bearer, parts) : api === 'branch-utils' ? branchUtils(request, bearer, parts) : api === 'comment-likes' ? reaction(request, bearer, parts) : api === 'build-status' && parts[0] === 'commits' ? buildStatus(request, bearer, parts[1] ?? '') : none('null for uri')
      return { ...found, headers: { ...(bearer ? { 'x-ausername': encodeURIComponent(bearer.user.name), 'x-auserid': String(bearer.user.id) } : {}), ...found.headers } }
    },
    failure: (status) => error(status, status === 429 ? 'Rate limited' : status === 401 ? 'Authentication failed. Please check your credentials and try again.' : status >= 500 ? 'Something went wrong' : 'Refused', status === 401 ? 'auth.IncorrectPasswordAuthenticationException' : 'ServerException'),
    user: (name, displayName) => userOf(name, displayName),
    oauth,
    signsIn: (user, projects) => void signedIn.set(user.name, { user, projects }),
    mayIn(user, fullName, permission) {
      const { id } = repositories.find((r) => r.fullName.toLowerCase() === fullName.toLowerCase())!
      if (!permissions.has(id)) permissions.set(id, new Map())
      permissions.get(id)!.set(user.name, permission)
    },
    repository: makeRepository,
    names: (project) => repositories.filter((r) => r.project === project).map(({ slug }) => slug),
    removeRepository(fullName) {
      const at = repositories.findIndex((r) => r.fullName === fullName)
      if (at >= 0) repositories.splice(at, 1)
    },
    fill(project, count) {
      for (let i = 1; i <= count; i++) makeRepository(`${project}/r-${String(i).padStart(4, '0')}`)
    },
    token(value, token) {
      const own = token.kind === 'repository' ? repositories.find((r) => r.fullName.toLowerCase() === token.target.toLowerCase()) : undefined
      const user = token.user ?? (token.kind === 'person' ? ada() : userOf(`access-token-user/${token.kind === 'project' ? 1 : 2}/${++ids}`, 'Nexgile token', 'SERVICE'))
      tokens.set(value, { ...token, user, revoked: false, ...(own ? { repositoryId: own.id } : {}) })
      return user
    },
    revoke(value) {
      const token = tokens.get(value)
      if (token) token.revoked = true
    },
  }
  return writtenInPlace('bitbucket-server', server)
}
