/**
 * What was merged into a repository's default branch, for platform-api (PAS-1, protocol/merged-work.ts,
 * docs/cloud/code-history.md "What was merged").
 *
 * The runner's clones have every commit and folder but only the contents that were checked out, and nothing here reads a
 * content: paths come from the folders alone, so an answer fetches nothing but the branch and the tags, and only when the
 * reading begins.
 */
import { getAgentIgnoreChecker } from '@nexgile/shared/ignore'
import { isSecretsExempt, isSensitiveFile } from '@nexgile/shared/agent/sensitive-files'
import { MERGED_WORK_LIMITS as L, requestNumberIn, type MergedRelease, type MergedWork, type MergedWorkAnswer, type MergedWorkNone, type MergedWorkRequest } from '@nexgile/shared/protocol'
import { namesWithAddresses } from '@nexgile/spec-model/change-reason'
import { oneByOne, written } from './answers.ts'
import { git, type GitRun } from './git.ts'

/** Where the question's repository is in this process. */
export interface MergedWorkRepository {
  root: string
  workspaceRootPath: string
  defaultBranch: string
  /** Arguments for `git` where it talks to the remote. */
  fetchSettings: readonly string[]
  log?(fields: { result: string; seconds: number; works: number }): void
}

const FETCH_MS = 90_000
const READ_MS = 90_000
/** What one Git command may write: the commits that a merge brought can be a whole other repository. */
const LOG_BYTES = 48 * 1024 * 1024
const PATHS_BYTES = 32 * 1024 * 1024
/** Pieces of work whose files are read in one command. */
const FILES_AT_ONCE = 100
/** A pull request that is made of so many others is a branch that joins them, not a piece of work of its own. */
const JOINS_FROM = 2
const REQUEST_JOINS_FROM = 5
/** Branches in branches in branches: deeper ones are one piece of work. */
const DEEPEST = 50
/** Commits in a row that have to be older than the day that somebody named: one with a wrong clock ends nothing. */
const OLDER_IN_A_ROW = 10
/** Our own copy of the repository's tags: those of the clone stay as they are. */
const TAGS = 'refs/nexgile/tags'

interface Commit {
  id: string
  parents: string[]
  writtenAt: string
  at: string
  message: string
}

class Ended extends Error {
  constructor(readonly code: MergedWorkNone) {
    super(code)
  }
}

/** One reading at a time in this process, as every question about the history. */
export function answerMergedWorkRequest(at: MergedWorkRepository, request: MergedWorkRequest): Promise<MergedWorkAnswer> {
  return oneByOne(async () => {
    const started = Date.now()
    const ended = (result: string, works = 0) => at.log?.({ result, seconds: (Date.now() - started) / 1000, works })
    try {
      const answer = await new Reading(at, request).answer()
      ended('answered', answer.works.length)
      return answer
    } catch (error) {
      if (!(error instanceof Ended)) throw error
      ended(error.code)
      return { state: 'none', code: error.code }
    }
  })
}

class Reading {
  private readonly people = new Set<string>()
  private readonly signal = AbortSignal.timeout(READ_MS + FETCH_MS)

  constructor(private readonly at: MergedWorkRepository, private readonly asked: MergedWorkRequest) {}

  private async run(args: readonly string[], input?: string, maxBytes = LOG_BYTES): Promise<GitRun> {
    const run = await git(this.at.root, args, { signal: this.signal, maxBytes, ...(input === undefined ? {} : { input }) })
    if (run.stopped === 'time') throw new Ended('time')
    return run
  }

  private async text(args: readonly string[]): Promise<string | null> {
    const run = await this.run(args)
    return run.ok ? run.out.toString('utf8') : null
  }

  async answer(): Promise<Extract<MergedWorkAnswer, { state: 'answered' }>> {
    const { cursor, most } = this.asked
    const head = cursor ? null : await this.newest()
    const from = cursor?.commit ?? head!
    if (cursor && !(await this.has(from))) throw new Ended('commit_not_found')
    const until = this.asked.until && (await this.has(this.asked.until)) ? this.asked.until : null
    const line = await this.mainLine(from, until, most)
    const { works, next } = await this.worksOf(line, until)
    const skip = cursor?.skip ?? 0
    const shown = works.slice(skip, skip + most)
    return {
      state: 'answered',
      head,
      works: await this.withFiles(shown),
      next: works.length > skip + most ? { commit: from, skip: skip + most } : next === null ? null : { commit: next, skip: 0 },
      releases: cursor ? [] : await this.releases(),
      people: [...this.people].slice(0, 5_000),
    }
  }

