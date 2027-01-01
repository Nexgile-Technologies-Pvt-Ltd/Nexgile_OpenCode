/**
 * A Git host in memory for the repo-sync unit tests (SPC-13 step 12): one repository with blobs, flat trees, commits,
 * branches and pull requests, counters of what was called, and faults to throw once.
 */
import type { CodeReleaseRef } from '@nexgile/shared/protocol'
import type { FirstCommit, GitBranchDeleted, GitBranches, GitFileAt, GitFileChange, GitHostClient, GitTreeEntry, RepoRef } from '../git-host.ts'
import { firstBranches, gitBlobSha, GitHostBranchMovedError, HISTORY_PAGE } from '../git-host.ts'

interface Commit {
  sha: string
  treeSha: string
  parents: string[]
  message: string
}

export interface MemoryPullRequest {
  number: number
  url: string
  head: string
  base: string
  title: string
  body: string
  state: 'open' | 'closed'
}

type Op = keyof GitHostClient

const hex = (s: string) => new Bun.CryptoHasher('sha1').update(s).digest('hex')

export class InMemoryGitHostClient implements GitHostClient {
  readonly blobs = new Map<string, Uint8Array>()
  /** tree sha → path → entry (flat: every file of the tree with its full path) */
  readonly trees = new Map<string, Map<string, GitTreeEntry>>()
  readonly commits = new Map<string, Commit>()
  readonly branches = new Map<string, string>()
  /** RPO-10: tag → commit. */
  readonly tags = new Map<string, string>()
  readonly pulls: MemoryPullRequest[] = []
  /** Calls per operation. */
  readonly calls = new Map<Op, number>()
  /** RUL-1: what `readFileAt` read, `<commit>:<path>`, in order. */
  readonly fileReads: string[] = []
  /** RUL-1: each `readFileAt` answers after this many milliseconds. */
  fileReadDelayMs = 0
  /** Blob shas read. */
  readonly blobReads: string[] = []
  private faults: Array<{ op: Op; error: Error }> = []
  /** When set, a tree listing gives only this many entries and says it is truncated (GitHub's 100,000-entry cut). */
  truncateTreesAt: number | null = null

  constructor(readonly defaultBranch = 'main', files: Record<string, string | Uint8Array> = {}) {
    const tree = this.putTree(new Map(), files)
    const sha = this.putCommit(tree, [], 'initial')
    this.branches.set(defaultBranch, sha)
  }

  /** The next call of `op` throws `error`. */
  failNext(op: Op, error: Error): void {
    this.faults.push({ op, error })
  }

  private enter(op: Op): void {
    this.calls.set(op, (this.calls.get(op) ?? 0) + 1)
    const i = this.faults.findIndex((f) => f.op === op)
    if (i >= 0) {
      const [f] = this.faults.splice(i, 1)
      throw f!.error
    }
  }

  count(op: Op): number {
    return this.calls.get(op) ?? 0
  }

  private putTree(base: Map<string, GitTreeEntry>, files: Record<string, null | string | Uint8Array | { mode: string; type: GitTreeEntry['type']; content?: string; sha?: string }>): string {
    const tree = new Map(base)
    for (const [path, f] of Object.entries(files)) {
      if (f === null) tree.delete(path)
      else if (typeof f === 'string' || f instanceof Uint8Array) {
        const bytes = typeof f === 'string' ? new TextEncoder().encode(f) : f
        const sha = gitBlobSha(bytes)
        this.blobs.set(sha, bytes)
        tree.set(path, { path, mode: '100644', type: 'blob', sha, size: bytes.byteLength })
      } else {
        const bytes = new TextEncoder().encode(f.content ?? '')
        const sha = f.type === 'blob' ? gitBlobSha(bytes) : (f.sha ?? hex(`${f.type}:${path}`))
        if (f.type === 'blob') this.blobs.set(sha, bytes)
        tree.set(path, { path, mode: f.mode, type: f.type, sha, ...(f.type === 'blob' ? { size: bytes.byteLength } : {}) })
      }
    }
    const sha = hex(`tree:${[...tree.values()].map((e) => `${e.mode} ${e.path} ${e.sha}`).sort().join('\n')}`)
    this.trees.set(sha, tree)
    return sha
  }

  private putCommit(treeSha: string, parents: string[], message: string): string {
    const sha = hex(`commit:${treeSha}:${parents.join(',')}:${message}:${this.commits.size}`)
    this.commits.set(sha, { sha, treeSha, parents, message })
    return sha
  }

