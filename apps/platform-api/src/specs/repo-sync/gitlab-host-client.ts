/**
 * SPC-13's `GitHostClient` for a repository of a GitLab connection (RUN-19 step 7), so a spec export becomes one
 * commit on a `nexgile/specs/…` branch and a merge request. Every call goes through PLT-06's `safeFetch` (https only,
 * no private address, no redirect) to `<base URL>/api/v4/projects/<project id>` with the connection's token in
 * `PRIVATE-TOKEN`; the token is decrypted when the client first needs it (`GitLabAccessSource`, one export or route
 * call) and is never logged or stored by it.
 *
 * GitLab's API (checked against docs.gitlab.com, 2026-12-04):
 *
 * - `getBranchHead`: `GET /repository/branches/:branch` (`commit.id`); `getCommit`: `GET /repository/commits/:sha`.
 *   GitLab reads a tree by ref, so `treeSha` is the commit's own id.
 * - `readTreeListing`: `GET /repository/tree?ref=<sha>&recursive=true&path=<root>&per_page=100&pagination=keyset`,
 *   following the `Link: rel="next"` page token (or `X-Next-Page` on a GitLab without keyset pages), one listing per
 *   root the caller names (the export's spec and steering folders) so a large repository is not read whole; a root
 *   that is not a folder (404) has no entries. At most 10,000 entries are read (`truncated` beyond).
 * - RPO-2.1: the whole tree of a commit is read page by page by its caller (`readTreePage`, which gives the place the
 *   next page starts at), because 50,000 files take 500 calls: design-docs/tree-store.ts keeps what was read and goes on
 *   after a limit or a restart. The pages are of one commit, so a push between two of them mixes nothing.
 *   RPO-11: `readFolder` is the same call with `recursive=false`: one folder of a commit that a submodule is pinned to.
 * - RPO-2.1: `compareCommits` is `GET /repository/compare?from&to&straight=false` (from the merge base, as GitHub's), with
 *   `GET /repository/merge_base` for the difference between `ahead` and `diverged`; `changedFiles` is the same call with
 *   `straight=true`: what differs between two commits. GitLab stops a comparison at a limit of its own (3,000 files on
 *   GitLab.com, 1,000 by default elsewhere, or a size) and says so with `compare_timeout`: `truncated`. A file whose
 *   diff alone is too large (`collapsed`, `too_large`) is listed with its path and no diff.
 * - `readBlob`: `GET /repository/blobs/:sha/raw` (the exact bytes); `readBlobUpTo` stops at a size, because GitLab's
 *   tree does not tell how large a file is; `blobAt` (`HEAD /repository/files/:path?ref`) tells a file's blob and size.
 * - `readFileAt` (RUL-1): `GET /repository/files/:path?ref=<sha>` (`blob_id` and the content in base64; GitLab turns text
 *   in another encoding into UTF-8 there).
 * - `createCommit`: one `POST /repository/commits` with every file as an action (`create` for a path that is not a
 *   file at the parent, `update` for one that is; text as `text`, bytes as `base64`). A new branch starts at the
 *   parent (`start_sha`); an existing branch takes the commit only when its head is still the parent, else
 *   `GitHostBranchMovedError`. GitLab writes the commit onto the branch itself, so `createBranch` and `updateBranch`
 *   find the branch where the export wants it; GitLab has no call that moves a branch, so `updateBranch` to another
 *   commit is `not_fast_forward` (never forced).
 * - `findOpenPullRequest`: `GET /merge_requests?source_branch&target_branch&state=opened`; `openPullRequest`:
 *   `POST /merge_requests` (`description` is SPC-13's body; a 409 for an open one of the branch finds that one);
 *   `updatePullRequestBody`: `PUT /merge_requests/:iid` with `description`; `closePullRequest` (BLD-9): the same with
 *   `state_event: close`. A merge request's number is its `iid`.
 * - `assertCanWrite`: the export needs the `api` scope. The scopes PLT-06's validation recorded are enough when they
 *   name `api`; otherwise `GET /personal_access_tokens/self` says, and a GitLab without that endpoint is left to
 *   answer the first write (the commit) with 403 `insufficient_scope`, before anything is written.
 *
 * - DBR-3.2, what was written about a change: `pullRequestsOf` (`GET /repository/commits/:sha/merge_requests`, then each
 *   one's notes, the oldest first) and `readIssue` (`GET /issues/:iid` or `/merge_requests/:iid`). A confidential issue
 *   and an internal note are nobody's to read here: the token may read what not every member of the project may.
 *
 * - PRQ-4, a merge request to read: `openRequests` (`GET /merge_requests?state=opened`), `requestToRead` (`/merge_requests/:iid` with its
 *   `/approvals` and `/reviewers`), `commitsToRead` (`/commits`) and `filesToRead` (`/diffs`), in pages of 100.
 *
 * - SYNC-6's drift checks on merge requests: `listMergeRequestFiles` (`GET /merge_requests/:iid/diffs`, GitLab 15.7 or
 *   later), `driftMergeRequest` (`GET /merge_requests/:iid`), `latestCommitStatus` and `setCommitStatus`
 *   (`GET /repository/commits/:sha/statuses`, `POST /statuses/:sha`), the merge request's notes
 *   (`GET`/`POST /merge_requests/:iid/notes`, `PUT /merge_requests/:iid/notes/:id`) and `currentUserId` (`GET /user`).
 *   Writing a status or a note needs the `api` scope too.
 *
 * Errors: 401 is `GitLabAccessError` (the token was refused); 403 `insufficient_scope` is `GitLabScopeError`, which
 * names the scope the call needs (`api` to write, `read_api` to read); 429 is `GitLabHostRateLimitError` with GitLab's
 * `Retry-After` or `RateLimit-Reset`; 5xx, a timeout or an unreachable host is `GitLabHostRequestError` with `retryable`
 * (and `retryAt` when a 5xx came with `Retry-After`: a busy Gitaly answers 503 so); any other answer is `GitLabHostRequestError` with GitLab's status and
 * message (at most 300 characters, never the token).
 */
import type { CodeReleaseRef } from '@nexgile/shared/protocol'
import { gitlabApprovalsOf, gitlabChecks, gitlabReview, type GitLabPipeline } from '@nexgile/shared/threads/host-checks'
import { withoutDecidingActions, withoutQuickActions } from '@nexgile/shared/threads/quick-actions'
import { safeFetch, SafeFetchError, type SafeResponse } from '../../http/safe-fetch.ts'
import type { FetchRules } from '../../modules/git/gitlab.ts'
import type { CommitChanges, ComparedFileChanges } from '../../modules/git/github/client.ts'
import { relayProblemOf } from '../../modules/git/relay-connection.ts'
import type { GitRelayProblem } from '../../relay/git-errors.ts'
import { BRANCHES_PAGE, branchesOf, CHANGE_COMMENTS_MAX, changeText, commitIds, commitTextOf, firstBranches, GitHostBranchMovedError, HISTORY_PAGE, historyOf, lastChange, MERGED_REQUESTS_PAGE, pageNumberOf, type ChangedTreeFile, type FirstCommit, type GitBranch, type GitBranchDeleted, type GitBranches, type GitCommitText, type GitFileAt, type GitHostClient, type GitLastChange, type GitTreeEntry, type HistoryPage, type HostChangeText, type HostMergedRequest, type MergedRequestsPage, type NewGitCommit, type PullRequestState, type RepoRef, type TreePage } from './git-host.ts'
import { followedOf, REQUESTS_PAGE, whenOf, type FollowedHost, type FollowedRequest, type ListedRequest, type RequestsWanted } from './followed-request.ts'
import { HostAccessError, HostRateLimitError, HostRequestError, HostScopeError, type HostAccessReason } from './host-error-types.ts'
import { folderOf } from './paths.ts'
import { checkOf, gitlabFileOf, gitlabReviewersOf, madeBy, personOf, summaryOf, type CommitToRead, type FileToRead, type OpenRequest, type RequestsToRead, type RequestToRead } from './request-to-read.ts'

/** What the client needs of the connection: decrypted when it first calls GitLab. */
export interface GitLabAccess {
  /** `https://gitlab.example.com` (with a sub-path when GitLab is installed under one). */
  baseUrl: string
  /** The GitLab project's number. */
  projectId: number
  token: string
  /** RPO-9: how this server is called, when that is not from here but through a relay in its network. */
  rules?: FetchRules
  /** The scopes PLT-06's validation recorded. */
  scopes: readonly string[]
}

