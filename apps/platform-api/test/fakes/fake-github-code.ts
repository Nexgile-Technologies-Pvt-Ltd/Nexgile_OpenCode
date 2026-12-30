/**
 * Branches, commits and tags of the made-up GitHub (`fake-github-issues.ts`), with the parts of which Git makes a commit.
 *
 * - **What nobody sees:** a content, a tree and a commit stand there by their numbers. Only a branch that names the commit shows it.
 * - **A branch** goes on only to a commit that has its last one before it, unless somebody says `force`. One that takes a change by a pull request only
 *   refuses it.
 * - **A pull request** follows its branch, and is closed when the branch is deleted.
 *
 * Read on 30 December 2026: https://docs.github.com/en/rest/git, https://docs.github.com/en/rest/branches/branches,
 * https://docs.github.com/en/rest/commits/commits and https://docs.github.com/en/rest/repos/repos#list-repository-activities. It was not compared with a
 * real one.
 */
import type { GithubInside, GithubPerson, GithubRepo, GithubToken } from './fake-github-issues.ts'
import type { Commit, File, Pull } from './fake-github-more.ts'
import { pageOf, refusal } from './graphql-source.ts'
import type { SourceAnswer, SourceRequest } from './source-server.ts'

export type GithubActivity = 'branch_creation' | 'branch_deletion' | 'push' | 'force_push' | 'pr_merge'
/** What the code of a repository has beside its branches. */
export interface GithubGit {
  tags: Map<string, Commit>
  /** Made by a call, and by their numbers. */
  contents: Map<string, File>
  trees: Map<string, ReadonlyMap<string, File>>
  commits: Map<string, Commit>
  /** The newest first. */
  activity: Array<{ id: number; ref: string; kind: GithubActivity; by: GithubPerson; at: number; before: string; after: string }>
}
export const newGit = (): GithubGit => ({ tags: new Map(), contents: new Map(), trees: new Map(), commits: new Map(), activity: [] })

interface More {
  stamp(at: number): string
  sha1(...parts: Array<string | Uint8Array>): string
  fileOf(bytes: Uint8Array): File
  person(who: GithubPerson): object
  paged<T>(items: readonly T[], url: URL, body?: (page: T[]) => unknown): SourceAnswer
  notFound(): SourceAnswer
  notFor(token: GithubToken): SourceAnswer
  mayRead(token: GithubToken, what: 'contents' | 'pulls'): boolean
  mayWrite(token: GithubToken, what: 'contents'): boolean
  writes(repo: GithubRepo, who: GithubPerson): boolean
  /** What differs between two states of the files. */
  changesOf(base: ReadonlyMap<string, File>, head: ReadonlyMap<string, File>): object[]
  /** Those of a repository, as GraphQL gives them. */
  pullsOf(repo: GithubRepo, token: GithubToken, asked: object, isWanted: (pull: Pull) => boolean): object
}

const NOBODY = '0'.repeat(40)
const MOST_FILES = 300
export const parentsOf = ({ before, also }: Commit): Commit[] => [before, also].filter((one) => one != null)
/** A commit with everything before it, the newest first. */
export function historyOf(commit: Commit | null | undefined): Set<Commit> {
  const all = new Set<Commit>()
  const waiting = commit ? [commit] : []
  while (waiting.length > 0) {
    const one = waiting.shift()!
    if (all.has(one)) continue
    all.add(one)
    waiting.push(...parentsOf(one))
  }
  return all
}
/** Where both were the same for the last time. */
export function commonOf(one: Commit, other: Commit): Commit | null {
  const known = historyOf(one)
  return [...historyOf(other)].find((commit) => known.has(commit)) ?? null
}
const modeOf = ({ target, mode, isRepository }: File): string => (isRepository ? '160000' : target !== undefined ? '120000' : (mode ?? '100644'))

