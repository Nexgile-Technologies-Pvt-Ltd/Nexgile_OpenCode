/**
 * The rest of the made-up GitHub (`fake-github-issues.ts`), for agents: lists and the search, labels and comments one by one, the files of a
 * repository with their commits, pull requests with their reviews, and checks.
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
import { codeOfGithub, commonOf, type GithubGit, historyOf, newGit } from './fake-github-code.ts'
import { SearchRefused, searchOf, type Searched } from './fake-github-search.ts'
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
  reviews: Array<{ id: number; by: GithubPerson; verdict: GithubVerdict; body: string; at: number }>
  remarks: Array<{ id: number; by: GithubPerson; path: string; line: number; body: string; at: number }>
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
  asIssue(issue: GithubIssue): Record<string, unknown>
}

export interface GithubMore {
  codeFor(path: string): GithubCode
  /** What a question in GraphQL can ask of a repository beside its issues. */
  nodes(repo: GithubRepo, token: GithubToken): Record<string, unknown>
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
  pull(path: string, pull: { title: string; body?: string; from: string; into?: string; by?: string; at?: number; isDraft?: boolean; labels?: string[]; canMerge?: boolean | null; reviewers?: string[]; teams?: string[] }): number
  merge(path: string, number: number, by: string): void
  review(path: string, number: number, review: { by: string; verdict: GithubVerdict; body?: string; at?: number }): void
  remark(path: string, number: number, remark: { by: string; path: string; line: number; body: string; at?: number }): void
  check(path: string, number: number, check: { name: string; conclusion: string | null; at?: number }): void
  status(path: string, number: number, status: { context: string; state: string; at?: number }): void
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
  const mayRead = (token: GithubToken, what: 'issues' | 'contents' | 'pulls' | 'checks') => (token.scopes ? token.scopes.includes('repo') : token[what] !== 'none')
  const mayWrite = (token: GithubToken, what: 'issues' | 'contents') => (token.scopes ? token.scopes.includes('repo') : token[what] === 'write')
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

  function put(repo: GithubRepo, branch: string, change: ReadonlyMap<string, File | null>, message: string, by: GithubPerson, at: number, also: Commit | null = null): Commit {
    const before = repo.code.branches.get(branch) ?? repo.code.branches.get(repo.code.branch) ?? null
    const files = new Map(before?.files)
    for (const [path, file] of change) if (file === null) files.delete(path); else files.set(path, file)
    const commit = code.made(repo, { files, message, by, at, before, also })
    commit.touched = [...change.keys()]
    // whoever makes a branch with a commit makes the branch first
    if (before && !repo.code.branches.has(branch)) code.moved(repo, branch, before, by, at)
    code.moved(repo, branch, commit, by, at)
    return commit
  }
  const entryOf = (repo: GithubRepo, path: string, file: File, ref: string) => ({
    type: file.isRepository ? 'submodule' : file.target === undefined ? 'file' : 'symlink', name: path.split('/').at(-1)!, path, sha: file.sha, size: file.bytes.length, url: `${api}/repos/${pathOf(repo)}/contents/${path}?ref=${ref}`, html_url: `${address}/${pathOf(repo)}/blob/${ref}/${path}`,
    download_url: null, git_url: null, _links: {}, ...(file.target !== undefined && { target: file.target }),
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
        if (below.length === 0) entries.push(entryOf(repo, name, one, branch))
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
    inside.tell('push', repo, { ref: `refs/heads/${branch}`, after: commit.sha }, who)
    return { status: file && !there ? 201 : 200, body: { content: file && entryOf(repo, path, file, branch), commit: { ...code.commitBody(repo, commit).commit, sha: commit.sha, html_url: code.commitBody(repo, commit).html_url } } }
  }

  // ── pull requests ────────────────────────────────────────────────────────────

  const pullBody = (issue: GithubIssue, pull: Pull) => {
    const { repo } = issue
    const { sub_issues_summary: _s, issue_field_values: _v, status: _w, type: _t, repository_url: _r, pull_request: _p, comments: _c, state_reason: _x, ...shared } = inside.issueBody(issue)
    return {
      ...shared, url: `${api}/repos/${pathOf(repo)}/pulls/${issue.number}`, draft: pull.isDraft, merged_at: pull.mergedAt === null ? null : stamp(pull.mergedAt), head: { ref: pull.from, label: pull.label, sha: pull.head.sha }, base: { ref: pull.into, label: `${repo.owner.login}:${pull.into}`, sha: pull.base.sha },
      requested_reviewers: pull.reviewers.map(person), requested_teams: pull.teams.map((slug) => ({ slug })),
    }
  }
  const changesIn = (base: ReadonlyMap<string, File>, head: ReadonlyMap<string, File>) => [...new Set([...base.keys(), ...head.keys()])].sort().flatMap((path) => {
    const [was, is] = [base.get(path), head.get(path)]
    if (was?.sha === is?.sha) return []
    const lines = (file: File | undefined) => (file === undefined || file.bytes.length === 0 ? [] : Buffer.from(file.bytes).toString().replace(/\n$/, '').split('\n'))
    const [before, after] = [lines(was), lines(is)]
    const isPicture = (is ?? was)!.bytes.includes(0)
    const patch = [`@@ -${was ? 1 : 0},${before.length} +${is ? 1 : 0},${after.length} @@`, ...before.filter((line) => !after.includes(line)).map((line) => `-${line}`), ...after.filter((line) => !before.includes(line)).map((line) => `+${line}`)].join('\n')
    return [{
      sha: (is ?? was)!.sha, filename: path, status: was ? (is ? 'modified' : 'removed') : 'added', additions: isPicture ? 0 : after.filter((line) => !before.includes(line)).length, deletions: isPicture ? 0 : before.filter((line) => !after.includes(line)).length, changes: 0, ...(!isPicture && { patch }),
    }]
  })
  const changesOf = ({ base, head }: Pull) => changesIn(base.files, head.files)
  const code = codeOfGithub(inside, { stamp, sha1, fileOf, person, paged, notFound, notFor, mayRead, mayWrite, writes, changesOf: changesIn })
  function pulls(repo: GithubRepo, { method, url }: SourceRequest, rest: string, token: GithubToken): SourceAnswer | null {
    if (method !== 'GET') return null
    if (!mayRead(token, 'pulls')) return notFor(token)
    const all = repo.issues.filter((i) => i.pull && repo.code.pulls.has(i.number))
    if (rest === '') {
      const [state, head, base] = [url.searchParams.get('state') ?? 'open', url.searchParams.get('head'), url.searchParams.get('base')]
      const wanted = all.filter((i) => { const pull = repo.code.pulls.get(i.number)!; return (state === 'all' || i.state === state) && (head === null || pull.label === head) && (base === null || pull.into === base) })
      return paged(sorted(wanted, url, 'desc'), url, (page) => page.map((i) => pullBody(i, repo.code.pulls.get(i.number)!)))
    }
    const [, number, part] = /^\/(\d+)(?:\/(files|reviews|comments))?$/.exec(rest) ?? []
    const issue = all.find((i) => i.number === Number(number))
    if (!issue) return notFound()
    const pull = repo.code.pulls.get(issue.number)!
    const link = `${address}/${pathOf(repo)}/pull/${issue.number}`
    switch (part) {
      case 'files': return paged(changesOf(pull).slice(0, 3_000), url)
      case 'reviews': return paged(pull.reviews.filter(({ verdict, by }) => verdict !== 'PENDING' || by === token.person), url, (page) => page.map(({ id, by, verdict, body, at }) => ({ id, user: person(by), state: verdict, body, html_url: `${link}#pullrequestreview-${id}`, ...(verdict !== 'PENDING' && { submitted_at: stamp(at) }) })))
      case 'comments': return paged(pull.remarks, url, (page) => page.map(({ id, by, path, line, body, at }) => ({ id, user: person(by), path, line, original_line: line, body, created_at: stamp(at), updated_at: stamp(at), html_url: `${link}#discussion_r${id}` })))
    }
    const changes = changesOf(pull)
    const known = historyOf(pull.base)
    const commits = [...historyOf(pull.head)].filter((one) => !known.has(one)).length
    return { status: 200, body: { ...pullBody(issue, pull), merged: pull.mergedAt !== null, mergeable: pull.canMerge, merged_by: pull.mergedBy && person(pull.mergedBy), comments: issue.comments.length, commits, additions: sum(changes.map((one) => one.additions)), deletions: sum(changes.map((one) => one.deletions)), changed_files: changes.length } }
  }
  const sum = (all: number[]) => all.reduce((a, b) => a + b, 0)

  // ── where it goes ────────────────────────────────────────────────────────────

  const repoBody = (repo: GithubRepo, token: GithubToken) => {
    const newest = repo.code.branches.get(repo.code.branch)
    const role = roleOf(repo, token.person)
    return {
      id: 1, name: repo.name, full_name: pathOf(repo), private: repo.code.isPrivate, owner: { login: repo.owner.login, type: repo.owner.organisation ? 'Organization' : 'User' }, description: repo.code.about, archived: repo.code.isArchived, language: repo.code.language, default_branch: repo.code.branch,
      html_url: `${address}/${pathOf(repo)}`, has_issues: repo.hasIssues, pushed_at: newest ? stamp(newest.at) : null, updated_at: stamp(newest?.at ?? 0), permissions: { admin: role === 'ADMIN', push: writes(repo, token.person), triage: inside.mayTriage(repo, token.person), pull: true },
    }
  }
  function answer(request: SourceRequest, path: string, token: GithubToken): SourceAnswer | null {
    const { method, url } = request
    if (path === '/search/issues' && method === 'GET') return mayRead(token, 'issues') ? search(url, token) : notFor(token)
    const own = () => [...inside.repos.values()].filter((repo) => ofToken(repo, token)).sort((a, b) => (b.code.branches.get(b.code.branch)?.at ?? 0) - (a.code.branches.get(a.code.branch)?.at ?? 0))
    if (path === '/user/repos' && method === 'GET') return token.isInstalled ? notFor(token) : paged(own(), url, (page) => page.map((repo) => repoBody(repo, token)))
    if (path === '/installation/repositories' && method === 'GET') return token.isInstalled ? paged(own(), url, (page) => ({ total_count: own().length, repositories: page.map((repo) => repoBody(repo, token)) })) : problem(403, 'You must authenticate with an installation access token in order to list repositories for an installation.')

    const [, owner = '', name = '', rest = ''] = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(path) ?? []
    const repo = inside.repos.get(`${decodeURIComponent(owner)}/${decodeURIComponent(name)}`.toLowerCase())
    if (!repo || !ofToken(repo, token)) return owner === '' ? null : notFound()
    if (rest === '') return method === 'GET' ? { status: 200, body: repoBody(repo, token) } : null
    const [, where, below = ''] = /^\/([a-z-]+)(\/.*)?$/.exec(rest) ?? []
    const text = decodeURIComponent(below).replace(/^\//, '')
    const said = code.answer(repo, request, where ?? '', below, token)
    if (said) return said
    if (where === 'contents') return contents(repo, request, text, token)
    if (where === 'pulls') return pulls(repo, request, below, token)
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
    const [, number, part, last] = /^\/(\d+)\/(comments|labels)(?:\/(.+))?$/.exec(below) ?? []
    const issue = repo.issues.find((i) => i.number === Number(number))
    if (part === undefined || !issue) return part === undefined ? null : notFound()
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
  const pullOf = (path: string, number: number): { repo: GithubRepo; issue: GithubIssue; pull: Pull } => {
    const repo = repoAt(path)
    const [issue, pull] = [repo.issues.find((i) => i.number === number), repo.code.pulls.get(number)]
    if (!issue || !pull) throw new Error(`there is no pull request ${path}#${number}`)
    return { repo, issue, pull }
  }
  return {
    answer,
    nodes: (repo, token) => code.nodes(repo, token),
    codeFor: () => {
      const code: GithubCode = {
        about: null, isPrivate: true, isArchived: false, language: null, branch: 'main', branches: new Map(), guarded: new Set(), git: newGit(), pulls: new Map(), checks: new Map(), statuses: new Map(),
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
    pull(path, { title, body = '', from, into, by = 'octavia', at = now(), isDraft = false, labels, canMerge = true, reviewers = [], teams = [] }) {
      const repo = repoAt(path)
      const base = into ?? repo.code.branch
      const head = repo.code.branches.get(from)
      if (!head || !repo.code.branches.has(base)) throw new Error(`${path} has no branch ${head ? base : from}`)
      const common = commonOf(repo.code.branches.get(base)!, head) ?? repo.code.branches.get(base)!
      const issue = inside.makePull(repo, inside.person(by), at)
      Object.assign(issue, { title, body, isMade: true, ...(labels && { labels }) })
      repo.code.pulls.set(issue.number, { from, label: `${repo.owner.login}:${from}`, into: base, base: common, head, isDraft, mergedAt: null, mergedBy: null, canMerge, reviewers: reviewers.map(inside.person), teams, reviews: [], remarks: [] })
      inside.tell('pull_request', repo, { action: 'opened', number: issue.number, pull_request: pullBody(issue, repo.code.pulls.get(issue.number)!) }, issue.by)
      return issue.number
    },
    merge(path, number, by) {
      const { repo, issue, pull } = pullOf(path, number)
      Object.assign(pull, { mergedAt: now(), mergedBy: inside.person(by) })
      inside.change(issue, { closed: 'completed' }, inside.person(by))
      issue.reason = null
      put(repo, pull.into, new Map([...new Set([...pull.base.files.keys(), ...pull.head.files.keys()])].filter((name) => pull.base.files.get(name)?.sha !== pull.head.files.get(name)?.sha).map((name) => [name, pull.head.files.get(name) ?? null])), `Merge pull request #${number}`, inside.person(by), now(), pull.head)
    },
    review: (path, number, { by, verdict, body = '', at = now() }) => void pullOf(path, number).pull.reviews.push({ id: ++ids, by: inside.person(by), verdict, body, at }),
    remark: (path, number, { by, path: file, line, body, at = now() }) => void pullOf(path, number).pull.remarks.push({ id: ++ids, by: inside.person(by), path: file, line, body, at }),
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
  }
}