  /** A person's push to `branch` (outside the export): a commit on its head changing `files` (null deletes one). */
  push(branch: string, files: Record<string, null | string | Uint8Array | { mode: string; type: GitTreeEntry['type']; content?: string; sha?: string }>, message = 'a push'): string {
    const head = this.branches.get(branch)
    const base = head ? this.trees.get(this.commits.get(head)!.treeSha)! : new Map<string, GitTreeEntry>()
    const sha = this.putCommit(this.putTree(base, files), head ? [head] : [], message)
    this.branches.set(branch, sha)
    return sha
  }

  /** The text of `path` on `branch` (a byte order mark stays), or undefined. */
  fileAt(branch: string, path: string): string | undefined {
    const head = this.branches.get(branch)
    const entry = head ? this.trees.get(this.commits.get(head)!.treeSha)!.get(path) : undefined
    return entry ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(this.blobs.get(entry.sha)!) : undefined
  }

  /** Every path of the branch's tree. */
  pathsAt(branch: string): string[] {
    const head = this.branches.get(branch)
    return head ? [...this.trees.get(this.commits.get(head)!.treeSha)!.keys()].sort() : []
  }

  /** Merges an open pull request: the base branch moves to a merge commit holding the head's tree. */
  merge(number: number): string {
    const pr = this.pulls.find((p) => p.number === number)
    if (!pr || pr.state !== 'open') throw new Error(`pull request ${number} is not open`)
    const head = this.branches.get(pr.head)!
    const sha = this.putCommit(this.commits.get(head)!.treeSha, [this.branches.get(pr.base)!, head], `Merge pull request #${number}`)
    this.branches.set(pr.base, sha)
    pr.state = 'closed'
    return sha
  }

  async getBranchHead(_repo: RepoRef, branch: string) {
    this.enter('getBranchHead')
    const sha = this.branches.get(branch)
    return sha ? { commitSha: sha, treeSha: this.commits.get(sha)!.treeSha } : null
  }

  async getCommit(_repo: RepoRef, sha: string) {
    this.enter('getCommit')
    const c = this.commits.get(sha)
    return c ? { commitSha: c.sha, treeSha: c.treeSha } : null
  }

  async parentsOf(_repo: RepoRef, sha: string) {
    return this.commits.get(sha)?.parents.slice() ?? null
  }

  async textOfCommit(_repo: RepoRef, sha: string) {
    const c = this.commits.get(sha)
    return c ? { message: c.message, author: null } : null
  }

  async mergeBaseOf(_repo: RepoRef, a: string, b: string) {
    this.enter('mergeBaseOf')
    const before = (from: string) => {
      const seen = new Set<string>()
      for (const queue = [from]; queue.length > 0; ) {
        const sha = queue.shift()!
        if (seen.has(sha)) continue
        seen.add(sha)
        queue.push(...(this.commits.get(sha)?.parents ?? []))
      }
      return seen
    }
    const ofB = before(b)
    return [...before(a)].find((sha) => ofB.has(sha)) ?? null
  }

  async getReleaseCommit(_repo: RepoRef, { type, name }: CodeReleaseRef) {
    this.enter('getReleaseCommit')
    const sha = type === 'branch' ? this.branches.get(name) : type === 'tag' ? this.tags.get(name) : [...this.commits.keys()].find((k) => k.startsWith(name))
    const c = sha ? this.commits.get(sha) : undefined
    return c ? { commitSha: c.sha, treeSha: c.treeSha } : null
  }

  async readTree(_repo: RepoRef, treeSha: string): Promise<GitTreeEntry[]> {
    this.enter('readTree')
    const tree = this.trees.get(treeSha)
    if (!tree) throw new Error(`no tree ${treeSha}`)
    return [...tree.values()].map((e) => ({ ...e }))
  }

  async readTreeListing(_repo: RepoRef, treeSha: string): Promise<{ entries: GitTreeEntry[]; truncated: boolean }> {
    this.enter('readTreeListing')
    const tree = this.trees.get(treeSha)
    if (!tree) throw new Error(`no tree ${treeSha}`)
    const all = [...tree.values()].map((e) => ({ ...e }))
    const cut = this.truncateTreesAt
    return cut !== null && all.length > cut ? { entries: all.slice(0, cut), truncated: true } : { entries: all, truncated: false }
  }

  async readBlob(_repo: RepoRef, sha: string): Promise<Uint8Array> {
    this.enter('readBlob')
    this.blobReads.push(sha)
    const b = this.blobs.get(sha)
    if (!b) throw new Error(`no blob ${sha}`)
    return b
  }

