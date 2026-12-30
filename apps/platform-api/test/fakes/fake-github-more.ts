/**
 * The rest of the made-up GitHub (`fake-github-issues.ts`), for agents: lists and the search, labels and comments one by one, the files of a
 * repository with their commits, pull requests with their reviews, and checks. Releases, workflows, discussions, projects and what stands about a
 * repository have files of their own.
 *
 * - **Rights:** a fine-grained token may do what it was given (`contents`, `pulls`, `checks`, `issues`), and its person no more than their role. A change
 *   of a file without the role looks as if the repository were not there.
 * - **An installed GitHub App** is nobody: `/user` and what is below it are not for it, and it has a list of its repositories.
 * - **Files:** a file has the name that Git gives to its content (`sha`). A change names the one that it replaces.
 *
 * Read on 28 December 2026: https://docs.github.com/en/rest/issues, https://docs.github.com/en/rest/repos/contents, https://docs.github.com/en/rest/pulls,
 * https://docs.github.com/en/rest/checks/runs and https://docs.github.com/en/rest/search/search. It was not compared with a real one.
 */
import { createHash } from 'node:crypto'
import type { GithubInside, GithubIssue, GithubPerson, GithubRepo, GithubToken } from './fake-github-issues.ts'
import { careOfGithub, type GithubAbout, newAbout } from './fake-github-care.ts'
import { codeOfGithub, type GithubActivity, type GithubGit, newGit } from './fake-github-code.ts'
import { changesIn, pullsOfGithub, type Remark } from './fake-github-pulls.ts'
import { type ProjectEntry, projectsOfGithub, type SayProject } from './fake-github-projects.ts'
import { githubStores, type Release, type ReleaseFile, releasesOfGithub } from './fake-github-releases.ts'
import { type GithubRuns, newRuns, runsOfGithub, type SayRun } from './fake-github-runs.ts'
import { SearchRefused, searchOf, type Searched } from './fake-github-search.ts'
import { type GithubTalks, newTalks, type SayTalk, type TalkReason, talksOfGithub } from './fake-github-talks.ts'
import { pageOf, type Resolvers } from './graphql-source.ts'
import type { SourceAnswer, SourceRequest } from './source-server.ts'

export interface File {
  sha: string
  bytes: Uint8Array
  /** Where a link leads. */
  target?: string
  /** Of a program that somebody can start. */
  mode?: '100755'
  /** Another repository stands here, at this commit. */
  isRepository?: true
}
export interface Commit {
  sha: string
  message: string
  by: GithubPerson
  at: number
  /** The paths that it touched. */
  touched: string[]
  files: ReadonlyMap<string, File>
  before: Commit | null
  /** The last commit of the branch that it has brought in. */
  also?: Commit | null
}
export type GithubVerdict = 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED' | 'PENDING'
export interface Pull {
  from: string
  /** With the owner of the copy that it comes from. */
  label: string
  into: string
  /** Where the branch was when the request was made: what it changes is told from there. */
  base: Commit
  head: Commit
  isDraft: boolean
  mergedAt: number | null
  mergedBy: GithubPerson | null
  canMerge: boolean | null
  reviewers: GithubPerson[]
  teams: string[]
  reviews: Array<{ id: number; by: GithubPerson; verdict: GithubVerdict; body: string; at: number; /** The numbers of its remarks. */ remarks: number[] }>
  remarks: Remark[]
}
export interface GithubCode {
  about: string | null
  isPrivate: boolean
  isArchived: boolean
  language: string | null
  /** The main one. */
  branch: string
  branches: Map<string, Commit>
  /** Branches that take a change by a pull request only. */
  guarded: Set<string>
  git: GithubGit
  pulls: Map<number, Pull>
  checks: Map<string, Array<{ name: string; conclusion: string | null; at: number }>>
  statuses: Map<string, Array<{ context: string; state: string; at: number }>>
  releases: Release[]
  actions: GithubRuns
  care: GithubAbout
  talks: GithubTalks
  asIssue(issue: GithubIssue): Record<string, unknown>
}

