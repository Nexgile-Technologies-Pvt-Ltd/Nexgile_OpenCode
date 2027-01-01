/**
 * RPO-4 (#973): SPC-13's `GitHostClient` for a repository of a Bitbucket connection, so that link checks, coverage, exports,
 * imports and drift checks work there as they do on the other hosts. This file has what both products share;
 * `bitbucket-cloud-client.ts` and `bitbucket-server-client.ts` have the calls that differ.
 *
 * Branches, tags, commits, folders and files are read over Git itself (git-fetch.ts), not over the REST API:
 *
 * - the REST API lists files without the ids of their blobs, which the import and the coverage compare files by, and 100
 *   entries a call; Git answers the whole tree of a commit in one request, with every mode and blob;
 * - Bitbucket Cloud counts Git's requests apart from those of the API, of which a token has 1,000 an hour.
 *
 * A tree whose answer is too large for one request is read folder by folder (`readTreePart`). The paths that differ
 * between two commits, whatever their history, come from their two trees in one request (`changedPaths`).
 *
 * Errors (`host-error-types.ts`): a refused token is `BitbucketHostAccessError`, a missing scope `BitbucketHostScopeError` with
 * its name, a wait that is too long `HostRateLimitError`; a server error or no answer is a `BitbucketHostRequestError` that
 * may be tried again, any other answer one that may not, with Bitbucket's own message (at most 300 characters).
 */
import type { CodeReleaseRef } from '@nexgile/shared/protocol'
import { SafeFetchError, type SafeResponse } from '../../http/safe-fetch.ts'
import { BitbucketBusyError, BitbucketRefusedError, messageOf, missingPermissionOf, objectOf, scopesOf, type BitbucketApi, type BitbucketRequest } from '../../modules/git/bitbucket/api.ts'
import type { CommitChanges, ComparedFileChanges } from '../../modules/git/github/client.ts'
import { HostUnavailableError, type FetchRules } from '../../modules/git/gitlab.ts'
import { relayProblemOf } from '../../modules/git/relay-connection.ts'
import type { GitRelayProblem } from '../../relay/git-errors.ts'
import { entriesOf, fetchObjects, GitFetchError, lsRefs, newestFirst, PACK_MAX_BYTES, parentsOfCommit, pathsBetween, treeOfCommit, wordsOfCommit, type GitObjectRead, type GitRemote } from './git-fetch.ts'
import { type FollowedHost, type FollowedRequest, type ListedRequest, type RequestsWanted } from './followed-request.ts'
import { HostAccessError, HostRateLimitError, HostRequestError, HostScopeError, type HostAccessReason } from './host-error-types.ts'
import { branchesOf, commitTextOf, firstBranches, type FirstCommit, type GitBranchDeleted, type GitBranches, type GitCommitText, type GitFileAt, type GitHostClient, type GitLastChange, type GitTreeEntry, type HistoryPage, type HostChangeText, type MergedRequestsPage, type NewGitCommit, type PullRequestState, type RepoRef } from './git-host.ts'
import { besideFolders, outermost } from './gitlab-host-client.ts'
import type { CommitToRead, FileToRead, OpenRequest, RequestsToRead, RequestToRead } from './request-to-read.ts'
import { TreeParts } from './tree-parts.ts'

/** What the client needs of the connection: made when it first calls Bitbucket. */
export interface BitbucketAccess {
  api: BitbucketApi
  /** As the REST API names it: `<workspace>/{<id>}`, which stays when it is renamed, or `<PROJECT>/<repository>`. */
  address: string
  cloneUrl: string
  /** Its page. */
  webUrl: string
  /** RPO-9: a relay in its network calls it, whose file says what may be written to; a push that it does not allow is refused before it is sent. */
  isRelayed?: boolean
}

export type BitbucketAccessSource = () => Promise<BitbucketAccess>

export interface BitbucketClientOptions {
  /** False while a tree that is too large for one call is not read folder by folder (`specs.code_areas`). */
  parts?: boolean
  /** For tests. */
  maxTreeBytes?: number
  maxEntries?: number
}

