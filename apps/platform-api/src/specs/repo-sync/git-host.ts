/**
 * The Git host an export writes to and an import reads from (SPC-13 step 12). `GitHubHostClient` talks to GitHub's
 * REST API (or OPS-01's fake, through `GITHUB_API_URL`) with an installation token of PLT-05's `spec_export` set,
 * asked per export or import and never stored. A 401 (the hour-long token expired) asks PLT-05 for a new token once
 * and sends the call again. RUN-19's `GitLabHostClient` (gitlab-host-client.ts) is the same interface over a GitLab
 * connection (PLT-06): it reads only the folders it is given (`roots`) and commits onto the branch it is given.
 *
 * `InMemoryGitHostClient` (`__tests__/memory-host.ts`) keeps one repository in memory for the unit tests.
 */
import { GitHubAuthError, GitHubNotFoundError, GitHubRequestError, parseComparison, type CommitChanges, type GitHubClient, type GitHubRequest } from '../../modules/git/github/client.ts'

export interface RepoRef {
  orgId: string
  /** The connected repository (`spec_project_repositories.id`). */
  repositoryId: string
  owner: string
  name: string
}

export interface GitTreeEntry {
  path: string
  /** `100644`, `100755`, `120000` (a symlink), `160000` (a submodule), `040000`. */
  mode: string
  type: 'blob' | 'tree' | 'commit'
  sha: string
  size?: number
}

/** One page of a tree, with the place the next one starts at (null after the last). */
export interface TreePage {
  entries: GitTreeEntry[]
  next: string | null
}

/** A file that differs between two commits: its mode at the later one, or null when it is not there any more. */
export interface ChangedTreeFile {
  path: string
  mode: string | null
}

export interface GitFileChange {
  path: string
  content: string | Uint8Array
}

/** RUL-1: a file of a commit. */
export interface GitFileAt {
  /** Its Git blob; null when it was too large to be read. */
  sha: string | null
  /** Its bytes; null when it is larger than the caller reads. */
  bytes: Uint8Array | null
}

