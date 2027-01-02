/**
 * A made-up Bitbucket Cloud (RPO-4, #973), for the tests and the local stack. It answers as `serveSources`
 * (`source-server.ts`) sends requests to it, for three hosts:
 *
 * - `api.bitbucket.org/2.0`: the repositories of a workspace (with `q=project.key="…"`, pages by an opaque address), one
 *   repository, commits by their id or its beginning, the last commit of a path, comparisons (`diffstat`, `diff`, `merge-base`), a commit
 *   from a form (`src`), branches, a repository made in a workspace or a project (BLD-8), pull requests with their comments, reviewers and merge checks, merging one at once or as a
 *   task, and build statuses;
 *   PRQ-8: the pipelines of a commit, their steps, the log of a step (307 to an address of `STORE_HOST` that is signed and refuses a
 *   token, or the log at once) and its report of tests; these need the scope `pipeline`
 *   (https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pipelines/, read 2026-12-31);
 * - `bitbucket.org/<workspace>/<repository>.git`: the repositories themselves over Git's smart HTTP;
 * - `STORE_HOST`: the logs of steps. Its real name is not documented (#2294).
 *
 * Each repository is a real Git repository from the first file that is written into it. Who asks: an access token of a
 * repository, a project or a workspace, or a person's API token, as `Bearer`, or in Git also as the password of
 * `x-token-auth`. An unknown or ended one gets 401, a missing scope 403 with `error.detail`; a token never sees what it is
 * not for (404), and one of a repository cannot list the workspace.
 *
 * People sign in at `bitbucket.org/site/oauth2` (PRQ-6, #2320, `fake-people-oauth.ts`) through an OAuth consumer, whose permissions are
 * what everybody allows with it: the consumer signs in with `Basic`, there is no PKCE, and an access lives 2 hours.
 * `user/emails` and `effective-branching-model` are there for them, and Git LFS, whose files have an access of their own.
 *
 * For the automatic review (PRQ-3, #2317): comments beside the lines, answers, conversations that are resolved and opened, and tasks.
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
import { writtenInPlace } from '../../../../infra/dev/exchanges.ts'
import { gitHttpBackend, isPushRequest } from '../../../../infra/dev/fake-github/git-http.ts'
import { movedTo, rowAt, rowsOf, type FakeSpot } from './comment-places.ts'
import { basicOf } from './fake-git-http.ts'
import { createFakeLfs, type FakeLfs } from './fake-lfs.ts'
import { createFakePeopleOAuth, type FakePeopleOAuth } from './fake-people-oauth.ts'
import { bitbucketNewsAnswer, RepositoryNews } from './fake-repository-news.ts'
import { FakeGitRepository, type FileContent } from './git-repository.ts'
import { logBytes, stateOfRun, timesOf, type MadeUpJob } from './pipelines.ts'
import { countOf, pageOf, type SourceAnswer, type SourceFake, type SourceRequest } from './source-server.ts'

export const API_HOST = 'api.bitbucket.org'
export const WEB_HOST = 'bitbucket.org'
export const STORE_HOST = 'pipelines-logs.example.test'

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
  /** Still being written: seen by its author alone. */
  pending?: boolean
  /** On a line of the new version of a file (`to`) or of the old one (`from`). */
  inline?: { path: string; to?: number; from?: number; startTo?: number; startFrom?: number }
  /** PRQ-3: where it stood when it was written, with the text of the line. */
  spot?: FakeSpot
  /** The comment that this one answers. */
  parent?: number
  resolved?: boolean
  /** Who resolved it, where it was done through the API. */
  resolvedBy?: FakeAccount
}

/** PRQ-3: a task, at a comment or at the pull request. */
export interface FakeBitbucketTask {
  id: number
  body: string
  comment: number | null
  by: FakeAccount
  isDone: boolean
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
  /** What people said of it with the buttons of the page. */
  verdicts: Map<FakeAccount, 'approved' | 'changes_requested'>
  /** When they said it; without one: when the pull request was opened. */
  verdictsAt?: Map<FakeAccount, number>
  mergeCommit: string | null
  closedAt: number | null
  createdAt: number
  /** PRQ-9: the pushes to its branch before it was opened, of which Bitbucket tells nothing. */
  pushesBefore: number
  comments: FakeBitbucketComment[]
  tasks: FakeBitbucketTask[]
}

export interface FakeBuildStatus {
  key: string
  state: string
  name: string
  url: string
  description: string
  refname: string | null
  updates: number
  /** When it was last written; without one: when it was first asked for. */
  at?: number
}

/** A merge check of a branch: a kind of `standard_merge_check`, and how it stands now. */
export interface FakeMergeCheck {
  kind: string
  passed: boolean
  /** False on a plan that only warns. */
  enforced?: boolean
}

/** A branch or tag that a push moved, by its full name; null for a side that is not there. */
export interface FakeRefChange {
  name: string
  before: string | null
  after: string | null
  forced?: boolean
}

export interface FakeBitbucketRepository {
  readonly id: string
  slug: string
  /** Its project's key. */
  project: string
  readonly fullName: string
  mainBranch: string | null
  /** AUT-3: what was deployed from it. */
  readonly news: RepositoryNews
  private: boolean
  /** An old Mercurial repository, which has no Git address. */
  scm: 'git' | 'hg'
  updatedAt: number
  /** Branches that take changes from pull requests only. */
  readonly guarded: Set<string>
  /** Its branching model (https://support.atlassian.com/bitbucket-cloud/docs/configure-a-projects-branching-model/); null: none. */
  branchingModel: { development: string; production: string | null; releasePrefix: string } | null
  /** How pull requests may be merged, the first by default. */
  mergeStrategies: string[]
  readonly mergeChecks: FakeMergeCheck[]
  /** A merge ends after this many looks at its task; 0: with the call. */
  mergeLooks: number
  /** Whether Bitbucket has looked for the pull requests of the commits. */
  indexed: 'yes' | 'running' | 'never'
  readonly git: FakeGitRepository
  /** One commit with these files on a branch, which is made when it is not there (from the main branch); the commit. */
  write(branch: string, files: Record<string, FileContent>, options?: { message?: string; at?: Date; from?: string }): string
  readonly pullRequests: readonly FakeBitbucketPullRequest[]
  pullRequest(seed: { source: string; destination?: string; title?: string; description?: string; draft?: boolean; fork?: string; author?: FakeAccount; reviewers?: FakeAccount[] }): FakeBitbucketPullRequest
  comment(pullRequest: number, body: string, user?: FakeAccount, more?: Pick<FakeBitbucketComment, 'inline' | 'parent' | 'pending' | 'resolved'>): FakeBitbucketComment
  /** Presses the button of a pull request; false when it conflicts. */
  merge(id: number, options?: { squash?: boolean; message?: string }): boolean
  decline(id: number): void
  /** The build statuses of a commit. */
  statuses(commit: string): readonly FakeBuildStatus[]
  /** PRQ-8: a pipeline of a branch's head with these steps, and its build status; its number. `keepsLogs`: a step's log comes from the API itself. */
  runPipeline(branch: string, steps: readonly MadeUpJob[], options?: { custom?: string; keepsLogs?: boolean }): number
  /** What a webhook is sent for a push, or for a pull request as it is now (`bitbucket-webhook.ts` signs it). */
  event(about: { changes: readonly FakeRefChange[] } | { pullRequest: number }): Record<string, unknown>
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
  /** Whether its members may make repositories (they may). */
  refuseCreation(refused: boolean): void
  repository(slug: string, options?: { project?: string; private?: boolean; mainBranch?: string | null; scm?: 'git' | 'hg'; updatedAt?: Date }): FakeBitbucketRepository
  names(): string[]
  removeRepository(slug: string): void
  /** `count` empty repositories `r-0001`, … */
  fill(count: number, project?: string): void
}

/** Somebody who signs in (PRQ-6). */
export interface FakeBitbucketPerson {
  account: FakeAccount
  emails: Array<{ email: string; is_primary: boolean; is_confirmed: boolean }>
  /** What they may in each workspace. */
  workspaces: Map<string, 'read' | 'write'>
  /** CTL-5: repositories (`<workspace>/<repository>`) of these workspaces for which they have no permission. */
  without: Set<string>
}