/** Files and folders of one list: as many as are kept of a repository. */
export const BITBUCKET_TREE_MAX_ENTRIES = 300_000
/** The largest blob read (an import of an image). */
export const BITBUCKET_BLOB_MAX_BYTES = 32 * 1024 * 1024
/** Most files of one comparison; a longer one is `truncated`. */
export const BITBUCKET_COMPARE_MAX_FILES = 3_000
/** Of a pull request's title and description. */
export const BITBUCKET_TITLE_MAX = 255
export const BITBUCKET_DESCRIPTION_MAX = 32_000
/** The commits of a comparison: some 100,000. */
const HISTORY_MAX_BYTES = 24 * 1024 * 1024
/** RPO-15: how far back a history is read, in one answer. */
const HISTORY_DEPTH = 20_000
export const ANSWER_MAX_BYTES = 16 * 1024 * 1024
export const LONG_TIMEOUT_MS = 60_000
export const COMMIT_TIMEOUT_MS = 120_000
/** The folders a client keeps: the ones on the way to the files of one job. */
const KEPT = 200
const GIT_TRIES = 3
const SHA = /^[0-9a-f]{40}$/
const HEADS = 'refs/heads/'
const TAGS = 'refs/tags/'

export class BitbucketHostAccessError extends HostAccessError {
  override readonly name = 'BitbucketHostAccessError'
  constructor(reason: HostAccessReason) {
    super(
      'bitbucket',
      reason,
      reason === 'token_refused'
        ? "Bitbucket refused the connection's token."
        : reason === 'credential_expired'
          ? "The Bitbucket connection's token has expired."
          : reason === 'credential_invalid'
            ? "The Bitbucket connection's token is no longer valid."
            : reason === 'turned_off'
              ? 'Bitbucket is turned off for now.'
              : 'The repository has no Bitbucket connection.',
    )
  }
}

export class BitbucketHostScopeError extends HostScopeError {
  override readonly name = 'BitbucketHostScopeError'
  constructor(op: string, scope: string, writes: boolean) {
    super('bitbucket', op, scope, writes, `The Bitbucket connection's token may not ${writes ? 'write to' : 'read'} this repository: it needs "${scope}".`)
  }
}

export class BitbucketHostRequestError extends HostRequestError {
  override readonly name = 'BitbucketHostRequestError'
  constructor(op: string, status: number | null, message: string, retryable: boolean) {
    super('bitbucket', op, status, message, retryable)
  }
}

/** The answer is larger than the client reads. */
export class BitbucketTooLargeError extends BitbucketHostRequestError {
  constructor(op: string) {
    super(op, null, 'The answer of Bitbucket is too large to read.', false)
  }
}

export const enc = encodeURIComponent
export const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
export const text = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null)
export const wholeSha = (v: unknown): string | null => (typeof v === 'string' && SHA.test(v) ? v : null)
export const isSha = (v: string): boolean => SHA.test(v)
/** Without half of a character at the end. */
export const whole = (cut: string): string => cut.replace(/[\uD800-\uDBFF]$/, '')

/** At most `max` characters of a description, whole lines, with a last line that says that there was more. */
export function shortened(body: string, max: number): string {
  if (body.length <= max) return body
  const more = `_This text is cut: Bitbucket takes ${max.toLocaleString('en')} characters here._`
  const room = max - more.length - 2
  const cut = body.lastIndexOf('\n', room)
  return `${(cut > room / 2 ? body.slice(0, cut) : whole(body.slice(0, room))).trimEnd()}\n\n${more}`
}

/** A map that forgets what was not used for the longest time. */
class Kept<V> {
  private readonly map = new Map<string, V>()
  get(key: string): V | undefined {
    const value = this.map.get(key)
    if (value !== undefined) {
      this.map.delete(key)
      this.map.set(key, value)
    }
    return value
  }
  set(key: string, value: V): void {
    this.map.delete(key)
    this.map.set(key, value)
    while (this.map.size > KEPT) this.map.delete(this.map.keys().next().value!)
  }
}

export interface PullRequestText {
  head: string
  base: string
  title: string
  body: string
}