  async readFileAt(_repo: RepoRef, commitSha: string, path: string, maxBytes: number): Promise<GitFileAt | null> {
    this.fileReads.push(`${commitSha}:${path}`)
    if (this.fileReadDelayMs > 0) await Bun.sleep(this.fileReadDelayMs)
    this.enter('readFileAt')
    const commit = this.commits.get(commitSha)
    const entry = commit ? this.trees.get(commit.treeSha)!.get(path) : undefined
    if (!entry || entry.type !== 'blob' || entry.mode === '120000') return null
    const bytes = this.blobs.get(entry.sha)!
    return { sha: entry.sha, bytes: bytes.byteLength > maxBytes ? null : bytes }
  }

  async historyPage(_repo: RepoRef, sha: string, cursor: string | null) {
    this.enter('historyPage')
    if (!this.commits.has(sha)) return null
    const seen = new Set([sha])
    for (const c of seen) for (const p of this.commits.get(c)?.parents ?? []) seen.add(p)
    // the later one was made later
    const order = [...this.commits.keys()]
    const all = [...seen].map((c) => order.indexOf(c)).sort((a, b) => b - a)
    const from = Number(cursor ?? 0)
    return { commits: all.slice(from, from + HISTORY_PAGE).map((i) => ({ sha: order[i]!, at: new Date(i * 60_000) })), next: from + HISTORY_PAGE < all.length ? String(from + HISTORY_PAGE) : null }
  }

  async createCommit(_repo: RepoRef, c: { parentSha: string; baseTreeSha: string; files: GitFileChange[]; deleted?: readonly string[]; message: string }) {
    this.enter('createCommit')
    const base = this.trees.get(c.baseTreeSha)
    if (!base) throw new Error(`no tree ${c.baseTreeSha}`)
    const tree = this.putTree(base, { ...Object.fromEntries((c.deleted ?? []).map((path) => [path, null])), ...Object.fromEntries(c.files.map((f) => [f.path, f.content])) })
    return { commitSha: this.putCommit(tree, [c.parentSha], c.message) }
  }

  async firstCommit(_repo: RepoRef, c: FirstCommit): Promise<void> {
    this.enter('firstCommit')
    if (this.branches.size > 0) throw new GitHostBranchMovedError(c.branch)
    this.push(c.branch, { [c.path]: c.text }, c.message)
  }

  async listBranches(_repo: RepoRef, max: number): Promise<GitBranches> {
    this.enter('listBranches')
    return firstBranches([...this.branches].map(([name, commitSha]) => ({ name, commitSha })), max)
  }

  async deleteBranch(_repo: RepoRef, branch: string, commitSha: string): Promise<GitBranchDeleted> {
    this.enter('deleteBranch')
    const head = this.branches.get(branch)
    if (head !== commitSha) return head ? 'moved' : 'gone'
    this.branches.delete(branch)
    return 'deleted'
  }

  async createBranch(_repo: RepoRef, branch: string, commitSha: string): Promise<void> {
    this.enter('createBranch')
    if (this.branches.has(branch)) throw new Error(`branch ${branch} exists`)
    this.branches.set(branch, commitSha)
  }

  async updateBranch(_repo: RepoRef, branch: string, commitSha: string): Promise<'updated' | 'not_fast_forward'> {
    this.enter('updateBranch')
    const head = this.branches.get(branch)
    if (!head || !this.commits.get(commitSha)?.parents.includes(head)) return 'not_fast_forward'
    this.branches.set(branch, commitSha)
    return 'updated'
  }

  async findOpenPullRequest(_repo: RepoRef, head: string, base: string) {
    this.enter('findOpenPullRequest')
    const pr = this.pulls.find((p) => p.state === 'open' && p.head === head && p.base === base)
    return pr ? { number: pr.number, url: pr.url } : null
  }

  async openPullRequest(_repo: RepoRef, pr: { head: string; base: string; title: string; body: string }) {
    this.enter('openPullRequest')
    const number = this.pulls.length + 1
    const url = `https://github.test/acme/specs/pull/${number}`
    this.pulls.push({ ...pr, number, url, state: 'open' })
    return { number, url }
  }

  async closePullRequest(_repo: RepoRef, number: number): Promise<void> {
    this.pulls.find((p) => p.number === number)!.state = 'closed'
  }
  async updatePullRequestBody(_repo: RepoRef, number: number, body: string): Promise<void> {
    this.enter('updatePullRequestBody')
    const pr = this.pulls.find((p) => p.number === number)
    if (!pr) throw new Error(`no pull request ${number}`)
    pr.body = body
  }
}