export type GitLabAccessSource = () => Promise<GitLabAccess>

/** Most tree entries one listing reads (100 pages). */
export const GITLAB_TREE_MAX_ENTRIES = 10_000
/** The commit carries every file of an export at once. */
export const GITLAB_COMMIT_TIMEOUT_MS = 120_000
/** The largest blob read (an import of an image). */
export const GITLAB_BLOB_MAX_BYTES = 32 * 1024 * 1024
/** A comparison of thousands of commits takes GitLab several seconds, and its answer is megabytes. */
export const GITLAB_COMPARE_TIMEOUT_MS = 60_000
export const GITLAB_COMPARE_MAX_BYTES = 32 * 1024 * 1024
/**
 * GitLab's limits for the files of a comparison are whole thousands (3,000 on GitLab.com, 1,000 by default elsewhere). A
 * list of exactly that many files is taken as cut also when GitLab does not say so.
 */
const COMPARE_FILE_STEP = 1000
/** The longest rate limit wait GitLab can ask for that is still read (`Retry-After`). */
const MAX_RESET_MS = 3_600_000
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/

/** The connection cannot be used: no credential, PLT-06 marked it invalid or expired, or GitLab refused the token (401). */
export class GitLabAccessError extends HostAccessError {
  override readonly name = 'GitLabAccessError'
  constructor(reason: HostAccessReason) {
    super(
      'gitlab',
      reason,
      reason === 'token_refused'
        ? 'GitLab refused the connection token.'
        : reason === 'credential_expired'
          ? 'The GitLab connection token has expired.'
          : reason === 'credential_invalid'
            ? 'The GitLab connection token is no longer valid.'
            : 'The repository has no GitLab connection token.',
    )
  }
}

export type GitLabScope = 'api' | 'read_api'

/** The token lacks a scope (GitLab's 403 `insufficient_scope`, or the scopes GitLab or PLT-06 listed). */
export class GitLabScopeError extends HostScopeError {
  override readonly name = 'GitLabScopeError'
  /** `scope`: `api` for a call that writes, `read_api` for one that reads (`api` includes it). */
  constructor(op: string, scope: GitLabScope) {
    super('gitlab', op, scope, scope === 'api', scope === 'api' ? 'This GitLab token cannot open merge requests (needs the api scope).' : 'This GitLab token cannot read the repository (needs the read_api scope).')
  }
}

export class GitLabHostRateLimitError extends HostRateLimitError {
  override readonly name = 'GitLabHostRateLimitError'
  constructor(op: string, status: number, resetAt: number) {
    super('gitlab', op, status, resetAt)
  }
}

export class GitLabHostRequestError extends HostRequestError {
  override readonly name = 'GitLabHostRequestError'
  constructor(op: string, status: number | null, message: string, retryable: boolean, retryAt: number | null = null) {
    super('gitlab', op, status, message, retryable, retryAt)
  }
}

/** The answer is larger than the client reads. */
export class GitLabHostTooLargeError extends GitLabHostRequestError {
  constructor(op: string) {
    super(op, null, 'GitLab could not be reached (too_large).', false)
  }
}

export interface GitLabCall {
  op: string
  method?: 'GET' | 'POST' | 'PUT' | 'HEAD' | 'DELETE'
  /** Below `/projects/<id>`, or from `/api/v4` with `absolute`. */
  path: string
  absolute?: boolean
  query?: Record<string, string | number | boolean | undefined>
  json?: unknown
  timeoutMs?: number
  maxBytes?: number
}

const enc = encodeURIComponent

/** One entry of `GET /repository/tree`; null for something that is no entry. */
function treeEntry(e: unknown): GitTreeEntry | null {
  const o = (e ?? {}) as Record<string, unknown>
  if (typeof o.path !== 'string' || typeof o.id !== 'string' || (o.type !== 'blob' && o.type !== 'tree' && o.type !== 'commit')) return null
  return { path: o.path, mode: String(o.mode ?? ''), type: o.type, sha: o.id }
}

/** The added and removed lines of a unified diff without file headers, as GitLab gives it. */
export function diffLineCounts(diff: string): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  let inHunk = false
  for (const line of diff.split('\n')) {
    if (line.startsWith('@@')) inHunk = true
    else if (inHunk && line.startsWith('+')) additions++
    else if (inHunk && line.startsWith('-')) deletions++
  }
  return { additions, deletions }
}

interface GitLabCompare {
  commits?: unknown
  diffs?: unknown
  compare_timeout?: unknown
  compare_same_ref?: unknown
}

type GitLabDiff = Record<'old_path' | 'new_path' | 'a_mode' | 'b_mode' | 'diff' | 'new_file' | 'renamed_file' | 'deleted_file', unknown>