/** A pull request as an export and a drift check read it. */
export interface BitbucketPullRequest {
  number: number
  state: 'open' | 'closed' | 'merged'
  draft: boolean
  title: string
  description: string
  sourceBranch: string
  targetBranch: string
  /** The beginning of the head commit's id, as Bitbucket Cloud gives it. */
  head: string | null
  /** The source branch is in another repository. */
  fork: boolean
  author: { id: string; login: string } | null
  mergedAt: Date | null
  mergeCommit: string | null
}

/** The build status of the drift check. Bitbucket keeps one of this key for each commit. */
export const BITBUCKET_DRIFT_KEY = 'nexgile-drift-check'
/** Of a build status' description: what Data Center keeps; Cloud does not say. */
const STATUS_DESCRIPTION_MAX = 255
export type BitbucketBuildState = 'INPROGRESS' | 'SUCCESSFUL' | 'FAILED' | 'STOPPED'
export interface BuildStatus {
  /** The drift check's when left out. */
  key?: string
  state: BitbucketBuildState
  name: string
  description: string
  url: string
  /** The source branch of the pull request it is shown with. */
  branch: string | null
}
export const statusJson = (s: BuildStatus) => ({ key: s.key ?? BITBUCKET_DRIFT_KEY, state: s.state, name: s.name, description: [...s.description].slice(0, STATUS_DESCRIPTION_MAX).join(''), url: s.url })

/** The beginning of the first line of a comment that this platform wrote; nobody sees it on the page. */
export const NEXGILE_MARK = '[//]: # (nexgile-'

/** A comment on a pull request that begins with a mark of this platform. */
export interface BitbucketComment {
  id: number
  body: string
}

/** What a call of the REST API needs of the token, by Bitbucket Cloud's name for it. */
export type BitbucketCall = BitbucketRequest & { scope?: string }

export abstract class BitbucketHostClient implements GitHostClient, FollowedHost, RequestsToRead {
  private access: Promise<BitbucketAccess> | null = null
  private rulesUsed: FetchRules | undefined
  readTreePart?: NonNullable<GitHostClient['readTreePart']>
  private readonly maxTreeBytes: number
  private readonly maxEntries: number
  /** The tree and the parents of a commit, and the entries of a folder by its tree: they never change. */
  private readonly commits = new Kept<{ treeSha: string; parents: string[]; text: GitCommitText }>()
  private readonly folders = new Kept<GitTreeEntry[]>()

  constructor(
    private readonly source: BitbucketAccessSource,
    opts: BitbucketClientOptions = {},
  ) {
    this.maxTreeBytes = opts.maxTreeBytes ?? PACK_MAX_BYTES
    this.maxEntries = opts.maxEntries ?? BITBUCKET_TREE_MAX_ENTRIES
    if (opts.parts === false) return
    const parts = new TreeParts({
      list: (_repo, treeSha, recursive) => this.listTree(treeSha, recursive),
      rootOf: async (repo, commitSha) => (await this.getCommit(repo, commitSha))?.treeSha ?? null,
      wasCut: (entries) => entries.length >= this.maxEntries,
      badCursor: () => new BitbucketHostRequestError('git.fetch', 422, 'The list has no such place to go on from.', false),
    })
    this.readTreePart = (repo, commitSha, cursor, known) => parts.read(repo, commitSha, cursor, known)
  }

  get relayProblem(): GitRelayProblem | null {
    return relayProblemOf(this.rulesUsed)
  }

  protected connection(): Promise<BitbucketAccess> {
    this.access ??= this.source().then((access) => {
      this.rulesUsed = access.api.rules
      return access
    })
    this.access.catch(() => {
      this.access = null
    })
    return this.access
  }

  /** The project (or the workspace) and the repository, as the addresses of the API name them. */
  async nameThere(): Promise<string> {
    return (await this.connection()).address
  }

  // ── calls ────────────────────────────────────────────────────────────────

  /** Below the repository, or below the API when `path` starts with `//`. */
  abstract addressOf(access: BitbucketAccess, path: string): string

  /** What Bitbucket says about the repository, for a refusal of Git that does not say why. */
  abstract assertReadable(): Promise<void>

  /** The same, and the address that the repository has now where it is found by its id. */
  abstract addressNow(): Promise<{ webUrl: string; cloneUrl: string } | null>

