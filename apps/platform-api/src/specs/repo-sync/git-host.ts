/**
 * The Git host an export writes to and an import reads from (SPC-13 step 12). `GitHubHostClient` talks to GitHub's
 * REST API (or OPS-01's fake, through `GITHUB_API_URL`) with an installation token of PLT-05's `spec_export` set,
 * asked per export or import and never stored. A 401 (the hour-long token expired) asks PLT-05 for a new token once
 * and sends the call again. RUN-19's `GitLabHostClient` (gitlab-host-client.ts) is the same interface over a GitLab
 * connection (PLT-06): it reads only the folders it is given (`roots`) and commits onto the branch it is given.
 *
 * `InMemoryGitHostClient` (`__tests__/memory-host.ts`) keeps one repository in memory for the unit tests.
 */
import { wholeText } from '@nexgile/db'
import type { CodeReleaseRef } from '@nexgile/shared/protocol'
import { GitHubAuthError, GitHubError, GitHubNotFoundError, GitHubRequestError, parseComparison, type CommitChanges, type GitHubClient, type GitHubRequest } from '../../modules/git/github/client.ts'
import type { GitRelayProblem } from '../../relay/git-errors.ts'
import { whenOf } from './followed-request.ts'
import { TreeParts } from './tree-parts.ts'

/** What a reference or a tag object of GitHub points at. */
interface GitObject {
  object?: { type?: unknown; sha?: unknown }
}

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
  /** The host did not give all of this page (a single folder with more than GitHub's 100,000 entries). */
  truncated?: boolean
}

/** RPO-15: some commits of a history, with the time each was made. */
export interface HistoryPage {
  commits: Array<{ sha: string; at: Date }>
  next: string | null
}

/** Commits of one page of a history. */
export const HISTORY_PAGE = 100