export function codeOfGithub(inside: GithubInside, more: More) {
  const { address, api, now, problem, pathOf } = inside
  const { stamp, sha1, paged, notFound, notFor, person } = more
  let ids = 7_000_000

  const isIn = (path: string, folder: string) => folder === '' || path.startsWith(`${folder}/`)
  /** A folder has a number too, and it changes with everything in it. */
  const treeSha = (files: ReadonlyMap<string, File>, folder = ''): string => sha1('tree', ...[...files].filter(([path]) => isIn(path, folder)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, file]) => `${path}\0${modeOf(file)}\0${file.sha}\n`))
  function entriesOf(files: ReadonlyMap<string, File>, folder: string) {
    const all = new Map<string, { name: string; type: string; mode: number; oid: string; path: string }>()
    for (const [path, file] of files) {
      if (!isIn(path, folder)) continue
      const [name, ...below] = path.slice(folder === '' ? 0 : folder.length + 1).split('/')
      const at = folder === '' ? name! : `${folder}/${name}`
      if (below.length > 0) all.set(name!, { name: name!, type: 'tree', mode: 0o040000, oid: treeSha(files, at), path: at })
      else all.set(name!, { name: name!, type: file.isRepository ? 'commit' : 'blob', mode: Number.parseInt(modeOf(file), 8), oid: file.sha, path: at })
    }
    return [...all.values()].sort((a, b) => (a.name < b.name ? -1 : 1))
  }

  /** "refs/heads/main" and "heads/main" are the branch "main" too, wherever GitHub wants to hear the name of a branch. */
  const plain = (name: string) => name.replace(/^(?:refs\/)?heads\//, '')
  /** A branch, a tag, or a commit by its number, also by the beginning of it. */
  function commitAt({ code }: GithubRepo, ref: string | null): Commit | undefined {
    if (ref === null || ref === 'HEAD') return code.branches.get(code.branch)
    const named = code.branches.get(ref) ?? code.branches.get(plain(ref)) ?? code.git.tags.get(ref.replace(/^(?:refs\/)?tags\//, ''))
    if (named || !/^[0-9a-f]{7,40}$/.test(ref)) return named
    if (code.git.commits.has(ref)) return code.git.commits.get(ref)
    for (const head of [...code.branches.values(), ...code.git.tags.values(), ...[...code.pulls.values()].map((pull) => pull.head)]) for (const one of historyOf(head)) if (one.sha.startsWith(ref)) return one
    return undefined
  }
  /** The branch stands at another commit now, or is gone. */
  function moved(repo: GithubRepo, branch: string, to: Commit | null, by: GithubPerson, at: number, kind?: GithubActivity): void {
    const { code } = repo
    const from = code.branches.get(branch)
    if (to) code.branches.set(branch, to)
    else code.branches.delete(branch)
    code.git.activity.unshift({ id: ++ids, ref: `refs/heads/${branch}`, kind: kind ?? (!from ? 'branch_creation' : to ? 'push' : 'branch_deletion'), by, at, before: from?.sha ?? NOBODY, after: to?.sha ?? NOBODY })
    // "This event occurs when there is a push to a repository branch. This includes when a commit is pushed, … when a branch is deleted, … or when a repository is created from a template"
    inside.tell('push', repo, { ref: `refs/heads/${branch}`, before: from?.sha ?? NOBODY, after: to?.sha ?? NOBODY, created: !from, deleted: !to, forced: kind === 'force_push' }, by)
    for (const [number, pull] of code.pulls) {
      const issue = repo.issues.find((one) => one.number === number)!
      if (issue.state !== 'open') continue
      const isHead = pull.from === branch && pull.label === `${repo.owner.login}:${branch}`
      if (isHead && to) pull.head = to
      else if ((isHead || pull.into === branch) && !to) inside.change(issue, { closed: 'completed' }, by)
      if (to && (isHead || pull.into === branch)) pull.base = commonOf(code.branches.get(pull.into)!, pull.head) ?? pull.base
    }
  }
  function made(repo: GithubRepo, { files, message, by, at, before, also }: Omit<Commit, 'sha' | 'touched'>): Commit {
    const isSame = (one: File | undefined, other: File | undefined) => one?.sha === other?.sha && one?.mode === other?.mode
    const touched = [...new Set([...files.keys(), ...(before?.files.keys() ?? [])])].filter((path) => !isSame(files.get(path), before?.files.get(path)))
    const commit: Commit = { sha: sha1(String(++ids), message), message, by, at, touched, files, before, ...(also && { also }) }
    repo.code.git.commits.set(commit.sha, commit)
    return commit
  }
  const signed = ({ by, at }: Commit) => ({ name: by.name ?? by.login, email: `${by.login}@fabrikam.test`, date: stamp(at) })
  const commitBody = (repo: GithubRepo, commit: Commit) => ({
    sha: commit.sha, html_url: `${address}/${pathOf(repo)}/commit/${commit.sha}`, commit: { message: commit.message, author: signed(commit), committer: signed(commit), tree: { sha: treeSha(commit.files) } }, author: person(commit.by), committer: person(commit.by),
    parents: parentsOf(commit).map(({ sha }) => ({ sha })),
  })
  const none: ReadonlyMap<string, File> = new Map()

  // ── by a call ────────────────────────────────────────────────────────────────

  /** The parts of a commit, and the names of commits. */
  function git(repo: GithubRepo, { method }: SourceRequest, below: string, body: Record<string, any>, token: GithubToken): SourceAnswer | null {
    const { code } = repo
    const [, kind = '', rest = ''] = /^\/([a-z]+)(?:\/(.*))?$/.exec(below) ?? []
    const name = decodeURIComponent(rest)
    const refBody = (branch: string, { sha }: Commit) => ({ ref: `refs/heads/${branch}`, node_id: `REF_${branch}`, url: `${api}/repos/${pathOf(repo)}/git/refs/heads/${branch}`, object: { type: 'commit', sha, url: `${api}/repos/${pathOf(repo)}/git/commits/${sha}` } })
    if (method === 'GET' && kind === 'ref') {
      const branch = /^heads\/(.+)$/.exec(name)?.[1]
      const there = branch === undefined ? undefined : code.branches.get(branch)
      return there ? { status: 200, body: refBody(branch!, there) } : notFound()
    }
    if (method === 'GET') return null
    if (!more.mayWrite(token, 'contents')) return notFor(token)
    if (!more.writes(repo, token.person)) return notFound()
    if (code.isArchived) return problem(403, 'Repository was archived so is read-only.')
    if (code.branches.size === 0) return problem(409, 'Git Repository is empty.')
    const missing = (field: string) => problem(422, `Invalid request.\n\n"${field}" wasn't supplied.`)
    const protectedOne = () => problem(422, 'Repository rule violations found\n\nChanges must be made through a pull request.\n\n')
    const branch = name.replace(/^heads\//, '')
    switch (`${method} ${kind}`) {
      case 'POST blobs': {
        if (typeof body.content !== 'string') return missing('content')
        const file = more.fileOf(Buffer.from(body.content, body.encoding === 'base64' ? 'base64' : 'utf8'))
        code.git.contents.set(file.sha, file)
        return { status: 201, body: { sha: file.sha, url: `${api}/repos/${pathOf(repo)}/git/blobs/${file.sha}` } }
      }
      case 'POST trees': {
        if (!Array.isArray(body.tree)) return missing('tree')
        const all = [...[...code.branches.values()].flatMap((head) => [...historyOf(head)]), ...code.git.commits.values()]
        const base = body.base_tree === undefined ? none : (code.git.trees.get(body.base_tree) ?? all.find((one) => treeSha(one.files) === body.base_tree || one.sha === body.base_tree)?.files)
        if (!base) return notFound()
        const files = new Map(base)
        for (const one of body.tree as Array<Record<string, any>>) {
          if (typeof one.path !== 'string' || one.path === '' || one.path.split('/').some((part) => part === '' || part === '.' || part === '..' || part.toLowerCase() === '.git')) return problem(422, 'tree.path contains a malformed path component')
          if (!['100644', '100755', '040000', '160000', '120000'].includes(one.mode)) return problem(422, 'Must supply a valid tree.mode')
          if (one.sha === undefined && typeof one.content !== 'string') return problem(422, 'Must supply either tree.sha or tree.content')
          if (one.sha === null) {
            if (!files.delete(one.path)) return problem(422, 'GitRPC::BadObjectState')
            continue
          }
          const file = one.sha === undefined ? more.fileOf(new TextEncoder().encode(one.content)) : (code.git.contents.get(one.sha) ?? all.flatMap((commit) => [...commit.files.values()]).find(({ sha }) => sha === one.sha))
          if (!file) return problem(422, `tree.sha ${one.sha} is not a valid blob`)
          // a file takes the place of a folder with the same name, with everything in it
          for (const path of [...files.keys()]) if (isIn(path, one.path) || isIn(one.path, path)) files.delete(path)
          files.set(one.path, { sha: file.sha, bytes: file.bytes, ...(one.mode === '100755' && { mode: one.mode as '100755' }), ...(one.mode === '120000' && { target: Buffer.from(file.bytes).toString() }) })
        }
        const sha = treeSha(files)
        code.git.trees.set(sha, files)
        return { status: 201, body: { sha, url: `${api}/repos/${pathOf(repo)}/git/trees/${sha}`, tree: entriesOf(files, '').map(({ path, type, mode, oid }) => ({ path, type, mode: mode.toString(8).padStart(6, '0'), sha: oid })), truncated: false } }
      }
      case 'POST commits': {
        if (typeof body.message !== 'string') return missing('message')
        const files = code.git.trees.get(body.tree)
        if (!files) return problem(422, 'Tree SHA does not exist')
        const parents = ((body.parents ?? []) as string[]).map((sha) => commitAt(repo, sha))
        if (parents.includes(undefined)) return problem(422, 'Parent SHA does not exist or is not a commit object')
        const commit = made(repo, { files, message: body.message, by: token.person, at: now(), before: parents[0] ?? null, also: parents[1] ?? null })
        const { commit: said, ...one } = commitBody(repo, commit)
        return { status: 201, body: { ...said, sha: one.sha, html_url: one.html_url, parents: one.parents, url: `${api}/repos/${pathOf(repo)}/git/commits/${one.sha}` } }
      }
      case 'POST refs': {
        if (typeof body.ref !== 'string') return missing('ref')
        if (typeof body.sha !== 'string') return missing('sha')
        const [, wanted] = /^refs\/heads\/(.+)$/.exec(body.ref) ?? []
        if (wanted === undefined) return problem(422, 'Reference name is not valid: it has to begin with refs/')
        const commit = commitAt(repo, body.sha)
        if (commit?.sha !== body.sha) return problem(422, 'Object does not exist')
        if (code.branches.has(wanted)) return problem(422, 'Reference already exists')
        // a name in Git is a file, and a file cannot be a folder at the same time
        if ([...code.branches.keys()].some((there) => isIn(there, wanted) || isIn(wanted, there))) return problem(422, 'Reference update failed')
        moved(repo, wanted, commit!, token.person, now())
        inside.wrote(`${pathOf(repo)}@${wanted}`, 'branch', 'made', token.person.login)
        inside.tell('create', repo, { ref: wanted, ref_type: 'branch', master_branch: code.branch }, token.person)
        return { status: 201, body: refBody(wanted, commit!) }
      }
      case 'PATCH refs': {
        const there = code.branches.get(branch)
        if (!there) return problem(422, 'Reference does not exist')
        const commit = typeof body.sha === 'string' ? commitAt(repo, body.sha) : undefined
        if (!commit) return problem(422, 'Object does not exist')
        if (code.guarded.has(branch)) return protectedOne()
        if (body.force !== true && !historyOf(commit).has(there)) return problem(422, 'Update is not a fast forward')
        moved(repo, branch, commit, token.person, now(), body.force === true ? 'force_push' : 'push')
        inside.wrote(`${pathOf(repo)}@${branch}`, 'commit', `${commit.touched.length} files: ${commit.message}`, token.person.login)
        return { status: 200, body: refBody(branch, commit) }
      }
      case 'DELETE refs': {
        const [, tag] = /^tags\/(.+)$/.exec(name) ?? []
        if (tag !== undefined) {
          if (!code.git.tags.delete(tag)) return problem(422, 'Reference does not exist')
          inside.wrote(`${pathOf(repo)}@${tag}`, 'branch', 'tag deleted', token.person.login)
          return { status: 204 }
        }
        const there = code.branches.get(branch)
        if (!there) return problem(422, 'Reference does not exist')
        if (code.guarded.has(branch) || branch === code.branch) return problem(422, 'Cannot delete this branch')
        moved(repo, branch, null, token.person, now())
        inside.wrote(`${pathOf(repo)}@${branch}`, 'branch', 'deleted', token.person.login)
        inside.tell('delete', repo, { ref: branch, ref_type: 'branch' }, token.person)
        return { status: 204 }
      }
    }
    return null
  }

  /** Null: this part of GitHub is served elsewhere, or nowhere. */
  function answer(repo: GithubRepo, request: SourceRequest, where: string, below: string, token: GithubToken): SourceAnswer | null {
    const { method, url } = request
    const { code } = repo
    if (where === 'git' && !(method === 'GET' && below.startsWith('/trees/'))) {
      if (!more.mayRead(token, 'contents')) return notFor(token)
      return git(repo, request, below, (method === 'GET' || method === 'DELETE' ? {} : JSON.parse(new TextDecoder().decode(request.body) || '{}')) as Record<string, any>, token)
    }
    if (method !== 'GET' || !['branches', 'tags', 'activity', 'compare', 'commits'].includes(where) || /\/(?:check-runs|status)$/.test(below)) return null
    if (!more.mayRead(token, 'contents')) return notFor(token)
    if (where === 'branches' && below === '') return paged([...code.branches].sort(([a], [b]) => (a < b ? -1 : 1)), url, (page) => page.map(([name, { sha }]) => ({ name, commit: { sha, url: `${api}/repos/${pathOf(repo)}/commits/${sha}` }, protected: code.guarded.has(name) })))
    if (where === 'tags') return paged([...code.git.tags].reverse(), url, (page) => page.map(([name, { sha }]) => ({ name, commit: { sha, url: `${api}/repos/${pathOf(repo)}/commits/${sha}` }, node_id: `REF_${name}` })))
    if (where === 'activity') {
      const [ref, kind] = [url.searchParams.get('ref'), url.searchParams.get('activity_type')]
      const wanted = code.git.activity.filter((one) => (ref === null || plain(one.ref) === plain(ref)) && (kind === null || one.kind === kind))
      // it goes on after a sign that the header gives, and knows no numbers of pages
      const [size, cursor] = [Math.min(100, Number(url.searchParams.get('per_page') ?? 30)), url.searchParams.get('after')]
      const start = cursor === null ? 0 : wanted.findIndex(({ id }) => `cursor:${id}` === Buffer.from(cursor, 'base64url').toString()) + 1
      const page = wanted.slice(start, start + size)
      const next = new URL(url)
      next.searchParams.set('after', Buffer.from(`cursor:${page.at(-1)?.id}`).toString('base64url'))
      return {
        status: 200, ...(start + size < wanted.length && { headers: { link: `<${next.href}>; rel="next"` } }),
        body: page.map(({ id, ref: at, kind: activity_type, by, at: time, before, after }) => ({ id, node_id: `PSH_${id}`, before, after, ref: at, timestamp: stamp(time), activity_type, actor: person(by) })),
      }
    }
    if (where === 'compare') {
      const [from, to] = decodeURIComponent(below.slice(1)).split('...').map((name) => commitAt(repo, name))
      if (!from || !to) return notFound()
      const common = commonOf(from, to)
      if (!common) return problem(404, `No common ancestor between ${from.sha} and ${to.sha}.`)
      const [mine, theirs] = [historyOf(from), historyOf(to)]
      const ahead = [...theirs].filter((one) => !mine.has(one)).reverse()
      const behind = [...mine].filter((one) => !theirs.has(one)).length
      const isFirst = (url.searchParams.get('page') ?? '1') === '1'
      return paged(ahead, url, (page) => ({
        html_url: `${address}/${pathOf(repo)}/compare/${below.slice(1)}`, base_commit: commitBody(repo, from), merge_base_commit: commitBody(repo, common), status: ahead.length === 0 ? (behind === 0 ? 'identical' : 'behind') : behind === 0 ? 'ahead' : 'diverged',
        ahead_by: ahead.length, behind_by: behind, total_commits: ahead.length, commits: page.map((one) => commitBody(repo, one)), ...(isFirst && { files: more.changesOf(common.files, to.files).slice(0, MOST_FILES) }),
      }))
    }
    if (below !== '') {
      const commit = commitAt(repo, decodeURIComponent(below.slice(1)))
      if (!commit) return problem(422, `No commit found for SHA: ${decodeURIComponent(below.slice(1))}`)
      const files = more.changesOf(commit.before?.files ?? none, commit.files) as Array<{ additions: number; deletions: number }>
      const [additions, deletions] = [files.reduce((sum, one) => sum + one.additions, 0), files.reduce((sum, one) => sum + one.deletions, 0)]
      return paged(files, url, (page) => ({ ...commitBody(repo, commit), stats: { total: additions + deletions, additions, deletions }, files: page }))
    }
    const q = url.searchParams
    if (code.branches.size === 0) return problem(409, 'Git Repository is empty.')
    const head = commitAt(repo, q.get('sha'))
    if (!head) return notFound()
    const [way, author] = [q.get('path'), q.get('author')?.toLowerCase()]
    const wanted = [...historyOf(head)].filter((one) => (way === null || one.touched.some((path) => path === way || isIn(path, way))) && (author === undefined || one.by.login.toLowerCase() === author)
      && one.at >= Date.parse(q.get('since') ?? '1970-01-01T00:00:00Z') && one.at <= Date.parse(q.get('until') ?? '9999-01-01T00:00:00Z'))
    return paged(wanted, url, (page) => page.map((one) => commitBody(repo, one)))
  }

  // ── by GraphQL ───────────────────────────────────────────────────────────────

  function nodes(repo: GithubRepo, token: GithubToken): Record<string, unknown> {
    const { code } = repo
    const looks = <T>(what: 'contents', give: () => T): T => {
      if (!more.mayRead(token, what)) throw refusal('FORBIDDEN', `Resource not accessible by ${token.isInstalled ? 'integration' : 'personal access token'}`)
      return give()
    }
    const treeNode = (files: ReadonlyMap<string, File>, folder: string) => ({ __typename: 'Tree', id: `T_${treeSha(files, folder)}`, oid: treeSha(files, folder), entries: entriesOf(files, folder) })
    const commitNode = (commit: Commit) => ({ __typename: 'Commit', id: `C_${commit.sha}`, oid: commit.sha, message: commit.message, committedDate: stamp(commit.at), tree: () => treeNode(commit.files, '') })
    const refNode = (name: string) => {
      const commit = code.branches.get(name)
      return commit ? { id: `REF_${name}`, name, target: commitNode(commit), associatedPullRequests: (a: object) => more.pullsOf(repo, token, a, (pull) => pull.from === name && pull.label.startsWith(`${repo.owner.login}:`)) } : null
    }
    return {
      url: `${address}/${pathOf(repo)}`, isArchived: code.isArchived, isEmpty: code.branches.size === 0, defaultBranchRef: () => refNode(code.branch),
      ref: ({ qualifiedName }: { qualifiedName: string }) => looks('contents', () => refNode(plain(qualifiedName))),
      object: ({ expression = '', oid }: { expression?: string; oid?: string }) => looks('contents', () => {
        const [, ref = '', path] = /^([^:]*)(?::(.*))?$/s.exec(oid ?? expression) ?? []
        const commit = commitAt(repo, ref)
        if (!commit) return null
        if (path === undefined) return commitNode(commit)
        const file = commit.files.get(path)
        if (file) return { __typename: 'Blob', id: `B_${file.sha}`, oid: file.sha, byteSize: file.bytes.length }
        return path === '' || [...commit.files.keys()].some((one) => isIn(one, path)) ? treeNode(commit.files, path) : null
      }),
    }
  }
  return { answer, nodes, commitAt, moved, made, commitBody, treeSha }
}
export type GithubCodeParts = ReturnType<typeof codeOfGithub>