  private failure(op: string, err: unknown): Error {
    if (err instanceof BitbucketRefusedError) return new BitbucketHostAccessError('token_refused')
    if (err instanceof BitbucketBusyError) return new HostRateLimitError('bitbucket', op, 429, err.resetAt)
    if (err instanceof HostUnavailableError) {
      const status = /^http_(\d+)$/.exec(err.reason)?.[1]
      return new BitbucketHostRequestError(op, status ? Number(status) : null, err.message, true)
    }
    if (err instanceof SafeFetchError) {
      if (err.reason === 'too_large') return new BitbucketTooLargeError(op)
      return new BitbucketHostRequestError(op, null, `Bitbucket could not be reached (${err.reason}).`, err.reason === 'timeout' || err.reason === 'network' || err.reason === 'dns_failed')
    }
    return err as Error
  }

  /** One call of the REST API; any status under 500 but a refusal is the caller's to read. */
  async send(op: string, path: string, init: BitbucketCall = {}): Promise<SafeResponse> {
    const access = await this.connection()
    const { scope, ...request } = init
    let res: SafeResponse
    try {
      res = await access.api.request(this.addressOf(access, path), { maxBytes: ANSWER_MAX_BYTES, ...request })
    } catch (err) {
      throw this.failure(op, err)
    }
    const missing = missingPermissionOf(res)
    if (missing) {
      const writes = init.method !== undefined && init.method !== 'GET'
      const has = scopesOf(res)
      // a token with the scope can still be refused in this repository or on this branch: then Bitbucket's words say it
      const needs = missing.scopes[0] ?? (scope !== undefined && (has === null || !has.includes(scope)) ? scope : null)
      if (needs) throw new BitbucketHostScopeError(op, needs, writes)
    }
    return res
  }

  protected failed(op: string, res: SafeResponse): BitbucketHostRequestError {
    return new BitbucketHostRequestError(op, res.status, messageOf(res), false)
  }

  ok(op: string, res: SafeResponse): SafeResponse {
    if (res.status < 200 || res.status >= 300) throw this.failed(op, res)
    return res
  }

  /** The answer's object for a 2xx; null for a 404. */
  async find(op: string, path: string, init: BitbucketCall = {}): Promise<Record<string, unknown> | null> {
    const res = await this.send(op, path, init)
    return res.status === 404 ? null : objectOf(this.ok(op, res))
  }

  /** The items of a list, page by page, at most `max`; null for a 404. */
  async pages(op: string, path: string, max: number, init: BitbucketCall = {}): Promise<{ items: Array<Record<string, unknown>>; more: boolean } | null> {
    const items: Array<Record<string, unknown>> = []
    for (let next: string | null = path; next !== null; ) {
      const page = await this.find(op, next, init)
      if (!page) return null
      if (!Array.isArray(page.values)) throw new BitbucketHostRequestError(op, 200, 'Bitbucket gave the list no items.', false)
      items.push(...page.values.map(obj))
      const { api } = await this.connection()
      const after = api.nextOf(this.addressOf(await this.connection(), next), page)
      const further = after === null ? null : `//${after.replace(/^\/+/, '')}`
      if (items.length > max || (items.length === max && further !== null)) return { items: items.slice(0, max), more: true }
      next = further === next ? null : further
    }
    return { items, more: false }
  }

  /** One request of Git. `missing` is what is answered when the repository has no such object; `writes`: the permission that a push needs. */
  protected async git<T>(op: string, run: (remote: GitRemote) => Promise<T>, { missing, writes, tries = GIT_TRIES }: { missing?: () => T; writes?: string; tries?: number } = {}): Promise<T> {
    const access = await this.connection()
    const { api } = access
    for (let attempt = 1; ; attempt++) {
      const { cloneUrl } = access
      try {
        await api.ready(true)
        return await run({ cloneUrl, authorization: api.authorization, rules: api.rules })
      } catch (err) {
        if (!(err instanceof GitFetchError)) throw this.failure(op, err)
        if (err.reason === 'no_object' && missing) return missing()
        if (err.reason === 'busy') {
          const until = api.note(err.status!, err.headers!, true)!
          if (attempt < tries) continue
          throw new HostRateLimitError('bitbucket', op, 429, until)
        }
        if (err.reason === 'too_large') throw new BitbucketTooLargeError(op)
        if (err.reason === 'refused' || err.reason === 'not_found') {
          const now = await this.addressNow()
          // renamed since the list was read: Git knows it by its name only
          if (now && now.cloneUrl !== cloneUrl) {
            Object.assign(access, now)
            continue
          }
          // the API shows the repository, and Git does not, or takes no push
          throw new BitbucketHostScopeError(op, writes ?? 'repository', writes !== undefined)
        }
        throw new BitbucketHostRequestError(op, err.status, err.message, err.reason === 'unavailable')
      }
    }
  }