export interface GitHostClient {
  /** The branch's head commit and its tree; null when the branch does not exist. */
  getBranchHead(repo: RepoRef, branch: string): Promise<{ commitSha: string; treeSha: string } | null>
  /** The commit's tree; null when the commit does not exist. */
  getCommit(repo: RepoRef, sha: string): Promise<{ commitSha: string; treeSha: string } | null>
  /**
   * Every entry of a tree, recursively; a tree too large for one read fails. `roots`: only the entries under these
   * folders are needed (a host that lists by folder reads just those; GitHub reads the whole tree in one call).
   */
  readTree(repo: RepoRef, treeSha: string, roots?: readonly string[]): Promise<GitTreeEntry[]>
  /**
   * The entries of a tree, recursively, as far as one read goes: `truncated` when the host stopped early (GitHub's
   * recursive tree stops at 100,000 entries or 7 MB), so a path not listed may still be there (SPC-09's link checks).
   */
  readTreeListing(repo: RepoRef, treeSha: string, roots?: readonly string[]): Promise<{ entries: GitTreeEntry[]; truncated: boolean }>
  readBlob(repo: RepoRef, sha: string): Promise<Uint8Array>
  /**
   * RPO-2.1: one page of a commit's whole tree, for a host that gives it in pages (GitLab). `cursor` is null for the first
   * page, else the `next` of the page before; null when the commit has no tree. A host without it answers
   * `readTreeListing` in one call (GitHub). `design-docs/tree-store.ts` reads and keeps the pages.
   */
  readTreePage?(repo: RepoRef, commitSha: string, cursor: string | null): Promise<TreePage | null>
  /**
   * RPO-2.1: the files that differ between two commits, whatever their history (a host with `readTreePage`); those that are
   * gone come first, a rename is one that is gone and one that came. `truncated`: there are more. Null when either commit
   * is not there.
   */
  changedFiles?(repo: RepoRef, from: string, to: string): Promise<{ files: ChangedTreeFile[]; truncated: boolean } | null>
  /** RPO-2.1: a file's blob and size at a commit, for a tree entry whose blob is not known; null when it is not there. */
  blobAt?(repo: RepoRef, commitSha: string, path: string): Promise<{ sha: string; size: number | null } | null>
  /** `readBlob` that stops at `maxBytes` (null): for a host whose tree does not tell the size of a file. */
  readBlobUpTo?(repo: RepoRef, sha: string, maxBytes: number): Promise<Uint8Array | null>
  /**
   * RUL-1: one file as it is at a commit, in one call (two for a file over 1 MB on GitHub), without the repository's
   * tree; null when the commit has no file there (a folder, a symlink or a submodule is none) or is not known itself.
   */
  readFileAt(repo: RepoRef, commitSha: string, path: string, maxBytes: number): Promise<GitFileAt | null>
  /**
   * Blobs, a tree on `baseTreeSha` and one commit with `parentSha` as its parent. `branch` is where the commit goes:
   * GitHub makes a commit on no branch (`createBranch` and `updateBranch` move the branch to it next), GitLab commits
   * onto the branch (a new one from `parentSha`, or one whose head is still `parentSha`: `GitHostBranchMovedError`
   * otherwise). `roots` are the folders the files are under.
   */
  createCommit(
    repo: RepoRef,
    c: { parentSha: string; baseTreeSha: string; files: GitFileChange[]; message: string; branch?: string; roots?: readonly string[] },
  ): Promise<{ commitSha: string }>
  createBranch(repo: RepoRef, branch: string, commitSha: string): Promise<void>
  /** Moves the branch without force: a branch that moved meanwhile is not overwritten. */
  updateBranch(repo: RepoRef, branch: string, commitSha: string): Promise<'updated' | 'not_fast_forward'>
  findOpenPullRequest(repo: RepoRef, head: string, base: string): Promise<{ number: number; url: string } | null>
  openPullRequest(repo: RepoRef, pr: { head: string; base: string; title: string; body: string }): Promise<{ number: number; url: string }>
  updatePullRequestBody(repo: RepoRef, number: number, body: string): Promise<void>
  /** Refuses before anything is written when the credential cannot write (a GitLab token without the `api` scope). */
  assertCanWrite?(repo: RepoRef): Promise<void>
  /** A pull request's state, for the daily follow-up of hosts without a webhook (GitLab); null when there is none. */
  readPullRequest?(repo: RepoRef, number: number): Promise<{ state: 'open' | 'closed' | 'merged'; branch: string; mergeCommitSha: string | null } | null>
  /**
   * BRN-3.2: the files changed from the merge base of `base` and `head` to `head` (renames with their old path), at
   * most GitHub's 300 or GitLab's 3,000 (`truncated`: more may have changed); null when either commit is not there (a
   * force push took it away). SYNC-1.1's `get_push_changes` also reads the commits counted and each file's line counts
   * and diff.
   */
  compareCommits?(repo: RepoRef, base: string, head: string): Promise<CommitChanges | null>
  /** RPL-4: when the newest commit of `ref` that changed `path` (a file or folder) was made; null when none did. */
  lastChangeOf?(repo: RepoRef, ref: string, path: string): Promise<Date | null>
}

/** A blob's bytes, or null when it is larger than `maxBytes`. */
export async function blobUpTo(host: GitHostClient, repo: RepoRef, sha: string, maxBytes: number): Promise<Uint8Array | null> {
  if (host.readBlobUpTo) return host.readBlobUpTo(repo, sha, maxBytes)
  const bytes = await host.readBlob(repo, sha)
  return bytes.byteLength > maxBytes ? null : bytes
}

/** Someone pushed to the branch an export commits onto (GitLab's commit goes on the branch itself). */
export class GitHostBranchMovedError extends Error {
  override readonly name = 'GitHostBranchMovedError'
  constructor(readonly branch: string) {
    super(`The branch ${branch} moved since it was read.`)
  }
}