/** What is known of the tree of an earlier commit, for a host that reads one folder by folder. */
export interface KnownTree {
  /** The tree of the folder at `path`. */
  folder(path: string): string | undefined
  /** Every entry below the folder. */
  below(path: string): GitTreeEntry[]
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

/** One commit to make. */
export interface NewGitCommit {
  parentSha: string
  baseTreeSha: string
  /** New and changed files. */
  files: GitFileChange[]
  /** STU-11: files that go. Each of them is there at the parent: most hosts refuse a commit that takes away what is not there. */
  deleted?: readonly string[]
  message: string
  branch?: string
  roots?: readonly string[]
}

/** The first commit of a repository that has none (BLD-8): one file with text. */
export interface FirstCommit {
  branch: string
  path: string
  text: string
  message: string
}

/** What became of a pull request. */
export interface PullRequestState {
  state: 'open' | 'closed' | 'merged'
  branch: string
  /** The newest commit of its branch; of a merged one, the commit that was merged, whatever came to the branch later. */
  headSha: string | null
  mergeCommitSha: string | null
  /** Its description, as the host has it. */
  body: string
}

/** STU-11: what a commit says, and the name its author gave: Git takes any name, so it proves nobody. */
export interface GitCommitText {
  message: string
  author: string | null
}
/** RPL-4: the commit that changed a path last, and when it was made. */
export interface GitLastChange {
  commitSha: string
  at: Date | null
}
export const lastChange = (commitSha: unknown, date: unknown): GitLastChange | null => {
  if (typeof commitSha !== 'string' || !SHA.test(commitSha)) return null
  const at = typeof date === 'string' || typeof date === 'number' ? new Date(date) : null
  return { commitSha, at: at && !Number.isNaN(at.getTime()) ? at : null }
}
/** Characters of a commit's text that are read. */
const COMMIT_TEXT_CHARS = 10_000
const COMMIT_AUTHOR_CHARS = 200
export const commitTextOf = (message: unknown, author: unknown): GitCommitText => ({
  message: typeof message === 'string' ? wholeText(message.slice(0, COMMIT_TEXT_CHARS)).trimEnd() : '',
  author: typeof author === 'string' && author.trim() !== '' ? wholeText(author.trim().slice(0, COMMIT_AUTHOR_CHARS)) : null,
})

/** RUL-1: a file of a commit. */
export interface GitFileAt {
  /** Its Git blob; null when it was too large to be read. */
  sha: string | null
  /** Its bytes; null when it is larger than the caller reads. */
  bytes: Uint8Array | null
}

/** DBR-3.2: what was written at the host about a change: a pull request (GitLab's merge request) or an issue. */
export interface HostChangeText {
  /** `#45`; `!45` for a merge request. */
  name: string
  title: string
  body: string
  url: string | null
  /** What people said on it, oldest first. */
  comments: string[]
  /** The accounts and names of who wrote these texts: only so that they can be taken out of them. */
  people: string[]
}
/** PAS-1: a pull request (merge request) that was merged, as the host's list has it: without comments. */
export interface HostMergedRequest extends HostChangeText {
  number: number
  mergedAt: Date
  /** What it became on the branch, where the host says so: the merge, the one commit, or the last of its own. Bitbucket gives the first 12 characters of the id. */
  commit: string | null
}
export interface MergedRequestsPage {
  requests: HostMergedRequest[]
  next: string | null
}
/** Requests of one page. */
export const MERGED_REQUESTS_PAGE = 100
/** The number of a page, from a cursor that this module gave. */
export function pageNumberOf(cursor: string | null, first = 1): number {
  const page = Number(cursor ?? first)
  if (!Number.isSafeInteger(page) || page < first) throw new TypeError('the cursor is not one of a list of pull requests')
  return page
}
/** Comments of one pull request, and characters of one text: more is not read. */
export const CHANGE_COMMENTS_MAX = 20
const CHANGE_TEXT_CHARS = 50_000
export const changeText = (text: unknown): string => (typeof text === 'string' ? text.slice(0, CHANGE_TEXT_CHARS) : '')

/** BLD-8: a branch and the commit that it is at. */
export interface GitBranch {
  name: string
  commitSha: string
}
export interface GitBranches {
  branches: GitBranch[]
  /** The repository has more. */
  truncated: boolean
}
/** Branches in one answer of a host. */
export const BRANCHES_PAGE = 100
/** What became of a branch that shall go: `moved` is at another commit by now, and stays. */
export type GitBranchDeleted = 'deleted' | 'gone' | 'moved'

export interface GitHostClient {
  /** RPO-9: of a repository behind a relay, why the relay last did not pass a call on; null when it did, and without a relay. */
  readonly relayProblem?: GitRelayProblem | null
  /** Throws the host's 404 when the repository itself is not there, or the credential does not see it: asked after a branch was not found. */
  assertReadable?(repo: RepoRef): Promise<void>
  /** The branch's head commit and its tree; null when the branch does not exist. */
  getBranchHead(repo: RepoRef, branch: string): Promise<{ commitSha: string; treeSha: string } | null>
  /** The commit's tree; null when the commit does not exist. */
  getCommit(repo: RepoRef, sha: string): Promise<{ commitSha: string; treeSha: string } | null>
  /** RPO-10: the commit a release names now, and its tree; null when the host has no such branch, tag or commit. */
  getReleaseCommit(repo: RepoRef, ref: CodeReleaseRef): Promise<{ commitSha: string; treeSha: string } | null>
  /**
   * Every entry of a tree, recursively; a tree too large for one read fails. `roots`: only the entries under these
   * folders are needed (a host that lists by folder reads just those; GitHub reads the whole tree in one call). `files`:
   * single paths that are needed too when they stand beside the folders, such as a design document with a path of its own.
   */
  readTree(repo: RepoRef, treeSha: string, roots?: readonly string[], files?: readonly string[]): Promise<GitTreeEntry[]>
  /**
   * The entries of a tree, recursively, as far as one read goes: `truncated` when the host stopped early (GitHub's
   * recursive tree stops at 100,000 entries or 7 MB), so a path not listed may still be there (SPC-09's link checks;
   * `readTreePart` has the rest).
   */
  readTreeListing(repo: RepoRef, treeSha: string, roots?: readonly string[], files?: readonly string[]): Promise<{ entries: GitTreeEntry[]; truncated: boolean }>
  readBlob(repo: RepoRef, sha: string): Promise<Uint8Array>
  /**
   * RPO-2.1: one page of a commit's whole tree, for a host that gives it in pages (GitLab). `cursor` is null for the first
   * page, else the `next` of the page before; null when the commit has no tree. A host without it answers
   * `readTreeListing` in one call (GitHub). `design-docs/tree-store.ts` reads and keeps the pages.
   */
  readTreePage?(repo: RepoRef, commitSha: string, cursor: string | null): Promise<TreePage | null>
  /**
   * RPO-6: the same for a host that gives a whole tree in one call and stops early at a large one (GitHub): the tree
   * folder by folder, each as far down as one call goes. A folder that `known`, an earlier commit's tree, has with the same
   * tree is copied from there. Only for a tree that `readTreeListing` did not give whole.
   */
  readTreePart?(repo: RepoRef, commitSha: string, cursor: string | null, known: () => Promise<KnownTree | null>): Promise<TreePage | null>
  /**
   * RPO-2.1: the files that differ between two commits, whatever their history (a host with `readTreePage`); those that are
   * gone come first, a rename is one that is gone and one that came. `truncated`: there are more. Null when either commit
   * is not there.
   */
  changedFiles?(repo: RepoRef, from: string, to: string): Promise<{ files: ChangedTreeFile[]; truncated: boolean } | null>
  /**
   * RPO-3.3: only the paths of the same, for a host whose comparison does not tell a file from a link (Azure DevOps), so that
   * no tree can be made of it.
   */
  changedPaths?(repo: RepoRef, from: string, to: string): Promise<{ paths: string[]; truncated: boolean } | null>
  /**
   * RPO-11: the entries of one folder of a commit (`''` is the root), without those of the folders in it, for a host with
   * `readTreePage`; null when it is no folder there.
   */
  readFolder?(repo: RepoRef, commitSha: string, path: string): Promise<GitTreeEntry[] | null>
  /**
   * What is at one path of a commit (a file, a link, a folder or a submodule), without the repository's tree, for a host
   * whose one list of a large repository is cut (GitHub); null when nothing is there.
   */
  pathAt?(repo: RepoRef, commitSha: string, path: string): Promise<GitTreeEntry | null>
  /**
   * PRQ-9: what is at these paths of a tree, each with its mode, for a host whose `readTreeListing` always reads the whole tree (GitHub): the folders on the way
   * to them, one by one. A path at which nothing is does not come. `truncated`: a folder is too large to be listed whole.
   */
  entriesAt?(repo: RepoRef, treeSha: string, paths: readonly string[]): Promise<{ entries: GitTreeEntry[]; truncated: boolean }>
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
   * otherwise). `roots` are the folders most of the files are under; one beside them is looked for by its path.
   */
  createCommit(repo: RepoRef, c: NewGitCommit): Promise<{ commitSha: string }>
  createBranch(repo: RepoRef, branch: string, commitSha: string): Promise<void>
  /** BLD-8: makes the first commit of a repository without one, and the branch with it. `GitHostBranchMovedError` when somebody was faster. */
  firstCommit(repo: RepoRef, c: FirstCommit): Promise<void>
  /** BLD-8: the branches with their commits, in the order of the host, at most `max`. */
  listBranches(repo: RepoRef, max: number): Promise<GitBranches>
  /** BLD-8: takes the branch away while it is still at `commitSha`: what somebody pushed since is not lost. */
  deleteBranch(repo: RepoRef, branch: string, commitSha: string): Promise<GitBranchDeleted>
  /** Moves the branch without force: a branch that moved meanwhile is not overwritten. */
  updateBranch(repo: RepoRef, branch: string, commitSha: string): Promise<'updated' | 'not_fast_forward'>
  findOpenPullRequest(repo: RepoRef, head: string, base: string): Promise<{ number: number; url: string } | null>
  openPullRequest(repo: RepoRef, pr: { head: string; base: string; title: string; body: string }): Promise<{ number: number; url: string }>
  updatePullRequestBody(repo: RepoRef, number: number, body: string): Promise<void>
  /** BLD-9: closes one that is open, without merging it. Its branch stays. */
  closePullRequest(repo: RepoRef, number: number): Promise<void>
  /** Refuses before anything is written when the credential cannot write (a GitLab token without the `api` scope). */
  assertCanWrite?(repo: RepoRef): Promise<void>
  /** A pull request's state; null when there is none. */
  readPullRequest?(repo: RepoRef, number: number): Promise<PullRequestState | null>
  /**
   * BRN-3.2: the files changed from the merge base of `base` and `head` to `head` (renames with their old path), at
   * most GitHub's 300 or the others' 3,000 (`truncated`: more may have changed); null when either commit is not there (a
   * force push took it away). SYNC-1.1's `get_push_changes` also reads the commits counted and each file's line counts
   * and diff: a host that gives no diffs (Azure DevOps) makes those of the first `diffs` files, none when it is left out.
   */
  compareCommits?(repo: RepoRef, base: string, head: string, opts?: { diffs?: number }): Promise<CommitChanges | null>
  /** RPO-14: the commits a commit came after, the first one first (none for a branch's first commit); null when it is not there. */
  parentsOf?(repo: RepoRef, commitSha: string): Promise<string[] | null>
  /** STU-11: what a commit says and who wrote it; null when it is not there. */
  textOfCommit?(repo: RepoRef, commitSha: string): Promise<GitCommitText | null>
  /** RPO-14: the last commit that both have; null when they have none, or when either is not there. */
  mergeBaseOf?(repo: RepoRef, a: string, b: string): Promise<string | null>
  /**
   * RPO-15: a commit and those before it, the newest first, some at a time. `cursor` is null for the first page, else the `next`
   * of the page before (null after the last); null when the commit is not there.
   */
  historyPage?(repo: RepoRef, commitSha: string, cursor: string | null): Promise<HistoryPage | null>
  /** RPL-4: the newest commit of `ref` that changed `path` (a file or folder); null when none did. */
  lastChangeOf?(repo: RepoRef, ref: string, path: string): Promise<GitLastChange | null>
  /**
   * DBR-3.2: the pull requests that brought a commit in, merged ones first and at most `max`, each with its first
   * `CHANGE_COMMENTS_MAX` comments of people. Empty for a commit without one, or that the host does not know.
   */
  pullRequestsOf?(repo: RepoRef, commitSha: string, max: number): Promise<HostChangeText[]>
  /** DBR-3.2: an issue, or a merge request of GitLab, by the number people name it by, without its comments; null when there is none that everybody with the repository may read. */
  readIssue?(repo: RepoRef, kind: 'issue' | 'merge_request', number: number): Promise<HostChangeText | null>
  /**
   * PAS-1: the pull requests that were merged, those that changed last first, some at a time. `since`: only those that were
   * merged after it. `cursor` is null for the first page, else the `next` of the page before.
   */
  mergedRequests?(repo: RepoRef, since: Date | null, cursor: string | null): Promise<MergedRequestsPage>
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
/** A type of GitHub's `/contents/` as a tree's entry has it. */
const ENTRY_OF: Record<string, Pick<GitTreeEntry, 'mode' | 'type'>> = {
  file: { mode: '100644', type: 'blob' },
  symlink: { mode: '120000', type: 'blob' },
  submodule: { mode: '160000', type: 'commit' },
  dir: { mode: '040000', type: 'tree' },
}
/** What `/contents/` answers for one path. */
interface GitHubContents {
  type?: unknown
  sha?: unknown
  size?: unknown
  content?: unknown
  encoding?: unknown
}
/** The commit ids among what a host answered. */
/** The branches of a list, without those that have no name or no commit. */
export const branchesOf = (list: ReadonlyArray<{ name: unknown; commit: unknown }>): GitBranch[] =>
  list.flatMap(({ name, commit }) => (typeof name === 'string' && name !== '' && typeof commit === 'string' && SHA.test(commit) ? [{ name, commitSha: commit }] : []))
export const firstBranches = (branches: GitBranch[], max: number): GitBranches => ({ branches: branches.slice(0, max), truncated: branches.length > max })
export const commitIds = (values: readonly unknown[]): string[] => values.filter((v): v is string => typeof v === 'string' && SHA.test(v))

/** A page of a history from what a host lists; one without a time that can be read counts as made with the one before it. */
export function historyOf(list: ReadonlyArray<{ sha: unknown; date: unknown }>, next: string | null): HistoryPage {
  let last = new Date(0)
  const commits = list.flatMap(({ sha, date }) => {
    const at = typeof date === 'string' ? new Date(date) : last
    if (!Number.isNaN(at.getTime())) last = at
    return commitIds([sha]).map((id) => ({ sha: id, at: last }))
  })
  return { commits, next }
}
/** The largest text a tree entry carries inline (`content`); a larger file is sent as a blob first. */
export const INLINE_TREE_BYTES = 256 * 1024
/** Entries, and bytes of their inline text, of one request that makes a tree. */
export const TREE_PORTION = { entries: 500, bytes: 4 * 1024 * 1024 } as const

/** `entries` in their order, in portions of one request each; one portion at least. */
export function treePortions<E extends { path: string; content?: string }>(entries: readonly E[]): E[][] {
  const out: E[][] = [[]]
  let bytes = 0
  for (const entry of entries) {
    const size = entry.content === undefined ? 0 : Buffer.byteLength(entry.content, 'utf8')
    if (out.at(-1)!.length > 0 && (out.at(-1)!.length >= TREE_PORTION.entries || bytes + size > TREE_PORTION.bytes)) {
      out.push([])
      bytes = 0
    }
    out.at(-1)!.push(entry)
    bytes += size
  }
  return out
}

/**
 * GitHub's recursive tree stops at so many entries, or at 7 MB of its JSON: some 25,000 files with long paths. A folder
 * whose earlier tree was clearly larger is not asked for whole again.
 */
const RECURSIVE_MAX_ENTRIES = 100_000
const RECURSIVE_CLEARLY_OVER_BYTES = 9 * 1024 * 1024
/** Of an entry beside its path: the mode, the type, the id, the size and the address. */
const ENTRY_JSON_BYTES = 200
const wasCut = (entries: readonly GitTreeEntry[]): boolean =>
  entries.length >= RECURSIVE_MAX_ENTRIES || entries.length * ENTRY_JSON_BYTES + entries.reduce((sum, e) => sum + e.path.length, 0) > RECURSIVE_CLEARLY_OVER_BYTES

/** A token for the repository: `fresh` after a 401 asks PLT-05 again instead of using the cached one. */
export type TokenSource = (opts: { fresh: boolean }) => Promise<string>

/** A pull request, an issue or a comment, as far as it is read. */
interface GitHubText {
  number?: unknown
  title?: unknown
  body?: unknown
  html_url?: unknown
  merged_at?: unknown
  updated_at?: unknown
  merge_commit_sha?: unknown
  user?: { login?: unknown; type?: unknown } | null
}
const byPerson = (t: GitHubText) => t.user?.type !== 'Bot'
const loginOf = (t: GitHubText) => (typeof t.user?.login === 'string' && byPerson(t) ? [t.user.login] : [])
const githubText = (t: GitHubText): HostChangeText => ({ name: `#${t.number}`, title: changeText(t.title), body: changeText(t.body), url: typeof t.html_url === 'string' ? t.html_url : null, comments: [], people: loginOf(t) })

export class GitHubHostClient implements GitHostClient {
  readTreePart?: NonNullable<GitHostClient['readTreePart']>