  // ── branches, commits and files ──────────────────────────────────────────

  /** The commit that a branch or a tag is at; of an annotated tag the one it names. */
  protected async refOf(name: string): Promise<string | null> {
    return (await this.git('git.refs', (remote) => lsRefs(remote, [name]))).find((r) => r.name === name)?.sha ?? null
  }

  /** The commit that a branch is at, with one request. */
  branchHead = (branch: string): Promise<string | null> => this.refOf(`${HEADS}${branch}`)

  async getBranchHead(repo: RepoRef, branch: string): Promise<{ commitSha: string; treeSha: string } | null> {
    const commit = await this.branchHead(branch)
    return commit ? this.getCommit(repo, commit) : null
  }

  /** Null when the repository has no such commit. */
  private async commit(commitSha: string): Promise<{ treeSha: string; parents: string[]; text: GitCommitText } | null> {
    let known = this.commits.get(commitSha)
    if (!known) {
      const objects = await this.git('git.commit', (remote) => fetchObjects(remote, [commitSha], { filter: 'tree:0', maxBytes: ANSWER_MAX_BYTES }), { missing: () => new Map<string, GitObjectRead>() })
      const commit = objects.get(commitSha)
      // an id of something else, such as a file
      if (commit?.type !== 'commit') return null
      const tree = treeOfCommit(commit.content)
      const words = wordsOfCommit(commit.content)
      if (!tree) throw new BitbucketHostRequestError('git.commit', 200, 'Bitbucket gave the commit no tree.', false)
      this.commits.set(commitSha, (known = { treeSha: tree, parents: parentsOfCommit(commit.content), text: commitTextOf(words.message, words.author) }))
    }
    return known
  }

  async getCommit(_repo: RepoRef, commitSha: string): Promise<{ commitSha: string; treeSha: string } | null> {
    const commit = isSha(commitSha) ? await this.commit(commitSha) : null
    return commit && { commitSha, treeSha: commit.treeSha }
  }

  async parentsOf(_repo: RepoRef, commitSha: string): Promise<string[] | null> {
    if (!isSha(commitSha)) throw new TypeError('parentsOf takes a commit id')
    return (await this.commit(commitSha))?.parents.slice() ?? null
  }

  async textOfCommit(_repo: RepoRef, commitSha: string): Promise<GitCommitText | null> {
    if (!isSha(commitSha)) throw new TypeError('textOfCommit takes a commit id')
    return (await this.commit(commitSha))?.text ?? null
  }

  /** Git gives a history in one answer: there is one page. */
  async historyPage(repo: RepoRef, commitSha: string, _cursor: string | null): Promise<HistoryPage | null> {
    if (!(await this.getCommit(repo, commitSha))) return null
    const history = await this.git('git.history', (remote) => fetchObjects(remote, [commitSha], { filter: 'tree:0', depth: HISTORY_DEPTH, maxBytes: HISTORY_MAX_BYTES }))
    return { commits: newestFirst(history), next: null }
  }

  /** The last commit that both have; null when they have none, or when either is not there. */
  abstract commonCommit(a: string, b: string): Promise<string | null>

  async mergeBaseOf(_repo: RepoRef, a: string, b: string): Promise<string | null> {
    if (!isSha(a) || !isSha(b)) throw new TypeError('mergeBaseOf takes two commit ids')
    return this.commonCommit(a, b)
  }

  /** RPO-10. The whole id of a commit that is named by the beginning of it. */
  abstract commitNamed(short: string): Promise<string | null>