/** Git's blob id of `content`: sha1 of `blob <size>\0<content>`, as `git hash-object` gives it. */
export function gitBlobSha(content: string | Uint8Array): string {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content
  const hasher = new Bun.CryptoHasher('sha1')
  hasher.update(`blob ${bytes.byteLength}\0`)
  hasher.update(bytes)
  return hasher.digest('hex')
}

const enc = encodeURIComponent
const SHA = /^[0-9a-f]{40,64}$/
/** The largest text a tree entry carries inline (`content`); a larger file is sent as a blob first. */
export const INLINE_TREE_BYTES = 256 * 1024

/** A token for the repository: `fresh` after a 401 asks PLT-05 again instead of using the cached one. */
export type TokenSource = (opts: { fresh: boolean }) => Promise<string>

export class GitHubHostClient implements GitHostClient {
  constructor(
    private readonly client: GitHubClient,
    private readonly token: TokenSource,
    private readonly rateLimitKey: string,
  ) {}

  private async call<T>(repo: RepoRef, req: Omit<GitHubRequest, 'auth' | 'path' | 'rateLimitKey'> & { path: string }): Promise<T> {
    const path = `/repos/${enc(repo.owner)}/${enc(repo.name)}${req.path}`
    const send = async (fresh: boolean) => (await this.client.request<T>({ ...req, path, auth: { kind: 'token', token: await this.token({ fresh }) }, rateLimitKey: this.rateLimitKey })).data
    try {
      return await send(false)
    } catch (err) {
      if (err instanceof GitHubAuthError && err.status === 401) return send(true)
      throw err
    }
  }

  async getBranchHead(repo: RepoRef, branch: string): Promise<{ commitSha: string; treeSha: string } | null> {
    try {
      const b = await this.call<{ commit?: { sha?: unknown; commit?: { tree?: { sha?: unknown } } } }>(repo, { endpoint: 'repos.branch', path: `/branches/${enc(branch)}` })
      const commitSha = b.commit?.sha
      const treeSha = b.commit?.commit?.tree?.sha
      if (typeof commitSha !== 'string' || !SHA.test(commitSha) || typeof treeSha !== 'string' || !SHA.test(treeSha)) throw new GitHubRequestError('repos.branch', 200, 'the branch has no commit and tree', false)
      return { commitSha, treeSha }
    } catch (err) {
      if (err instanceof GitHubNotFoundError) return null
      throw err
    }
  }

  async compareCommits(repo: RepoRef, base: string, head: string): Promise<CommitChanges | null> {
    if (!SHA.test(base) || !SHA.test(head)) throw new TypeError('compareCommits takes two commit ids')
    try {
      // the files are on the first page; one commit a page keeps the answer small (total_commits still counts them all)
      const body = await this.call<unknown>(repo, { endpoint: 'repos.compare', path: `/compare/${base}...${head}`, query: { per_page: 1 } })
      return parseComparison('repos.compare', body, { details: true })
    } catch (err) {
      if (err instanceof GitHubNotFoundError) return null
      throw err
    }
  }

  async lastChangeOf(repo: RepoRef, ref: string, path: string): Promise<Date | null> {
    try {
      const list = await this.call<Array<{ commit?: { committer?: { date?: unknown } | null } }>>(repo, { endpoint: 'repos.commits', path: '/commits', query: { sha: ref, path, per_page: 1 } })
      const date = Array.isArray(list) ? list[0]?.commit?.committer?.date : undefined
      const at = typeof date === 'string' ? new Date(date) : null
      return at && !Number.isNaN(at.getTime()) ? at : null
    } catch (err) {
      if (err instanceof GitHubNotFoundError) return null
      throw err
    }
  }