  private async has(commit: string): Promise<boolean> {
    return (await this.run(['cat-file', '-e', `${commit}^{commit}`])).ok
  }

  /** The newest commit of the default branch, fetched now. */
  private async newest(): Promise<string> {
    const { defaultBranch, fetchSettings, root } = this.at
    const remote = `refs/remotes/origin/${defaultBranch}`
    if ((await this.text(['config', '--get', 'remote.origin.url']))?.trim()) {
      const run = await git(root, [...fetchSettings, 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--recurse-submodules=no', 'origin', `+refs/heads/${defaultBranch}:${remote}`, `+refs/tags/*:${TAGS}/*`], { signal: AbortSignal.timeout(FETCH_MS) })
      if (!run.ok) {
        // an empty repository has no such branch, which is no fault
        const listed = await git(root, [...fetchSettings, 'ls-remote', '--heads', 'origin'], { signal: AbortSignal.timeout(FETCH_MS), maxBytes: LOG_BYTES })
        throw new Ended(listed.ok && !listed.out.toString('utf8').split('\n').some(line => line.endsWith(`\trefs/heads/${defaultBranch}`)) ? 'empty' : 'unreachable')
      }
    }
    for (const ref of [remote, `refs/heads/${defaultBranch}`]) {
      const commit = (await this.text(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]))?.trim()
      if (commit) return commit
    }
    throw new Ended('empty')
  }

  private async releases(): Promise<MergedRelease[]> {
    const out = await this.text(['for-each-ref', '--sort=-creatordate', '--format=%(refname)%09%(creatordate:iso-strict)', TAGS, 'refs/tags'])
    const found = new Map<string, string>()
    for (const line of (out ?? '').split('\n')) {
      const [ref, at] = line.split('\t')
      const name = ref!.replace(/^refs\/(?:nexgile\/)?tags\//, '')
      if (name && at && !found.has(name)) found.set(name, at)
    }
    return [...found].slice(0, L.releases).map(([name, at]) => ({ name: name.slice(0, 200), at }))
  }

  /** The commits that the branch itself went through, the newest first, and one more than are read. */
  private async mainLine(from: string, until: string | null, most: number): Promise<string[]> {
    const { since } = this.asked
    const out = await this.text(['log', '--first-parent', `--max-count=${most + OLDER_IN_A_ROW}`, '--format=%H %ct', from, ...(until ? [`^${until}`] : []), '--'])
    if (out === null) throw new Ended('unreachable')
    const line = out.split('\n').filter(Boolean).map(one => one.split(' ')).map(([id, seconds]) => ({ id: id!, at: Number(seconds) * 1000 }))
    const day = since ? Date.parse(`${since}T00:00:00Z`) : null
    const end = day === null ? -1 : line.findIndex((_, i) => line.slice(i, i + OLDER_IN_A_ROW).every(one => one.at < day))
    const ids = line.map(one => one.id)
    return end >= 0 && end <= most ? [...ids.slice(0, end), STOP] : ids.slice(0, most + 1)
  }

  /** The pieces of work of the first commits of `line`, the newest first, and the commit with which the next answer begins. */
  private async worksOf(line: readonly string[], until: string | null): Promise<{ works: MergedWork[]; next: string | null }> {
    const most = this.asked.most
    const isOver = line.at(-1) === STOP
    const ids = isOver ? line.slice(0, -1) : line
    if (ids.length === 0) return { works: [], next: null }
    for (let take = Math.min(most, ids.length); ; take = Math.ceil(take / 2)) {
      const after = ids[take] ?? null
      const commits = await this.commits(ids[0]!, after ?? (isOver ? await this.parentOf(ids[take - 1]!) : null), until)
      if (commits === null && take > 1) continue
      // of one merge that brought more than fits only itself is known
      const known = commits ?? (await this.commitsAlone([ids[0]!]))
      return { works: worksOf(ids.slice(0, take), known, this.at.defaultBranch), next: after }
    }
  }

  private async parentOf(commit: string): Promise<string | null> {
    return (await this.text(['rev-parse', '--verify', '--quiet', `${commit}^1`]))?.trim() || null
  }

  /** What `from` has and `after` does not; null when it is more than one command may write. */
  private async commits(from: string, after: string | null, until: string | null): Promise<Map<string, Commit> | null> {
    const run = await this.run([...LOG, '--topo-order', from, ...[after, until].flatMap(id => (id ? [`^${id}`] : [])), '--'])
    if (run.stopped === 'size') return null
    if (!run.ok) throw new Ended('unreachable')
    return this.read(run.out)
  }

  private async commitsAlone(ids: readonly string[]): Promise<Map<string, Commit>> {
    return this.read((await this.run([...LOG, '--no-walk=unsorted', ...ids, '--'])).out)
  }

  private read(out: Buffer): Map<string, Commit> {
    const commits = new Map<string, Commit>()
    for (const one of out.toString('utf8').split('\0')) {
      const parts = one.split('\x1f')
      const [id, parents, writtenAt, at, author, authorMail, committer, committerMail] = parts
      if (!id || committerMail === undefined) continue
      const message = parts.slice(8).join('\x1f')
      this.add([author, authorMail, committer, committerMail, ...[...message.matchAll(TRAILER)].flatMap(([, who]) => /^([^<]*)(?:<([^>]*)>)?$/.exec(who!.trim())?.slice(1) ?? []), ...namesWithAddresses(message.slice(0, L.messageChars))])
      commits.set(id, { id, parents: parents!.split(' ').filter(Boolean), writtenAt: writtenAt!, at: at!, message })
    }
    return commits
  }

  private add(names: ReadonlyArray<string | undefined>): void {
    for (const name of names) if (name?.trim() && !HOSTS.test(name.trim()) && !/^noreply@/i.test(name.trim())) this.people.add(name.trim().slice(0, 200))
  }

  /** Adds the files, and takes out what agents may not read. */
  private async withFiles(works: MergedWork[]): Promise<MergedWork[]> {
    const { root, workspaceRootPath } = this.at
    const paths = new Map<string, string[] | null>()
    for (let i = 0; i < works.length; i += FILES_AT_ONCE) await this.pathsOf(works.slice(i, i + FILES_AT_ONCE).map(work => work.commit), paths)
    const checker = getAgentIgnoreChecker({ workspaceRootPath, workingDirectory: root })
    const hidden = new Map<string, boolean>()
    const isHidden = (path: string) => {
      let is = hidden.get(path)
      if (is === undefined) hidden.set(path, (is = checker.isIgnored(path, { cwd: root }) || isSensitiveFile(path, root, { exempt: isSecretsExempt })))
      return is
    }
    return works.map(work => {
      const all = paths.get(work.commit)
      if (!all) return { ...work, fileCount: all === null ? null : 0 }
      const shown = all.filter(path => !isHidden(path))
      if (all.length > 0 && shown.length === 0) return { ...work, message: '', subjects: [], isHidden: true }
      return { ...work, files: spread(shown, L.files).map(path => path.slice(0, L.fileChars)), fileCount: shown.length }
    })
  }

  /** The paths that each commit changed against its first parent; null for one that changed more than can be read. */
  private async pathsOf(ids: readonly string[], into: Map<string, string[] | null>): Promise<void> {
    if (ids.length === 0) return
    const run = await this.run(['log', '--no-walk=unsorted', '--stdin', '--no-renames', '--diff-merges=first-parent', '--name-only', '-z', '--format=%x02%H'], `${ids.join('\n')}\n`, PATHS_BYTES)
    if (!run.ok && run.stopped !== 'size') throw new Ended('unreachable')
    if (run.stopped === 'size') {
      if (ids.length === 1) into.set(ids[0]!, null)
      else {
        const half = Math.ceil(ids.length / 2)
        await this.pathsOf(ids.slice(0, half), into)
        await this.pathsOf(ids.slice(half), into)
      }
      return
    }
    let at: string[] | null = null
    for (const part of run.out.toString('utf8').split('\0')) {
      if (part.startsWith('\x02')) into.set(part.slice(1).trim(), (at = []))
      else if (at && part.trim()) at.push(part.replace(/^\n/, ''))
    }
  }
}

/** The end of a main line that a day cut off: what comes after it is older. */
const STOP = 'stop'
const LOG = ['log', '-z', '--no-patch', '--format=%H%x1f%P%x1f%aI%x1f%cI%x1f%an%x1f%ae%x1f%cn%x1f%ce%x1f%B'] as const
const TRAILER = /^[ \t]*[A-Za-z][A-Za-z-]*-by:[ \t]*(.+)$/gim
/** Accounts of the hosts that commits made on their pages are written by. */
const HOSTS = /^(?:github|gitlab)$/i

/** `count` of the values, from all over the list: the first folders by name would say little about a large change. */
function spread<T>(values: readonly T[], count: number): T[] {
  if (values.length <= count) return [...values]
  return Array.from({ length: count }, (_, i) => values[Math.floor((i * values.length) / count)]!)
}

const subjectOf = (message: string) => message.split('\n').find(line => line.trim())?.trim() ?? ''
/** A merge that only brought the branch up to date: no work. */
const isBackMerge = (message: string, branch: string) => {
  const found = /^Merge (?:remote-tracking )?(?:branch|branches) '([^']+)'/.exec(subjectOf(message))
  return found !== null && [branch, 'main', 'master', 'develop', 'trunk'].includes(found[1]!.replace(/^(?:refs\/remotes\/)?(?:origin|upstream)\//, ''))
}

/**
 * Pieces of work from the commits of a branch: `line`, the newest first, are those that the branch itself went through, and
 * `commits` has them with everything that they brought. Pure.
 *
 * What a merge brought is what no older commit of the branch had. When that is a branch of merges itself (a release, the
 * branch that everybody works on), the pieces of work are the merges in it.
 */
export function worksOf(line: readonly string[], commits: ReadonlyMap<string, Commit>, branch: string): MergedWork[] {
  return inTurn(line, commits, new Set(line), branch, 0)
}

/** The oldest first, so that commits belong to the merge that brought them in first, also when a later branch was made from theirs. */
function inTurn(line: readonly string[], commits: ReadonlyMap<string, Commit>, taken: Set<string>, branch: string, depth: number): MergedWork[] {
  const groups: MergedWork[][] = []
  for (let i = line.length - 1; i >= 0; i--) {
    const commit = commits.get(line[i]!)
    if (commit) groups.push(worksOfOne(commit, commits, taken, branch, depth))
  }
  return groups.reverse().flat()
}

function worksOfOne(commit: Commit, commits: ReadonlyMap<string, Commit>, taken: Set<string>, branch: string, depth: number): MergedWork[] {
  const brought = new Set<string>()
  const chain: string[] = []
  for (const side of commit.parents.slice(1)) {
    const own: string[] = []
    // what the side itself went through, the newest first
    for (let at = commits.get(side); at && !taken.has(at.id) && !brought.has(at.id); at = commits.get(at.parents[0] ?? '')) {
      own.push(at.id)
      brought.add(at.id)
    }
    chain.push(...own)
    const walk = own.flatMap(one => commits.get(one)!.parents.slice(1))
    while (walk.length > 0) {
      const next = commits.get(walk.pop()!)
      if (!next || taken.has(next.id) || brought.has(next.id)) continue
      brought.add(next.id)
      walk.push(...next.parents)
    }
  }
  const request = requestNumberIn(commit.message)
  const works = chain.filter(one => {
    const { message, parents } = commits.get(one)!
    return requestNumberIn(message) !== null || (parents.length > 1 && !isBackMerge(message, branch))
  })
  const isJoin = depth < DEEPEST && works.length >= (request === null ? JOINS_FROM : REQUEST_JOINS_FROM)
  const work = workOf(commit, commits, brought, isJoin ? chain.length : 0, request)
  if (!isJoin) {
    for (const one of brought) taken.add(one)
    return [work]
  }
  for (const one of chain) taken.add(one)
  return [work, ...inTurn(chain, commits, taken, branch, depth + 1)]
}

function workOf(commit: Commit, commits: ReadonlyMap<string, Commit>, brought: ReadonlySet<string>, joins: number, request: number | null): MergedWork {
  const plain = joins > 0 ? [] : [...brought].map(id => commits.get(id)!).filter(one => one.parents.length < 2)
  const subjects = [...new Set(plain.sort((a, b) => Date.parse(a.writtenAt) - Date.parse(b.writtenAt)).map(one => written(subjectOf(one.message)).slice(0, L.subjectChars)).filter(Boolean))]
  return {
    commit: commit.id,
    writtenAt: commit.writtenAt,
    at: commit.at,
    message: written(commit.message).slice(0, L.messageChars),
    request,
    isMerge: commit.parents.length > 1,
    joins,
    commits: Math.max(1, plain.length),
    subjects: spread(subjects, L.subjects),
    files: [],
    fileCount: 0,
    isHidden: false,
  }
}