export interface GithubMore {
  codeFor(path: string): GithubCode
  /** What a question in GraphQL can ask of a repository beside its issues. */
  nodes(repo: GithubRepo, token: GithubToken): Record<string, unknown>
  /** What somebody can change with GraphQL. */
  changes(token: GithubToken): Resolvers
  answer(request: SourceRequest, path: string, token: GithubToken): SourceAnswer | null
  /** Writes and deletes (`null`) files as one commit, and makes the branch when there is none. Answers its number. */
  commit(path: string, change: { files: Record<string, string | Uint8Array | null>; message?: string; branch?: string; by?: string; at?: number }): string
  link(path: string, name: string, target: string): void
  /** Another repository inside of this one, at one of its commits. */
  repositoryAt(path: string, name: string): void
  /** This file is a program that somebody can start. */
  program(path: string, name: string): void
  tag(path: string, name: string, branch?: string): void
  /** Nobody can write there any more. */
  archive(path: string, on: boolean): void
  /** Answers the commit at which it begins. */
  makeBranch(path: string, branch: string, from: string, by?: string): string
  deleteBranch(path: string, branch: string, by?: string): void
  /** The last commit of each branch. */
  branches(path: string): Record<string, string>
  /** This branch takes a change by a pull request only. */
  guard(path: string, branch: string, on: boolean): void
  /** What stands there now, by its path. */
  files(path: string, branch?: string): Record<string, string>
  commits(path: string, branch?: string): Array<{ message: string; by: string; touched: string[] }>
  /** `owner`: it comes from the copy of somebody else, whose branch has the same name here. */
  pull(path: string, pull: { title: string; body?: string; from: string; into?: string; by?: string; at?: number; isDraft?: boolean; labels?: string[]; canMerge?: boolean | null; reviewers?: string[]; teams?: string[]; owner?: string }): number
  merge(path: string, number: number, by: string): void
  close(path: string, number: number, by: string): void
  /** The pull requests with their reviews and remarks. */
  pulls(path: string): Array<{ number: number; title: string; from: string; into: string; isDraft: boolean; state: string; commit: string; asked: string[]; reviews: Array<{ by: string; verdict: GithubVerdict; text: string }>; remarks: Array<{ id: string; by: string; path: string; line: number | null; text: string; answers: string | null }> }>
  review(path: string, number: number, review: { by: string; verdict: GithubVerdict; body?: string; at?: number }): void
  /** Answers its number. */
  remark(path: string, number: number, remark: { by: string; path: string; line: number; body: string; at?: number; answers?: number }): number
  /** Somebody says that this talk has come to its end. */
  settle(path: string, number: number, remark: number): void
  check(path: string, number: number, check: { name: string; conclusion: string | null; at?: number }): void
  status(path: string, number: number, status: { context: string; state: string; at?: number }): void
  /** A release that a person has made, and published unless it is a draft. A file without `bytes` is an upload that has broken off. Answers its number. */
  release(path: string, release: { tag: string; title?: string; text?: string; target?: string; isDraft?: boolean; isPreview?: boolean; by?: string; at?: number; files?: Array<{ name: string; bytes: Uint8Array | null; type?: string }> }): number
  /** A person publishes a draft. */
  publish(path: string, release: number, by: string): void
  releases(path: string): Array<{ release: string; tag: string; title: string | null; text: string; isDraft: boolean; isPreview: boolean; isLatest: boolean; target: string; by: string; files: string[] }>
  /** A run of a workflow, or what becomes of one that is there. Answers its number. */
  run(path: string, run: SayRun): number
  switchWorkflow(path: string, workflow: string, on: boolean): void
  runs(path: string): Array<{ run: string; workflow: string; event: string; branch: string | null; result: string; attempt: number; by: string; inputs: Record<string, string> }>
  /** What stands about a repository, and who works there. */
  about(path: string): { about: string | null; website: string; topics: string[]; isPrivate: boolean; hasIssues: boolean; hasWiki: boolean; people: Record<string, string>; labels: Array<{ label: string; color: string | null; about: string | null }>; milestones: Array<{ milestone: string; due: string | null; isClosed: boolean; about: string | null }>; locked: Record<string, string | null> }
  /** Others may write in this issue again, or not any more. */
  lock(path: string, number: number, on: boolean): void
  /** This person is no member of the organisation, and works in this repository all the same. */
  outside(path: string, login: string): void
  /** Somebody switches the discussions of a repository on or off. */
  switchTalks(path: string, on: boolean): void
  /** Begins one. Answers its number, which no issue has. */
  discuss(path: string, talk: SayTalk): number
  /** `answers`: the comment under which it stands. Answers its number. */
  say(path: string, number: number, comment: { body: string; by?: string; at?: number; answers?: number }): number
  /** Marks an answer, closes the discussion, or lets only those with a role write there. */
  changeTalk(path: string, number: number, change: { answer?: number | null; closed?: TalkReason | null; isLocked?: boolean }): void
  discussions(path: string): Array<{ number: number; title: string; category: string; text: string; by: string; closed: TalkReason | null; isLocked: boolean; answer: string | null; talk: Array<{ id: string; by: string; text: string; answers: Array<{ id: string; by: string; text: string }> }> }>
  /** A project of an organisation or a person. Answers its number. */
  project(owner: string, project: SayProject): number
  changeProject(owner: string, number: number, change: { isClosed?: boolean; people?: Record<string, 'READ' | 'WRITE' | null> }): void
  /** Puts `acme/shop#2` or a note into a project, or changes what is there. Answers the number of the entry. */
  entry(owner: string, number: number, entry: { what: string | { title: string; body: string }; values?: Record<string, string | number | null>; isArchived?: boolean }): string
  /** Somebody takes an entry out. */
  takeOut(owner: string, number: number, entry: string): void
  projectsThere(): Array<{ project: string; title: string; isPublic: boolean; isClosed: boolean; fields: string[]; entries: Array<{ entry: string; what: string; isArchived: boolean; values: Record<string, string | number> }> }>
  readonly talks: Pick<ReturnType<typeof talksOfGithub>, 'node' | 'search'>
  readonly projects: Pick<ReturnType<typeof projectsOfGithub>, 'node' | 'ofOwner' | 'ofContent'>
  pullNode(issue: GithubIssue, token: GithubToken): Record<string, unknown>
  /** The bytes behind a link that GitHub has given, at the host of a store. */
  store(request: SourceRequest): SourceAnswer
}

const stamp = (at: number) => new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')
const sha1 = (...parts: Array<string | Uint8Array>) => { const hash = createHash('sha1'); for (const part of parts) hash.update(part); return hash.digest('hex') }
const fileOf = (bytes: Uint8Array): File => ({ sha: sha1(`blob ${bytes.length}\0`, bytes), bytes })
/** "For files between 1-100 MB, only the raw or object custom media types are supported", and `content` is empty. */
const MOST_IN_JSON = 1_048_576
const MOST_IN_A_FOLDER = 1_000
const isBase64 = (text: string) => /^[A-Za-z0-9+/\s]*={0,2}\s*$/.test(text) && text.replaceAll(/\s/g, '').length % 4 === 0