  async getReleaseCommit(repo: RepoRef, { type, name }: CodeReleaseRef): Promise<{ commitSha: string; treeSha: string } | null> {
    if (type !== 'commit') {
      const commit = await this.refOf(`${type === 'tag' ? TAGS : HEADS}${name}`)
      return commit ? this.getCommit(repo, commit) : null
    }
    const id = name.toLowerCase()
    const commit = isSha(id) ? id : /^[0-9a-f]{7,39}$/.test(id) ? await this.commitNamed(id) : null
    return commit ? this.getCommit(repo, commit) : null
  }

  /** The entries below a tree, or only its own. */
  private async listTree(treeSha: string, recursive: boolean): Promise<{ entries: GitTreeEntry[]; truncated: boolean }> {
    if (!recursive) return { entries: await this.folder(treeSha), truncated: false }
    try {
      const objects = await this.git('git.tree', (remote) => fetchObjects(remote, [treeSha], { filter: 'blob:none', maxBytes: this.maxTreeBytes }))
      return entriesOf(objects, treeSha, { recursive: true, max: this.maxEntries })
    } catch (err) {
      if (err instanceof BitbucketTooLargeError) return { entries: [], truncated: true }
      throw err instanceof GitFetchError ? new BitbucketHostRequestError('git.tree', 200, err.message, false) : err
    }
  }

  /** The entries of one folder: its tree alone is sent, without what is below. */
  private async folder(treeSha: string): Promise<GitTreeEntry[]> {
    let entries = this.folders.get(treeSha)
    if (!entries) {
      const objects = await this.git('git.tree', (remote) => fetchObjects(remote, [treeSha], { filter: 'tree:0', maxBytes: this.maxTreeBytes }))
      entries = entriesOf(objects, treeSha, { recursive: false, max: Number.POSITIVE_INFINITY }).entries
      this.folders.set(treeSha, entries)
    }
    return entries
  }

  async readTree(repo: RepoRef, treeSha: string, roots?: readonly string[], files?: readonly string[]): Promise<GitTreeEntry[]> {
    const t = await this.readTreeListing(repo, treeSha, roots, files)
    if (t.truncated) throw new BitbucketHostRequestError('git.tree', 200, 'The list of files is too large for one read.', false)
    return t.entries
  }

  async readTreeListing(_repo: RepoRef, treeSha: string, roots?: readonly string[], files: readonly string[] = []): Promise<{ entries: GitTreeEntry[]; truncated: boolean }> {
    const wanted = roots && roots.length > 0 ? outermost(roots) : ['']
    if (wanted[0] === '') return this.listTree(treeSha, true)
    const entries: GitTreeEntry[] = []
    let truncated = false
    for (const root of wanted) {
      const at = await this.entryAt(treeSha, root)
      if (at?.type !== 'tree') continue
      const below = await this.listTree(at.sha, true)
      truncated ||= below.truncated
      for (const e of below.entries) entries.push({ ...e, path: `${root}/${e.path}` })
    }
    for (const path of besideFolders(files, wanted)) {
      const at = await this.entryAt(treeSha, path)
      if (at) entries.push({ ...at, path })
    }
    return { entries, truncated }
  }

  /** What is at a path below a tree, on the way down from it. */
  private async entryAt(treeSha: string, path: string): Promise<GitTreeEntry | null> {
    let here: GitTreeEntry = { path: '', mode: '040000', type: 'tree', sha: treeSha }
    for (const name of path === '' ? [] : path.split('/')) {
      const next = here.type === 'tree' ? (await this.folder(here.sha)).find((e) => e.path === name) : undefined
      if (!next) return null
      here = next
    }
    return here
  }

  private async itemAt(repo: RepoRef, commitSha: string, path: string): Promise<GitTreeEntry | null> {
    if (!isSha(commitSha)) throw new TypeError('a path is looked for at a commit id')
    const commit = await this.getCommit(repo, commitSha)
    return commit && this.entryAt(commit.treeSha, path)
  }