/** GitLab's words for a refusal: `message` or `error` (strings, arrays or field maps), at most 300 characters. */
export function gitlabMessage(res: SafeResponse): string {
  let body: unknown = null
  try {
    body = res.json()
  } catch {
    body = null
  }
  const o = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  const pick = (v: unknown): string | null => {
    if (typeof v === 'string') return v
    if (Array.isArray(v)) return v.filter((x) => typeof x === 'string').join('; ') || null
    if (v && typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k} ${Array.isArray(x) ? x.join(', ') : String(x)}`).join('; ') || null
    return null
  }
  return (pick(o.message) ?? pick(o.error) ?? `GitLab answered ${res.status}`).replace(/glpat-[\w-]+/g, '[token]').slice(0, 300)
}

/** When a rate-limited call may be sent again: `Retry-After` (seconds or a date), else `RateLimit-Reset` (epoch s). */
export function resetAtOf(headers: Headers, now: number): number {
  const retry = headers.get('retry-after')?.trim()
  if (retry && /^\d+$/.test(retry)) return now + Math.min(MAX_RESET_MS, Number(retry) * 1000)
  if (retry) {
    const at = Date.parse(retry)
    if (!Number.isNaN(at)) return Math.min(now + MAX_RESET_MS, Math.max(now, at))
  }
  const reset = headers.get('ratelimit-reset')?.trim()
  if (reset && /^\d+$/.test(reset)) return Math.min(now + MAX_RESET_MS, Math.max(now, Number(reset) * 1000))
  return now + 60_000
}

/** The `page_token` of a `Link: <…>; rel="next"` header, or null. */
export function nextPageToken(link: string | null): string | null {
  if (!link) return null
  for (const part of link.split(',')) {
    const m = /<([^>]+)>\s*;\s*rel="?next"?/.exec(part)
    if (!m) continue
    try {
      return new URL(m[1]!).searchParams.get('page_token')
    } catch {
      return null
    }
  }
  return null
}

/** The folders without the ones inside another of them (read with it); `''` is the whole repository. */
export function outermost(folders: Iterable<string>): string[] {
  const sorted = [...new Set([...folders].map((f) => f.replace(/^\/+|\/+$/g, '')))].sort()
  return sorted.filter((r) => !sorted.some((o) => o !== r && (o === '' || r.startsWith(`${o}/`))))
}

/** The `files` that are in none of the `folders`, each once: a host that lists by folder has to look for them by their path. */
export function besideFolders(files: readonly string[], folders: readonly string[]): string[] {
  const within = outermost(folders)
  return [...new Set(files)].filter((f) => !within.some((r) => r === '' || f.startsWith(`${r}/`)))
}

/** The folders to list for `paths` when the caller names none: each file's first two folders (or its own). */
export function rootsOf(paths: readonly string[]): string[] {
  return outermost(paths.map((p) => p.split('/').slice(0, -1).slice(0, 2).join('/')))
}

export interface GitLabHostClientOptions {
  now?: () => number
  /** Most tree entries one listing reads (`GITLAB_TREE_MAX_ENTRIES`). */
  maxTreeEntries?: number
}

/** A merge request, an issue or a note, as far as it is read. */
interface GitLabText {
  iid?: unknown
  state?: unknown
  title?: unknown
  description?: unknown
  body?: unknown
  web_url?: unknown
  confidential?: unknown
  merged_at?: unknown
  updated_at?: unknown
  merge_commit_sha?: unknown
  squash_commit_sha?: unknown
  sha?: unknown
  internal?: unknown
  system?: unknown
  author?: { username?: unknown; name?: unknown } | null
}
const listed = (list: unknown): GitLabText[] => (Array.isArray(list) ? list.filter((e): e is GitLabText => e !== null && typeof e === 'object') : [])
/** The account of a project's or a group's access token. */
const isBot = (t: GitLabText) => typeof t.author?.username === 'string' && /^(?:project|group)_\d+_bot/.test(t.author.username)
const namesOf = (t: GitLabText) => (isBot(t) ? [] : [t.author?.username, t.author?.name].filter((n): n is string => typeof n === 'string'))
const gitlabText = (sign: '#' | '!', t: GitLabText): HostChangeText => ({ name: `${sign}${t.iid}`, title: changeText(t.title), body: changeText(t.description), url: typeof t.web_url === 'string' ? t.web_url : null, comments: [], people: namesOf(t) })

const listedRequestOf = (mr: Record<string, unknown>): ListedRequest | null =>
  typeof mr.iid === 'number' && typeof mr.source_branch === 'string' ? { number: mr.iid, title: String(mr.title ?? ''), body: typeof mr.description === 'string' ? mr.description : '', headRef: mr.source_branch } : null

/** A merge request as a list has it; null when it is not one. One that is merged or closed is `open` here: its reader knows its state. */
function openRequestOf(mr: Record<string, unknown>): OpenRequest | null {
  if (typeof mr.iid !== 'number' || typeof mr.source_branch !== 'string' || typeof mr.target_branch !== 'string' || typeof mr.web_url !== 'string') return null
  const author = (mr.author ?? {}) as Record<string, unknown>
  return {
    number: mr.iid,
    title: String(mr.title ?? ''),
    state: mr.draft === true ? 'draft' : 'open',
    url: mr.web_url,
    headRef: mr.source_branch,
    baseRef: mr.target_branch,
    headSha: typeof mr.sha === 'string' && SHA.test(mr.sha) ? mr.sha : null,
    author: personOf(author.id, author.username, author.name),
    isByProgram: author.bot === true || /^(?:project|group)_\d+_bot/.test(String(author.username ?? '')),
    openedAt: whenOf(mr.created_at)?.toISOString() ?? null,
    changedAt: whenOf(mr.updated_at)?.toISOString() ?? null,
  }
}

export class GitLabHostClient implements GitHostClient, FollowedHost, RequestsToRead {
  private access: Promise<GitLabAccess> | null = null
  private rulesUsed: FetchRules | undefined
  private readonly now: () => number
  private readonly maxTreeEntries: number

  constructor(
    private readonly source: GitLabAccessSource,
    private readonly rules: FetchRules,
    opts: GitLabHostClientOptions = {},
  ) {
    this.now = opts.now ?? Date.now
    this.maxTreeEntries = opts.maxTreeEntries ?? GITLAB_TREE_MAX_ENTRIES
  }

  get relayProblem(): GitRelayProblem | null {
    return relayProblemOf(this.rulesUsed)
  }

  private connection(): Promise<GitLabAccess> {
    this.access ??= this.source().then((access) => {
      this.rulesUsed = access.rules
      return access
    })
    this.access.catch(() => {
      this.access = null
    })
    return this.access
  }

  /** One call; any status under 500 but a refusal is the caller's to read. Also for what stands beside this client (review/hosts/gitlab.ts). */
  async send(c: GitLabCall): Promise<SafeResponse> {
    const a = await this.connection()
    const url = new URL(`${a.baseUrl.replace(/\/+$/, '')}/api/v4${c.absolute ? c.path : `/projects/${a.projectId}${c.path}`}`)
    for (const [k, v] of Object.entries(c.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v))
    const headers: Record<string, string> = { 'private-token': a.token, accept: 'application/json', 'user-agent': 'nexgile-platform' }
    if (c.json !== undefined) headers['content-type'] = 'application/json'
    let res: SafeResponse
    try {
      res = await safeFetch(url, {
        out: 'git_host',
        ...(a.rules ?? this.rules),
        method: c.method ?? 'GET',
        headers,
        sensitiveHeaders: ['private-token'],
        ...(c.json !== undefined ? { body: JSON.stringify(c.json) } : {}),
        ...(c.timeoutMs ? { timeoutMs: c.timeoutMs } : {}),
        ...(c.maxBytes ? { maxBytes: c.maxBytes } : {}),
      })
    } catch (err) {
      if (err instanceof SafeFetchError) {
        const retryable = err.reason === 'timeout' || err.reason === 'network' || err.reason === 'dns_failed'
        if (err.reason === 'too_large') throw new GitLabHostTooLargeError(c.op)
        throw new GitLabHostRequestError(c.op, null, `GitLab could not be reached (${err.reason}).`, retryable)
      }
      throw err
    }
    if (res.status === 401) throw new GitLabAccessError('token_refused')
    if (res.status === 403 && /insufficient_scope/.test(`${res.headers.get('www-authenticate') ?? ''} ${res.text().slice(0, 2000)}`)) {
      throw new GitLabScopeError(c.op, c.method === 'POST' || c.method === 'PUT' || c.method === 'DELETE' ? 'api' : 'read_api')
    }
    if (res.status === 429) throw new GitLabHostRateLimitError(c.op, 429, resetAtOf(res.headers, this.now()))
    if (res.status >= 500) {
      throw new GitLabHostRequestError(c.op, res.status, `GitLab answered ${res.status}.`, true, res.headers.has('retry-after') ? resetAtOf(res.headers, this.now()) : null)
    }
    return res
  }

  /** The answer's JSON for a 2xx; null for a 404 when `notFound` is `null`; any other status throws. */
  async call<T>(c: GitLabCall, notFound: 'null' | 'throw' = 'throw'): Promise<T | null> {
    const res = await this.send(c)
    if (res.status === 404 && notFound === 'null') return null
    if (res.status < 200 || res.status >= 300) throw new GitLabHostRequestError(c.op, res.status, gitlabMessage(res), false)
    try {
      return res.json() as T
    } catch {
      throw new GitLabHostRequestError(c.op, res.status, 'GitLab did not answer with JSON.', false)
    }
  }

  async assertCanWrite(_repo: RepoRef): Promise<void> {
    const a = await this.connection()
    if (a.scopes.includes('api')) return
    const res = await this.send({ op: 'tokens.self', path: '/personal_access_tokens/self', absolute: true })
    if (res.status === 404) return // no such endpoint here: the first write answers 403 before anything is written
    if (res.status < 200 || res.status >= 300) throw new GitLabHostRequestError('tokens.self', res.status, gitlabMessage(res), false)
    let scopes: unknown = null
    try {
      scopes = (res.json() as { scopes?: unknown } | null)?.scopes
    } catch {
      scopes = null
    }
    if (Array.isArray(scopes) && !scopes.includes('api')) throw new GitLabScopeError('tokens.self', 'api')
  }

  async assertReadable(_repo: RepoRef): Promise<void> {
    const project = await this.call({ op: 'projects.get', path: '' }, 'null')
    if (!project) throw new GitLabHostRequestError('projects.get', 404, 'The project is not there, or the connection may not see it.', false)
  }

  async getBranchHead(_repo: RepoRef, branch: string): Promise<{ commitSha: string; treeSha: string } | null> {
    const b = await this.call<{ commit?: { id?: unknown } }>({ op: 'branches.get', path: `/repository/branches/${enc(branch)}` }, 'null')
    if (!b) return null
    const id = b.commit?.id
    if (typeof id !== 'string' || !SHA.test(id)) throw new GitLabHostRequestError('branches.get', 200, 'GitLab gave the branch no commit.', false)
    return { commitSha: id, treeSha: id }
  }

  async getCommit(_repo: RepoRef, sha: string): Promise<{ commitSha: string; treeSha: string } | null> {
    const c = await this.call<{ id?: unknown }>({ op: 'commits.get', path: `/repository/commits/${enc(sha)}` }, 'null')
    if (!c) return null
    if (typeof c.id !== 'string' || !SHA.test(c.id)) throw new GitLabHostRequestError('commits.get', 200, 'GitLab gave the commit no id.', false)
    return { commitSha: c.id, treeSha: c.id }
  }

  /** RPO-10: a tag by its own call (`/repository/commits/` would take a branch of that name too), a commit also by the beginning of its id. */
  async getReleaseCommit(repo: RepoRef, { type, name }: CodeReleaseRef): Promise<{ commitSha: string; treeSha: string } | null> {
    if (type === 'branch') return this.getBranchHead(repo, name)
    if (type === 'commit') {
      const found = await this.getCommit(repo, name)
      return found?.commitSha.startsWith(name.toLowerCase()) ? found : null
    }
    const t = await this.call<{ commit?: { id?: unknown } }>({ op: 'tags.get', path: `/repository/tags/${enc(name)}` }, 'null')
    if (!t) return null
    const id = t.commit?.id
    if (typeof id !== 'string' || !SHA.test(id)) throw new GitLabHostRequestError('tags.get', 200, 'GitLab gave the tag no commit.', false)
    return { commitSha: id, treeSha: id }
  }

  async readTree(repo: RepoRef, treeSha: string, roots?: readonly string[], files?: readonly string[]): Promise<GitTreeEntry[]> {
    const t = await this.readTreeListing(repo, treeSha, roots, files)
    if (t.truncated) throw new GitLabHostRequestError('tree.list', 200, `The folders hold more than ${this.maxTreeEntries} entries: too many for one read.`, false)
    return t.entries
  }

  async readTreeListing(_repo: RepoRef, treeSha: string, roots?: readonly string[], files: readonly string[] = []): Promise<{ entries: GitTreeEntry[]; truncated: boolean }> {
    const entries: GitTreeEntry[] = []
    const seen = new Set<string>()
    const folders = roots && roots.length > 0 ? outermost(roots) : ['']
    const beside = new Set(besideFolders(files, folders))
    // a file beside the folders is found in the list of its own folder, without what is below that
    const lists = [...folders.map((path) => ({ path, below: true })), ...[...new Set([...beside].map(folderOf))].map((path) => ({ path, below: false }))]
    for (const list of lists) {
      let cursor: string | null = null
      do {
        const page: TreePage | null = await this.treePage(treeSha, cursor, list.path, list.below)
        if (!page) break // not a folder at this commit
        for (const e of page.entries) {
          if (seen.has(e.path) || (!list.below && !beside.has(e.path))) continue
          if (entries.length >= this.maxTreeEntries) return { entries, truncated: true }
          seen.add(e.path)
          entries.push(e)
        }
        cursor = page.next
      } while (cursor)
    }
    return { entries, truncated: false }
  }

  async readTreePage(_repo: RepoRef, commitSha: string, cursor: string | null): Promise<TreePage | null> {
    return this.treePage(commitSha, cursor, '')
  }

  async readFolder(_repo: RepoRef, commitSha: string, path: string): Promise<GitTreeEntry[] | null> {
    const entries: GitTreeEntry[] = []
    let cursor: string | null = null
    do {
      const page: TreePage | null = await this.treePage(commitSha, cursor, path, false)
      if (!page) return null
      entries.push(...page.entries)
      cursor = page.next
    } while (cursor && entries.length < this.maxTreeEntries)
    return entries
  }

  /**
   * One page of a commit's tree below `root` from `cursor` (`t:<page token>`, or `p:<page number>` on a GitLab without
   * keyset pages); null when `root` is no folder there (404).
   */
  private async treePage(commitSha: string, cursor: string | null, root: string, recursive = true): Promise<TreePage | null> {
    const at = cursor?.slice(2)
    const res = await this.send({
      op: 'tree.list',
      path: '/repository/tree',
      query: {
        ref: commitSha,
        recursive,
        per_page: 100,
        pagination: 'keyset',
        path: root || undefined,
        page_token: cursor?.startsWith('t:') ? at : undefined,
        page: cursor?.startsWith('p:') ? at : undefined,
      },
    })
    if (res.status === 404) return null
    if (res.status < 200 || res.status >= 300) throw new GitLabHostRequestError('tree.list', res.status, gitlabMessage(res), false)
    let list: unknown
    try {
      list = res.json()
    } catch {
      throw new GitLabHostRequestError('tree.list', res.status, 'GitLab did not answer with JSON.', false)
    }
    const token = nextPageToken(res.headers.get('link'))
    const page = token ? null : res.headers.get('x-next-page') || null
    return { entries: (Array.isArray(list) ? list : []).flatMap((e) => treeEntry(e) ?? []), next: token ? `t:${token}` : page ? `p:${page}` : null }
  }

  /** What GitLab's comparison of two commits says; null when one of them is not there. `cut`: it is not complete. */
  private async compare(from: string, to: string, straight: boolean): Promise<{ commits: number; same: boolean; diffs: GitLabDiff[]; cut: boolean } | null> {
    if (!SHA.test(from) || !SHA.test(to)) throw new TypeError('a comparison takes two commit ids')
    const body = await this.call<GitLabCompare>(
      { op: 'repository.compare', path: '/repository/compare', query: { from, to, straight }, timeoutMs: GITLAB_COMPARE_TIMEOUT_MS, maxBytes: GITLAB_COMPARE_MAX_BYTES },
      'null',
    )
    if (!body) return null
    if (!Array.isArray(body.diffs)) throw new GitLabHostRequestError('repository.compare', 200, 'GitLab gave the comparison no list of files.', false)
    const diffs = (body.diffs as unknown[]).filter((d): d is GitLabDiff => d !== null && typeof d === 'object')
    return {
      commits: Array.isArray(body.commits) ? body.commits.length : 0,
      same: from === to || body.compare_same_ref === true,
      diffs,
      cut: body.compare_timeout === true || (diffs.length > 0 && diffs.length % COMPARE_FILE_STEP === 0),
    }
  }

  async compareCommits(_repo: RepoRef, base: string, head: string): Promise<CommitChanges | null> {
    const c = await this.compare(base, head, false)
    if (!c) return null
    const files = c.diffs.flatMap((d): ComparedFileChanges[] => {
      const removed = d.deleted_file === true
      const path = removed ? d.old_path : d.new_path
      if (typeof path !== 'string' || path.length === 0) return []
      const renamed = d.renamed_file === true && typeof d.old_path === 'string' && d.old_path.length > 0
      // an empty diff is a file that is binary, only has another mode, or is too large to show: never "no change"
      const patch = typeof d.diff === 'string' && d.diff.includes('@@') ? d.diff : null
      return [
        {
          path,
          status: removed ? 'removed' : d.new_file === true ? 'added' : renamed ? 'renamed' : 'modified',
          previousPath: renamed && !removed && d.new_file !== true ? (d.old_path as string) : null,
          ...diffLineCounts(patch ?? ''),
          patch,
        },
      ]
    })
    // no commits between them: `head` is `base` or before it
    const status = c.same ? 'identical' : c.commits === 0 ? 'behind' : (await this.mergeBase(base, head)) === base ? 'ahead' : 'diverged'
    return { status, files, truncated: c.cut, totalCommits: c.commits }
  }

  async parentsOf(_repo: RepoRef, commitSha: string): Promise<string[] | null> {
    if (!SHA.test(commitSha)) throw new TypeError('parentsOf takes a commit id')
    const c = await this.call<{ parent_ids?: unknown }>({ op: 'commits.get', path: `/repository/commits/${commitSha}` }, 'null')
    return Array.isArray(c?.parent_ids) ? commitIds(c.parent_ids) : null
  }

  async textOfCommit(_repo: RepoRef, commitSha: string): Promise<GitCommitText | null> {
    if (!SHA.test(commitSha)) throw new TypeError('textOfCommit takes a commit id')
    const c = await this.call<{ message?: unknown; author_name?: unknown }>({ op: 'commits.get', path: `/repository/commits/${commitSha}` }, 'null')
    return c && commitTextOf(c.message, c.author_name)
  }

  async mergeBaseOf(_repo: RepoRef, a: string, b: string): Promise<string | null> {
    if (!SHA.test(a) || !SHA.test(b)) throw new TypeError('mergeBaseOf takes two commit ids')
    try {
      return await this.mergeBase(a, b)
    } catch (err) {
      // GitLab answers 400 for a commit that is not there
      if (err instanceof GitLabHostRequestError && err.status === 400) return null
      throw err
    }
  }

  async historyPage(_repo: RepoRef, commitSha: string, cursor: string | null): Promise<HistoryPage | null> {
    if (!SHA.test(commitSha)) throw new TypeError('historyPage takes a commit id')
    const page = Number(cursor ?? 1)
    const body = await this.call<unknown>({ op: 'repository.commits', path: `/repository/commits?ref_name=${commitSha}&per_page=${HISTORY_PAGE}&page=${page}` }, 'null')
    if (!Array.isArray(body)) return null
    return historyOf(body.map((c: { id?: unknown; committed_date?: unknown } | null) => ({ sha: c?.id, date: c?.committed_date })), body.length < HISTORY_PAGE ? null : String(page + 1))
  }

  async lastChangeOf(_repo: RepoRef, ref: string, path: string): Promise<GitLastChange | null> {
    const list = await this.call<Array<{ id?: unknown; committed_date?: unknown }>>({ op: 'repository.commits', path: `/repository/commits?ref_name=${enc(ref)}&path=${enc(path)}&per_page=1` }, 'null')
    const last = Array.isArray(list) ? list[0] : undefined
    return lastChange(last?.id, last?.committed_date)
  }

  async pullRequestsOf(_repo: RepoRef, commitSha: string, max: number): Promise<HostChangeText[]> {
    if (!SHA.test(commitSha)) throw new TypeError('pullRequestsOf takes a commit id')
    const found = listed(await this.call<unknown>({ op: 'commits.merge_requests', path: `/repository/commits/${commitSha}/merge_requests`, query: { per_page: 20 } }, 'null'))
    const requests = found.filter((r) => Number.isSafeInteger(r.iid)).sort((a, b) => Number(b.state === 'merged') - Number(a.state === 'merged'))
    return Promise.all(
      requests.slice(0, max).map(async (r) => {
        const notes = listed(await this.call<unknown>({ op: 'merge_requests.notes', path: `/merge_requests/${Number(r.iid)}/notes`, query: { sort: 'asc', order_by: 'created_at', per_page: 100 } }, 'null'))
        // GitLab's own notes, and those that not everybody with the project may read
        const said = notes.filter((n) => n.system !== true && n.internal !== true && n.confidential !== true && !isBot(n)).slice(0, CHANGE_COMMENTS_MAX)
        return { ...gitlabText('!', r), comments: said.map((n) => changeText(n.body)), people: [r, ...said].flatMap(namesOf) }
      }),
    )
  }

  async mergedRequests(_repo: RepoRef, since: Date | null, cursor: string | null): Promise<MergedRequestsPage> {
    const page = pageNumberOf(cursor)
    const found = listed(await this.call<unknown>({ op: 'merge_requests.list', path: '/merge_requests', query: { state: 'merged', order_by: 'updated_at', sort: 'desc', updated_after: since?.toISOString(), per_page: MERGED_REQUESTS_PAGE, page } }))
    const requests = found.flatMap((mr): HostMergedRequest[] => {
      const mergedAt = whenOf(mr.merged_at) ?? whenOf(mr.updated_at)
      if (!mergedAt || !Number.isSafeInteger(mr.iid) || (since && mergedAt <= since)) return []
      return [{ ...gitlabText('!', mr), number: mr.iid as number, mergedAt, commit: mergedAs(mr) }]
    })
    return { requests, next: found.length < MERGED_REQUESTS_PAGE ? null : String(page + 1) }
  }

  async readIssue(_repo: RepoRef, kind: 'issue' | 'merge_request', number: number): Promise<HostChangeText | null> {
    const found = await this.call<GitLabText>(kind === 'issue' ? { op: 'issues.get', path: `/issues/${number}` } : { op: 'merge_requests.get', path: `/merge_requests/${number}` }, 'null')
    // the project's token reads confidential issues, which its members may not
    return found && typeof found === 'object' && found.confidential !== true ? gitlabText(kind === 'issue' ? '#' : '!', { ...found, iid: number }) : null
  }

  /** The best common ancestor of two commits; null when they have none. */
  private async mergeBase(a: string, b: string): Promise<string | null> {
    const found = await this.call<{ id?: unknown }>({ op: 'repository.merge_base', path: `/repository/merge_base?refs[]=${enc(a)}&refs[]=${enc(b)}` }, 'null')
    return typeof found?.id === 'string' ? found.id : null
  }

  async changedFiles(_repo: RepoRef, from: string, to: string): Promise<{ files: ChangedTreeFile[]; truncated: boolean } | null> {
    const c = await this.compare(from, to, true)
    if (!c) return null
    const files = c.diffs.flatMap((d): ChangedTreeFile[] => {
      const path = typeof d.new_path === 'string' ? d.new_path : ''
      const before = typeof d.old_path === 'string' ? d.old_path : ''
      const gone: ChangedTreeFile[] = before && (d.deleted_file === true || d.renamed_file === true) ? [{ path: before, mode: null }] : []
      return d.deleted_file === true || !path ? gone : [...gone, { path, mode: String(d.b_mode ?? '') }]
    })
    // a file that became a folder's name, or a link, comes as one that went and one that came: take away first
    return { files: [...files.filter((f) => f.mode === null), ...files.filter((f) => f.mode !== null)], truncated: c.cut }
  }

  async blobAt(_repo: RepoRef, commitSha: string, path: string): Promise<{ sha: string; size: number | null } | null> {
    const res = await this.send({ op: 'files.head', method: 'HEAD', path: `/repository/files/${enc(path)}`, query: { ref: commitSha } })
    if (res.status === 404) return null
    if (res.status < 200 || res.status >= 300) throw new GitLabHostRequestError('files.head', res.status, `GitLab answered ${res.status}.`, false)
    const sha = res.headers.get('x-gitlab-blob-id') ?? ''
    const size = Number(res.headers.get('x-gitlab-size') ?? Number.NaN)
    return SHA.test(sha) ? { sha, size: Number.isInteger(size) && size >= 0 ? size : null } : null
  }

  async readBlobUpTo(_repo: RepoRef, sha: string, maxBytes: number): Promise<Uint8Array | null> {
    let res: SafeResponse
    try {
      res = await this.send({ op: 'blobs.raw', path: `/repository/blobs/${enc(sha)}/raw`, maxBytes })
    } catch (err) {
      if (err instanceof GitLabHostTooLargeError) return null
      throw err
    }
    if (res.status < 200 || res.status >= 300) throw new GitLabHostRequestError('blobs.raw', res.status, gitlabMessage(res), false)
    return res.body
  }

  async readBlob(_repo: RepoRef, sha: string): Promise<Uint8Array> {
    const res = await this.send({ op: 'blobs.raw', path: `/repository/blobs/${enc(sha)}/raw`, maxBytes: GITLAB_BLOB_MAX_BYTES })
    if (res.status < 200 || res.status >= 300) throw new GitLabHostRequestError('blobs.raw', res.status, gitlabMessage(res), false)
    return res.body
  }

  async readFileAt(_repo: RepoRef, commitSha: string, path: string, maxBytes: number): Promise<GitFileAt | null> {
    if (!SHA.test(commitSha)) throw new TypeError('readFileAt takes a commit id')
    let f: { blob_id?: unknown; content?: unknown; encoding?: unknown } | null
    try {
      // base64 is four thirds of the file; 64 KB for the rest of the answer
      f = await this.call({ op: 'files.get', path: `/repository/files/${enc(path)}`, query: { ref: commitSha }, maxBytes: Math.ceil((maxBytes * 4) / 3) + 65_536 }, 'null')
    } catch (err) {
      if (err instanceof GitLabHostTooLargeError) return { sha: null, bytes: null }
      throw err
    }
    if (!f) return null
    if (typeof f.blob_id !== 'string' || !SHA.test(f.blob_id) || typeof f.content !== 'string') throw new GitLabHostRequestError('files.get', 200, 'GitLab gave the file no content.', false)
    const bytes = f.encoding === 'base64' ? Uint8Array.from(Buffer.from(f.content, 'base64')) : new TextEncoder().encode(f.content)
    return { sha: f.blob_id, bytes: bytes.byteLength > maxBytes ? null : bytes }
  }

  async createCommit(
    repo: RepoRef,
    c: NewGitCommit,
  ): Promise<{ commitSha: string }> {
    const branch = c.branch
    if (!branch) throw new GitLabHostRequestError('commits.create', null, 'A GitLab commit needs the branch it goes on.', false)
    const current = await this.getBranchHead(repo, branch)
    if (current && current.commitSha !== c.parentSha) throw new GitHostBranchMovedError(branch)
    // create or update: what is a file at the parent
    const listing = await this.readTreeListing(repo, c.parentSha, c.roots && c.roots.length > 0 ? c.roots : rootsOf(c.files.map((f) => f.path)), c.files.map((f) => f.path))
    const files = new Set(listing.entries.filter((e) => e.type === 'blob').map((e) => e.path))
    const actions: Array<Record<string, string>> = []
    for (const f of c.files) {
      let exists = files.has(f.path)
      if (!exists && listing.truncated) exists = await this.fileExists(f.path, c.parentSha)
      const text = typeof f.content === 'string'
      actions.push({
        action: exists ? 'update' : 'create',
        file_path: f.path,
        content: text ? (f.content as string) : Buffer.from(f.content as Uint8Array).toString('base64'),
        encoding: text ? 'text' : 'base64',
      })
    }
    for (const path of c.deleted ?? []) actions.push({ action: 'delete', file_path: path })
    const made = await this.call<{ id?: unknown; parent_ids?: unknown }>({
      op: 'commits.create',
      method: 'POST',
      path: '/repository/commits',
      json: { branch, commit_message: c.message, actions, ...(current ? {} : { start_sha: c.parentSha }) },
      timeoutMs: GITLAB_COMMIT_TIMEOUT_MS,
    })
    if (!made || typeof made.id !== 'string' || !SHA.test(made.id)) throw new GitLabHostRequestError('commits.create', 201, 'GitLab gave no commit id.', false)
    // a push to the branch between the read and the commit put it under this one
    const parents = Array.isArray(made.parent_ids) ? made.parent_ids : []
    if (parents[0] !== c.parentSha) throw new GitHostBranchMovedError(branch)
    return { commitSha: made.id }
  }

  async firstCommit(repo: RepoRef, c: FirstCommit): Promise<void> {
    if (await this.getBranchHead(repo, c.branch)) throw new GitHostBranchMovedError(c.branch)
    await this.call({
      op: 'commits.create',
      method: 'POST',
      path: '/repository/commits',
      json: { branch: c.branch, commit_message: c.message, actions: [{ action: 'create', file_path: c.path, content: c.text, encoding: 'text' }] },
      timeoutMs: GITLAB_COMMIT_TIMEOUT_MS,
    })
  }

  private async fileExists(path: string, ref: string): Promise<boolean> {
    const res = await this.send({ op: 'files.head', method: 'HEAD', path: `/repository/files/${enc(path)}`, query: { ref } })
    if (res.status === 404) return false
    if (res.status >= 200 && res.status < 300) return true
    throw new GitLabHostRequestError('files.head', res.status, `GitLab answered ${res.status}.`, false)
  }

  async createBranch(repo: RepoRef, branch: string, commitSha: string): Promise<void> {
    // the commit made the branch already (createCommit): nothing to do when it is where the export wants it
    const head = await this.getBranchHead(repo, branch)
    if (head?.commitSha === commitSha) return
    if (head) throw new GitHostBranchMovedError(branch)
    await this.call({ op: 'branches.create', method: 'POST', path: '/repository/branches', json: { branch, ref: commitSha } })
  }

  async listBranches(_repo: RepoRef, max: number): Promise<GitBranches> {
    const branches: GitBranch[] = []
    for (let page = 1; ; page++) {
      const list = await this.call<Array<{ name?: unknown; commit?: { id?: unknown } | null } | null>>({ op: 'branches.list', path: '/repository/branches', query: { per_page: BRANCHES_PAGE, page } })
      const items = Array.isArray(list) ? list : []
      branches.push(...branchesOf(items.map((b) => ({ name: b?.name, commit: b?.commit?.id }))))
      if (branches.length > max || items.length < BRANCHES_PAGE) return firstBranches(branches, max)
    }
  }

  async deleteBranch(repo: RepoRef, branch: string, commitSha: string): Promise<GitBranchDeleted> {
    const head = await this.getBranchHead(repo, branch)
    if (head?.commitSha !== commitSha) return head ? 'moved' : 'gone'
    // 204 without a body; 404 for one that somebody else deleted in between
    const res = await this.send({ op: 'branches.delete', method: 'DELETE', path: `/repository/branches/${enc(branch)}` })
    if (res.status === 404) return 'gone'
    if (res.status < 200 || res.status >= 300) throw new GitLabHostRequestError('branches.delete', res.status, gitlabMessage(res), false)
    return 'deleted'
  }

  async updateBranch(repo: RepoRef, branch: string, commitSha: string): Promise<'updated' | 'not_fast_forward'> {
    // GitLab cannot move a branch through its API: only a branch already at the commit counts as updated
    const head = await this.getBranchHead(repo, branch)
    return head?.commitSha === commitSha ? 'updated' : 'not_fast_forward'
  }

  async findOpenPullRequest(_repo: RepoRef, head: string, base: string): Promise<{ number: number; url: string } | null> {
    const list = await this.call<Array<{ iid?: unknown; web_url?: unknown; source_branch?: unknown; target_branch?: unknown }>>({
      op: 'merge_requests.list',
      path: '/merge_requests',
      query: { source_branch: head, target_branch: base, state: 'opened', per_page: 10 },
    })
    const mr = (Array.isArray(list) ? list : []).find((m) => m.source_branch === head && m.target_branch === base && typeof m.iid === 'number')
    return mr ? { number: mr.iid as number, url: String(mr.web_url ?? '') } : null
  }

  async openPullRequest(repo: RepoRef, pr: { head: string; base: string; title: string; body: string }): Promise<{ number: number; url: string }> {
    try {
      const made = await this.call<{ iid?: unknown; web_url?: unknown }>({
        op: 'merge_requests.create',
        method: 'POST',
        path: '/merge_requests',
        json: { source_branch: pr.head, target_branch: pr.base, title: pr.title, description: withoutDecidingActions(pr.body) },
      })
      if (!made || typeof made.iid !== 'number') throw new GitLabHostRequestError('merge_requests.create', 201, 'GitLab gave no merge request number.', false)
      return { number: made.iid, url: String(made.web_url ?? '') }
    } catch (err) {
      // an open merge request of the branch exists already (a resumed export): that one is the export's
      if (err instanceof GitLabHostRequestError && err.status === 409) {
        const open = await this.findOpenPullRequest(repo, pr.head, pr.base)
        if (open) return open
      }
      throw err
    }
  }

  async updatePullRequestBody(_repo: RepoRef, number: number, body: string): Promise<void> {
    await this.call({ op: 'merge_requests.update', method: 'PUT', path: `/merge_requests/${number}`, json: { description: withoutDecidingActions(body) } })
  }

  async closePullRequest(_repo: RepoRef, number: number): Promise<void> {
    await this.call({ op: 'merge_requests.update', method: 'PUT', path: `/merge_requests/${number}`, json: { state_event: 'close' } })
  }

  async readPullRequest(_repo: RepoRef, number: number): Promise<PullRequestState | null> {
    const mr = await this.mergeRequest(number)
    return mr ? { state: mr.state === 'merged' ? 'merged' : mr.state === 'closed' ? 'closed' : 'open', branch: mr.branch, headSha: mr.headSha, mergeCommitSha: mr.mergeCommitSha, body: mr.body } : null
  }

  /** `GET /merge_requests/:iid` (the daily follow-up of exports without a webhook); null when there is none. */
  async mergeRequest(number: number): Promise<GitLabMergeRequestState | null> {
    const mr = await this.call<{ state?: unknown; source_branch?: unknown; merge_commit_sha?: unknown; squash_commit_sha?: unknown; sha?: unknown; description?: unknown }>(
      { op: 'merge_requests.get', path: `/merge_requests/${number}` },
      'null',
    )
    if (!mr) return null
    const state = mr.state === 'opened' || mr.state === 'closed' || mr.state === 'merged' || mr.state === 'locked' ? mr.state : null
    if (!state || typeof mr.source_branch !== 'string') throw new GitLabHostRequestError('merge_requests.get', 200, 'GitLab gave the merge request no state or branch.', false)
    return { state, branch: mr.source_branch, headSha: typeof mr.sha === 'string' && SHA.test(mr.sha) ? mr.sha : null, mergeCommitSha: state === 'merged' ? mergedAs(mr) : null, body: typeof mr.description === 'string' ? mr.description : '' }
  }

  // ── SPC-12: the merge requests that work items follow ───────────────────

  /** The merge request (`GET /merge_requests/:iid`, with its newest pipeline) and who approved it (`/approvals`; one that is not told counts as none). */
  async followedRequest(number: number, wanted?: (pr: ListedRequest) => boolean): Promise<FollowedRequest | null> {
    const mr = await this.call<Record<string, unknown>>({ op: 'merge_requests.get', path: `/merge_requests/${number}` }, 'null')
    if (!mr) return null
    const state = mr.state === 'merged' || mr.state === 'closed' ? mr.state : mr.state === 'opened' || mr.state === 'locked' ? 'open' : null
    const listed = listedRequestOf(mr)
    const author = mr.author as GitLabText['author'] | undefined
    if (!state || !listed || typeof mr.web_url !== 'string') throw new GitLabHostRequestError('merge_requests.get', 200, 'GitLab gave the merge request no state, branch or address.', false)
    if (wanted && !wanted(listed)) return null
    const approvals = await this.send({ op: 'merge_requests.approvals', path: `/merge_requests/${number}/approvals` })
    return followedOf({
      ...listed,
      url: mr.web_url,
      state,
      draft: mr.draft === true,
      author: typeof author?.username === 'string' ? author.username : null,
      updatedAt: whenOf(mr.updated_at),
      mergedAt: state === 'merged' ? whenOf(mr.merged_at) : null,
      checks: gitlabChecks(mr.head_pipeline as GitLabPipeline | null | undefined),
      review: gitlabReview(typeof mr.detailed_merge_status === 'string' ? mr.detailed_merge_status : null, gitlabApprovalsOf(approvals.status === 200 ? approvals.json() : null)),
    })
  }

  /** `GET /merge_requests`, pages of 100, those that changed last first. */
  async followedRequests(wanted: RequestsWanted, max: number): Promise<ListedRequest[]> {
    const out: ListedRequest[] = []
    const since = wanted.state === 'open' ? null : wanted.since
    for (let page = 1; out.length < max; page++) {
      const list = await this.call<unknown>({ op: 'merge_requests.list', path: '/merge_requests', query: { state: wanted.state === 'open' ? 'opened' : wanted.state, order_by: 'updated_at', sort: 'desc', updated_after: since?.toISOString(), per_page: REQUESTS_PAGE, page } })
      const items = (Array.isArray(list) ? list : []) as Array<Record<string, unknown>>
      out.push(...items.filter((mr) => !since || (whenOf(wanted.state === 'merged' ? mr.merged_at : (mr.closed_at ?? mr.updated_at))?.getTime() ?? 0) >= since.getTime()).flatMap((mr) => listedRequestOf(mr) ?? []))
      if (items.length < REQUESTS_PAGE) break
    }
    return out.slice(0, max)
  }

  // ── PRQ-4: a merge request to read (https://docs.gitlab.com/api/merge_requests/) ─────────────────

  async openRequests(max: number): Promise<{ items: OpenRequest[]; isMore: boolean }> {
    const { items, isMore } = await this.listed('merge_requests.list', '/merge_requests', max, { state: 'opened', order_by: 'updated_at', sort: 'desc' })
    return { items: items.flatMap((mr) => openRequestOf(mr) ?? []), isMore }
  }

  /** The merge request with its approvals and with what each reviewer said, which a server before GitLab 15 does not tell. */
  async requestToRead(number: number): Promise<RequestToRead | null> {
    const mr = await this.call<Record<string, unknown>>({ op: 'merge_requests.get', path: `/merge_requests/${number}` }, 'null')
    if (!mr) return null
    const listed = openRequestOf(mr)
    const at = mr.state === 'merged' || mr.state === 'closed' ? mr.state : mr.state === 'opened' || mr.state === 'locked' ? 'open' : null
    if (!listed || !at) throw new GitLabHostRequestError('merge_requests.get', 200, 'GitLab gave the merge request no state, branch or address.', false)
    const [approvals, reviewers] = await Promise.all([
      this.send({ op: 'merge_requests.approvals', path: `/merge_requests/${number}/approvals` }),
      this.send({ op: 'merge_requests.reviewers', path: `/merge_requests/${number}/reviewers` }),
    ])
    const approved = gitlabApprovalsOf(approvals.status === 200 ? approvals.json() : null)
    const checks = gitlabChecks(mr.head_pipeline as GitLabPipeline | null | undefined)
    const said = approvals.status === 200 ? (approvals.json() as { approved_by?: unknown }).approved_by : null
    const refs = (mr.diff_refs ?? {}) as { base_sha?: unknown }
    // "1000+" of one that changes more
    const files = typeof mr.changes_count === 'string' ? Number.parseInt(mr.changes_count, 10) : Number.NaN
    return {
      ...listed,
      ...summaryOf(at, mr.draft === true, checks, gitlabReview(typeof mr.detailed_merge_status === 'string' ? mr.detailed_merge_status : null, approved)),
      body: typeof mr.description === 'string' ? mr.description : '',
      baseSha: typeof refs.base_sha === 'string' && SHA.test(refs.base_sha) ? refs.base_sha : null,
      checks: checks.map(checkOf),
      reviewers: gitlabReviewersOf(mr.reviewers, reviewers.status === 200 ? reviewers.json() : null, said),
      approvalsMissing: approvals.status === 200 ? approved.approvals_left : null,
      additions: null,
      deletions: null,
      files: Number.isNaN(files) ? null : files,
      commits: null,
      mergedAt: at === 'merged' ? (whenOf(mr.merged_at)?.toISOString() ?? null) : null,
      closedAt: at === 'closed' ? (whenOf(mr.closed_at)?.toISOString() ?? null) : null,
      mergeCommit: at === 'merged' ? mergedAs(mr) : null,
    }
  }

  async commitsToRead(number: number, max: number): Promise<{ commits: CommitToRead[]; isMore: boolean }> {
    const { items, isMore } = await this.listed('merge_requests.commits', `/merge_requests/${number}/commits`, max)
    // GitLab begins with the newest one
    return { commits: items.flatMap((c) => (typeof c.id === 'string' ? [{ sha: c.id, title: String(c.title ?? ''), author: typeof c.author_name === 'string' ? c.author_name : null, at: whenOf(c.authored_date ?? c.created_at)?.toISOString() ?? null, ...madeBy(c.message) }] : [])).reverse(), isMore }
  }

  async filesToRead(number: number, max: number): Promise<{ files: FileToRead[]; isMore: boolean }> {
    const { items, isMore } = await this.listed('merge_requests.diffs', `/merge_requests/${number}/diffs`, max)
    return { files: items.flatMap(gitlabFileOf), isMore }
  }

  /** A list, in pages of 100. */
  async listed(op: string, path: string, max: number, query: Record<string, string> = {}): Promise<{ items: Array<Record<string, unknown>>; isMore: boolean }> {
    const items: Array<Record<string, unknown>> = []
    for (let page = 1; items.length <= max; page++) {
      const list = await this.call<unknown>({ op, path, query: { ...query, per_page: 100, page }, timeoutMs: GITLAB_COMPARE_TIMEOUT_MS, maxBytes: GITLAB_COMPARE_MAX_BYTES })
      if (Array.isArray(list)) items.push(...(list as Array<Record<string, unknown>>))
      if (!Array.isArray(list) || list.length < 100) return { items: items.slice(0, max), isMore: items.length > max }
    }
    return { items: items.slice(0, max), isMore: true }
  }

  // ── SYNC-6: drift checks on merge requests ──────────────────────────────

  /**
   * The files a merge request changes (`GET /merge_requests/:iid/diffs`, GitLab 15.7 or later, pages of 100), at most
   * `max`, each with its difference (IMP-5; null for a binary file or one GitLab finds too large) and, for one that
   * moved, where it was (`from`, IMP-2); `truncated` when it changes more.
   */
  async listMergeRequestFiles(iid: number, max = 300): Promise<{ files: Array<{ path: string; removed: boolean; from?: string; patch: string | null }>; truncated: boolean }> {
    const files: Array<{ path: string; removed: boolean; from?: string; patch: string | null }> = []
    for (let page = 1; files.length < max; page++) {
      const list = await this.call<Array<{ new_path?: unknown; old_path?: unknown; deleted_file?: unknown; renamed_file?: unknown; diff?: unknown }>>({ op: 'merge_requests.diffs', path: `/merge_requests/${iid}/diffs`, query: { page, per_page: 100 } })
      const entries = Array.isArray(list) ? list : []
      for (const d of entries) {
        const removed = d.deleted_file === true
        const path = removed ? d.old_path : d.new_path
        if (typeof path === 'string' && path) files.push({ path, removed, ...(d.renamed_file === true && typeof d.old_path === 'string' ? { from: d.old_path } : {}), patch: typeof d.diff === 'string' && d.diff ? d.diff : null })
      }
      if (entries.length < 100) return { files: files.slice(0, max), truncated: files.length > max }
    }
    return { files: files.slice(0, max), truncated: true }
  }

  /** Whether the connection's token may write (the `api` scope): `assertCanWrite` without a repository reference. */
  async assertApiScope(): Promise<void> {
    await this.assertCanWrite(NO_REF)
  }

  /** `GET /merge_requests/:iid`: what a drift check reads of a merge request (never stored); null when there is none. */
  async driftMergeRequest(iid: number): Promise<GitLabDriftMergeRequest | null> {
    const mr = await this.call<Record<string, unknown>>({ op: 'merge_requests.get', path: `/merge_requests/${iid}` }, 'null')
    if (!mr) return null
    const out = driftMergeRequestOf(mr)
    if (!out) throw new GitLabHostRequestError('merge_requests.get', 200, 'GitLab gave the merge request no state, branch or head.', false)
    return out
  }

  /**
   * The newest status named `name` of commit `sha` on `ref` (`GET /repository/commits/:sha/statuses`, the latest of
   * each name), or null when it has none.
   */
  async latestCommitStatus(sha: string, name: string, ref: string | null): Promise<{ status: string; description: string | null } | null> {
    const list = await this.call<Array<{ name?: unknown; status?: unknown; description?: unknown }>>(
      { op: 'statuses.list', path: `/repository/commits/${enc(sha)}/statuses`, query: { name, ref: ref ?? undefined, per_page: 20 } },
      'null',
    )
    const found = (Array.isArray(list) ? list : []).find((s) => s.name === name && typeof s.status === 'string')
    return found ? { status: found.status as string, description: typeof found.description === 'string' ? found.description : null } : null
  }

  /**
   * `POST /statuses/:sha`: the commit status named `name` (GitLab adds it to the commit's newest pipeline of `ref`, or
   * makes an external one). `target_url` and `description` are at most 255 characters. GitLab refuses a state its
   * job cannot move to from the one it has (400 `Cannot transition status`: a second `pending`, a write that ran
   * twice): that status shows the state already, `unchanged`.
   */
  async setCommitStatus(sha: string, s: { state: GitLabCommitState; name: string; ref: string | null; targetUrl: string | null; description: string }): Promise<'set' | 'unchanged'> {
    const res = await this.send({
      op: 'statuses.create',
      method: 'POST',
      path: `/statuses/${enc(sha)}`,
      json: { state: s.state, name: s.name, description: [...s.description].slice(0, 255).join(''), ...(s.ref ? { ref: s.ref } : {}), ...(s.targetUrl && s.targetUrl.length <= 255 ? { target_url: s.targetUrl } : {}) },
    })
    if (res.status >= 200 && res.status < 300) return 'set'
    const message = gitlabMessage(res)
    if (res.status === 400 && /cannot transition status/i.test(message)) return 'unchanged'
    // another update of this commit's statuses is running (GitLab's lock): worth another attempt
    if (res.status === 409) throw new GitLabHostRequestError('statuses.create', 409, message, true)
    throw new GitLabHostRequestError('statuses.create', res.status, message, false)
  }

  /** The id of the token's user (`GET /user`): the author of the notes the drift check writes. */
  async currentUserId(): Promise<number> {
    const u = await this.call<{ id?: unknown }>({ op: 'user.get', path: '/user', absolute: true })
    if (!u || typeof u.id !== 'number') throw new GitLabHostRequestError('user.get', 200, 'GitLab gave the user no id.', false)
    return u.id
  }

  /** One page of a merge request's notes, oldest first (`GET /merge_requests/:iid/notes`, 100 a page). */
  async listMergeRequestNotes(iid: number, page: number): Promise<GitLabNote[]> {
    const list = await this.call<Array<{ id?: unknown; body?: unknown; system?: unknown; author?: { id?: unknown } | null }>>({
      op: 'notes.list',
      path: `/merge_requests/${iid}/notes`,
      query: { sort: 'asc', order_by: 'created_at', per_page: 100, page },
    })
    return (Array.isArray(list) ? list : [])
      .filter((n) => typeof n.id === 'number')
      .map((n) => ({ id: n.id as number, body: typeof n.body === 'string' ? n.body : '', system: n.system === true, authorId: typeof n.author?.id === 'number' ? n.author.id : null }))
  }

  /** `POST /merge_requests/:iid/notes`: a note on the merge request; its id. */
  async createMergeRequestNote(iid: number, body: string): Promise<number> {
    const made = await this.call<{ id?: unknown }>({ op: 'notes.create', method: 'POST', path: `/merge_requests/${iid}/notes`, json: { body: withoutQuickActions(body) } })
    if (!made || typeof made.id !== 'number') throw new GitLabHostRequestError('notes.create', 201, 'GitLab gave the note no id.', false)
    return made.id
  }

  /** `PUT /merge_requests/:iid/notes/:id`: the note's new body. */
  async updateMergeRequestNote(iid: number, noteId: number, body: string): Promise<void> {
    await this.call({ op: 'notes.update', method: 'PUT', path: `/merge_requests/${iid}/notes/${noteId}`, json: { body: withoutQuickActions(body) } })
  }
}

/** `assertCanWrite` reads no repository reference. */
const NO_REF: RepoRef = { orgId: '', repositoryId: '', owner: '', name: '' }

/** The states a commit status can be set to. */
export type GitLabCommitState = 'pending' | 'running' | 'success' | 'failed' | 'canceled' | 'skipped'

/** A merge request as SYNC-6's drift check reads it. */
export interface GitLabDriftMergeRequest {
  iid: number
  state: 'opened' | 'closed' | 'merged' | 'locked'
  draft: boolean
  title: string
  description: string
  sourceBranch: string
  targetBranch: string
  /** The head commit (lower case). */
  sha: string
  /** The source branch is in another project (a fork). */
  fork: boolean
  /** IMP-5: its labels, who opened it, and when it was merged. */
  labels: string[]
  author: { id: string; login: string } | null
  mergedAt: Date | null
}

/** A note of a merge request, the fields the drift check reads. */
export interface GitLabNote {
  id: number
  body: string
  system: boolean
  authorId: number | null
}

/** GitLab's merge request answer, the fields a drift check reads (null when it is not one). */
export function driftMergeRequestOf(mr: Record<string, unknown>): GitLabDriftMergeRequest | null {
  const state = mr.state === 'opened' || mr.state === 'closed' || mr.state === 'merged' || mr.state === 'locked' ? mr.state : null
  const sha = typeof mr.sha === 'string' && SHA.test(mr.sha.toLowerCase()) ? mr.sha.toLowerCase() : null
  if (typeof mr.iid !== 'number' || !state || !sha || typeof mr.source_branch !== 'string' || typeof mr.target_branch !== 'string') return null
  const source = mr.source_project_id
  const target = mr.target_project_id
  const author = mr.author as { id?: unknown; username?: unknown } | null | undefined
  const mergedAt = typeof mr.merged_at === 'string' ? new Date(mr.merged_at) : null
  return {
    iid: mr.iid,
    state,
    // `work_in_progress` on a GitLab before 13.12
    draft: mr.draft === true || mr.work_in_progress === true,
    title: typeof mr.title === 'string' ? mr.title : '',
    description: typeof mr.description === 'string' ? mr.description : '',
    sourceBranch: mr.source_branch,
    targetBranch: mr.target_branch,
    sha,
    fork: typeof source === 'number' && typeof target === 'number' && source !== target,
    labels: Array.isArray(mr.labels) ? mr.labels.filter((l): l is string => typeof l === 'string') : [],
    author: typeof author?.id === 'number' && typeof author.username === 'string' ? { id: String(author.id), login: author.username } : null,
    mergedAt: mergedAt && !Number.isNaN(mergedAt.getTime()) ? mergedAt : null,
  }
}

export interface GitLabMergeRequestState {
  state: 'opened' | 'closed' | 'merged' | 'locked'
  branch: string
  /** The newest commit of the source branch; of a merged one, the commit that was merged. */
  headSha: string | null
  /** The commit the target branch holds the merge request as: the merge commit, the squash commit, or (fast-forward) its head. */
  mergeCommitSha: string | null
  body: string
}

/** What a merged merge request became on its target branch (GitLab's API and webhook name the same fields). */
export function mergedAs(mr: { merge_commit_sha?: unknown; squash_commit_sha?: unknown; sha?: unknown; last_commit?: unknown }): string | null {
  const sha = (v: unknown) => (typeof v === 'string' && SHA.test(v) ? v : null)
  const last = mr.last_commit && typeof mr.last_commit === 'object' ? (mr.last_commit as { id?: unknown }).id : undefined
  return sha(mr.merge_commit_sha) ?? sha(mr.squash_commit_sha) ?? sha(mr.sha) ?? sha(last)
}