export interface FakeBitbucketCloud extends SourceFake {
  /** The OAuth consumers, and what people allowed with them; people are known by their nickname. */
  readonly oauth: FakePeopleOAuth
  readonly lfs: FakeLfs
  signsIn(person: { name: string; nickname: string; emails: FakeBitbucketPerson['emails']; workspaces: Record<string, 'read' | 'write'> }): FakeBitbucketPerson
  /** Who signed in, by nickname. */
  readonly signedIn: ReadonlyMap<string, FakeBitbucketPerson>
  workspace(slug: string): FakeBitbucketWorkspace
  person(name: string): FakeAccount
  /** DOR-9: what somebody may in one repository, `<workspace>/<repository>`. */
  mayIn(who: FakeAccount, fullName: string, permission: 'read' | 'write' | 'admin'): void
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
  /** Who allowed it, of an OAuth access: their rights hold beside its permissions. */
  person?: FakeBitbucketPerson
  /** Of a repository's token: the repository that had its name when it was made, whatever the name is now. */
  repositoryId?: string
}

const READ = 'repository'
// `repository:admin` brings no other along: whoever has it alone cannot read a repository
const IMPLIED: Record<string, string[]> = { 'repository:write': [READ], pullrequest: [READ], 'pullrequest:write': ['pullrequest', 'repository:write', READ] }
const error = (status: number, message: string, detail?: object): SourceAnswer => ({ status, body: { type: 'error', error: { message, ...(detail ? { detail } : {}) } } })
const noRepository = (name: string) => error(404, `Repository ${name} not found`)

/**
 * A query of a list (`q`) as a condition: `field = "text"`, `!=`, `AND`, `OR` and brackets; null for another one, which
 * Bitbucket refuses.
 */