export function moreOfGithub(inside: GithubInside): GithubMore {
  const { address, api, now, problem, pathOf, roleOf, ofToken, repoAt } = inside
  let ids = 5_000_000
  const person = (who: GithubPerson) => ({ id: who.id, login: who.login, type: who.bot ? 'Bot' : 'User' })
  const notFound = () => problem(404, 'Not Found')
  const notFor = (token: GithubToken) => problem(403, `Resource not accessible by ${token.isInstalled ? 'integration' : 'personal access token'}`)
  // for the projects an older token names a scope of its own
  const scopeOf = (what: string) => (what === 'projects' ? 'project' : 'repo')
  const mayRead = (token: GithubToken, what: 'issues' | 'contents' | 'pulls' | 'checks' | 'actions' | 'discussions' | 'projects') => (token.scopes ? token.scopes.includes(scopeOf(what)) : token[what] !== 'none')
  const mayWrite = (token: GithubToken, what: 'issues' | 'contents' | 'pulls' | 'actions' | 'administration' | 'discussions' | 'projects') => (token.scopes ? token.scopes.includes(scopeOf(what)) : token[what] === 'write')
  const writes = (repo: GithubRepo, who: GithubPerson) => ['WRITE', 'MAINTAIN', 'ADMIN'].includes(roleOf(repo, who) ?? '')

  /** One page of a list, and in the header `Link` where the next one is. */
  function paged<T>(items: readonly T[], url: URL, body: (page: T[]) => unknown = (page) => page): SourceAnswer {
    const number = (name: string, usual: number) => { const value = Number(url.searchParams.get(name) ?? usual); return Number.isInteger(value) && value > 0 ? value : usual }
    const [size, page] = [Math.min(100, number('per_page', 30)), number('page', 1)]
    const last = Math.max(1, Math.ceil(items.length / size))
    const at = (to: number) => { const link = new URL(url); link.searchParams.set('page', String(to)); return `<${link.href}>` }
    const links = [...(page < last ? [`${at(page + 1)}; rel="next"`, `${at(last)}; rel="last"`] : []), ...(page > 1 ? [`${at(1)}; rel="first"`, `${at(page - 1)}; rel="prev"`] : [])]
    return { status: 200, ...(links.length > 0 && { headers: { link: links.join(', ') } }), body: body(items.slice((page - 1) * size, page * size)) as object }
  }

  // ── issues, one list and one comment at a time ───────────────────────────────

  const inTime = (value: string | null) => (value === null ? Number.NEGATIVE_INFINITY : Date.parse(value))
  function sorted<T extends { createdAt: number; updatedAt: number }>(items: readonly T[], { searchParams: q }: URL, usual: 'asc' | 'desc'): T[] {
    const by = q.get('sort') === 'updated' ? 'updatedAt' : 'createdAt'
    const sign = (q.get('direction') ?? usual) === 'desc' ? -1 : 1
    return items.map((one, n) => ({ one, n })).sort((a, b) => (a.one[by] - b.one[by]) * sign || (a.n - b.n) * sign).map(({ one }) => one)
  }
  function issuesOf(repo: GithubRepo, url: URL): SourceAnswer {
    const q = url.searchParams
    const [state, labels, assignee, creator, type, since] = [q.get('state') ?? 'open', q.get('labels')?.split(',') ?? [], q.get('assignee'), q.get('creator'), q.get('type'), inTime(q.get('since'))]
    const is = (one: string, other: string) => one.toLowerCase() === other.toLowerCase()
    const all = repo.issues.filter((i) => (state === 'all' || i.state === state) && labels.every((label) => i.labels.some((there) => is(there, label))) && (creator === null || is(i.by.login, creator)) && i.updatedAt >= since
      && (assignee === null || assignee === '*' ? assignee === null || i.assignees.length > 0 : assignee === 'none' ? i.assignees.length === 0 : i.assignees.some(({ login }) => is(login, assignee))) && (type === null || type === '*' ? true : type === 'none' ? i.type === null : i.type !== null && is(i.type, type)))
    return paged(sorted(all, url, 'desc'), url, (page) => page.map(inside.issueBody))
  }
  const allComments = (repo: GithubRepo) => repo.issues.flatMap((issue) => issue.comments.map((comment) => ({ ...comment, issue, comment })))

  function search(url: URL, token: GithubToken): SourceAnswer {
    const repos = [...inside.repos.values()].filter((repo) => ofToken(repo, token))
    const bad = (message: string) => problem(422, 'Validation Failed', [{ message, resource: 'Search', field: 'q', code: 'invalid' }])
    if (Number(url.searchParams.get('page') ?? 1) * Number(url.searchParams.get('per_page') ?? 30) > 1_000) return problem(422, 'Only the first 1000 search results are available')
    const issues = repos.flatMap((repo) => repo.issues).filter((i) => i.createdAt <= now() - inside.searchBehindMs)
    try {
      const test = searchOf(url.searchParams.get('q') ?? '', { repos: new Set(repos.map((repo) => pathOf(repo).toLowerCase())), owners: new Set(repos.map((repo) => repo.owner.login.toLowerCase())) })
      const found = issues.filter((i) => test(seen(i)))
      const by = url.searchParams.get('sort') === 'updated' ? 'updatedAt' : 'createdAt'
      found.sort((a, b) => (a[by] - b[by]) * (url.searchParams.get('order') === 'asc' ? 1 : -1))
      return paged(found, url, (page) => ({ total_count: found.length, incomplete_results: false, items: page.map((i) => ({ ...inside.issueBody(i), score: 1 })) }))
    } catch (error) {
      if (error instanceof SearchRefused) return bad(error.message)
      throw error
    }
  }
  const seen = (i: GithubIssue): Searched => ({
    repo: pathOf(i.repo), owner: i.repo.owner.login, isPull: i.pull, state: i.state, isMerged: (i.repo.code.pulls.get(i.number)?.mergedAt ?? null) !== null, isDraft: i.repo.code.pulls.get(i.number)?.isDraft ?? false, isPrivate: i.repo.code.isPrivate, reason: i.reason,
    status: i.status, category: i.repo.owner.statuses.find(({ name }) => name === i.status)?.category ?? null, type: i.type, labels: i.labels, assignees: i.assignees.map(({ login }) => login), author: i.by.login, commenters: i.comments.map(({ by }) => by.login),
    milestone: i.milestone, title: i.title, body: i.body, comments: i.comments.map(({ body }) => body), createdAt: i.createdAt, updatedAt: i.updatedAt, closedAt: i.closedAt,
  })

  // ── files ────────────────────────────────────────────────────────────────────

  function put(repo: GithubRepo, branch: string, change: ReadonlyMap<string, File | null>, message: string, by: GithubPerson, at: number, also: Commit | null = null, kind?: GithubActivity): Commit {
    const before = repo.code.branches.get(branch) ?? repo.code.branches.get(repo.code.branch) ?? null
    const files = new Map(before?.files)
    for (const [path, file] of change) if (file === null) files.delete(path); else files.set(path, file)
    const commit = code.made(repo, { files, message, by, at, before, also })
    commit.touched = [...change.keys()]
    // whoever makes a branch with a commit makes the branch first
    if (before && !repo.code.branches.has(branch)) code.moved(repo, branch, before, by, at)
    code.moved(repo, branch, commit, by, at, kind)
    return commit
  }
  const entryOf = (repo: GithubRepo, path: string, file: File, ref: string, inList = false) => ({
    // "in the next major version of the API, the type will be returned as submodule": until then, the list of a folder calls it a file
    type: file.isRepository ? (inList && inside.own !== null ? 'file' : 'submodule') : file.target === undefined ? 'file' : 'symlink', name: path.split('/').at(-1)!, path, sha: file.sha, size: file.bytes.length, url: `${api}/repos/${pathOf(repo)}/contents/${path}?ref=${ref}`, html_url: `${address}/${pathOf(repo)}/blob/${ref}/${path}`,
    download_url: file.isRepository ? null : inside.own === null ? `https://raw.githubusercontent.com/${pathOf(repo)}/${ref}/${path}` : `${address}/raw/${pathOf(repo)}/${ref}/${path}`, git_url: `${api}/repos/${pathOf(repo)}/git/${file.isRepository ? 'trees' : 'blobs'}/${file.sha}`, _links: {}, ...(file.target !== undefined && { target: file.target }),
  })
  function contents(repo: GithubRepo, request: SourceRequest, path: string, token: GithubToken): SourceAnswer {
    const { method, url } = request
    if (method === 'GET') {
      if (!mayRead(token, 'contents')) return notFor(token)
      const ref = url.searchParams.get('ref')
      const commit = code.commitAt(repo, ref)
      if (!commit) return ref === null ? problem(404, 'This repository is empty.') : problem(404, `No commit found for the ref ${ref}`)
      const branch = ref ?? repo.code.branch
      const file = commit.files.get(path)
      if (file) {
        if (/\braw\b/.test(request.headers.accept ?? '')) return { status: 200, headers: { 'content-type': 'application/vnd.github.raw+json; charset=utf-8' }, body: file.bytes }
        const isLarge = file.bytes.length > MOST_IN_JSON
        const lines = Buffer.from(file.bytes).toString('base64').replaceAll(/(.{60})/g, '$1\n')
        return { status: 200, body: { ...entryOf(repo, path, file, branch), ...(file.target === undefined && { encoding: isLarge ? 'none' : 'base64', content: isLarge ? '' : lines }) } }
      }
      const inside = path === '' ? '' : `${path}/`
      const folders = new Set<string>()
      const entries: object[] = []
      for (const [name, one] of [...commit.files].sort(([a], [b]) => (a < b ? -1 : 1))) {
        if (!name.startsWith(inside)) continue
        const [first, ...below] = name.slice(inside.length).split('/')
        if (below.length === 0) entries.push(entryOf(repo, name, one, branch, true))
        else if (!folders.has(first!)) {
          folders.add(first!)
          entries.push({ type: 'dir', name: first, path: inside + first!, sha: sha1(inside + first!), size: 0, url: '', html_url: `${address}/${pathOf(repo)}/tree/${branch}/${inside}${first}`, download_url: null, git_url: null, _links: {} })
        }
      }
      return entries.length === 0 ? notFound() : { status: 200, body: entries.slice(0, MOST_IN_A_FOLDER) }
    }
    const { person: who } = token
    if (!mayWrite(token, 'contents')) return notFor(token)
    if (!writes(repo, who)) return notFound()
    if (repo.code.isArchived) return problem(403, 'Repository was archived so is read-only.')
    const body = JSON.parse(new TextDecoder().decode(request.body) || '{}') as { message?: unknown; content?: unknown; sha?: unknown; branch?: string }
    const missing = (name: string) => problem(422, `Invalid request.\n\n"${name}" wasn't supplied.`)
    if (typeof body.message !== 'string' || body.message === '') return missing('message')
    if (method === 'PUT' && typeof body.content !== 'string') return missing('content')
    if (method === 'PUT' && !isBase64(String(body.content))) return problem(422, 'content is not valid Base64')
    const branch = (body.branch ?? repo.code.branch).replace(/^(?:refs\/)?heads\//, '')
    if (!repo.code.branches.has(branch)) return problem(404, `Branch ${branch} not found`)
    if (repo.code.guarded.has(branch)) return problem(409, 'Repository rule violations found\n\nChanges must be made through a pull request.\n\n')
    const there = repo.code.branches.get(branch)!.files.get(path)
    if (method === 'DELETE' && body.sha === undefined) return missing('sha')
    if (method === 'DELETE' && !there) return notFound()
    if (there && body.sha === undefined) return missing('sha')
    if (body.sha !== undefined && there?.sha !== body.sha) return problem(409, `${path} does not match ${String(body.sha)}`)
    const file = method === 'PUT' ? fileOf(Buffer.from(String(body.content), 'base64')) : null
    const commit = put(repo, branch, new Map([[path, file]]), body.message, who, now())
    inside.wrote(`${pathOf(repo)}:${path}`, 'file', `${file ? (there ? 'changed' : 'made') : 'deleted'} in ${branch}: ${body.message}`, who.login)
    return { status: file && !there ? 201 : 200, body: { content: file && entryOf(repo, path, file, branch), commit: { ...code.commitBody(repo, commit).commit, sha: commit.sha, html_url: code.commitBody(repo, commit).html_url } } }
  }

  const projects = projectsOfGithub(inside, { stamp, mayRead: (token) => mayRead(token, 'projects'), mayWrite: (token) => mayWrite(token, 'projects') })
  const talks = talksOfGithub(inside, { stamp, mayRead: (token) => mayRead(token, 'discussions'), mayWrite: (token) => mayWrite(token, 'discussions'), writes })
  const beside = (issue: GithubIssue, token: GithubToken) => ({ projectItems: projects.ofContent(issue, token), repository: () => ({ __typename: 'Repository', id: issue.repo.id, nameWithOwner: pathOf(issue.repo) }), assignees: (a: object) => pageOf(issue.assignees.map(inside.actor), a) })
  const pulls = pullsOfGithub(inside, { stamp, person, paged, sorted, notFound, notFor, mayRead, mayWrite, writes, put, newId: () => ++ids, beside })
  const code = codeOfGithub(inside, { stamp, sha1, fileOf, person, paged, notFound, notFor, mayRead, mayWrite, writes, changesOf: changesIn, pullsOf: pulls.pullsOf })
  const stores = githubStores(now, inside.stores)
  const parts = { stores, stamp, person, paged, notFound, notFor, mayRead, mayWrite, writes, commitAt: code.commitAt, newId: () => ++ids }
  const releases = releasesOfGithub(inside, parts)
  const runs = runsOfGithub(inside, parts)

  // ── where it goes ────────────────────────────────────────────────────────────

  const repoBody = (repo: GithubRepo, token: GithubToken) => {
    const newest = repo.code.branches.get(repo.code.branch)
    const role = roleOf(repo, token.person)
    return {
      id: 1, name: repo.name, full_name: pathOf(repo), private: repo.code.isPrivate, owner: { login: repo.owner.login, type: repo.owner.organisation ? 'Organization' : 'User' }, description: repo.code.about, archived: repo.code.isArchived, language: repo.code.language, default_branch: repo.code.branch,
      html_url: `${address}/${pathOf(repo)}`, has_issues: repo.hasIssues, has_wiki: repo.code.care.hasWiki, has_discussions: repo.code.talks.isOn, homepage: repo.code.care.site || null, topics: repo.code.care.topics, created_at: stamp(repo.code.care.madeAt), pushed_at: newest ? stamp(newest.at) : null, updated_at: stamp(newest?.at ?? 0), permissions: { admin: role === 'ADMIN', push: writes(repo, token.person), triage: inside.mayTriage(repo, token.person), pull: true },
    }
  }
  const care = careOfGithub(inside, { stamp, paged, person, notFound, notFor, mayRead, mayWrite, writes, fileOf, put, repoBody, commitBody: code.commitBody })
  function answer(request: SourceRequest, path: string, token: GithubToken): SourceAnswer | null {
    const { method, url } = request
    pulls.settle()
    if ((path === '/search/code' || path === '/search/commits') && method === 'GET') return care.search(request, path === '/search/code' ? 'code' : 'commits', token)
    if (path === '/user/repos' && method === 'POST') return token.isInstalled ? notFor(token) : care.make(token.person.login, request, token)
    const organisation = /^\/orgs\/([^/]+)\/repos$/.exec(path)?.[1]
    if (organisation !== undefined && method === 'POST') return inside.owners.get(organisation.toLowerCase())?.organisation === true ? care.make(organisation, request, token) : notFound()
    if (path === '/search/issues' && method === 'GET') return mayRead(token, 'issues') ? search(url, token) : notFor(token)
    const own = () => [...inside.repos.values()].filter((repo) => ofToken(repo, token)).sort((a, b) => (b.code.branches.get(b.code.branch)?.at ?? 0) - (a.code.branches.get(a.code.branch)?.at ?? 0))
    if (path === '/user/repos' && method === 'GET') return token.isInstalled ? notFor(token) : paged(own(), url, (page) => page.map((repo) => repoBody(repo, token)))
    if (path === '/installation/repositories' && method === 'GET') return token.isInstalled ? paged(own(), url, (page) => ({ total_count: own().length, repositories: page.map((repo) => repoBody(repo, token)) })) : problem(403, 'You must authenticate with an installation access token in order to list repositories for an installation.')

    const [, owner = '', name = '', rest = ''] = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(path) ?? []
    const repo = inside.repos.get(`${decodeURIComponent(owner)}/${decodeURIComponent(name)}`.toLowerCase())
    if (!repo || !ofToken(repo, token)) return owner === '' ? null : notFound()
    if (rest === '') return method === 'GET' ? { status: 200, body: repoBody(repo, token) } : method === 'PATCH' ? care.change(repo, request, token) : method === 'DELETE' ? care.remove(repo, token) : null
    const [, where, below = ''] = /^\/([a-z-]+)(\/.*)?$/.exec(rest) ?? []
    const text = decodeURIComponent(below).replace(/^\//, '')
    // only the files of a release go to the host for uploads, and nothing else is there
    const isUpload = request.host === 'uploads.github.com' || (inside.own !== null && request.url.pathname.startsWith('/api/uploads/'))
    if (where === 'releases') return releases.answer(repo, request, below, token, isUpload)
    if (isUpload) return notFound()
    if (where === 'actions') return runs.answer(repo, request, below, token)
    const said = code.answer(repo, request, where ?? '', below, token)
    if (said) return said
    if (where === 'topics' && text === '') return care.topics(repo, request, token)
    if (where === 'collaborators' && text === '' && method === 'GET') return care.people(repo, url, token)
    if (where === 'labels') return care.labels(repo, request, text, token)
    if (where === 'milestones') return care.milestones(repo, request, text, token)
    if (where === 'contents') return contents(repo, request, text, token)
    if (where === 'pulls') return pulls.answer(repo, request, below, token)
    if (where === 'git' && below.startsWith('/trees/') && method === 'GET') {
      if (!mayRead(token, 'contents')) return notFor(token)
      const commit = code.commitAt(repo, text.slice('trees/'.length))
      if (!commit) return notFound()
      const folders = new Set([...commit.files.keys()].flatMap((one) => one.split('/').slice(0, -1).map((_, n, all) => all.slice(0, n + 1).join('/'))))
      const tree = [...[...folders].map((one) => ({ path: one, mode: '040000', type: 'tree', sha: sha1(one) })), ...[...commit.files].map(([one, file]) => ({ path: one, mode: file.isRepository ? '160000' : file.target === undefined ? (file.mode ?? '100644') : '120000', type: file.isRepository ? 'commit' : 'blob', sha: file.sha, ...(!file.isRepository && { size: file.bytes.length }) }))].sort((a, b) => (a.path < b.path ? -1 : 1))
      return { status: 200, body: { sha: commit.sha, tree: url.searchParams.has('recursive') ? tree : tree.filter((one) => !one.path.includes('/')), truncated: false } }
    }
    if (where === 'commits' && method === 'GET') {
      const [, sha, part] = /^\/([^/]+)\/(check-runs|status)$/.exec(below) ?? []
      if (part !== undefined) {
        if (!mayRead(token, 'checks')) return notFor(token)
        if (!code.commitAt(repo, decodeURIComponent(sha!))) return problem(422, `No commit found for SHA: ${sha}`)
        const link = `${address}/${pathOf(repo)}/runs/`
        if (part === 'check-runs') return paged(repo.code.checks.get(sha!) ?? [], url, (page) => ({ total_count: (repo.code.checks.get(sha!) ?? []).length, check_runs: page.map(({ name, conclusion, at }, n) => ({ id: n + 1, name, status: conclusion === null ? 'in_progress' : 'completed', conclusion, started_at: stamp(at), completed_at: conclusion === null ? null : stamp(at), html_url: link + String(n + 1) })) }))
        const statuses = repo.code.statuses.get(sha!) ?? []
        return { status: 200, body: { state: statuses.some(({ state }) => state === 'failure') ? 'failure' : statuses.length === 0 || statuses.some(({ state }) => state === 'pending') ? 'pending' : 'success', sha, total_count: statuses.length, statuses: statuses.map(({ context, state, at }) => ({ context, state, target_url: null, updated_at: stamp(at) })) } }
      }
    }
    if (where === 'assignees' && method === 'GET' && text !== '') {
      const who = inside.people.get(text.toLowerCase())
      const role = who ? roleOf(repo, who) : null
      return role !== null && role !== 'READ' ? { status: 204 } : notFound()
    }
    if (where !== 'issues') return null
    if (!repo.hasIssues) return problem(410, 'Issues are disabled for this repo')
    if (!mayRead(token, 'issues')) return notFor(token)
    if (below === '' && method === 'GET') return issuesOf(repo, url)
    if (below === '/comments' && method === 'GET') return paged(sorted(allComments(repo).filter(({ updatedAt }) => updatedAt >= inTime(url.searchParams.get('since'))), url, 'asc'), url, (page) => page.map(({ issue, comment }) => inside.commentBody(issue, comment)))
    const byNumber = /^\/comments\/(\d+)$/.exec(below)?.[1]
    if (byNumber !== undefined) return oneComment(repo, method, Number(byNumber), token)
    const [, number, part, last] = /^\/(\d+)\/(comments|labels|lock|assignees)(?:\/(.+))?$/.exec(below) ?? []
    const issue = repo.issues.find((i) => i.number === Number(number))
    if (part === undefined || !issue) return part === undefined ? null : notFound()
    if (part === 'lock' || part === 'assignees') return part === 'lock' ? care.lock(issue, request, token) : care.assignees(issue, request, token)
    if (part === 'comments') return method === 'GET' ? paged(issue.comments.filter(({ updatedAt }) => updatedAt >= inTime(url.searchParams.get('since'))), url, (page) => page.map((comment) => inside.commentBody(issue, comment))) : null
    if (method === 'GET') return paged(issue.labels, url, (page) => page.map((name) => ({ id: 1, name })))
    if (!mayWrite(token, 'issues')) return notFor(token)
    if (!inside.mayTriage(repo, token.person)) return problem(403, 'Must have admin rights to Repository.')
    if (method === 'POST' && last === undefined) {
      const { labels } = JSON.parse(new TextDecoder().decode(request.body)) as { labels: string[] }
      if (!Array.isArray(labels) || labels.length === 0) return problem(422, 'Validation Failed', [{ resource: 'Label', code: 'missing_field', field: 'name' }])
      inside.change(issue, { labels: [...new Set([...issue.labels, ...labels])] }, token.person)
      inside.wrote(`${pathOf(repo)}#${issue.number}`, 'edit', `labels +${labels.join(', ')}`, token.person.login)
      return { status: 200, body: issue.labels.map((name) => ({ id: 1, name })) }
    }
    if (method === 'DELETE' && last !== undefined) {
      const label = decodeURIComponent(last)
      const there = issue.labels.find((one) => one.toLowerCase() === label.toLowerCase())
      if (there === undefined) return problem(404, 'Label does not exist')
      inside.change(issue, { labels: issue.labels.filter((one) => one !== there) }, token.person)
      inside.wrote(`${pathOf(repo)}#${issue.number}`, 'edit', `labels -${there}`, token.person.login)
      return { status: 200, body: issue.labels.map((name) => ({ id: 1, name })) }
    }
    return notFound()
  }
  function oneComment(repo: GithubRepo, method: string, id: number, token: GithubToken): SourceAnswer {
    const found = allComments(repo).find((one) => one.id === id)
    if (!found) return notFound()
    if (method === 'GET') return { status: 200, body: inside.commentBody(found.issue, found.comment) }
    if (method !== 'DELETE') return notFound()
    if (!mayWrite(token, 'issues')) return notFor(token)
    if (found.by !== token.person && !writes(repo, token.person)) return problem(403, 'Must have admin rights to Repository.')
    found.issue.comments = found.issue.comments.filter((one) => one !== found.comment)
    found.issue.updatedAt = now()
    inside.wrote(`${pathOf(repo)}#${found.issue.number}`, 'uncomment', found.body, token.person.login)
    inside.tell('issue_comment', repo, { action: 'deleted', issue: inside.issueBody(found.issue), comment: { id } }, token.person)
    return { status: 204 }
  }

  const alone = (path: string, name: string, file: File, message: string): void => {
    const repo = repoAt(path)
    put(repo, repo.code.branch, new Map([[name, file]]), message, inside.person('octavia'), now())
  }
  /** `acme/shop#2`, or a note. */
  function contentOf(what: string | { title: string; body: string }): ProjectEntry['what'] {
    if (typeof what !== 'string') return what
    const [path, number] = what.split('#') as [string, string]
    const issue = repoAt(path).issues.find((one) => one.number === Number(number))
    if (!issue) throw new Error(`there is no ${what}`)
    return issue
  }
  const pullOf = (path: string, number: number): { repo: GithubRepo; issue: GithubIssue; pull: Pull } => {
    const repo = repoAt(path)
    const [issue, pull] = [repo.issues.find((i) => i.number === number), repo.code.pulls.get(number)]
    if (!issue || !pull) throw new Error(`there is no pull request ${path}#${number}`)
    return { repo, issue, pull }
  }
  return {
    answer,
    nodes(repo, token) {
      pulls.settle()
      return { ...code.nodes(repo, token), ...pulls.nodes(repo, token), ...talks.nodes(repo, token) }
    },
    changes: (token) => ({ ...pulls.changes(token), ...talks.changes(token), ...projects.changes(token) }),
    talks, projects, pullNode: pulls.node,
    codeFor: () => {
      const code: GithubCode = {
        about: null, isPrivate: true, isArchived: false, language: null, branch: 'main', branches: new Map(), guarded: new Set(), git: newGit(), pulls: new Map(), checks: new Map(), statuses: new Map(), releases: [], actions: newRuns(), care: newAbout(now()), talks: newTalks(),
        asIssue: ({ number }) => { const pull = code.pulls.get(number); return { pull_request: { url: null, merged_at: pull && pull.mergedAt !== null ? stamp(pull.mergedAt) : null }, draft: pull?.isDraft ?? false } },
      }
      return code
    },
    commit: (path, { files, message = 'A change', branch, by = 'octavia', at = now() }) => { const repo = repoAt(path); return put(repo, branch ?? repo.code.branch, new Map(Object.entries(files).map(([name, value]) => [name, value === null ? null : fileOf(typeof value === 'string' ? Buffer.from(value) : value)])), message, inside.person(by), at).sha },
    link: (path, name, target) => alone(path, name, { ...fileOf(Buffer.from(target)), target }, `Link ${name}`),
    repositoryAt: (path, name) => alone(path, name, { sha: sha1('another repository', name), bytes: new Uint8Array(), isRepository: true }, `Add ${name}`),
    program(path, name) {
      const there = code.commitAt(repoAt(path), null)!.files.get(name)
      if (!there) throw new Error(`${path} has no file ${name}`)
      alone(path, name, { ...there, mode: '100755' }, `${name} is a program`)
    },
    tag(path, name, branch) {
      const repo = repoAt(path)
      repo.code.git.tags.set(name, repo.code.branches.get(branch ?? repo.code.branch)!)
    },
    archive: (path, on) => void (repoAt(path).code.isArchived = on),
    makeBranch(path, branch, from, by = 'octavia') {
      const repo = repoAt(path)
      const commit = code.commitAt(repo, from)
      if (!commit) throw new Error(`${path} has no ${from}`)
      code.moved(repo, branch, commit, inside.person(by), now())
      return commit.sha
    },
    branches: (path) => Object.fromEntries([...repoAt(path).code.branches].map(([name, { sha }]) => [name, sha])),
    deleteBranch: (path, branch, by = 'octavia') => code.moved(repoAt(path), branch, null, inside.person(by), now()),
    guard: (path, branch, on) => { const { guarded } = repoAt(path).code; if (on) guarded.add(branch); else guarded.delete(branch) },
    files: (path, branch) => { const { code } = repoAt(path); return Object.fromEntries([...(code.branches.get(branch ?? code.branch)?.files ?? [])].map(([name, { bytes }]) => [name, Buffer.from(bytes).toString()])) },
    commits: (path, branch) => {
      const { code } = repoAt(path)
      const all = []
      for (let one = code.branches.get(branch ?? code.branch) ?? null; one; one = one.before) all.push({ message: one.message, by: one.by.login, touched: one.touched })
      return all
    },
    pull(path, { title, body = '', from, into, by = 'octavia', at = now(), isDraft = false, labels, canMerge = true, reviewers = [], teams = [], owner }) {
      const repo = repoAt(path)
      const base = into ?? repo.code.branch
      for (const name of [from, base]) if (!repo.code.branches.has(name)) throw new Error(`${path} has no branch ${name}`)
      const issue = pulls.open(repo, inside.person(by), at, { title, body, from, into: base, label: `${owner ?? repo.owner.login}:${from}`, isDraft }, { canMerge, reviewers: reviewers.map(inside.person), teams })
      if (labels) issue.labels = labels
      return issue.number
    },
    pulls(path) {
      pulls.settle()
      const { code, issues } = repoAt(path)
      return [...code.pulls].map(([number, one]) => {
        const { title, state } = issues.find((each) => each.number === number)!
        return {
          number, title, from: one.label, into: one.into, isDraft: one.isDraft, state: one.mergedAt === null ? state : 'merged', commit: one.head.sha, asked: [...one.reviewers.map(({ login }) => login), ...one.teams],
          reviews: one.reviews.filter(({ verdict, body }) => verdict !== 'COMMENTED' || body !== '').map(({ by, verdict, body }) => ({ by: by.login, verdict, text: body })), remarks: one.remarks.map(({ id, by, path: file, line, body, answers }) => ({ id: String(id), by: by.login, path: file, line, text: body, answers: answers === undefined ? null : String(answers) })),
        }
      })
    },
    close(path, number, by) {
      const { issue } = pullOf(path, number)
      inside.change(issue, { closed: 'completed' }, inside.person(by))
      issue.reason = null
    },
    merge(path, number, by) {
      const { repo, issue, pull } = pullOf(path, number)
      Object.assign(pull, { mergedAt: now(), mergedBy: inside.person(by) })
      inside.change(issue, { closed: 'completed' }, inside.person(by))
      issue.reason = null
      put(repo, pull.into, new Map([...new Set([...pull.base.files.keys(), ...pull.head.files.keys()])].filter((name) => pull.base.files.get(name)?.sha !== pull.head.files.get(name)?.sha).map((name) => [name, pull.head.files.get(name) ?? null])), `Merge pull request #${number}`, inside.person(by), now(), pull.head, 'pr_merge')
    },
    review(path, number, { by, verdict, body = '', at = now() }) {
      const { issue, pull } = pullOf(path, number)
      pulls.reviewed(issue, pull, { by: inside.person(by), verdict, body, at })
    },
    remark(path, number, { by, path: file, line, body, at = now(), answers }) {
      const { issue, pull } = pullOf(path, number)
      const one: Remark = { id: ++ids, by: inside.person(by), path: file, line, side: 'RIGHT', body, at, ...(answers !== undefined && { answers }) }
      pulls.reviewed(issue, pull, { by: one.by, verdict: 'COMMENTED', body: '', at }, [one])
      return one.id
    },
    settle(path, number, remark) {
      const one = pullOf(path, number).pull.remarks.find(({ id }) => id === remark)
      if (!one) throw new Error(`there is no remark ${remark} at ${path}#${number}`)
      one.isSettled = true
    },
    check(path, number, { name, conclusion, at = now() }) {
      const { repo, pull } = pullOf(path, number)
      const all = (repo.code.checks.get(pull.head.sha) ?? []).filter((one) => one.name !== name)
      repo.code.checks.set(pull.head.sha, [...all, { name, conclusion, at }])
    },
    status(path, number, { context, state, at = now() }) {
      const { repo, pull } = pullOf(path, number)
      const all = (repo.code.statuses.get(pull.head.sha) ?? []).filter((one) => one.context !== context)
      repo.code.statuses.set(pull.head.sha, [...all, { context, state, at }])
    },
    release(path, { tag, title, text = '', target, isDraft = false, isPreview = false, by = 'octavia', at = now(), files = [] }) {
      const [repo, who] = [repoAt(path), inside.person(by)]
      const one: Release = {
        id: ++ids, tag, target: target ?? repo.code.branch, name: title ?? null, body: text, isDraft: true, isPreview, isLatest: false, by: who, at, changedAt: at, publishedAt: null,
        files: files.map(({ name, bytes, type = 'application/octet-stream' }): ReleaseFile => ({ id: ++ids, name: releases.nameOf(name), label: null, type, bytes: bytes ?? new Uint8Array(), state: bytes === null ? 'starter' : 'uploaded', by: who, at, downloads: 0 })),
      }
      const no = isDraft ? null : releases.publish(repo, one, who, at)
      if (no) throw new Error(`${path} cannot publish ${tag}`)
      repo.code.releases.push(one)
      return one.id
    },
    publish(path, number, by) {
      const repo = repoAt(path)
      releases.publish(repo, repo.code.releases.find(({ id }) => id === number)!, inside.person(by))
    },
    releases: (path) => repoAt(path).code.releases.map((one) => ({ release: String(one.id), tag: one.tag, title: one.name, text: one.body, isDraft: one.isDraft, isPreview: one.isPreview, isLatest: one.isLatest, target: one.target, by: one.by.login, files: one.files.map(({ name, state }) => (state === 'uploaded' ? name : `${name} (${state})`)) })),
    run: (path, run) => runs.say(repoAt(path), run),
    switchWorkflow: (path, workflow, on) => runs.switch(repoAt(path), workflow, on),
    runs: (path) => runs.all(repoAt(path)),
    about(path) {
      const { hasIssues, people, labels, milestones, code } = repoAt(path)
      const { site, topics, hasWiki, labels: said, milestones: dated, locks } = code.care
      return {
        about: code.about, website: site, topics: [...topics], isPrivate: code.isPrivate, hasIssues, hasWiki, people: Object.fromEntries(people), labels: [...labels].map((label) => ({ label, color: said.get(label)?.color ?? null, about: said.get(label)?.about ?? null })),
        milestones: milestones.map(({ number, title }) => { const one = dated.get(number); return { milestone: title, due: one?.due == null ? null : stamp(one.due).slice(0, 10), isClosed: one?.isClosed ?? false, about: one?.about ?? null } }), locked: Object.fromEntries(locks),
      }
    },
    lock: (path, number, on) => { const { locks } = repoAt(path).code.care; if (on) locks.set(number, null); else locks.delete(number) },
    outside: (path, login) => void repoAt(path).code.care.outside.add(login.toLowerCase()),
    switchTalks: (path, on) => void (repoAt(path).code.talks.isOn = on),
    discuss: (path, { by = 'octavia', at = now(), ...talk }) => talks.begin(repoAt(path), { ...talk, by: inside.person(by), at }).number,
    say: (path, number, { body, by = 'octavia', at = now(), answers }) => talks.say(repoAt(path), number, body, inside.person(by), at, answers),
    changeTalk: (path, number, change) => void Object.assign(talks.talkOf(repoAt(path), number), change),
    discussions: (path) => repoAt(path).code.talks.all.map((one) => ({
      number: one.number, title: one.title, category: one.category, text: one.body, by: one.by.login, closed: one.closed, isLocked: one.isLocked, answer: one.answer === null ? null : `DC_${one.answer}`,
      talk: one.comments.map(({ id, by, body, isGone, answers }) => ({ id: `DC_${id}`, by: isGone ? 'ghost' : by.login, text: isGone ? '' : body, answers: answers.map((each) => ({ id: `DC_${each.id}`, by: each.by.login, text: each.body })) })),
    })),
    project(owner, project) {
      const there = inside.owners.get(owner.toLowerCase())
      if (!there) throw new Error(`there is no organisation and nobody ${owner}`)
      return projects.make(there, project)
    },
    changeProject(owner, number, { isClosed, people = {} }) {
      const project = projects.projectOf(owner, number)
      if (isClosed !== undefined) project.isClosed = isClosed
      for (const [login, role] of Object.entries(people)) if (role === null) project.people.delete(login.toLowerCase()); else project.people.set(login.toLowerCase(), role)
    },
    entry: (owner, number, { what, values, isArchived }) => projects.put(projects.projectOf(owner, number), contentOf(what), values, isArchived),
    takeOut(owner, number, entry) {
      const project = projects.projectOf(owner, number)
      project.entries = project.entries.filter(({ id }) => `PVTI_${id}` !== entry)
    },
    projectsThere: () => projects.all.map((one) => ({
      project: `${one.owner.login}/${one.number}`, title: one.title, isPublic: one.isPublic, isClosed: one.isClosed, fields: one.fields.map(({ name }) => name),
      entries: one.entries.map(({ id, what, isArchived, values }) => ({ entry: `PVTI_${id}`, what: 'number' in what ? `${pathOf(what.repo)}#${what.number}` : what.title, isArchived, values: { ...values } })),
    })),
    store: (request) => stores.answer(request),
  }
}