  async getCommit(repo: RepoRef, sha: string): Promise<{ commitSha: string; treeSha: string } | null> {
    try {
      const c = await this.call<{ sha?: unknown; tree?: { sha?: unknown } }>(repo, { endpoint: 'git.commit', path: `/git/commits/${enc(sha)}` })
      if (typeof c.sha !== 'string' || typeof c.tree?.sha !== 'string') throw new GitHubRequestError('git.commit', 200, 'the commit has no tree', false)
      return { commitSha: c.sha, treeSha: c.tree.sha }
    } catch (err) {
      if (err instanceof GitHubNotFoundError) return null
      throw err
    }
  }

  async readTree(repo: RepoRef, treeSha: string): Promise<GitTreeEntry[]> {
    const t = await this.readTreeListing(repo, treeSha)
    if (t.truncated) throw new GitHubRequestError('git.tree', 200, 'the tree is too large for one read (GitHub truncated it)', false)
    return t.entries
  }

  async readTreeListing(repo: RepoRef, treeSha: string): Promise<{ entries: GitTreeEntry[]; truncated: boolean }> {
    const t = await this.call<{ tree?: Array<{ path?: unknown; mode?: unknown; type?: unknown; sha?: unknown; size?: unknown }>; truncated?: unknown }>(repo, {
      endpoint: 'git.tree',
      path: `/git/trees/${enc(treeSha)}`,
      query: { recursive: 1 },
    })
    const entries = (Array.isArray(t.tree) ? t.tree : [])
      .filter((e) => typeof e.path === 'string' && typeof e.sha === 'string' && (e.type === 'blob' || e.type === 'tree' || e.type === 'commit'))
      .map((e) => ({ path: e.path as string, mode: String(e.mode ?? ''), type: e.type as GitTreeEntry['type'], sha: e.sha as string, ...(typeof e.size === 'number' ? { size: e.size } : {}) }))
    return { entries, truncated: t.truncated === true }
  }

  async readBlob(repo: RepoRef, sha: string): Promise<Uint8Array> {
    const b = await this.call<{ content?: unknown; encoding?: unknown }>(repo, { endpoint: 'git.blob', path: `/git/blobs/${enc(sha)}` })
    if (typeof b.content !== 'string') throw new GitHubRequestError('git.blob', 200, 'the blob has no content', false)
    if (b.encoding === 'base64') return Uint8Array.from(Buffer.from(b.content.replace(/\s+/g, ''), 'base64'))
    return new TextEncoder().encode(b.content)
  }

  async readFileAt(repo: RepoRef, commitSha: string, path: string, maxBytes: number): Promise<GitFileAt | null> {
    if (!SHA.test(commitSha)) throw new TypeError('readFileAt takes a commit id')
    let f: { type?: unknown; sha?: unknown; size?: unknown; content?: unknown; encoding?: unknown }
    try {
      // the `object` type answers a folder as one object too, and a file of 1 to 100 MB with its size and no content
      f = await this.call(repo, { endpoint: 'repos.contents', path: `/contents/${path.split('/').map(enc).join('/')}`, query: { ref: commitSha }, accept: 'application/vnd.github.object+json' })
    } catch (err) {
      if (err instanceof GitHubNotFoundError) return null
      throw err
    }
    if (f.type !== 'file') return null
    if (typeof f.sha !== 'string' || !SHA.test(f.sha)) throw new GitHubRequestError('repos.contents', 200, 'the file has no blob', false)
    if (typeof f.size === 'number' && f.size > maxBytes) return { sha: f.sha, bytes: null }
    if (f.encoding === 'base64' && typeof f.content === 'string') return { sha: f.sha, bytes: Uint8Array.from(Buffer.from(f.content.replace(/\s+/g, ''), 'base64')) }
    return { sha: f.sha, bytes: await this.readBlob(repo, f.sha) }
  }