  async readFolder(repo: RepoRef, commitSha: string, path: string): Promise<GitTreeEntry[] | null> {
    const at = await this.itemAt(repo, commitSha, path)
    if (at?.type !== 'tree') return null
    return (await this.folder(at.sha)).map((e) => (path ? { ...e, path: `${path}/${e.path}` } : e))
  }

  async readBlobUpTo(_repo: RepoRef, id: string, maxBytes: number): Promise<Uint8Array | null> {
    let blob: GitObjectRead | undefined
    try {
      // what cannot be made smaller comes with some bytes around it
      blob = (await this.git('git.blob', (remote) => fetchObjects(remote, [id], { maxObjectBytes: maxBytes, maxBytes: Math.ceil(maxBytes * 1.01) + 64 * 1024 }))).get(id)
    } catch (err) {
      if (err instanceof BitbucketTooLargeError) return null
      throw err
    }
    if (blob?.type !== 'blob') throw new BitbucketHostRequestError('git.blob', 404, 'The repository has no such file.', false)
    return blob.content
  }

  async readBlob(repo: RepoRef, id: string): Promise<Uint8Array> {
    const bytes = await this.readBlobUpTo(repo, id, BITBUCKET_BLOB_MAX_BYTES)
    if (!bytes) throw new BitbucketTooLargeError('git.blob')
    return bytes
  }

  async readFileAt(repo: RepoRef, commitSha: string, path: string, maxBytes: number): Promise<GitFileAt | null> {
    const at = await this.itemAt(repo, commitSha, path)
    return at?.type === 'blob' && at.mode !== '120000' ? { sha: at.sha, bytes: await this.readBlobUpTo(repo, at.sha, maxBytes) } : null
  }

  // ── comparisons ──────────────────────────────────────────────────────────

  async changedPaths(repo: RepoRef, from: string, to: string): Promise<{ paths: string[]; truncated: boolean } | null> {
    if (!isSha(from) || !isSha(to)) throw new TypeError('A comparison takes two commit ids')
    const [a, b] = [await this.getCommit(repo, from), await this.getCommit(repo, to)]
    if (!a || !b) return null
    try {
      const objects = await this.git('git.compare', (remote) => fetchObjects(remote, [a.treeSha, b.treeSha], { filter: 'blob:none', maxBytes: this.maxTreeBytes }))
      return pathsBetween(objects, a.treeSha, b.treeSha, BITBUCKET_COMPARE_MAX_FILES)
    } catch (err) {
      if (err instanceof BitbucketTooLargeError) return { paths: [], truncated: true }
      throw err
    }
  }

  /** The files from the merge base of the two to `head`, with the diffs of the first `diffs`; null when a commit is not there. */
  abstract filesBetween(base: string, head: string, max: number, diffs: number): Promise<{ files: ComparedFileChanges[]; truncated: boolean } | null>

  async compareCommits(repo: RepoRef, base: string, head: string, opts: { diffs?: number } = {}): Promise<CommitChanges | null> {
    if (!isSha(base) || !isSha(head)) throw new TypeError('A comparison takes two commit ids')
    if (!(await this.getCommit(repo, base)) || !(await this.getCommit(repo, head))) return null
    if (base === head) return { status: 'identical', files: [], truncated: false, totalCommits: 0 }
    // the commits of `head` that `base` does not have
    const history = await this.git('git.history', (remote) => fetchObjects(remote, [head], { filter: 'tree:0', since: base, maxBytes: HISTORY_MAX_BYTES }))
    const commits = [...history.values()].filter((o) => o.type === 'commit')
    if (commits.length === 0) return { status: 'behind', files: [], truncated: false, totalCommits: 0 }
    const compared = await this.filesBetween(base, head, BITBUCKET_COMPARE_MAX_FILES, opts.diffs ?? 0)
    // `base` is before `head` when one of these commits was made on it
    return compared && { status: commits.some((c) => parentsOfCommit(c.content).includes(base)) ? 'ahead' : 'diverged', ...compared, totalCommits: commits.length }
  }

  abstract lastChangeOf(repo: RepoRef, ref: string, path: string): Promise<GitLastChange | null>
  abstract assertCanWrite(repo: RepoRef): Promise<void>
  abstract firstCommit(repo: RepoRef, c: FirstCommit): Promise<void>
  abstract createCommit(repo: RepoRef, c: NewGitCommit): Promise<{ commitSha: string }>
  abstract createBranch(repo: RepoRef, branch: string, commitSha: string): Promise<void>