export function conditionOf(query: string): ((valueOf: (field: string) => unknown) => boolean) | null {
  const tokens = query.match(/"(?:[^"\\]|\\.)*"|[()]|[!<>]?=|\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)|[\w.]+/g) ?? []
  let at = 0
  type Condition = (valueOf: (field: string) => unknown) => boolean
  const one = (): Condition | null => {
    if (tokens[at] === '(') {
      at++
      const inner = any()
      return inner && tokens[at++] === ')' ? inner : null
    }
    const [field, operator, value] = tokens.slice(at, at + 3)
    at += 3
    if (!field || !/^[\w.]+$/.test(field) || !operator || !['=', '!=', '<=', '>='].includes(operator) || !value) return null
    if (operator === '<=' || operator === '>=') return (valueOf) => (operator === '>=' ? Date.parse(String(valueOf(field))) >= Date.parse(value) : Date.parse(String(valueOf(field))) <= Date.parse(value))
    const text = value.startsWith('"') ? value.slice(1, -1).replace(/\\(.)/g, '$1') : value
    return (valueOf) => (String(valueOf(field)) === text) === (operator === '=')
  }
  const chain = (word: string, next: () => Condition | null, join: (a: boolean, b: () => boolean) => boolean) => (): Condition | null => {
    let left = next()
    while (left && tokens[at]?.toUpperCase() === word) {
      at++
      const [before, right] = [left, next()]
      left = right && ((valueOf) => join(before(valueOf), () => right(valueOf)))
    }
    return left
  }
  const all = chain('AND', one, (a, b) => a && b())
  const any: () => Condition | null = chain('OR', all, (a, b) => a || b())
  const condition = any()
  return at === tokens.length ? condition : null
}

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
  const workspaces = new Map<string, { slug: string; projects: Set<string>; repositories: Repository[]; closed: boolean }>()
  const tokens = new Map<string, Held>()
  const people = new Map<string, FakeBitbucketPerson>()
  const oauth = createFakePeopleOAuth({ now, lifetimeSeconds: 7200, renewingEnds: true, hasPkce: false, knows: (nickname) => people.has(nickname) })
  const lfs = createFakeLfs({ echoes: false, hrefOf: (repository, oid) => `https://media.bitbucket.test/${repository}/${oid}` })
  let ids = 1000
  let tells = true
  let near: number | null = null

  /** By the repository's id and the account's uuid. */
  const permissions = new Map<string, Map<string, { who: FakeAccount; permission: string }>>()
  const accounts = new Map<string, FakeAccount>()
  const account = (type: FakeAccount['type'], name: string): FakeAccount => {
    const made = { type, uuid: `{${guidOf(`${type}:${name}`)}}`, displayName: name, nickname: name.split(' ')[0]!.toLowerCase() }
    accounts.set(name, made)
    return made
  }
  const accountJson = (a: FakeAccount) => ({
    type: a.type, uuid: a.uuid, display_name: a.displayName,
    ...(a.type === 'user' ? { nickname: a.nickname, account_id: `557058:${a.uuid.slice(1, -1)}` } : { kind: 'repository_access_token', account_status: 'active' }),
    links: { self: { href: `https://${API_HOST}/2.0/users/${encodeURIComponent(a.uuid)}` } },
  })

  // ── who asks ─────────────────────────────────────────────────────────────

  const heldBy = (value: string | undefined): Held | null => {
    const grant = oauth.grantOf(value)
    const person = grant && people.get(grant.login)
    if (person) return { kind: 'person', target: [...person.workspaces.keys()].join(','), scopes: [...new Set(grant.scopes.flatMap((s) => [s, ...(IMPLIED[s] ?? [])]))], account: person.account, revoked: false, person }
    const token = value === undefined ? undefined : tokens.get(value)
    return token && !token.revoked && (token.expiresAt === undefined || token.expiresAt > now()) ? token : null
  }
  /** What a token may do: an access token's scopes bring others along, a person's stand for themselves. */
  const granted = (t: Held) => (t.kind === 'person' ? t.scopes : [...new Set(t.scopes.flatMap((s) => [s, ...(IMPLIED[s] ?? [])]))])
  const sees = (t: Held, r: Repository): boolean => {
    if (t.kind === 'person') return t.target.split(',').includes(r.workspace) && !t.person?.without.has(r.fullName)
    if (t.kind === 'workspace') return t.target === r.workspace
    if (t.repositoryId) return t.repositoryId === r.id
    return t.target.toLowerCase() === `${r.workspace}/${t.kind === 'project' ? r.project : r.slug}`.toLowerCase()
  }
  const mayWrite = (t: Held, r: Repository) => !t.person || t.person.workspaces.get(r.workspace) === 'write'
  const scopeNames = (t: Held) => (t.kind === 'person' && !t.person ? t.scopes.map((s) => (s.includes(':') ? `${s.split(':')[1]}:${s.split(':')[0]}:bitbucket` : `read:${s}:bitbucket`)) : t.scopes)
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
  const withStrategies = <T extends { branch: { name: string } }>(r: Repository, end: T, whole: boolean) => (whole ? { ...end, branch: { ...end.branch, merge_strategies: r.mergeStrategies, default_merge_strategy: r.mergeStrategies[0] } } : end)
  /** The account of a token as it stands among the verdicts. */
  const verdictOf = (p: FakeBitbucketPullRequest, who: FakeAccount) => [...p.verdicts.keys()].find((x) => x.uuid === who.uuid) ?? who
  const participantsOf = (p: FakeBitbucketPullRequest) => {
    const people = [...new Set([...p.reviewers, ...p.verdicts.keys(), ...p.comments.map((c) => c.user)])]
    return people.map((who) => ({ type: 'participant', user: accountJson(who), role: p.reviewers.includes(who) ? 'REVIEWER' : 'PARTICIPANT', approved: p.verdicts.get(who) === 'approved', state: p.verdicts.get(who) ?? null }))
  }
  /** "Event payloads" (https://support.atlassian.com/bitbucket-cloud/docs/event-payloads/, read 2026-12-23): the repository without its main branch. */
  const eventJson = (r: Repository, about: Parameters<FakeBitbucketRepository['event']>[0]) => {
    const { mainbranch: _none, ...repository } = repositoryJson(r)
    const actor = accountJson(account('user', 'Paula Pusher'))
    if ('pullRequest' in about) return { repository, actor, pullrequest: pullRequestJson(r, r.pullRequests.find((p) => p.id === about.pullRequest)!, true) }
    const commit = (hash: string) => ({ type: 'commit', hash, message: 'A secret plan in a commit message\n', date: '2026-12-23T09:59:00+00:00', author: { type: 'author', raw: 'Paula Pusher <paula.pusher@example.test>', user: actor }, parents: [], links: {} })
    const side = (name: string, hash: string | null) => (hash === null ? null : { type: name.startsWith('refs/tags/') ? 'tag' : 'branch', name: name.replace(/^refs\/[a-z]+\//, ''), target: commit(hash), links: {} })
    return {
      repository, actor,
      push: { changes: about.changes.map((c) => ({ old: side(c.name, c.before), new: side(c.name, c.after), created: c.before === null, closed: c.after === null, forced: c.forced ?? false, truncated: false, commits: c.after === null ? [] : [commit(c.after)], links: {} })) },
    }
  }
  const headOf = (r: Repository, p: FakeBitbucketPullRequest) => (p.state === 'OPEN' && p.fork === null ? (r.git.head(p.source) ?? p.head) : p.head)
  const pullRequestJson = (r: Repository, p: FakeBitbucketPullRequest, whole: boolean) => {
    const end = (branch: string, sha: string | null, repository: string) => ({ branch: { name: branch }, commit: sha === null ? null : { type: 'commit', hash: short(sha) }, repository: { type: 'repository', full_name: repository, uuid: `{${repository === r.fullName ? r.id : guidOf(`repository:${repository}`)}}` } })
    return {
      type: 'pullrequest', id: p.id, title: p.title, description: p.description, summary: { type: 'rendered', raw: p.description, markup: 'markdown' }, state: p.state, draft: p.draft, close_source_branch: false,
      author: accountJson(p.author), source: end(p.source, headOf(r, p), p.fork ?? r.fullName), destination: withStrategies(r, end(p.destination, r.git.head(p.destination), r.fullName), whole),
      merge_commit: p.mergeCommit === null ? null : { type: 'commit', hash: short(p.mergeCommit) },
      created_on: new Date(p.createdAt).toISOString(), updated_on: new Date(Math.max(p.closedAt ?? p.createdAt, ...p.comments.map((c) => c.updatedAt))).toISOString(), closed_on: p.closedAt === null ? null : new Date(p.closedAt).toISOString(),
      comment_count: p.comments.length, task_count: p.tasks.length, links: { html: { href: `https://${WEB_HOST}/${r.fullName}/pull-requests/${p.id}` } },
      // a list has them not
      ...(whole ? { reviewers: p.reviewers.map(accountJson), participants: participantsOf(p) } : {}),
    }
  }
  /** PRQ-5: a comment moves along with its line; `outdated`: the line is gone, and the numbers stay those of then. */
  const inlineNow = (r: Repository, p: FakeBitbucketPullRequest, { inline, spot }: FakeBitbucketComment): (NonNullable<FakeBitbucketComment['inline']> & { outdated?: boolean }) | undefined => {
    if (!inline || !spot || inline.to == null) return inline
    const now = movedTo(r.git, spot, headOf(r, p))
    return now.line === null ? { ...inline, outdated: true } : { ...inline, to: now.line, ...(inline.startTo ? { startTo: now.startLine ?? inline.startTo } : {}) }
  }
  const commentJson = (r: Repository, p: FakeBitbucketPullRequest, comment: FakeBitbucketComment) => inlineJson(r, p, { ...comment, inline: inlineNow(r, p, comment) })
  const inlineJson = (r: Repository, p: FakeBitbucketPullRequest, c: Omit<FakeBitbucketComment, 'inline'> & { inline: ReturnType<typeof inlineNow> }) => ({
    type: 'pullrequest_comment', id: c.id, created_on: new Date(c.createdAt).toISOString(), updated_on: new Date(c.updatedAt).toISOString(), deleted: c.deleted, pending: c.pending ?? false,
    ...(c.inline ? { inline: { path: c.inline.path, from: c.inline.from ?? null, to: c.inline.to ?? null, ...(c.inline.startTo ? { start_to: c.inline.startTo } : {}), ...(c.inline.startFrom ? { start_from: c.inline.startFrom } : {}), ...(c.inline.outdated ? { outdated: true } : {}) } } : {}), ...(c.parent ? { parent: { id: c.parent } } : {}), ...(c.resolved ? { resolution: { type: 'comment_resolution', ...(c.resolvedBy ? { user: accountJson(c.resolvedBy) } : {}) } } : {}),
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

  /** The two commits of `<with the changes>..<compared to>`, or as the changes of a pull request name them; or the refusal. */
  function comparisonOf(r: Repository, request: SourceRequest, spec: string): { from: string; to: string } | SourceAnswer {
    const [first, second] = spec.split(/\.\.|\r/)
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

  // ── Pipelines (PRQ-8) ────────────────────────────────────────────────────

  interface Pipeline {
    number: number
    uuid: string
    repository: Repository
    commit: string
    branch: string
    custom: string | null
    steps: MadeUpJob[]
    keepsLogs: boolean
  }
  const pipelines: Pipeline[] = []
  const ENDED = { failed: 'FAILED', passed: 'SUCCESSFUL', cancelled: 'STOPPED', skipped: 'NOT_RUN' } as const
  const stepId = (p: Pipeline, i: number) => `{${guidOf(`${p.uuid}:${i}`)}}`

  /** `parts`: after `pipelines`. */
  function pipelinesOf(request: SourceRequest, r: Repository, parts: string[]): SourceAnswer {
    const query = request.url.searchParams
    const [uuid, , stepUuid, what, kind, caseUuid, last] = parts
    const mine = pipelines.filter((p) => p.repository === r)
    if (!uuid) {
      const commit = query.get('target.commit.hash')
      return listOf(request, mine.filter((p) => commit === null || p.commit === commit).reverse().map((p) => {
        const state = stateOfRun(p.steps)
        return {
          type: 'pipeline', uuid: p.uuid, build_number: p.number, target: { type: 'pipeline_ref_target', ref_type: 'branch', ref_name: p.branch, selector: p.custom ? { type: 'custom', pattern: p.custom } : { type: 'branches', pattern: '**' }, commit: { type: 'commit', hash: p.commit } },
          state: state in ENDED ? { name: 'COMPLETED', type: 'pipeline_state_completed', result: { name: ENDED[state as keyof typeof ENDED] } } : { name: 'IN_PROGRESS', type: 'pipeline_state_in_progress', stage: { name: state === 'manual' ? 'PAUSED' : 'RUNNING' } },
        }
      }))
    }
    const p = mine.find((x) => x.uuid === uuid)
    if (!p || parts[1] !== 'steps') return error(404, 'Not found')
    const began = (j: MadeUpJob) => ['failed', 'passed', 'running', 'cancelled'].includes(j.state ?? 'passed')
    if (!stepUuid) {
      return listOf(request, p.steps.map((j, i) => {
        const state = j.state ?? 'passed'
        return {
          type: 'pipeline_step', uuid: stepId(p, i), name: j.name, ...(began(j) ? { started_on: timesOf(j.minutes).from ?? '2026-12-31T08:00:00Z' } : {}), ...(j.minutes !== undefined && state in ENDED ? { completed_on: timesOf(j.minutes).to } : {}), ...(state === 'manual' ? { trigger: { type: 'pipeline_step_trigger_manual' } } : { trigger: { type: 'pipeline_step_trigger_automatic' } }),
          state: state in ENDED
            ? { name: 'COMPLETED', type: 'pipeline_step_state_completed', result: { name: ENDED[state as keyof typeof ENDED], type: 'pipeline_step_state_completed_result', ...(j.reason ? { error: { type: 'pipeline_step_error', key: 'plan-service', message: j.reason } } : {}) } }
            : { name: state === 'running' ? 'IN_PROGRESS' : 'PENDING', type: `pipeline_step_state_${state === 'running' ? 'in_progress' : 'pending'}` },
        }
      }), 100, 10)
    }
    const at = p.steps.findIndex((_, i) => stepId(p, i) === stepUuid)
    const step = p.steps[at]
    if (!step) return error(404, 'Not found')
    if (what === 'log') {
      if (!began(step) || step.log === null) return error(404, 'Log not found')
      if (p.keepsLogs) return { status: 200, headers: { 'content-type': 'application/octet-stream' }, body: logBytes(step.log ?? '') }
      return { status: 307, headers: { location: `https://${STORE_HOST}/${p.uuid.slice(1, -1)}/${at}?X-Amz-Signature=${signatureOf(p, at)}` } }
    }
    if (what !== 'test_reports' || kind !== 'test_cases' || !step.tests) return error(404, 'Report not found')
    const caseId = (i: number) => `{${guidOf(`${stepUuid}:case:${i}`)}}`
    if (!caseUuid) return listOf(request, [{ type: 'pipeline_test_case', uuid: caseId(-1), name: 'one that passes', fully_qualified_name: 'one that passes', status: 'SUCCESSFUL' }, ...step.tests.map((t, i) => ({ type: 'pipeline_test_case', uuid: caseId(i), name: t.name, fully_qualified_name: t.name, status: 'FAILED' }))])
    const test = step.tests.find((_, i) => caseId(i) === caseUuid)
    return test && last === 'test_case_reasons' ? listOf(request, test.message ? [{ type: 'pipeline_test_case_reason', message: test.message, stack_trace: null }] : []) : error(404, 'Not found')
  }
  const signatureOf = (p: Pipeline, step: number) => createHash('sha256').update(`${p.uuid}:${step}:signed`).digest('hex')

  /** The other maker's store: whoever has the signed address, and nobody with a token of Bitbucket's. */
  function store(request: SourceRequest): SourceAnswer {
    const [id, step] = request.url.pathname.split('/').filter(Boolean)
    const p = pipelines.find((x) => x.uuid === `{${id}}`)
    if (request.headers.authorization) return { status: 400, headers: { 'content-type': 'application/xml' }, body: '<Error><Code>InvalidArgument</Code><Message>Only one auth mechanism allowed</Message></Error>' }
    if (!p || request.url.searchParams.get('X-Amz-Signature') !== signatureOf(p, Number(step))) return { status: 403, headers: { 'content-type': 'application/xml' }, body: '<Error><Code>AccessDenied</Code></Error>' }
    const { log } = p.steps[Number(step)]!
    return log === null ? { status: 404, body: '<Error><Code>NoSuchKey</Code></Error>' } : { status: 200, headers: { 'content-type': 'text/plain' }, body: logBytes(log ?? '') }
  }

  function answer(request: SourceRequest, token: Held, parts: string[]): SourceAnswer {
    const { method, url } = request
    const query = url.searchParams
    if (parts[0] === 'user' && parts.length === 1) return lacks(token, 'account') ?? { status: 200, body: accountJson(token.account) }
    if (parts[0] === 'user' && parts[1] === 'emails' && parts.length === 2) return lacks(token, 'email') ?? listOf(request, (token.person?.emails ?? []).map((e) => ({ type: 'email', ...e })))
    // CTL-5: "an object for each repository the caller has explicit access to and their effective permission — the highest level of permission the caller has"
    if (parts[0] === 'user' && parts[1] === 'workspaces' && parts[3] === 'permissions' && parts[4] === 'repositories' && parts.length === 5 && method === 'GET') {
      const refused = lacks(token, 'account') ?? lacks(token, READ)
      if (refused) return refused
      const workspace = workspaces.get(parts[2]!.toLowerCase())
      if (!workspace || !token.person?.workspaces.has(workspace.slug)) return error(404, `No workspace with identifier '${parts[2]}'.`)
      return listOf(request, workspace.repositories.filter((r) => sees(token, r)).map((r) => ({
        type: 'repository_permission', permission: mayWrite(token, r) ? 'write' : 'read', user: accountJson(token.account), repository: { type: 'repository', full_name: r.fullName, uuid: `{${r.id}}`, name: r.slug },
      })))
    }
    // DOR-9: "Only users with admin permission for the repository may access this resource"
    if (parts[0] === 'workspaces' && parts[2] === 'permissions' && parts[3] === 'repositories' && parts.length === 5 && method === 'GET') {
      const r = workspaces.get(parts[1]!.toLowerCase())?.repositories.find((x) => x.slug === parts[4]!.toLowerCase())
      if (!r || !sees(token, r)) return noRepository(`${parts[1]}/${parts[4]}`)
      if (!granted(token).includes('repository:admin')) return error(403, 'Your credentials lack one or more required privileges.')
      const q = query.get('q')
      const fits = q === null ? () => true : conditionOf(q)
      if (!fits) return error(400, 'Unable to parse query')
      const all = [...(permissions.get(r.id) ?? new Map<string, { who: FakeAccount; permission: string }>()).values()]
      return listOf(request, all.filter(({ who, permission }) => fits((field) => (field === 'user.uuid' ? who.uuid : field === 'permission' ? permission : undefined))).map(({ who, permission }) => ({
        type: 'repository_permission', permission, user: accountJson(who), repository: { type: 'repository', full_name: r.fullName },
      })))
    }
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
    if (method === 'POST' && parts.length === 3) return makeRepository(token, parts[1], parts[2], JSON.parse(Buffer.from(request.body).toString()))
    const r = workspace?.repositories.find((x) => x.slug === parts[2]!.toLowerCase() || `{${x.id}}` === parts[2])
    if (!r || !sees(token, r)) return noRepository(`${parts[1]}/${parts[2]}`)
    const [area, id, sub, third, fourth] = parts.slice(3)
    const needs = area === 'pipelines' || area === 'deployments' || area === 'environments' ? 'pipeline' : area === 'pullrequests' ? (method === 'GET' || sub === 'comments' || sub === 'tasks' ? 'pullrequest' : 'pullrequest:write') : area === 'commit' && sub === 'pullrequests' ? 'pullrequest' : method === 'GET' || sub === 'statuses' ? READ : 'repository:write'
    const refused = lacks(token, needs)
    if (refused) return refused
    const body = () => JSON.parse(Buffer.from(request.body).toString()) as Record<string, any>
    if (!area) return { status: 200, body: repositoryJson(r) }
    if (area === 'effective-branching-model' && method === 'GET') {
      const m = r.branchingModel
      if (!m) return error(404, 'No branching model')
      const branch = (name: string) => ({ name, use_mainbranch: name === r.mainBranch, branch: { type: 'branch', name } })
      return { status: 200, body: { type: 'effective_repository_branching_model', branch_types: [{ kind: 'release', prefix: m.releasePrefix }, { kind: 'feature', prefix: 'feature/' }], development: branch(m.development), ...(m.production ? { production: branch(m.production) } : {}) } }
    }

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
        if (method === 'GET' && !third) return listOf(request, kept.map(({ at: _at, ...s }, i) => ({ type: 'build', ...s, commit: { type: 'commit', hash: sha }, created_on: new Date((kept[i]!.at ??= now())).toISOString(), updated_on: new Date(kept[i]!.at!).toISOString() })))
        if (method === 'POST' && third === 'build') {
          const { key, state, name = '', url: address, description = '', refname = null } = body()
          if (typeof key !== 'string' || typeof address !== 'string' || !['FAILED', 'INPROGRESS', 'STOPPED', 'SUCCESSFUL'].includes(state)) return error(400, 'Bad request', { key: ['required'], url: ['required'] })
          const known = kept.find((s) => s.key === key)
          const next = { key, state, name, url: address, description, refname, updates: (known?.updates ?? 0) + 1, at: now() }
          if (known) Object.assign(known, next)
          else kept.push(next)
          const { at: _at, ...shown } = next
          return { status: 201, body: { type: 'build', ...shown } }
        }
      }
    }
    if (area === 'pipelines' && method === 'GET') return pipelinesOf(request, r, parts.slice(4))
    if (area === 'commits' && method === 'GET') {
      const from = query.get('include') ?? id ?? r.mainBranch ?? ''
      const sha = r.git.commitOf(`refs/heads/${from}`) ?? commitOf(r, from)
      if (!sha) return noCommit(from)
      const path = query.get('path')
      const last = path === null ? r.git.commit(sha) : r.git.lastCommitOf(sha, path)
      return listOf(request, last ? [commitJson(r, last.sha)] : [])
    }
    if ((area === 'diffstat' || area === 'diff') && id && method === 'GET') {
      const c = comparisonOf(r, request, sub?.startsWith(`${r.slug}:`) ? sub.slice(r.slug.length + 1) : id)
      if ('status' in c) return c
      return area === 'diff' ? diff(request, r, c) : diffstat(request, r, c)
    }
    if (area === 'merge-base' && id && method === 'GET') {
      const [a, b] = id.split('..').map((sha) => commitOf(r, sha))
      const common = a && b ? r.git.mergeBase(a, b) : null
      return common ? { status: 200, body: commitJson(r, common) } : error(404, `The source or destination could not be found for spec: ${id}.`)
    }
    if (area === 'src' && method === 'POST' && !id) return upload(request, r, token)
    if (area === 'refs' && id === 'branches' && method === 'GET' && !sub) return listOf(request, Object.entries(r.git.branches()).map(([name, sha]) => ({ type: 'branch', name, target: commitJson(r, sha) })))
    if (area === 'refs' && id === 'branches' && method === 'GET') {
      const name = [sub, ...parts.slice(6)].join('/')
      const sha = r.git.head(name)
      return sha ? { status: 200, body: { type: 'branch', name, target: commitJson(r, sha) } } : error(404, `Branch "${name}" does not exist`)
    }
    if (area === 'refs' && id === 'branches' && method === 'DELETE') {
      const name = parts.slice(5).join('/')
      const head = r.git.head(name)
      if (!head) return error(404, `Branch "${name}" not found.`)
      if (name === r.mainBranch || r.guarded.has(name)) return error(400, `Branch "${name}" cannot be deleted.`)
      r.git.setRef(`refs/heads/${name}`, null, head)
      return { status: 204, body: '' }
    }
    if (area === 'refs' && id === 'branches' && method === 'POST') {
      const { name, target } = body()
      const sha = commitOf(r, String(target?.hash ?? ''))
      if (!sha) return error(400, `Changeset ${target?.hash} not found`)
      if (r.git.head(name)) return error(400, `Branch "${name}" already exists.`)
      if (!r.git.setRef(`refs/heads/${name}`, sha, null)) return error(400, 'Invalid branch name')
      return { status: 201, body: { type: 'branch', name, target: commitJson(r, sha) } }
    }
    // AUT-3: https://developer.atlassian.com/cloud/bitbucket/rest/api-group-deployments/
    const news = method === 'GET' && !id ? bitbucketNewsAnswer(newsOf(r), `https://${WEB_HOST}/${r.fullName}`, area, (p) => accountJson({ type: 'user', uuid: String(p.id), displayName: p.name, nickname: p.login })) : undefined
    if (news) return listOf(request, news)
    if (area === 'pullrequests' && id === 'activity' && method === 'GET') return listOf(request, activityOf(r), 50)
    if (area === 'pullrequests') return pullRequests(request, r, token, { id, sub, third, fourth }, body)
    return error(404, 'Resource not found')
  }

  const newsById = new Map<string, RepositoryNews>()
  const newsOf = (r: Repository): RepositoryNews => newsById.get(r.id) ?? newsById.set(r.id, new RepositoryNews(now, 1_000 * (newsById.size + 1))).get(r.id)!
  /**
   * AUT-3: `/pullrequests/activity`, what people did to all pull requests, the newest first. https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pullrequests/, read
   * 2026-12-31: each has its `pull_request` and one of `comment`, `approval`, `changes_requested` and `update`.
   */
  function activityOf(r: Repository): object[] {
    return pulls(r).flatMap((p) => {
      const about = { pull_request: { type: 'pullrequest', id: p.id, title: p.title, links: { html: { href: `https://${WEB_HOST}/${r.fullName}/pull-requests/${p.id}` } } } }
      return [
        { at: p.createdAt, is: { ...about, update: { state: p.state, title: p.title, date: new Date(p.createdAt).toISOString(), author: accountJson(p.author) } } },
        ...p.comments.filter((c) => !c.pending).map((c) => ({ at: c.createdAt, is: { ...about, comment: { ...commentJson(r, p, c), pullrequest: about.pull_request } } })),
        ...[...p.verdicts].map(([who, what]) => {
          const at = p.verdictsAt?.get(who) ?? p.createdAt
          return { at, is: { ...about, [what === 'approved' ? 'approval' : 'changes_requested']: { date: new Date(at).toISOString(), user: accountJson(who), pullrequest: about.pull_request } } }
        }),
      ]
    }).sort((a, b) => b.at - a.at).map((x) => x.is)
  }

  function upload(request: SourceRequest, r: Repository, token: Held): SourceAnswer {
    const field: Record<string, string> = {}
    const files: Record<string, FileContent | null> = {}
    const named: string[] = []
    for (const part of formParts(request.headers['content-type'] ?? '', request.body)) {
      if (part.name === 'files') named.push(part.content.toString().replace(/^\/+/, ''))
      else if (part.fileName === null) field[part.name] = part.content.toString()
      else files[part.name.replace(/^\/+/, '')] = part.attributes === 'executable' ? { executable: part.content.toString() } : part.content
    }
    const branch = field.branch ?? r.mainBranch ?? 'main'
    if (r.guarded.has(branch)) return error(403, `You are not allowed to push to ${branch}: it takes changes from pull requests only.`)
    const head = r.git.head(branch)
    const parent = field.parents ?? head ?? (r.mainBranch ? r.git.head(r.mainBranch) : null)
    if (head && parent !== head) return error(409, 'The parent is not the head of the branch.')
    // a file that `files` names and that has no field of its own is deleted
    for (const path of named) {
      if (path in files) continue
      if (!parent || !r.git.entry(parent, path)) return error(400, `File not found: ${path}`)
      files[path] = null
    }
    const sha = r.git.write(branch, files, { message: field.message, parent, at: new Date(now()), author: { name: token.account.displayName, email: `${token.account.uuid.slice(1, -1)}@bots.bitbucket.org` }, by: token.account.displayName })
    if (!sha) return error(409, 'The parent is not the head of the branch.')
    r.updatedAt = now()
    r.mainBranch ??= branch
    return { status: 201, headers: { location: `${apiOf(r)}/commit/${sha}` }, body: '' }
  }

  function makeRepository(token: Held, workspaceName: string, name: string, wanted: { is_private?: boolean; project?: { key: string } }): SourceAnswer {
    const refused = lacks(token, 'repository:admin')
    if (refused) return refused
    const workspace = workspaces.get(workspaceName.toLowerCase())
    const [own, project] = token.target.toLowerCase().split('/')
    if (!workspace || (token.kind === 'person' ? !token.target.split(',').includes(workspace.slug) : own !== workspace.slug)) return error(404, `No workspace with identifier '${workspaceName}'.`)
    const key = wanted.project?.key ?? [...workspace.projects][0] ?? 'MAIN'
    if (token.kind === 'repository' || (token.kind === 'project' && project !== key.toLowerCase()) || workspace.closed) return error(403, 'You do not have permission to create repositories in this workspace.')
    if (wanted.project && !workspace.projects.has(key)) return error(400, 'Bad request', { project: [`Project with key ${key} does not exist.`] })
    if (workspace.repositories.some((r) => r.slug === name.toLowerCase())) return error(400, 'Repository with this Slug and Owner already exists.')
    workspaceHandle(workspace.slug).repository(name.toLowerCase(), { mainBranch: null, private: wanted.is_private ?? true, project: key })
    return { status: 200, body: repositoryJson(workspace.repositories.at(-1)!) }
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
      head: r.git.head(seed.source)!, author: seed.author ?? account('user', 'Ada Example'), reviewers: seed.reviewers ?? [], mergeCommit: null, closedAt: null, createdAt: now(), pushesBefore: r.git.moves(seed.source).length, comments: [], tasks: [], verdicts: new Map(),
    }
    pulls(r).push(pr)
    return pr
  }

  function pullRequests(request: SourceRequest, r: Repository, token: Held, at: { id?: string; sub?: string; third?: string; fourth?: string }, body: () => Record<string, any>): SourceAnswer {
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
      const q = url.searchParams.get('q')
      const condition = q === null ? null : conditionOf(q)
      if (q !== null && !condition) return error(400, 'Invalid query')
      const valueOf = (p: FakeBitbucketPullRequest) => (field: string) => ({ state: p.state, 'source.branch.name': p.source, 'destination.branch.name': p.destination, updated_on: pullRequestJson(r, p, false).updated_on })[field]
      // without a condition only the open ones
      const all = pulls(r).filter((p) => (condition ? condition(valueOf(p)) : p.state === 'OPEN'))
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
        // PRQ-10: it goes into another branch
        if (given.destination?.branch?.name) {
          if (!r.git.head(given.destination.branch.name)) return error(400, 'destination: There is no such branch.')
          pr.destination = given.destination.branch.name
        }
        // what is not sent is taken away
        pr.reviewers = pr.reviewers.filter((x) => (given.reviewers ?? []).some((y: { uuid: string }) => y.uuid === x.uuid))
      }
      return { status: 200, body: pullRequestJson(r, pr, true) }
    }
    if (at.sub === 'commits' && method === 'GET') {
      const count = r.git.count(baseOf(r, pr), headOf(r, pr))
      return listOf(request, count === 0 ? [] : r.git.history(headOf(r, pr), count).map((c) => commitJson(r, c.sha)))
    }
    // PRQ-9: a change of its head is an `update` by whoever pushed, with the commit in short, and so is the opening
    if (at.sub === 'activity' && method === 'GET') {
      const pushes = r.git.moves(pr.source)
      const update = (sha: string, who: FakeAccount | null, date: number) => ({
        pull_request: { type: 'pullrequest', id: pr.id, title: pr.title },
        update: { state: pr.state, draft: pr.draft, title: pr.title, description: pr.description, reviewers: [], changes: {}, reason: '', author: who && accountJson(who), date: new Date(date).toISOString(), destination: { branch: { name: pr.destination }, commit: { hash: short(baseOf(r, pr)), type: 'commit' } }, source: { branch: { name: pr.source }, commit: { hash: short(sha), type: 'commit' } } },
      })
      const since = pushes.slice(0, pushes.length - pr.pushesBefore)
      const opened = since.at(-1)?.before ?? headOf(r, pr)
      return listOf(request, [
        ...since.map((m, i) => update(m.after, (m.by === null ? undefined : accounts.get(m.by)) ?? null, pr.createdAt + (since.length - i) * 1_000)),
        ...pr.comments.filter((c) => !c.pending).map((c) => ({ pull_request: { type: 'pullrequest', id: pr.id, title: pr.title }, comment: commentJson(r, pr, c) })), update(opened, pr.author, pr.createdAt),
      ], 50)
    }
    if (at.sub === 'diffstat' || at.sub === 'diff') {
      return { status: 302, headers: { location: `${apiOf(r)}/${at.sub}/${r.fullName}:${short(headOf(r, pr))}%0D${short(baseOf(r, pr))}?from_pullrequest_id=${pr.id}&topic=true` }, body: '' }
    }
    if (at.sub === 'comments') {
      if (!at.third) {
        if (method === 'POST') {
          const given = body()
          const raw = String(given.content?.raw ?? '')
          if (!raw.trim() || raw.length > 32_768) return error(400, 'content.raw: this field must have a text of 1 to 32768 characters.')
          const above = given.parent ? pr.comments.find((c) => c.id === given.parent.id && !c.deleted) : undefined
          if (given.parent && !above) return error(404, 'The comment to answer was not found.')
          const place = given.inline ? placeOf(r, pr, given.inline) : {}
          return 'status' in place ? place : { status: 201, body: commentJson(r, pr, addComment(pr, raw, token.account, { ...place, ...(above ? { parent: above.id } : {}) })) }
        }
        // a list shortens what is inside of a comment: whether its line is gone stands in a single comment, or where it is asked for (`fields=+…`)
        const saysOutdated = url.searchParams.get('fields')?.split(',').includes('+values.inline.outdated')
        const comments = pr.comments.filter((c) => !c.pending || c.user.uuid === token.account.uuid).map((c) => commentJson(r, pr, c))
          .map((c) => (c.inline && !saysOutdated ? { ...c, inline: { ...c.inline, outdated: undefined } } : c))
        return listOf(request, url.searchParams.get('sort') === '-created_on' ? comments.reverse() : comments)
      }
      const comment = pr.comments.find((c) => String(c.id) === at.third)
      if (!comment || (comment.deleted && method !== 'GET')) return error(404, 'Resource not found')
      if (at.fourth === 'resolve') {
        if (comment.parent) return error(403, 'Only the first comment of a conversation can be resolved.')
        if (method === 'POST') {
          if (comment.resolved) return error(409, 'The comment thread is already resolved.')
          Object.assign(comment, { resolved: true, resolvedBy: token.account })
          return { status: 200, body: { type: 'comment_resolution', user: accountJson(token.account), created_on: new Date(now()).toISOString() } }
        }
        if (method !== 'DELETE') return error(405, 'Method not allowed')
        if (!comment.resolved) return error(404, 'The comment thread is not resolved.')
        Object.assign(comment, { resolved: false, resolvedBy: undefined })
        return { status: 204 }
      }
      if (method === 'PUT' || method === 'DELETE') {
        if (comment.user.uuid !== token.account.uuid) return error(403, 'You can only edit your own comments.')
        if (method === 'PUT') comment.body = String(body().content?.raw ?? '')
        else comment.deleted = true
        comment.updatedAt = now()
        if (method === 'DELETE') return { status: 204 }
      }
      return { status: 200, body: commentJson(r, pr, comment) }
    }
    // https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pullrequests/, read 2026-12-31
    if (at.sub === 'tasks') {
      const taskJson = (t: FakeBitbucketTask) => ({ id: t.id, state: t.isDone ? 'RESOLVED' : 'UNRESOLVED', content: { raw: t.body, markup: 'markdown' }, creator: accountJson(t.by), pending: false, ...(t.comment === null ? {} : { comment: { id: t.comment } }) })
      if (!at.third) {
        if (method === 'GET') return listOf(request, pr.tasks.map(taskJson))
        if (method !== 'POST') return error(405, 'Method not allowed')
        const { content, comment = null } = body()
        if (!String(content?.raw ?? '').trim()) return error(400, 'content: this field is required.')
        if (comment && !pr.comments.some((c) => c.id === comment.id && !c.deleted)) return error(400, 'The comment was not found.')
        const task: FakeBitbucketTask = { id: ++ids, body: content.raw, comment: comment?.id ?? null, by: token.account, isDone: false }
        pr.tasks.push(task)
        return { status: 201, body: taskJson(task) }
      }
      const task = pr.tasks.find((t) => String(t.id) === at.third)
      if (!task) return error(404, 'Resource not found')
      if (method === 'PUT') {
        const { state, content } = body()
        if (state !== undefined && !['RESOLVED', 'UNRESOLVED'].includes(state)) return error(400, 'state: not a state of a task.')
        Object.assign(task, { ...(state ? { isDone: state === 'RESOLVED' } : {}), ...(content?.raw ? { body: content.raw } : {}) })
      } else if (method === 'DELETE') pr.tasks = pr.tasks.filter((t) => t !== task)
      return method === 'DELETE' ? { status: 204 } : { status: 200, body: taskJson(task) }
    }
    if (at.sub === 'mergeability' && at.third === 'checks' && method === 'GET') return { status: 200, body: { values: mergeabilityOf(r, pr) } }
    // PRQ-5, PRQ-9: what somebody says of it as a whole (…/approve, …/request-changes: POST says so, DELETE takes it back;
    // https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pullrequests/, read 2026-12-31). That a second one is a 409 is not documented
    if ((at.sub === 'approve' || at.sub === 'request-changes') && !at.third) {
      const [verdict, name] = at.sub === 'approve' ? (['approved', 'approved'] as const) : (['changes_requested', 'requested changes on'] as const)
      const who = verdictOf(pr, token.account)
      const has = pr.verdicts.get(who) === verdict
      if (method !== 'POST' && method !== 'DELETE') return error(405, 'Method not allowed')
      if (pr.state !== 'OPEN') return error(400, 'This pull request is already closed.')
      if (method === 'DELETE') {
        if (!has) return error(404, `You have not ${name} this pull request.`)
        pr.verdicts.delete(who)
        return { status: 204 }
      }
      if (has) return error(409, `You already ${name} this pull request.`)
      pr.verdicts.set(who, verdict)
      ;(pr.verdictsAt ??= new Map()).set(who, now())
      return { status: 200, body: participantsOf(pr).find((x) => x.user.uuid === token.account.uuid) }
    }
    if (at.sub === 'merge') return merge(request, r, pr, at, body)
    if (at.sub === 'decline' && !at.third && method === 'POST') {
      if (pr.state !== 'OPEN') return error(400, 'This pull request is already closed.')
      Object.assign(pr, { head: headOf(r, pr), state: 'DECLINED', closedAt: now() })
      return { status: 200, body: pullRequestJson(r, pr, true) }
    }
    return error(404, 'Resource not found')
  }

  /**
   * PRQ-3: the place of a comment in the difference as it is now: Bitbucket takes no commit with it. Bitbucket refuses a file that the pull
   * request does not change; a line outside of the difference it takes, and shows the comment at no line.
   */
  const placeOf = (r: Repository, pr: FakeBitbucketPullRequest, given: Record<string, any>): SourceAnswer | Pick<FakeBitbucketComment, 'inline' | 'spot'> => {
    const [head, base] = [headOf(r, pr), r.git.mergeBase(baseOf(r, pr), headOf(r, pr)) ?? baseOf(r, pr)]
    const file = r.git.changes(base, head).find((f) => f.path === given.path)
    if (!file) return error(400, 'inline.path: the file is not in the pull request.')
    const [to, from, startTo, startFrom] = [given.to, given.from, given.start_to, given.start_from].map((n) => (Number.isInteger(n) ? Number(n) : undefined))
    if (startTo !== undefined && (to === undefined || startTo > to)) return error(400, 'inline.start_to: must not be after inline.to.')
    if (startFrom !== undefined && (from === undefined || startFrom > from)) return error(400, 'inline.start_from: must not be after inline.from.')
    const side = to === undefined && from !== undefined ? 'old' : 'new'
    const rows = rowsOf(r.git.diff(base, head, [file.path, ...(file.previous ? [file.previous] : [])]))
    const line = (side === 'new' ? to : from) ?? null
    return {
      inline: { path: file.path, ...(to === undefined ? {} : { to }), ...(from === undefined ? {} : { from }), ...(startTo ? { startTo } : {}), ...(startFrom ? { startFrom } : {}) },
      spot: { path: file.path, side, line, startLine: (side === 'new' ? startTo : startFrom) ?? null, text: line === null ? null : (rowAt(rows, side, line)?.text ?? null), commit: head },
    }
  }

  const conflictsIn = (r: Repository, pr: FakeBitbucketPullRequest) => r.git.conflicts(r.git.head(pr.destination)!, headOf(r, pr))

  function mergeabilityOf(r: Repository, pr: FakeBitbucketPullRequest): object[] {
    const check = (type: string, passed: boolean, more: object = {}, required = true) => ({ type, status: passed ? 'PASSED' : 'FAILED', required, blocking: required && !passed, ...more })
    const conflicts = pr.state === 'OPEN' && conflictsIn(r, pr)
    return [
      check('pullrequest_state_check', pr.state === 'OPEN' && !pr.draft),
      check('current_user_permission_check', true),
      check('git_mergeability_check', !conflicts, { reason: conflicts ? 'conflicts' : 'clean' }),
      ...r.mergeChecks.map((c) => check('standard_merge_check', c.passed, { check: { type: 'standard_merge_check_definition', kind: c.kind }, requirement: {}, observed: {} }, c.enforced ?? true)),
    ]
  }

  /** Merges that a task ends: what is left of its looks. */
  const tasks = new Map<string, { pullRequest: FakeBitbucketPullRequest; looks: number; end: () => SourceAnswer }>()

  function merge(request: SourceRequest, r: Repository, pr: FakeBitbucketPullRequest, at: { third?: string; fourth?: string }, body: () => Record<string, any>): SourceAnswer {
    if (at.third === 'task-status') {
      const task = tasks.get(at.fourth ?? '')
      // of an unknown or an ended task Bitbucket says the same
      if (task?.pullRequest !== pr || --task.looks > 0) return { status: 200, body: { task_status: 'PENDING' } }
      tasks.delete(at.fourth!)
      const done = task.end()
      return done.status === 200 ? { status: 200, body: { task_status: 'SUCCESS', merge_result: done.body } } : done
    }
    if (request.method !== 'POST' || at.third) return error(404, 'Resource not found')
    const { type, message, merge_strategy: strategy = r.mergeStrategies[0] } = body()
    if (typeof type !== 'string') return error(400, 'type: This field is required.')
    if (pr.state !== 'OPEN') return error(400, 'This pull request is already closed.')
    if (pr.draft) return error(400, 'You cannot merge a draft pull request.')
    if (!r.mergeStrategies.includes(strategy)) return error(400, `merge_strategy: "${strategy}" is not enabled for this branch.`)
    if (conflictsIn(r, pr)) return error(400, "You can't merge until you resolve all merge conflicts.")
    if (r.mergeChecks.some((c) => !c.passed && c.enforced !== false)) return error(400, 'You need to meet the merge checks of this branch before you can merge.')
    const end = (): SourceAnswer => (merged(r, pr, { squash: String(strategy).startsWith('squash'), message }) ? { status: 200, body: pullRequestJson(r, pr, true) } : error(400, 'One of the refs involved changed.'))
    if (r.mergeLooks === 0) return end()
    const id = crypto.randomUUID()
    tasks.set(id, { pullRequest: pr, looks: r.mergeLooks, end })
    return { status: 202, headers: { location: `${apiOf(r)}/pullrequests/${pr.id}/merge/task-status/${id}` }, body: '' }
  }

  function merged(r: Repository, pr: FakeBitbucketPullRequest, m: { squash?: boolean; message?: string }): boolean {
    const head = headOf(r, pr)
    const commit = r.git.merge(pr.destination, head, { message: m.message ?? `Merged in ${pr.source} (pull request #${pr.id})\n\n${pr.title}`, ...(m.squash ? { squash: true } : {}) })
    if (!commit) return false
    Object.assign(pr, { head, mergeCommit: commit, state: 'MERGED', closedAt: now() })
    return true
  }

  const addComment = (pr: FakeBitbucketPullRequest, text: string, user: FakeAccount, more: object = {}): FakeBitbucketComment => {
    const comment = { id: ++ids, user, body: text, createdAt: now(), updatedAt: now(), deleted: false, ...more }
    pr.comments.push(comment)
    return comment
  }

  // ── Git ──────────────────────────────────────────────────────────────────

  async function gitOver(request: SourceRequest): Promise<SourceAnswer> {
    const plain = (status: number, text: string, headers: Record<string, string> = {}): SourceAnswer => ({ status, headers: { 'content-type': 'text/plain', ...headers }, body: text })
    if (request.url.pathname.startsWith('/site/oauth2/')) return signIn(request)
    const [, ws, slug, rest] = /^\/([^/]+)\/([^/]+?)(?:\.git)?\/(info\/refs|git-upload-pack|git-receive-pack|info\/lfs\/.+)$/.exec(decodeURIComponent(request.url.pathname)) ?? []
    const header = request.headers.authorization ?? null
    const basic = basicOf(header)
    const token = heldBy(/^Bearer (.+)$/i.exec(header ?? '')?.[1] ?? (basic?.user === 'x-token-auth' ? basic.token : undefined))
    if (!token) return plain(401, 'Unauthorized', { 'www-authenticate': 'Basic realm="Bitbucket.org HTTP"' })
    const r = workspaces.get(ws?.toLowerCase() ?? '')?.repositories.find((x) => x.slug === slug?.toLowerCase())
    if (!r || !sees(token, r) || r.scm !== 'git') return plain(404, 'Repository not found')
    if (rest!.startsWith('info/lfs/')) return lfs.about(r.fullName, request.method, rest!.slice('info/lfs/'.length), request.body, header!, granted(token).includes('repository:write') && mayWrite(token, r))
    const push = isPushRequest(request.url.pathname, request.url.searchParams)
    if (push && !mayWrite(token, r)) return plain(403, 'You do not have write access to this repository.')
    if (!granted(token).includes(push ? 'repository:write' : READ)) return plain(403, 'Your credentials lack one or more required privilege scopes.')
    if (r.mainBranch) r.git.pointHeadAt(r.mainBranch)
    const { dir } = r.git
    const answered = await gitHttpBackend(new Request(request.url.href, { method: request.method, headers: request.headers, ...(request.method === 'GET' ? {} : { body: request.body }) }), { gitRoot: dirname(dir), pathInfo: `/${basename(dir)}/${rest}`, remoteUser: token.account.displayName })
    return { status: answered.status, headers: Object.fromEntries(answered.headers), body: new Uint8Array(await answered.arrayBuffer()) }
  }

  function signIn(request: SourceRequest): SourceAnswer {
    if (request.url.pathname === '/site/oauth2/authorize' && request.method === 'GET') {
      const query = new URLSearchParams(request.url.searchParams)
      // the permissions are the consumer's, whatever is asked for
      query.delete('scope')
      const end = oauth.authorize(query)
      return 'location' in end ? { status: 302, headers: { location: end.location } } : { status: 400, headers: { 'content-type': 'text/html' }, body: end.error }
    }
    if (request.url.pathname !== '/site/oauth2/access_token' || request.method !== 'POST') return { status: 404, body: '' }
    const basic = basicOf(request.headers.authorization ?? null)
    const given = oauth.token(new URLSearchParams(Buffer.from(request.body).toString()), { id: decodeURIComponent(basic?.user ?? ''), secret: decodeURIComponent(basic?.token ?? '') })
    if ('error' in given) {
      if (given.error === 'app' || given.error === 'secret') return { status: 400, body: { error_description: 'Invalid OAuth client credentials', error: 'unauthorized_client' } }
      return { status: 400, body: { error_description: 'The specified code or refresh token is not valid.', error: given.error === 'type' ? 'unsupported_grant_type' : 'invalid_grant' } }
    }
    return { status: 200, body: { scopes: given.grant.scopes.join(' '), access_token: given.access, expires_in: 7200, token_type: 'bearer', state: 'authorization_code', refresh_token: given.refresh } }
  }

  // ── what a test makes ────────────────────────────────────────────────────

  function workspaceHandle(slug: string): FakeBitbucketWorkspace {
    const name = slug.toLowerCase()
    if (!workspaces.has(name)) workspaces.set(name, { slug: name, projects: new Set(), repositories: [], closed: false })
    const w = workspaces.get(name)!
    const handle: FakeBitbucketWorkspace = {
      slug: name,
      project: (key) => void w.projects.add(key),
      refuseCreation: (refused) => void (w.closed = refused),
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
          mainBranch: o.mainBranch === undefined ? 'main' : o.mainBranch, private: o.private ?? true, scm: o.scm ?? 'git', updatedAt: o.updatedAt?.getTime() ?? now(), guarded: new Set<string>(), branchingModel: null, indexed: 'yes',
          mergeStrategies: ['merge_commit', 'squash', 'fast_forward'], mergeChecks: [], mergeLooks: 0,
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
          comment: (number, body, user = account('user', 'Ada Example'), more = {}) => addComment(pullOf(number), body, user, more),
          merge: (number, m = {}) => merged(repo, pullOf(number), m),
          decline(number) {
            const pr = pullOf(number)
            Object.assign(pr, { head: headOf(repo, pr), state: 'DECLINED', closedAt: now() })
          },
          statuses: (commit) => statusesOf(repo, commit),
          runPipeline(branch, steps, o = {}) {
            const commit = repo.git.head(branch)
            if (!commit) throw new Error(`fake Bitbucket: no branch ${branch}`)
            const number = pipelines.filter((p) => p.repository === repo).length + 1
            const custom = o.custom ?? null
            pipelines.push({ number, uuid: `{${guidOf(`pipeline:${repo.id}:${number}`)}}`, repository: repo, commit, branch, custom, steps: [...steps], keepsLogs: o.keepsLogs === true })
            const state = stateOfRun(steps)
            const status = { key: `${custom ?? 'default'}`, state: state in ENDED ? (state === 'failed' ? 'FAILED' : state === 'cancelled' ? 'STOPPED' : 'SUCCESSFUL') : 'INPROGRESS', name: `Pipeline #${number}${custom ? ` for ${custom}` : ''}`, url: `https://${WEB_HOST}/${repo.fullName}/pipelines/results/${number}`, description: '', refname: branch }
            const kept = statusesOf(repo, commit)
            const known = kept.find((s) => s.key === status.key)
            if (known) Object.assign(known, status, { updates: known.updates + 1, at: now() })
            else kept.push({ ...status, updates: 1, at: now() })
            return number
          },
          event: (about) => eventJson(repo, about),
          get news() {
            return newsOf(repo)
          },
        }
        w.projects.add(repo.project)
        w.repositories.push(repo)
        return repo
      },
      names: () => w.repositories.map((r) => r.slug),
      removeRepository(repositorySlug) {
        w.repositories = w.repositories.filter((r) => r.slug !== repositorySlug)
      },
      fill(count, project) {
        for (let i = 1; i <= count; i++) handle.repository(`r-${String(i).padStart(4, '0')}`, { mainBranch: null, ...(project ? { project } : {}) })
      },
    }
    return handle
  }

  return writtenInPlace<FakeBitbucketCloud>('bitbucket-cloud', {
    answersFor: (host) => host === API_HOST || host === WEB_HOST || host === STORE_HOST,
    async handle(request) {
      if (request.host === WEB_HOST) return gitOver(request)
      if (request.host === STORE_HOST) return store(request)
      const [version, ...parts] = request.url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
      const token = heldBy(/^Bearer (.+)$/i.exec(request.headers.authorization ?? '')?.[1])
      if (!token) return { ...error(401, 'Token is invalid, expired, or not supported for this endpoint.'), headers: { 'www-authenticate': 'OAuth realm="Bitbucket.org HTTP"' } }
      const found = version === '2.0' ? answer(request, token, parts) : error(404, 'Resource not found')
      const fields = request.url.searchParams.get('fields')
      const body = fields !== null && !fields.startsWith('+') && found.status < 300 && found.body && typeof found.body === 'object' && !(found.body instanceof Uint8Array) && !(found.body instanceof ReadableStream) ? (selected(found.body, fields.split(',').map((f) => f.split('.'))) as object) : found.body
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
    mayIn(who, fullName, permission) {
      const [workspace, slug] = fullName.toLowerCase().split('/')
      const r = workspaces.get(workspace!)!.repositories.find((x) => x.slug === slug)!
      if (!permissions.has(r.id)) permissions.set(r.id, new Map())
      permissions.get(r.id)!.set(who.uuid, { who, permission })
    },
    oauth,
    lfs,
    signedIn: people,
    signsIn({ name, nickname, emails, workspaces: where }) {
      const person: FakeBitbucketPerson = { account: { ...account('user', name), nickname }, emails, workspaces: new Map(Object.entries(where)), without: new Set() }
      people.set(nickname, person)
      return person
    },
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
  })
}