  async createCommit(repo: RepoRef, c: { parentSha: string; baseTreeSha: string; files: GitFileChange[]; message: string }): Promise<{ commitSha: string }> {
    // Text up to 256 KB goes inline in the tree (one call for most exports); larger or binary content as a blob first.
    const entries: Array<{ path: string; mode: string; type: 'blob'; sha: string } | { path: string; mode: string; type: 'blob'; content: string }> = []
    for (const f of c.files) {
      if (typeof f.content === 'string' && Buffer.byteLength(f.content, 'utf8') <= INLINE_TREE_BYTES) {
        entries.push({ path: f.path, mode: '100644', type: 'blob', content: f.content })
        continue
      }
      const content = Buffer.from(typeof f.content === 'string' ? new TextEncoder().encode(f.content) : f.content).toString('base64')
      const blob = await this.call<{ sha?: unknown }>(repo, { endpoint: 'git.blob.create', method: 'POST', path: '/git/blobs', json: { content, encoding: 'base64' } })
      if (typeof blob.sha !== 'string') throw new GitHubRequestError('git.blob.create', 201, 'GitHub gave no blob sha', false)
      entries.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha })
    }
    const tree = await this.call<{ sha?: unknown }>(repo, { endpoint: 'git.tree.create', method: 'POST', path: '/git/trees', json: { base_tree: c.baseTreeSha, tree: entries } })
    if (typeof tree.sha !== 'string') throw new GitHubRequestError('git.tree.create', 201, 'GitHub gave no tree sha', false)
    const commit = await this.call<{ sha?: unknown }>(repo, { endpoint: 'git.commit.create', method: 'POST', path: '/git/commits', json: { message: c.message, tree: tree.sha, parents: [c.parentSha] } })
    if (typeof commit.sha !== 'string') throw new GitHubRequestError('git.commit.create', 201, 'GitHub gave no commit sha', false)
    return { commitSha: commit.sha }
  }

  async createBranch(repo: RepoRef, branch: string, commitSha: string): Promise<void> {
    await this.call(repo, { endpoint: 'git.ref.create', method: 'POST', path: '/git/refs', json: { ref: `refs/heads/${branch}`, sha: commitSha } })
  }

  async updateBranch(repo: RepoRef, branch: string, commitSha: string): Promise<'updated' | 'not_fast_forward'> {
    try {
      await this.call(repo, { endpoint: 'git.ref.update', method: 'PATCH', path: `/git/refs/heads/${branch.split('/').map(enc).join('/')}`, json: { sha: commitSha, force: false } })
      return 'updated'
    } catch (err) {
      // GitHub answers 422 "Update is not a fast forward" without force
      if (err instanceof GitHubRequestError && err.status === 422) return 'not_fast_forward'
      throw err
    }
  }

  async findOpenPullRequest(repo: RepoRef, head: string, base: string): Promise<{ number: number; url: string } | null> {
    const list = await this.call<Array<{ number?: unknown; html_url?: unknown; head?: { ref?: unknown }; base?: { ref?: unknown } }>>(repo, {
      endpoint: 'pulls.list',
      path: '/pulls',
      query: { head: `${repo.owner}:${head}`, base, state: 'open', per_page: 10 },
    })
    const pr = (Array.isArray(list) ? list : []).find((p) => p.head?.ref === head && p.base?.ref === base && typeof p.number === 'number')
    return pr ? { number: pr.number as number, url: String(pr.html_url ?? '') } : null
  }

  async openPullRequest(repo: RepoRef, pr: { head: string; base: string; title: string; body: string }): Promise<{ number: number; url: string }> {
    const made = await this.call<{ number?: unknown; html_url?: unknown }>(repo, { endpoint: 'pulls.create', method: 'POST', path: '/pulls', json: pr })
    if (typeof made.number !== 'number') throw new GitHubRequestError('pulls.create', 201, 'GitHub gave no pull request number', false)
    return { number: made.number, url: String(made.html_url ?? '') }
  }

  async updatePullRequestBody(repo: RepoRef, number: number, body: string): Promise<void> {
    await this.call(repo, { endpoint: 'pulls.update', method: 'PATCH', path: `/pulls/${number}`, json: { body } })
  }
}