  /** Git answers it with one request, of which Bitbucket allows many more than of its REST API. */
  async listBranches(_repo: RepoRef, max: number): Promise<GitBranches> {
    const refs = await this.git('git.refs', (remote) => lsRefs(remote, [HEADS]))
    return firstBranches(branchesOf(refs.filter(({ name }) => name.startsWith(HEADS)).map(({ name, sha }) => ({ name: name.slice(HEADS.length), commit: sha }))), max)
  }

  abstract deleteBranch(repo: RepoRef, branch: string, commitSha: string): Promise<GitBranchDeleted>

  async updateBranch(_repo: RepoRef, branch: string, commitSha: string): Promise<'updated' | 'not_fast_forward'> {
    // the commit moved the branch already (createCommit); a branch is never moved to a commit that is somewhere else
    return (await this.branchHead(branch)) === commitSha ? 'updated' : 'not_fast_forward'
  }

  abstract findOpenPullRequest(repo: RepoRef, head: string, base: string): Promise<{ number: number; url: string } | null>
  abstract openPullRequest(repo: RepoRef, pr: PullRequestText): Promise<{ number: number; url: string }>
  abstract updatePullRequestBody(repo: RepoRef, number: number, body: string): Promise<void>
  abstract closePullRequest(repo: RepoRef, number: number): Promise<void>
  abstract readPullRequest(repo: RepoRef, number: number): Promise<PullRequestState | null>
  abstract pullRequestsOf(repo: RepoRef, commitSha: string, max: number): Promise<HostChangeText[]>
  abstract readIssue(repo: RepoRef, kind: 'issue' | 'merge_request', number: number): Promise<HostChangeText | null>
  abstract mergedRequests(repo: RepoRef, since: Date | null, cursor: string | null): Promise<MergedRequestsPage>

  // ── what a drift check reads and shows ───────────────────────────────────

  // SPC-12: the pull requests that work items follow
  abstract followedRequest(number: number, wanted?: (pr: ListedRequest) => boolean): Promise<FollowedRequest | null>
  abstract followedRequests(wanted: RequestsWanted, max: number): Promise<ListedRequest[]>

  // ── PRQ-4: a pull request to read ────────────────────────────────────────

  abstract openRequests(max: number): Promise<{ items: OpenRequest[]; isMore: boolean }>
  abstract requestToRead(number: number): Promise<RequestToRead | null>
  abstract commitsToRead(number: number, max: number): Promise<{ commits: CommitToRead[]; isMore: boolean }>
  abstract filesToRead(number: number, max: number): Promise<{ files: FileToRead[]; isMore: boolean }>

  /** The pull request; null when there is none with this number. */
  abstract pullRequest(number: number): Promise<BitbucketPullRequest | null>
  /** The whole id of a pull request's newest commit; null when this repository does not have it. */
  abstract headOf(pr: BitbucketPullRequest): Promise<string | null>
  /** `only`: diffs are made for these files alone, where Bitbucket does not give them all at once. */
  abstract listPullRequestFiles(number: number, max: number, diffs?: boolean, only?: ReadonlySet<string>): Promise<{ files: ComparedFileChanges[]; truncated: boolean }>
  /** Refuses a token that may not say anything about a pull request. */
  abstract assertCanReport(): Promise<void>
  /** Puts the drift check's build status on a commit, in the place of the one that is there. */
  abstract setBuildStatus(commitSha: string, status: BuildStatus): Promise<void>
  /** The page of a pull request, for a status that has no other address. */
  abstract pullRequestUrl(number: number): Promise<string>
  /** The comments of a pull request that begin with `mark`, the oldest first. */
  abstract commentsWith(number: number, mark: string): Promise<BitbucketComment[]>
  abstract createComment(number: number, body: string): Promise<void>
  /** `not_ours`: somebody else wrote it, or it was deleted. */
  abstract updateComment(number: number, commentId: number, body: string): Promise<'updated' | 'not_ours'>
}