  constructor(
    private readonly client: GitHubClient,
    private readonly token: TokenSource,
    private readonly rateLimitKey: string,
    /** `parts`: a tree that GitHub cuts may be read folder by folder (`specs.code_areas`). */
    opts: { parts?: boolean } = {},
  ) {
    if (!opts.parts) return
    const parts = new TreeParts({
      list: (repo, treeSha, recursive) => this.listTree(repo, treeSha, recursive),
      rootOf: async (repo, commitSha) => (await this.getCommit(repo, commitSha))?.treeSha ?? null,
      wasCut,
      badCursor: () => new GitHubRequestError('git.tree', 422, 'the list has no such place to go on from', false),
    })
    this.readTreePart = (repo, commitSha, cursor, known) => parts.read(repo, commitSha, cursor, known)
  }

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

  async assertReadable(repo: RepoRef): Promise<void> {
    await this.call(repo, { endpoint: 'repos.get', path: '' })
  }

  async getBranchHead(repo: RepoRef, branch: string): Promise<{ commitSha: string; treeSha: string } | null> {
    try {
      const b = await this.call<{ name?: unknown; commit?: { sha?: unknown; commit?: { tree?: { sha?: unknown } } } }>(repo, { endpoint: 'repos.branch', path: `/branches/${enc(branch)}` })
      // GitHub sends whoever asks for the earlier name of a renamed branch on to the present one, for as long as no other branch takes that name
      if (typeof b.name === 'string' && b.name !== branch) return null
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

  async parentsOf(repo: RepoRef, commitSha: string): Promise<string[] | null> {
    if (!SHA.test(commitSha)) throw new TypeError('parentsOf takes a commit id')
    try {
      const c = await this.call<{ parents?: unknown }>(repo, { endpoint: 'git.commit', path: `/git/commits/${commitSha}` })
      return Array.isArray(c.parents) ? commitIds(c.parents.map((p: { sha?: unknown } | null) => p?.sha)) : null
    } catch (err) {
      if (err instanceof GitHubNotFoundError) return null
      throw err
    }
  }

  async mergeBaseOf(repo: RepoRef, a: string, b: string): Promise<string | null> {
    if (!SHA.test(a) || !SHA.test(b)) throw new TypeError('mergeBaseOf takes two commit ids')
    try {
      // the files are on the first page only, and nothing here needs them
      const c = await this.call<{ merge_base_commit?: { sha?: unknown } }>(repo, { endpoint: 'repos.compare', path: `/compare/${a}...${b}`, query: { per_page: 1, page: 2 } })
      return commitIds([c.merge_base_commit?.sha])[0] ?? null
    } catch (err) {
      if (err instanceof GitHubNotFoundError) return null
      throw err
    }
  }

  async historyPage(repo: RepoRef, commitSha: string, cursor: string | null): Promise<HistoryPage | null> {
    if (!SHA.test(commitSha)) throw new TypeError('historyPage takes a commit id')
    const page = Number(cursor ?? 1)
    try {
      const body = await this.call<unknown>(repo, { endpoint: 'repos.commits', path: '/commits', query: { sha: commitSha, per_page: HISTORY_PAGE, page } })
      const list = (Array.isArray(body) ? body : []) as Array<{ sha?: unknown; commit?: { committer?: { date?: unknown } | null } | null } | null>
      return historyOf(list.map((c) => ({ sha: c?.sha, date: c?.commit?.committer?.date })), list.length < HISTORY_PAGE ? null : String(page + 1))
    } catch (err) {
      if (err instanceof GitHubNotFoundError) return null
      throw err
    }
  }

  async lastChangeOf(repo: RepoRef, ref: string, path: string): Promise<GitLastChange | null> {
    try {
      const list = await this.call<Array<{ sha?: unknown; commit?: { committer?: { date?: unknown } | null } }>>(repo, { endpoint: 'repos.commits', path: '/commits', query: { sha: ref, path, per_page: 1 } })
      const last = Array.isArray(list) ? list[0] : undefined
      return lastChange(last?.sha, last?.commit?.committer?.date)
    } catch (err) {
      if (err instanceof GitHubNotFoundError) return null
      throw err
    }
  }

  /** A list, or nothing where GitHub has none: an unknown commit is a 422, and a repository without issues has no comments. */
  private async texts(repo: RepoRef, endpoint: string, path: string, perPage: number): Promise<GitHubText[]> {
    try {
      const list = await this.call<unknown>(repo, { endpoint, path, query: { per_page: perPage } })
      return Array.isArray(list) ? list.filter((e): e is GitHubText => e !== null && typeof e === 'object') : []
    } catch (err) {
      if (err instanceof GitHubNotFoundError || (err instanceof GitHubError && (err.status === 410 || err.status === 422))) return []
      throw err
    }
  }

  async pullRequestsOf(repo: RepoRef, commitSha: string, max: number): Promise<HostChangeText[]> {
    if (!SHA.test(commitSha)) throw new TypeError('pullRequestsOf takes a commit id')
    const found = await this.texts(repo, 'repos.commit_pulls', `/commits/${commitSha}/pulls`, 20)
    const pulls = found.filter((p) => Number.isSafeInteger(p.number)).sort((a, b) => Number(Boolean(b.merged_at)) - Number(Boolean(a.merged_at)))
    return Promise.all(
      pulls.slice(0, max).map(async (p) => {
        // 50: those of bots (checks, coverage, previews) say no reason and are often the first ones
        const said = (await this.texts(repo, 'issues.comments', `/issues/${p.number}/comments`, 50)).filter(byPerson)
        const inCode = said.length < CHANGE_COMMENTS_MAX ? (await this.texts(repo, 'pulls.comments', `/pulls/${p.number}/comments`, 50)).filter(byPerson) : []
        const comments = [...said, ...inCode].slice(0, CHANGE_COMMENTS_MAX)
        return { ...githubText(p), comments: comments.map((c) => changeText(c.body)), people: [p, ...comments].flatMap(loginOf) }
      }),
    )
  }

  async mergedRequests(repo: RepoRef, since: Date | null, cursor: string | null): Promise<MergedRequestsPage> {
    const page = pageNumberOf(cursor)
    const list = await this.call<unknown>(repo, { endpoint: 'pulls.list', path: '/pulls', query: { state: 'closed', sort: 'updated', direction: 'desc', per_page: MERGED_REQUESTS_PAGE, page } })
    const found = (Array.isArray(list) ? list : []).filter((e): e is GitHubText => e !== null && typeof e === 'object')
    const requests = found.flatMap((p): HostMergedRequest[] => {
      const mergedAt = whenOf(p.merged_at)
      if (!mergedAt || !Number.isSafeInteger(p.number) || (since && mergedAt <= since)) return []
      return [{ ...githubText(p), number: p.number as number, mergedAt, commit: typeof p.merge_commit_sha === 'string' && SHA.test(p.merge_commit_sha) ? p.merge_commit_sha : null }]
    })
    // nothing after the last one changed later, so nothing after it was merged later either
    const changed = whenOf(found.at(-1)?.updated_at)
    return { requests, next: found.length < MERGED_REQUESTS_PAGE || (since && changed && changed <= since) ? null : String(page + 1) }
  }

  async readIssue(repo: RepoRef, _kind: 'issue' | 'merge_request', number: number): Promise<HostChangeText | null> {
    try {
      // a pull request is an issue too, with the same number
      const issue = await this.call<GitHubText>(repo, { endpoint: 'issues.get', path: `/issues/${number}` })
      return issue && typeof issue === 'object' ? githubText({ ...issue, number }) : null
    } catch (err) {
      if (err instanceof GitHubNotFoundError || (err instanceof GitHubError && err.status === 410)) return null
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

  /**
   * A branch as `getBranchHead`; a tag by its reference, through the tag object of an annotated one; a commit by its whole
   * id, or by the beginning of it (`GET /commits?sha=`, which takes the name of a branch too: only an id that begins so is it).
   */
  async getReleaseCommit(repo: RepoRef, { type, name }: CodeReleaseRef): Promise<{ commitSha: string; treeSha: string } | null> {
    if (type === 'branch') return this.getBranchHead(repo, name)
    try {
      if (type === 'commit') {
        if (SHA.test(name)) return await this.getCommit(repo, name)
        const [c] = await this.call<Array<{ sha?: unknown; commit?: { tree?: { sha?: unknown } } }>>(repo, { endpoint: 'repos.commits', path: `/commits?sha=${enc(name)}&per_page=1` })
        const [commitSha, treeSha] = [c?.sha, c?.commit?.tree?.sha]
        return typeof commitSha === 'string' && commitSha.startsWith(name.toLowerCase()) && typeof treeSha === 'string' ? { commitSha, treeSha } : null
      }
      let at = (await this.call<GitObject>(repo, { endpoint: 'git.ref', path: `/git/ref/tags/${name.split('/').map(enc).join('/')}` })).object
      // a tag of a tag is rare, and a longer row of them nobody makes
      for (let i = 0; i < 3 && at?.type === 'tag' && typeof at.sha === 'string'; i++) at = (await this.call<GitObject>(repo, { endpoint: 'git.tag', path: `/git/tags/${enc(at.sha)}` })).object
      return at?.type === 'commit' && typeof at.sha === 'string' ? await this.getCommit(repo, at.sha) : null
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

  readTreeListing(repo: RepoRef, treeSha: string): Promise<{ entries: GitTreeEntry[]; truncated: boolean }> {
    return this.listTree(repo, treeSha, true)
  }

  async entriesAt(repo: RepoRef, treeSha: string, paths: readonly string[]): Promise<{ entries: GitTreeEntry[]; truncated: boolean }> {
    const lists = new Map<string, GitTreeEntry[]>()
    let truncated = false
    const folder = async (sha: string): Promise<GitTreeEntry[]> => {
      const known = lists.get(sha)
      if (known) return known
      const list = await this.listTree(repo, sha, false)
      truncated ||= list.truncated
      lists.set(sha, list.entries)
      return list.entries
    }
    const at = async (path: string): Promise<GitTreeEntry | null> => {
      let here: GitTreeEntry = { path: '', mode: '040000', type: 'tree', sha: treeSha }
      for (const name of path.split('/')) {
        const next: GitTreeEntry | undefined = here.type === 'tree' ? (await folder(here.sha)).find((e) => e.path === name) : undefined
        if (!next) return null
        here = next
      }
      return { ...here, path }
    }
    const entries: GitTreeEntry[] = []
    // one after the other: most lie in the same folders
    for (const path of paths) {
      const entry = await at(path)
      if (entry) entries.push(entry)
    }
    return { entries, truncated }
  }

  private async listTree(repo: RepoRef, treeSha: string, recursive: boolean): Promise<{ entries: GitTreeEntry[]; truncated: boolean }> {
    const t = await this.call<{ tree?: Array<{ path?: unknown; mode?: unknown; type?: unknown; sha?: unknown; size?: unknown }>; truncated?: unknown }>(repo, {
      endpoint: 'git.tree',
      path: `/git/trees/${enc(treeSha)}`,
      ...(recursive ? { query: { recursive: 1 } } : {}),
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
    const f = await this.contentsAt(repo, commitSha, path)
    if (f?.type !== 'file') return null
    if (typeof f.sha !== 'string' || !SHA.test(f.sha)) throw new GitHubRequestError('repos.contents', 200, 'the file has no blob', false)
    if (typeof f.size === 'number' && f.size > maxBytes) return { sha: f.sha, bytes: null }
    if (f.encoding === 'base64' && typeof f.content === 'string') return { sha: f.sha, bytes: Uint8Array.from(Buffer.from(f.content.replace(/\s+/g, ''), 'base64')) }
    return { sha: f.sha, bytes: await this.readBlob(repo, f.sha) }
  }

  async pathAt(repo: RepoRef, commitSha: string, path: string): Promise<GitTreeEntry | null> {
    if (!SHA.test(commitSha)) throw new TypeError('pathAt takes a commit id')
    const c = await this.contentsAt(repo, commitSha, path)
    if (!c) return null
    const kind = ENTRY_OF[String(c.type)]
    if (!kind || typeof c.sha !== 'string' || !SHA.test(c.sha)) throw new GitHubRequestError('repos.contents', 200, 'the path has no type or no id', false)
    return { path, ...kind, sha: c.sha, ...(kind.type === 'blob' && typeof c.size === 'number' ? { size: c.size } : {}) }
  }

  /** What `/contents/` has at a path of a commit; null when nothing is there. */
  private async contentsAt(repo: RepoRef, commitSha: string, path: string): Promise<GitHubContents | null> {
    try {
      // the `object` type answers a folder as one object too, and a file of 1 to 100 MB with its size and no content
      return await this.call(repo, { endpoint: 'repos.contents', path: `/contents/${path.split('/').map(enc).join('/')}`, query: { ref: commitSha }, accept: 'application/vnd.github.object+json' })
    } catch (err) {
      if (err instanceof GitHubNotFoundError) return null
      throw err
    }
  }

  async textOfCommit(repo: RepoRef, commitSha: string): Promise<GitCommitText | null> {
    if (!SHA.test(commitSha)) throw new TypeError('textOfCommit takes a commit id')
    try {
      const c = await this.call<{ message?: unknown; author?: { name?: unknown } | null }>(repo, { endpoint: 'git.commit', path: `/git/commits/${commitSha}` })
      return commitTextOf(c.message, c.author?.name)
    } catch (err) {
      if (err instanceof GitHubNotFoundError) return null
      throw err
    }
  }

  async createCommit(repo: RepoRef, c: NewGitCommit): Promise<{ commitSha: string }> {
    // Text up to 256 KB goes inline in the tree (one call for most exports); larger or binary content as a blob first.
    const entries: Array<{ path: string; mode: string; type: 'blob'; sha: string | null } | { path: string; mode: string; type: 'blob'; content: string }> = []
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
    // GitHub takes away what has no blob in the new tree
    for (const path of c.deleted ?? []) entries.push({ path, mode: '100644', type: 'blob', sha: null })
    // GitHub ends a request after ten seconds, so a large product goes in portions, each on the tree of the one before
    let tree = c.baseTreeSha
    for (const some of treePortions(entries)) {
      const made = await this.call<{ sha?: unknown }>(repo, { endpoint: 'git.tree.create', method: 'POST', path: '/git/trees', json: { base_tree: tree, tree: some } })
      if (typeof made.sha !== 'string') throw new GitHubRequestError('git.tree.create', 201, 'GitHub gave no tree sha', false)
      tree = made.sha
    }
    const commit = await this.call<{ sha?: unknown }>(repo, { endpoint: 'git.commit.create', method: 'POST', path: '/git/commits', json: { message: c.message, tree, parents: [c.parentSha] } })
    if (typeof commit.sha !== 'string') throw new GitHubRequestError('git.commit.create', 201, 'GitHub gave no commit sha', false)
    return { commitSha: commit.sha }
  }

  async createBranch(repo: RepoRef, branch: string, commitSha: string): Promise<void> {
    await this.call(repo, { endpoint: 'git.ref.create', method: 'POST', path: '/git/refs', json: { ref: `refs/heads/${branch}`, sha: commitSha } })
  }

  async firstCommit(repo: RepoRef, c: FirstCommit): Promise<void> {
    // the calls that make blobs, trees and commits want a repository that has one; it goes on the default branch, whatever that is called
    try {
      await this.call(repo, { endpoint: 'repos.contents.create', method: 'PUT', path: `/contents/${c.path.split('/').map(enc).join('/')}`, json: { message: c.message, content: Buffer.from(c.text).toString('base64') } })
    } catch (err) {
      // 409: another commit came first; 422: the file is there already ("sha" wasn't supplied)
      if (err instanceof GitHubRequestError && (err.status === 409 || err.status === 422) && (await this.getBranchHead(repo, c.branch))) throw new GitHostBranchMovedError(c.branch)
      throw err
    }
  }

  async listBranches(repo: RepoRef, max: number): Promise<GitBranches> {
    const branches: GitBranch[] = []
    for (let page = 1; ; page++) {
      const list = await this.call<Array<{ name?: unknown; commit?: { sha?: unknown } | null } | null>>(repo, { endpoint: 'repos.branches', path: '/branches', query: { per_page: BRANCHES_PAGE, page } })
      const items = Array.isArray(list) ? list : []
      branches.push(...branchesOf(items.map((b) => ({ name: b?.name, commit: b?.commit?.sha }))))
      if (branches.length > max || items.length < BRANCHES_PAGE) return firstBranches(branches, max)
    }
  }

  async deleteBranch(repo: RepoRef, branch: string, commitSha: string): Promise<GitBranchDeleted> {
    const head = await this.getBranchHead(repo, branch)
    if (head?.commitSha !== commitSha) return head ? 'moved' : 'gone'
    try {
      await this.call(repo, { endpoint: 'git.ref.delete', method: 'DELETE', path: `/git/refs/heads/${branch.split('/').map(enc).join('/')}` })
      return 'deleted'
    } catch (err) {
      // GitHub answers 422 "Reference does not exist" for one that somebody else deleted in between
      if ((err instanceof GitHubNotFoundError || err instanceof GitHubRequestError) && !(await this.getBranchHead(repo, branch))) return 'gone'
      throw err
    }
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

  async readPullRequest(repo: RepoRef, number: number): Promise<PullRequestState | null> {
    try {
      const pr = await this.call<{ state?: unknown; merged?: unknown; merge_commit_sha?: unknown; body?: unknown; head?: { ref?: unknown; sha?: unknown } | null }>(repo, { endpoint: 'pulls.get', path: `/pulls/${number}` })
      if ((pr.state !== 'open' && pr.state !== 'closed') || typeof pr.head?.ref !== 'string') throw new GitHubRequestError('pulls.get', 200, 'the pull request has no state or branch', false)
      // an open one has a commit there too: the one with which GitHub tried the merge
      return { state: pr.merged === true ? 'merged' : pr.state, branch: pr.head.ref, headSha: commitIds([pr.head.sha])[0] ?? null, mergeCommitSha: pr.merged === true ? (commitIds([pr.merge_commit_sha])[0] ?? null) : null, body: typeof pr.body === 'string' ? pr.body : '' }
    } catch (err) {
      if (err instanceof GitHubNotFoundError) return null
      throw err
    }
  }

  async updatePullRequestBody(repo: RepoRef, number: number, body: string): Promise<void> {
    await this.call(repo, { endpoint: 'pulls.update', method: 'PATCH', path: `/pulls/${number}`, json: { body } })
  }

  async closePullRequest(repo: RepoRef, number: number): Promise<void> {
    await this.call(repo, { endpoint: 'pulls.update', method: 'PATCH', path: `/pulls/${number}`, json: { state: 'closed' } })
  }
}
