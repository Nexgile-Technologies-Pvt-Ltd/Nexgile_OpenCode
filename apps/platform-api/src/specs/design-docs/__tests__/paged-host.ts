/**
 * RPO-2.1: a Git host in memory that lists files in pages of 100, as GitLab does, with every page and comparison it was
 * asked for, and faults for the next calls. Only the calls that read are there; one a test does not expect throws.
 */
import { gitBlobSha, type ChangedTreeFile, type GitHostClient, type GitTreeEntry, type RepoRef, type TreePage } from '../../repo-sync/git-host.ts'

export const PAGE_ENTRIES = 100

export class PagedHost implements Pick<GitHostClient, 'getBranchHead' | 'getCommit' | 'readTreePage' | 'changedFiles' | 'blobAt'> {
  private readonly commits = new Map<string, Map<string, string>>()
  private readonly tokens = new Map<string, number>()
  head = ''
  /** `<commit's first 8> <page from 1>`, in order; a call that failed is in `failed` instead. */
  readonly pages: string[] = []
  readonly failed: string[] = []
  readonly compared: string[] = []
  readonly blobs: string[] = []
  private faults: Array<{ op: 'page' | 'compare' | 'head'; after: number; error: Error; times: number }> = []
  /** The next comparisons answer as cut. */
  cutComparisons = false
  /** The pages (from 1) that say that the host did not give all of them (RPO-6). */
  readonly cutPages = new Set<number>()
  /** Called before a page is answered (a push meanwhile, a worker that dies). */
  onPage: ((page: number) => void | Promise<void>) | null = null

  /** The commit becomes the default branch's head. `files`: path to text. */
  commit(files: Map<string, string>, name = `commit ${this.commits.size + 1}`): string {
    const sha = new Bun.CryptoHasher('sha1').update(name).digest('hex')
    this.commits.set(sha, files)
    this.head = sha
    return sha
  }

  /** `after` calls of `op` from now work, then `times` fail with `error`. */
  fail(op: 'page' | 'compare' | 'head', error: Error, o: { after?: number; times?: number } = {}): void {
    this.faults.push({ op, after: o.after ?? 0, error, times: o.times ?? 1 })
  }

  private enter(op: 'page' | 'compare' | 'head'): void {
    const f = this.faults.find((x) => x.op === op)
    if (!f) return
    if (f.after > 0) return void f.after--
    if (--f.times === 0) this.faults.splice(this.faults.indexOf(f), 1)
    throw f.error
  }

  entries(commitSha: string): GitTreeEntry[] {
    const files = this.commits.get(commitSha)!
    const folders = new Set<string>()
    for (const path of files.keys()) for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) folders.add(path.slice(0, i))
    return [
      ...[...folders].map((path): GitTreeEntry => ({ path, mode: '040000', type: 'tree', sha: gitBlobSha(`tree ${path}`) })),
      ...[...files].map(([path, text]): GitTreeEntry => ({ path, mode: '100644', type: 'blob', sha: gitBlobSha(text) })),
    ].sort((a, b) => (a.path < b.path ? -1 : 1))
  }

  private lists = new Map<string, GitTreeEntry[]>()

  async readTreePage(_ref: RepoRef, commitSha: string, cursor: string | null): Promise<TreePage | null> {
    const at = cursor === null ? 0 : (this.tokens.get(cursor) ?? -1)
    const label = `${commitSha.slice(0, 8)} ${at / PAGE_ENTRIES + 1}`
    await this.onPage?.(at / PAGE_ENTRIES + 1)
    try {
      this.enter('page')
    } catch (err) {
      this.failed.push(label)
      throw err
    }
    if (!this.commits.has(commitSha) || this.commits.get(commitSha)!.size === 0) return null
    if (at < 0) throw new Error(`no such page token: ${cursor}`)
    this.pages.push(label)
    let list = this.lists.get(commitSha)
    if (!list) this.lists.set(commitSha, (list = this.entries(commitSha)))
    const more = at + PAGE_ENTRIES < list.length
    const next = `t:${commitSha}/${at + PAGE_ENTRIES}`
    if (more) this.tokens.set(next, at + PAGE_ENTRIES)
    return { entries: list.slice(at, at + PAGE_ENTRIES), next: more ? next : null, ...(this.cutPages.has(at / PAGE_ENTRIES + 1) ? { truncated: true } : {}) }
  }

  async getBranchHead(): Promise<{ commitSha: string; treeSha: string } | null> {
    this.enter('head')
    return this.head ? { commitSha: this.head, treeSha: this.head } : null
  }

  async getCommit(_ref: RepoRef, sha: string): Promise<{ commitSha: string; treeSha: string } | null> {
    return this.commits.has(sha) ? { commitSha: sha, treeSha: sha } : null
  }

  async changedFiles(_ref: RepoRef, from: string, to: string): Promise<{ files: ChangedTreeFile[]; truncated: boolean } | null> {
    this.compared.push(`${from.slice(0, 8)} ${to.slice(0, 8)}`)
    this.enter('compare')
    const a = this.commits.get(from)
    const b = this.commits.get(to)
    if (!a || !b) return null
    const files: ChangedTreeFile[] = [
      ...[...a.keys()].filter((p) => !b.has(p)).map((path) => ({ path, mode: null })),
      ...[...b].filter(([p, text]) => a.get(p) !== text).map(([path]) => ({ path, mode: '100644' })),
    ]
    return this.cutComparisons ? { files: files.slice(0, 1), truncated: true } : { files, truncated: false }
  }

  async blobAt(_ref: RepoRef, commitSha: string, path: string): Promise<{ sha: string; size: number | null } | null> {
    this.blobs.push(path)
    const text = this.commits.get(commitSha)?.get(path)
    return text === undefined ? null : { sha: gitBlobSha(text), size: Buffer.byteLength(text) }
  }

  client(): GitHostClient {
    return this as unknown as GitHostClient
  }
}
