/**
 * RPO-3.2 (#971): SPC-13's `GitHostClient` for a repository of an Azure DevOps connection, so that link checks, coverage,
 * exports, imports and drift checks work there as they do on GitHub and GitLab. Every call goes through `AzureDevOpsApi`
 * (`modules/git/azure-devops/api.ts`: its sign-in, its waits and its two hosts) to
 * `/{organisation}/_apis/git/repositories/{id}`: a repository is asked for by its id, so its name and its project's may be
 * anything, and may change.
 *
 * Azure DevOps' API (version 7.1, https://learn.microsoft.com/en-us/rest/api/azure/devops/git/, read 2026-12-22; it was not
 * compared with a real one, #1104 has the steps):
 *
 * - `getBranchHead`: `GET refs?filter=heads/<branch>`, a filter by prefix, so the exact name is looked for;
 *   `GET commits/<sha>` gives the commit's tree.
 * - `readTreeListing`: `GET trees/<sha>?recursive=true`: every entry with its mode, blob and size, so a file that is too
 *   large is never asked for. An answer larger than `AZURE_TREE_MAX_BYTES` is not read (`truncated`), and `readTreePart`
 *   reads such a tree folder by folder. With `roots` only these folders are read, on the way down from the root.
 * - `readFolder` and `readFileAt`: `GET items?path=&versionDescriptor.version=<sha>` tells what is at a path of a commit
 *   (a folder's tree, a file's blob), `GET blobs/<sha>?$format=octetstream` gives the bytes, up to a size.
 * - `compareCommits`: `GET diffs/commits?diffCommonCommit=true`, from the common commit as GitHub's, in pages. Azure DevOps
 *   gives no diffs: for the first `diffs` files they are made from the two blobs (unified-diff.ts). `changedPaths` is the same
 *   call with `diffCommonCommit=false`: what differs between the two commits themselves, as after a forced push.
 * - `createCommit`: one `POST pushes` with every file, `add` for a path that is not at the parent and `edit` for one that
 *   is. The push says where the branch is (`oldObjectId`); a branch that moved is `GitHostBranchMovedError` and nothing is
 *   written. A new branch starts at the parent.
 * - Pull requests: `pullrequests`; their description takes 4,000 characters, so a longer one ends with a line that says so.
 * - Drift checks: the files of the pull request's last iteration, a pull request status with the context
 *   `nexgile/Nexgile drift check` (a branch policy can ask for it), and one comment thread that is made closed, so that a
 *   policy "all comments must be resolved" does not stop the pull request, and whose comment is updated in place.
 * - `pullRequestsOf`: `POST pullrequestquery` with the commit, once as a merge commit and once as a commit that was merged;
 *   each pull request is then read by its number (a list cuts descriptions at 400 characters) with its comment threads.
 *   What a program wrote is left out. `readIssue` knows pull requests only: `#12` is a work item of Azure Boards, which
 *   this connection has no permission for.
 *
 * Errors (`host-error-types.ts`): a refused sign-in is `AzureHostAccessError`, a missing permission `AzureHostScopeError` with
 * the permission's name in Azure DevOps, a wait that is too long `HostRateLimitError`; a server error or no answer is
 * a `HostRequestError` that may be tried again, any other answer one that may not, with Azure DevOps' own message (at most
 * 300 characters).
 */
import { createHash } from 'node:crypto'
import { unzipSync } from 'fflate'
import type { CodeReleaseRef } from '@nexgile/shared/protocol'
import { AZURE_POLICY, azureChecks, azureLastIterationOf, azureNewestStatuses, azurePoliciesOf, azureReview, azureStatusesOf, type AzurePolicy } from '@nexgile/shared/threads/host-checks'
import { SafeFetchError, type SafeResponse } from '../../http/safe-fetch.ts'
import { AzureBusyError, AzureRefusedError, errorCodeOf, itemsOf, objectOf, type AzureDevOpsApi, type AzureRequest } from '../../modules/git/azure-devops/api.ts'
import { AzureSignInError } from '../../modules/git/azure-devops/entra.ts'
import type { CommitChanges, ComparedFileChanges } from '../../modules/git/github/client.ts'
import { HostUnavailableError } from '../../modules/git/gitlab.ts'
import { followedOf, REQUESTS_PAGE, whenOf, type FollowedHost, type FollowedRequest, type ListedRequest, type RequestsWanted } from './followed-request.ts'
import { HostAccessError, HostRateLimitError, HostRequestError, HostScopeError, type HostAccessReason } from './host-error-types.ts'
import { branchesOf, CHANGE_COMMENTS_MAX, changeText, commitIds, commitTextOf, firstBranches, GitHostBranchMovedError, HISTORY_PAGE, historyOf, lastChange, MERGED_REQUESTS_PAGE, pageNumberOf, type FirstCommit, type GitBranch, type GitBranchDeleted, type GitBranches, type GitCommitText, type GitFileAt, type GitHostClient, type GitLastChange, type GitTreeEntry, type HistoryPage, type HostChangeText, type HostMergedRequest, type MergedRequestsPage, type NewGitCommit, type PullRequestState, type RepoRef } from './git-host.ts'
import { besideFolders, outermost, rootsOf } from './gitlab-host-client.ts'
import { folderOf } from './paths.ts'
import { azureReviewersOf, checkOf, fileOf, madeBy, personOf, summaryOf, type CommitToRead, type FileToRead, type HostCheck, type OpenRequest, type RequestsToRead, type RequestToRead } from './request-to-read.ts'
import { TreeParts } from './tree-parts.ts'
import { unifiedDiff } from './unified-diff.ts'

/** What the client needs of the connection: made when it first calls Azure DevOps. */
export interface AzureAccess {
  api: AzureDevOpsApi
  /** The repository's id at Azure DevOps. */
  repositoryId: string
  /** Its page: `https://dev.azure.com/<organisation>/<project>/_git/<name>`. */
  webUrl: string
}

export type AzureAccessSource = () => Promise<AzureAccess>

/** The largest list of files read in one call: about 60,000 files. */
export const AZURE_TREE_MAX_BYTES = 24 * 1024 * 1024
/** The largest blob read (an import of an image). */
export const AZURE_BLOB_MAX_BYTES = 32 * 1024 * 1024
/** Most files of one comparison; a longer one is `truncated`. */
export const AZURE_COMPARE_MAX_FILES = 3_000
/** Of a file whose diff is made. */
export const AZURE_DIFF_MAX_BYTES = 256 * 1024
/** Of a pull request's title and description. */
export const AZURE_TITLE_MAX = 400
export const AZURE_DESCRIPTION_MAX = 4_000
export const AZURE_DRIFT_STATUS = { genre: 'nexgile', name: 'Nexgile drift check' } as const

/** Of an entry beside its path: two ids, the mode, the type and the address. */
const ENTRY_JSON_BYTES = 330
const LONG_TIMEOUT_MS = 60_000
const PUSH_TIMEOUT_MS = 120_000
const ANSWER_MAX_BYTES = 16 * 1024 * 1024
/** Of what an archive of blobs may hold when it is unpacked. */
const ZIP_MAX_BYTES = 32 * 1024 * 1024
const CHANGES_PAGE = 1_000
const REFS_PAGE = 1_000
const REFS_PAGES_MAX = 10
const DIFFS_AT_ONCE = 6
/** Files whose two sides come in one call. */
const DIFFS_IN_ZIP = 40
/** A `POST` that changes nothing. */
const READS: ReadonlySet<string> = new Set(['pull_requests.query', 'blobs.zip'])
const SHA = /^[0-9a-f]{40}$/
const HEADS = 'refs/heads/'
/** Azure DevOps writes a person who is named in a text by their id: `@<8c8c7d32-…>`. */
const MENTION = /@<[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}>/gi
const NOWHERE = '0'.repeat(40)
/** The security namespace "Git Repositories", and its permissions by Azure DevOps' name for them on the page and in an error. */
const GIT_NAMESPACE = '2e9eb7ed-3c0a-47d4-87c1-0ffdd275fd87'
const PERMISSIONS = {
  GenericRead: { bit: 2, name: 'Read' },
  GenericContribute: { bit: 4, name: 'Contribute' },
  ForcePush: { bit: 8, name: 'Force push' },
  CreateBranch: { bit: 16, name: 'Create branch' },
  PolicyExempt: { bit: 128, name: 'Bypass policies when pushing' },
  PullRequestContribute: { bit: 16_384, name: 'Contribute to pull requests' },
} as const
/** What reading a repository needs. */
export const READ_PERMISSION: string = PERMISSIONS.GenericRead.name
/** What an export and a drift check write with, in the order they are asked for. */
const WRITES = [PERMISSIONS.GenericContribute, PERMISSIONS.CreateBranch, PERMISSIONS.PullRequestContribute]
/** The scope of a personal access token that writes. */
const WRITE_SCOPE = 'Code (Read & write)'

export class AzureHostAccessError extends HostAccessError {
  override readonly name = 'AzureHostAccessError'
  constructor(reason: HostAccessReason) {
    super(
      'azure_devops',
      reason,
      reason === 'token_refused'
        ? "Azure DevOps refused the connection's sign-in."
        : reason === 'credential_expired'
          ? "The Azure DevOps connection's sign-in has expired."
          : reason === 'credential_invalid'
            ? "The Azure DevOps connection's sign-in is no longer valid."
            : reason === 'turned_off'
              ? 'Azure DevOps is turned off for now.'
              : 'The repository has no Azure DevOps connection.',
    )
  }
}

export class AzureHostScopeError extends HostScopeError {
  override readonly name = 'AzureHostScopeError'
  constructor(op: string, scope: string, writes: boolean) {
    super('azure_devops', op, scope, writes, `The Azure DevOps connection may not ${writes ? 'write to' : 'read'} this repository: it needs "${scope}".`)
  }
}

export class AzureHostRequestError extends HostRequestError {
  override readonly name = 'AzureHostRequestError'
  constructor(
    op: string,
    status: number | null,
    message: string,
    retryable: boolean,
    /** Azure DevOps' number of the error (`TF401028`), when it gave one. */
    readonly code: string | null = null,
  ) {
    super('azure_devops', op, status, message, retryable)
  }
}

/** The answer is larger than the client reads. */
class AzureTooLargeError extends AzureHostRequestError {
  constructor(op: string) {
    super(op, null, 'The answer of Azure DevOps is too large to read.', false)
  }
}

/** Characters of a description that a list of pull requests has. */
const LISTED_DESCRIPTION_MAX = 400

const enc = encodeURIComponent
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const text = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null)
const sha = (v: unknown): string | null => (typeof v === 'string' && SHA.test(v.toLowerCase()) && v !== NOWHERE ? v.toLowerCase() : null)
const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0)
const day = (v: unknown): Date | null => {
  const at = typeof v === 'string' ? new Date(v) : null
  return at && !Number.isNaN(at.getTime()) ? at : null
}
const branchOf = (ref: unknown): string | null => (typeof ref === 'string' && ref.startsWith(HEADS) ? ref.slice(HEADS.length) : null)
/** A path of Azure DevOps (`/src/a.ts`) as one of the repository's. */
const pathOf = (v: unknown): string | null => (typeof v === 'string' && v.startsWith('/') && v.length > 1 ? v.slice(1) : null)
const at = (commitSha: string) => `versionDescriptor.version=${enc(commitSha)}&versionDescriptor.versionType=commit`

/** Azure DevOps' own words for an error. */
export const messageOf = (res: SafeResponse) => (text(objectOf(res).message) ?? `Azure DevOps answered ${res.status}.`).slice(0, 300)

function treeEntry(v: unknown): GitTreeEntry | null {
  const e = obj(v)
  const id = sha(e.objectId)
  const type = e.gitObjectType
  if (typeof e.relativePath !== 'string' || !e.relativePath || !id || (type !== 'blob' && type !== 'tree' && type !== 'commit')) return null
  return { path: e.relativePath, mode: String(e.mode ?? '').padStart(6, '0'), type, sha: id, ...(type === 'blob' && typeof e.size === 'number' ? { size: e.size } : {}) }
}

export interface Change {
  path: string
  status: 'added' | 'removed' | 'modified' | 'renamed'
  previousPath: string | null
  before: string | null
  after: string | null
  /** `changeTrackingId`: the file through the iterations of a pull request, which a comment on it names. */
  tracking?: number
}

/**
 * The files of a comparison or of a pull request's iteration, without folders. A renamed file comes with where it was; the
 * entry that says that it went from there is left out.
 */
export function changesOf(list: readonly unknown[]): Change[] {
  const out: Change[] = []
  for (const v of list) {
    const c = obj(v)
    const item = obj(c.item)
    const kinds = new Set(String(c.changeType ?? '').split(',').map((k) => k.trim().toLowerCase()))
    const removed = kinds.has('delete') && !kinds.has('add')
    const before = pathOf(c.sourceServerItem) ?? pathOf(c.originalPath)
    const path = pathOf(item.path) ?? (removed ? before : null)
    if (!path || item.isFolder === true || item.gitObjectType === 'tree' || kinds.has('sourcerename')) continue
    const renamed = !removed && kinds.has('rename') && before !== null && before !== path
    const status = removed ? 'removed' : renamed ? 'renamed' : kinds.has('add') || kinds.has('undelete') ? 'added' : 'modified'
    out.push({ path, status, previousPath: renamed ? before : null, before: status === 'added' ? null : sha(item.originalObjectId), after: removed ? null : sha(item.objectId), ...(typeof c.changeTrackingId === 'number' ? { tracking: c.changeTrackingId } : {}) })
  }
  return out
}

/** Without half of a character at the end. */
const whole = (cut: string) => cut.replace(/[\uD800-\uDBFF]$/, '')

/** At most `max` characters of a description, whole lines, with a last line that says that there was more. */
export function shortened(body: string, max: number, more: string): string {
  if (body.length <= max) return body
  const room = max - more.length - 2
  const cut = body.lastIndexOf('\n', room)
  return `${(cut > room / 2 ? body.slice(0, cut) : whole(body.slice(0, room))).trimEnd()}\n\n${more}`
}

/** A pull request as a drift check reads it. */
export interface AzurePullRequest {
  number: number
  state: 'open' | 'closed' | 'merged'
  draft: boolean
  title: string
  description: string
  sourceBranch: string
  targetBranch: string
  /** The head commit; null while Azure DevOps has not looked at the pull request yet. */
  sha: string | null
  /** The source branch is in another repository. */
  fork: boolean
  /** Empty when they were not asked for. */
  labels: string[]
  author: { id: string; login: string } | null
  /** When it was completed. */
  mergedAt: Date | null
  mergeCommitSha: string | null
}

export type AzureStatusState = 'pending' | 'succeeded' | 'failed' | 'error' | 'notApplicable'

/** A comment thread's first comment, as the drift check looks for its own. */
export interface AzureComment {
  threadId: number
  commentId: number
  body: string
  authorId: string | null
}

export class AzureDevOpsHostClient implements GitHostClient, FollowedHost, RequestsToRead {
  private access: Promise<AzureAccess> | null = null
  readTreePart?: NonNullable<GitHostClient['readTreePart']>
  private readonly maxTreeBytes: number

  constructor(
    private readonly source: AzureAccessSource,
    /** `parts`: false while a tree that is too large for one call is not read folder by folder (`specs.code_areas`). `maxTreeBytes`: for tests. */
    opts: { parts?: boolean; maxTreeBytes?: number } = {},
  ) {
    this.maxTreeBytes = opts.maxTreeBytes ?? AZURE_TREE_MAX_BYTES
    if (opts.parts === false) return
    const parts = new TreeParts({
      list: (_repo, treeSha, recursive) => this.listTree(treeSha, recursive),
      rootOf: async (repo, commitSha) => (await this.getCommit(repo, commitSha))?.treeSha ?? null,
      wasCut: (entries) => entries.length * ENTRY_JSON_BYTES + entries.reduce((sum, e) => sum + e.path.length, 0) > this.maxTreeBytes * 1.2,
      badCursor: () => new AzureHostRequestError('trees.get', 422, 'The list has no such place to go on from.', false),
    })
    this.readTreePart = (repo, commitSha, cursor, known) => parts.read(repo, commitSha, cursor, known)
  }

  private connection(): Promise<AzureAccess> {
    this.access ??= this.source()
    this.access.catch(() => {
      this.access = null
    })
    return this.access
  }

  /** One call below the repository, or below the organisation when `path` has its own `/_apis`; any status under 500 but a refusal is the caller's. */
  async send(op: string, path: string, init: AzureRequest = {}): Promise<SafeResponse> {
    const { api, repositoryId } = await this.connection()
    const address = path.includes('/_apis/') ? path : `/_apis/git/repositories/${repositoryId}${path}`
    const writes = init.method !== undefined && init.method !== 'GET' && !READS.has(op)
    let res: SafeResponse
    try {
      res = await api.request(address, { maxBytes: ANSWER_MAX_BYTES, ...init })
    } catch (err) {
      if (err instanceof AzureRefusedError) {
        // a personal token that reads and may not write is refused like one that ended
        if (writes && api.personal && (await this.reads(api, repositoryId))) throw new AzureHostScopeError(op, WRITE_SCOPE, true)
        throw new AzureHostAccessError('token_refused')
      }
      if (err instanceof AzureSignInError) throw new AzureHostAccessError(err.problem === 'credential_expired' ? 'credential_expired' : 'token_refused')
      if (err instanceof AzureBusyError) throw new HostRateLimitError('azure_devops', op, 429, err.resetAt)
      if (err instanceof HostUnavailableError) {
        const status = /^http_(\d+)$/.exec(err.reason)?.[1]
        throw new AzureHostRequestError(op, status ? Number(status) : null, err.message, true)
      }
      if (err instanceof SafeFetchError) {
        if (err.reason === 'too_large') throw new AzureTooLargeError(op)
        throw new AzureHostRequestError(op, null, `Azure DevOps could not be reached (${err.reason}).`, err.reason === 'timeout' || err.reason === 'network' || err.reason === 'dns_failed')
      }
      throw err
    }
    if (res.status === 403 && errorCodeOf(res) === 'TF401027') {
      const named = /'(\w+)' permission/.exec(messageOf(res))?.[1] ?? ''
      const permission = named in PERMISSIONS ? PERMISSIONS[named as keyof typeof PERMISSIONS].name : named || (writes ? PERMISSIONS.GenericContribute.name : PERMISSIONS.GenericRead.name)
      throw new AzureHostScopeError(op, permission, writes)
    }
    return res
  }

  private async reads(api: AzureDevOpsApi, repositoryId: string): Promise<boolean> {
    try {
      return (await api.request(`/_apis/git/repositories/${repositoryId}`)).status === 200
    } catch {
      return false
    }
  }

  private failed(op: string, res: SafeResponse): AzureHostRequestError {
    return new AzureHostRequestError(op, res.status, messageOf(res), false, errorCodeOf(res))
  }

  ok(op: string, res: SafeResponse): SafeResponse {
    if (res.status < 200 || res.status >= 300) throw this.failed(op, res)
    return res
  }

  /** The answer's object for a 2xx; null for a 404. */
  async find(op: string, path: string, init: AzureRequest = {}): Promise<Record<string, unknown> | null> {
    const res = await this.send(op, path, init)
    return res.status === 404 ? null : objectOf(this.ok(op, res))
  }

  // ── branches, commits and files ──────────────────────────────────────────

  /** The id of the repository's project; throws when the repository is not there. */
  private async projectOf(): Promise<string> {
    const project = text(obj((await this.find('repositories.get', ''))?.project).id)
    if (!project) throw new AzureHostRequestError('repositories.get', 404, 'The repository is not there, or the connection may not see it.', false)
    return project
  }

  async assertReadable(_repo: RepoRef): Promise<void> {
    await this.projectOf()
  }

  /** Refuses before anything is written, with the first permission that is missing. Azure DevOps does not tell every identity: then the first write says. */
  async assertCanWrite(_repo: RepoRef): Promise<void> {
    const { repositoryId } = await this.connection()
    const project = await this.projectOf()
    let res: SafeResponse
    try {
      const token = `repoV2/${project}/${repositoryId}`
      res = await this.send('permissions.get', '/_apis/security/permissionevaluationbatch', {
        method: 'POST',
        json: { alwaysAllowAdministrators: false, evaluations: WRITES.map((p) => ({ securityNamespaceId: GIT_NAMESPACE, token, permissions: p.bit })) },
      })
    } catch (err) {
      if (err instanceof HostAccessError || err instanceof HostScopeError) return
      throw err
    }
    const { evaluations } = objectOf(res)
    if (res.status !== 200 || !Array.isArray(evaluations)) return
    const missing = WRITES.find((p) => evaluations.some((e) => obj(e).permissions === p.bit && obj(e).value === false))
    if (missing) throw new AzureHostScopeError('permissions.get', missing.name, true)
  }

  /** The commit a branch or a tag is at; an annotated tag's own object is not a commit, so its `peeledObjectId` is taken. */
  private async refOf(name: string, kind: 'heads' | 'tags' = 'heads'): Promise<string | null> {
    let next: string | null = null
    for (let page = 0; page < REFS_PAGES_MAX; page++) {
      const res = await this.send('refs.list', `/refs?filter=${enc(`${kind}/${name}`)}${kind === 'tags' ? '&peelTags=true' : ''}&$top=${REFS_PAGE}${next ? `&continuationToken=${enc(next)}` : ''}`)
      if (res.status === 404) return null
      const found = itemsOf(this.ok('refs.list', res)).find((r) => r.name === `refs/${kind}/${name}`)
      if (found) return sha(found.peeledObjectId) ?? sha(found.objectId)
      next = res.headers.get('x-ms-continuationtoken')
      if (!next) return null
    }
    return null
  }

  async getBranchHead(repo: RepoRef, branch: string): Promise<{ commitSha: string; treeSha: string } | null> {
    const commit = await this.refOf(branch)
    return commit ? this.getCommit(repo, commit) : null
  }

  async getCommit(_repo: RepoRef, commit: string): Promise<{ commitSha: string; treeSha: string } | null> {
    const c = await this.find('commits.get', `/commits/${enc(commit)}?changeCount=0`)
    if (!c) return null
    const [commitSha, treeSha] = [sha(c.commitId), sha(c.treeId)]
    if (!commitSha || !treeSha) throw new AzureHostRequestError('commits.get', 200, 'Azure DevOps gave the commit no tree.', false)
    return { commitSha, treeSha }
  }

  /** RPO-10. Azure DevOps finds a commit by its whole id only. */
  async getReleaseCommit(repo: RepoRef, { type, name }: CodeReleaseRef): Promise<{ commitSha: string; treeSha: string } | null> {
    const commit = type === 'commit' ? sha(name.toLowerCase()) : await this.refOf(name, type === 'tag' ? 'tags' : 'heads')
    return commit ? this.getCommit(repo, commit) : null
  }

  private async listTree(treeSha: string, recursive: boolean): Promise<{ entries: GitTreeEntry[]; truncated: boolean }> {
    try {
      const t = objectOf(this.ok('trees.get', await this.send('trees.get', `/trees/${enc(treeSha)}?recursive=${recursive}`, { maxBytes: this.maxTreeBytes, timeoutMs: LONG_TIMEOUT_MS })))
      if (!Array.isArray(t.treeEntries)) throw new AzureHostRequestError('trees.get', 200, 'Azure DevOps gave the tree no entries.', false)
      return { entries: t.treeEntries.flatMap((e) => treeEntry(e) ?? []), truncated: false }
    } catch (err) {
      if (err instanceof AzureTooLargeError) return { entries: [], truncated: true }
      throw err
    }
  }

  async readTree(repo: RepoRef, treeSha: string, roots?: readonly string[], files?: readonly string[]): Promise<GitTreeEntry[]> {
    const t = await this.readTreeListing(repo, treeSha, roots, files)
    if (t.truncated) throw new AzureHostRequestError('trees.get', 200, 'The list of files is too large for one read.', false)
    return t.entries
  }

  async readTreeListing(_repo: RepoRef, treeSha: string, roots?: readonly string[], files: readonly string[] = []): Promise<{ entries: GitTreeEntry[]; truncated: boolean }> {
    const folders = roots && roots.length > 0 ? outermost(roots) : ['']
    if (folders[0] === '') return this.listTree(treeSha, true)
    // the folders on the way down are read once, however many roots are below them
    const lists = new Map<string, Promise<{ entries: GitTreeEntry[]; truncated: boolean }>>()
    const listed = (id: string) => {
      if (!lists.has(id)) lists.set(id, this.listTree(id, false))
      return lists.get(id)!
    }
    const entries: GitTreeEntry[] = []
    let truncated = false
    /** The id of a folder's tree; null when it is no folder there. */
    const treeAt = async (folder: string): Promise<string | null> => {
      let tree: string | null = treeSha
      for (const name of folder === '' ? [] : folder.split('/')) {
        const list: { entries: GitTreeEntry[]; truncated: boolean } = await listed(tree)
        truncated ||= list.truncated
        tree = list.entries.find((e) => e.type === 'tree' && e.path === name)?.sha ?? null
        if (!tree) break
      }
      return tree
    }
    for (const folder of folders) {
      const tree = await treeAt(folder)
      if (!tree) continue
      const below = await this.listTree(tree, true)
      truncated ||= below.truncated
      for (const e of below.entries) entries.push({ ...e, path: `${folder}/${e.path}` })
    }
    // a file beside the folders is found in the list of its own folder
    for (const path of besideFolders(files, folders)) {
      const tree = await treeAt(folderOf(path))
      if (!tree) continue
      const list = await listed(tree)
      truncated ||= list.truncated
      const e = list.entries.find((l) => l.path === path.slice(path.lastIndexOf('/') + 1))
      if (e) entries.push({ ...e, path })
    }
    return { entries, truncated }
  }

  /** What is at a path of a commit; null when nothing is. */
  private async item(commitSha: string, path: string): Promise<{ type: GitTreeEntry['type']; sha: string; link: boolean } | null> {
    if (!SHA.test(commitSha)) throw new TypeError('a path is looked for at a commit id')
    const i = await this.find('items.get', `/items?path=${enc(`/${path}`)}&${at(commitSha)}&$format=json`)
    if (!i) return null
    const id = sha(i.objectId)
    const type = i.gitObjectType
    if (!id || (type !== 'blob' && type !== 'tree' && type !== 'commit')) throw new AzureHostRequestError('items.get', 200, 'Azure DevOps gave the path no object.', false)
    return { type, sha: id, link: i.isSymLink === true }
  }

  async readFolder(repo: RepoRef, commitSha: string, path: string): Promise<GitTreeEntry[] | null> {
    const tree = path === '' ? (await this.getCommit(repo, commitSha))?.treeSha : await this.item(commitSha, path).then((i) => (i?.type === 'tree' ? i.sha : null))
    if (!tree) return null
    const { entries, truncated } = await this.listTree(tree, false)
    if (truncated) throw new AzureTooLargeError('trees.get')
    return entries.map((e) => (path ? { ...e, path: `${path}/${e.path}` } : e))
  }

  async readBlobUpTo(_repo: RepoRef, id: string, maxBytes: number): Promise<Uint8Array | null> {
    try {
      return this.ok('blobs.get', await this.send('blobs.get', `/blobs/${enc(id)}?$format=octetstream`, { accept: 'application/octet-stream', maxBytes, timeoutMs: LONG_TIMEOUT_MS })).body
    } catch (err) {
      if (err instanceof AzureTooLargeError) return null
      throw err
    }
  }

  async readBlob(repo: RepoRef, id: string): Promise<Uint8Array> {
    const bytes = await this.readBlobUpTo(repo, id, AZURE_BLOB_MAX_BYTES)
    if (!bytes) throw new AzureTooLargeError('blobs.get')
    return bytes
  }

  async readFileAt(repo: RepoRef, commitSha: string, path: string, maxBytes: number): Promise<GitFileAt | null> {
    const i = await this.item(commitSha, path)
    return i?.type === 'blob' && !i.link ? { sha: i.sha, bytes: await this.readBlobUpTo(repo, i.sha, maxBytes) } : null
  }

  // ── comparisons ──────────────────────────────────────────────────────────

  /** What differs between two commits, or between the later one and what both have in common; null when one is not there. */
  private async comparison(base: string, head: string, from: 'base' | 'common'): Promise<{ first: Record<string, unknown>; files: Change[]; truncated: boolean } | null> {
    if (!SHA.test(base) || !SHA.test(head)) throw new TypeError('A comparison takes two commit ids')
    const changes: unknown[] = []
    let files: Change[] = []
    let first: Record<string, unknown> | null = null
    let truncated = false
    for (;;) {
      const page = await this.find('diffs.commits', `/diffs/commits?diffCommonCommit=${from === 'common'}&$top=${CHANGES_PAGE}&$skip=${changes.length}&baseVersion=${base}&baseVersionType=commit&targetVersion=${head}&targetVersionType=commit`, { timeoutMs: LONG_TIMEOUT_MS })
      if (!page) return null
      if (!Array.isArray(page.changes)) throw new AzureHostRequestError('diffs.commits', 200, 'Azure DevOps gave the comparison no list of files.', false)
      first ??= page
      changes.push(...page.changes)
      files = changesOf(changes)
      if (page.allChangesIncluded === true || page.changes.length === 0) break
      if (files.length >= AZURE_COMPARE_MAX_FILES) {
        truncated = true
        break
      }
    }
    return { first, files: files.slice(0, AZURE_COMPARE_MAX_FILES), truncated: truncated || files.length > AZURE_COMPARE_MAX_FILES }
  }

  async compareCommits(repo: RepoRef, base: string, head: string, opts: { diffs?: number } = {}): Promise<CommitChanges | null> {
    const c = await this.comparison(base, head, 'common')
    if (!c) return null
    const common = sha(c.first.commonCommit)
    const status = base === head ? 'identical' : common === base ? 'ahead' : common === head ? 'behind' : 'diverged'
    return { status, files: await this.withDiffs(repo, c.files, opts.diffs ?? 0), truncated: c.truncated, totalCommits: count(c.first.aheadCount) }
  }

  async changedPaths(_repo: RepoRef, from: string, to: string): Promise<{ paths: string[]; truncated: boolean } | null> {
    const c = await this.comparison(from, to, 'base')
    return c && { paths: [...new Set(c.files.flatMap((f) => (f.previousPath ? [f.previousPath, f.path] : [f.path])))], truncated: c.truncated }
  }

  /** The files with the diffs of the first `diffs` of them. */
  private async withDiffs(repo: RepoRef, files: readonly Change[], diffs: number): Promise<ComparedFileChanges[]> {
    const out: ComparedFileChanges[] = files.map(({ path, status, previousPath, before, after }) => ({ path, status, previousPath, additions: 0, deletions: 0, patch: null, ...(status === 'renamed' && before !== after ? { edited: true as const } : {}) }))
    const nothing = new Uint8Array()
    // without the same file elsewhere, and a side that Azure DevOps does not name
    const asked = files.slice(0, diffs).flatMap((f, n) => (f.before === f.after || (f.before === null && f.status !== 'added') || (f.after === null && f.status !== 'removed') ? [] : [{ ...f, n }]))
    for (let part = 0; part < asked.length; part += DIFFS_IN_ZIP) {
      const wanted = asked.slice(part, part + DIFFS_IN_ZIP)
      const known = await this.blobsOf(wanted.flatMap((f) => [f.before, f.after]))
      const side = async (id: string | null) => (id ? (known.get(id) ?? this.readBlobUpTo(repo, id, AZURE_DIFF_MAX_BYTES)) : nothing)
      for (let i = 0; i < wanted.length; i += DIFFS_AT_ONCE) {
        await Promise.all(
          wanted.slice(i, i + DIFFS_AT_ONCE).map(async (f) => {
            const [before, after] = await Promise.all([side(f.before), side(f.after)])
            const diff = before && after ? unifiedDiff(before, after) : null
            if (diff) Object.assign(out[f.n]!, diff)
          }),
        )
      }
    }
    return out
  }

  /**
   * Several blobs in one call (https://learn.microsoft.com/en-us/rest/api/azure/devops/git/blobs/get-blobs-zip), so that a change of many files does
   * not take two calls for each. What the names in the archive are is not written anywhere, so each entry is known by its content, whose hash
   * is the blob's id. What is not in it (too large, or Azure DevOps gave no archive) is read alone.
   */
  private async blobsOf(ids: ReadonlyArray<string | null>): Promise<Map<string, Uint8Array>> {
    const wanted = new Set(ids.filter((id) => id !== null))
    const found = new Map<string, Uint8Array>()
    if (wanted.size <= 2) return found
    try {
      const res = await this.send('blobs.zip', '/blobs', { method: 'POST', json: [...wanted], accept: 'application/zip', timeoutMs: LONG_TIMEOUT_MS })
      if (res.status !== 200) return found
      let room = ZIP_MAX_BYTES
      const entries = unzipSync(res.body, { filter: (f) => f.originalSize <= AZURE_DIFF_MAX_BYTES && (room -= f.originalSize) >= 0 })
      for (const bytes of Object.values(entries)) {
        const id = createHash('sha1').update(`blob ${bytes.byteLength}\0`).update(bytes).digest('hex')
        if (wanted.has(id)) found.set(id, bytes)
      }
    } catch (err) {
      if (err instanceof HostAccessError || err instanceof HostScopeError || err instanceof HostRateLimitError) throw err
    }
    return found
  }

  async parentsOf(_repo: RepoRef, commitSha: string): Promise<string[] | null> {
    if (!SHA.test(commitSha)) throw new TypeError('parentsOf takes a commit id')
    const c = await this.find('commits.get', `/commits/${commitSha}?changeCount=0`)
    return Array.isArray(c?.parents) ? commitIds(c.parents) : null
  }

  async textOfCommit(_repo: RepoRef, commitSha: string): Promise<GitCommitText | null> {
    if (!SHA.test(commitSha)) throw new TypeError('textOfCommit takes a commit id')
    const c = await this.find('commits.get', `/commits/${commitSha}?changeCount=0`)
    return c && commitTextOf(c.comment, obj(c.author).name)
  }

  async mergeBaseOf(_repo: RepoRef, a: string, b: string): Promise<string | null> {
    if (!SHA.test(a) || !SHA.test(b)) throw new TypeError('mergeBaseOf takes two commit ids')
    const page = await this.find('diffs.commits', `/diffs/commits?diffCommonCommit=true&$top=1&baseVersion=${a}&baseVersionType=commit&targetVersion=${b}&targetVersionType=commit`, { timeoutMs: LONG_TIMEOUT_MS })
    return page ? sha(page.commonCommit) : null
  }

  async historyPage(_repo: RepoRef, commitSha: string, cursor: string | null): Promise<HistoryPage | null> {
    if (!SHA.test(commitSha)) throw new TypeError('historyPage takes a commit id')
    const skip = Number(cursor ?? 0)
    const page = await this.find('commits.list', `/commits?searchCriteria.itemVersion.version=${commitSha}&searchCriteria.itemVersion.versionType=commit&searchCriteria.$top=${HISTORY_PAGE}&searchCriteria.$skip=${skip}`)
    if (!page || !Array.isArray(page.value)) return null
    const list = page.value.map(obj)
    return historyOf(list.map((c) => ({ sha: sha(c.commitId), date: obj(c.committer).date })), list.length < HISTORY_PAGE ? null : String(skip + HISTORY_PAGE))
  }

  async lastChangeOf(_repo: RepoRef, ref: string, path: string): Promise<GitLastChange | null> {
    const version = `searchCriteria.itemVersion.version=${enc(ref)}&searchCriteria.itemVersion.versionType=${SHA.test(ref) ? 'commit' : 'branch'}`
    const list = await this.find('commits.list', `/commits?searchCriteria.itemPath=${enc(`/${path}`)}&${version}&searchCriteria.$top=1`)
    const last = obj(Array.isArray(list?.value) ? list.value[0] : null)
    return lastChange(last.commitId, obj(last.committer).date)
  }

  // ── a commit on a branch ─────────────────────────────────────────────────

  async createCommit(
    repo: RepoRef,
    c: NewGitCommit,
  ): Promise<{ commitSha: string }> {
    const { branch } = c
    if (!branch) throw new AzureHostRequestError('pushes.create', null, 'A commit in Azure DevOps needs the branch it goes on.', false)
    const current = await this.refOf(branch)
    if (current && current !== c.parentSha) throw new GitHostBranchMovedError(branch)
    // add or edit: what is a file at the parent
    const listing = await this.readTreeListing(repo, c.baseTreeSha, c.roots && c.roots.length > 0 ? c.roots : rootsOf(c.files.map((f) => f.path)), c.files.map((f) => f.path))
    const there = new Set(listing.entries.filter((e) => e.type === 'blob').map((e) => e.path))
    const changes: Array<{ changeType: 'add' | 'edit' | 'delete'; item: { path: string }; newContent?: { content: string; contentType: string } }> = []
    for (const f of c.files) {
      const exists = there.has(f.path) || (listing.truncated && (await this.item(c.parentSha, f.path))?.type === 'blob')
      changes.push({ changeType: exists ? 'edit' : 'add', item: { path: `/${f.path}` }, newContent: { content: Buffer.from(f.content).toString('base64'), contentType: 'base64encoded' } })
    }
    for (const path of c.deleted ?? []) changes.push({ changeType: 'delete', item: { path: `/${path}` } })
    const res = await this.send('pushes.create', '/pushes', {
      method: 'POST',
      json: { refUpdates: [{ name: `${HEADS}${branch}`, oldObjectId: c.parentSha }], commits: [{ comment: c.message, changes }] },
      timeoutMs: PUSH_TIMEOUT_MS,
    })
    // someone pushed to the branch, or made it, since it was read
    if (res.status === 409 || errorCodeOf(res) === 'TF401028') throw new GitHostBranchMovedError(branch)
    const made = objectOf(this.ok('pushes.create', res))
    const commitSha = sha(obj(Array.isArray(made.commits) ? made.commits[0] : null).commitId)
    if (!commitSha) throw new AzureHostRequestError('pushes.create', res.status, 'Azure DevOps gave no commit id.', false)
    return { commitSha }
  }

  async firstCommit(_repo: RepoRef, { branch, path, text: content, message }: FirstCommit): Promise<void> {
    const res = await this.send('pushes.create', '/pushes', {
      method: 'POST',
      json: { refUpdates: [{ name: `${HEADS}${branch}`, oldObjectId: NOWHERE }], commits: [{ comment: message, changes: [{ changeType: 'add', item: { path: `/${path}` }, newContent: { content, contentType: 'rawtext' } }] }] },
      timeoutMs: PUSH_TIMEOUT_MS,
    })
    if (res.status === 409 || errorCodeOf(res) === 'TF401028') throw new GitHostBranchMovedError(branch)
    this.ok('pushes.create', res)
  }

  async createBranch(_repo: RepoRef, branch: string, commitSha: string): Promise<void> {
    // the commit made the branch already (createCommit): nothing to do when it is where the export wants it
    const head = await this.refOf(branch)
    if (head === commitSha) return
    if (head) throw new GitHostBranchMovedError(branch)
    const res = this.ok('refs.update', await this.send('refs.update', '/refs', { method: 'POST', json: [{ name: `${HEADS}${branch}`, oldObjectId: NOWHERE, newObjectId: commitSha }] }))
    const update = itemsOf(res)[0]
    if (update?.success === true) return
    // the answer is 200 also for a branch that was not made
    const why = text(update?.updateStatus) ?? 'unknown'
    if (why === 'staleOldObjectId') throw new GitHostBranchMovedError(branch)
    if (why === 'createBranchPermissionRequired' || why === 'writePermissionRequired') throw new AzureHostScopeError('refs.update', why === 'writePermissionRequired' ? PERMISSIONS.GenericContribute.name : PERMISSIONS.CreateBranch.name, true)
    throw new AzureHostRequestError('refs.update', res.status, `Azure DevOps did not make the branch (${why}).`, false)
  }

  async listBranches(_repo: RepoRef, max: number): Promise<GitBranches> {
    const branches: GitBranch[] = []
    for (let next: string | null = null; ; ) {
      const res: SafeResponse = this.ok('refs.list', await this.send('refs.list', `/refs?filter=${enc('heads/')}&$top=${REFS_PAGE}${next ? `&continuationToken=${enc(next)}` : ''}`))
      branches.push(...branchesOf(itemsOf(res).map((r) => ({ name: branchOf(r.name), commit: sha(r.objectId) }))))
      const after = res.headers.get('x-ms-continuationtoken')
      if (branches.length > max || !after || after === next) return firstBranches(branches, max)
      next = after
    }
  }

  async deleteBranch(_repo: RepoRef, branch: string, commitSha: string): Promise<GitBranchDeleted> {
    const head = await this.refOf(branch)
    if (head !== commitSha) return head ? 'moved' : 'gone'
    // Azure DevOps takes it away only while it is at this commit
    const res = this.ok('refs.update', await this.send('refs.update', '/refs', { method: 'POST', json: [{ name: `${HEADS}${branch}`, oldObjectId: commitSha, newObjectId: NOWHERE }] }))
    const update = itemsOf(res)[0]
    if (update?.success === true) return 'deleted'
    const why = text(update?.updateStatus) ?? 'unknown'
    if (why === 'staleOldObjectId') return (await this.refOf(branch)) === null ? 'gone' : 'moved'
    if (why === 'forcePushRequired' || why === 'writePermissionRequired') throw new AzureHostScopeError('refs.update', why === 'writePermissionRequired' ? PERMISSIONS.GenericContribute.name : PERMISSIONS.ForcePush.name, true)
    throw new AzureHostRequestError('refs.update', res.status, `Azure DevOps did not delete the branch (${why}).`, false)
  }

  async updateBranch(_repo: RepoRef, branch: string, commitSha: string): Promise<'updated' | 'not_fast_forward'> {
    // the push moved the branch already (createCommit); a branch is never moved to a commit that is somewhere else
    return (await this.refOf(branch)) === commitSha ? 'updated' : 'not_fast_forward'
  }

  // ── pull requests ────────────────────────────────────────────────────────

  private async pageOf(number: number): Promise<{ number: number; url: string }> {
    return { number, url: `${(await this.connection()).webUrl.replace(/\/+$/, '')}/pullrequest/${number}` }
  }

  async findOpenPullRequest(_repo: RepoRef, head: string, base: string): Promise<{ number: number; url: string } | null> {
    const [source, target] = [`${HEADS}${head}`, `${HEADS}${base}`]
    const res = await this.send('pull_requests.list', `/pullrequests?searchCriteria.status=active&searchCriteria.sourceRefName=${enc(source)}&searchCriteria.targetRefName=${enc(target)}&$top=10`)
    const found = itemsOf(this.ok('pull_requests.list', res)).find((p) => p.sourceRefName === source && p.targetRefName === target && !p.forkSource && typeof p.pullRequestId === 'number')
    return found ? this.pageOf(found.pullRequestId as number) : null
  }

  async openPullRequest(repo: RepoRef, pr: { head: string; base: string; title: string; body: string }): Promise<{ number: number; url: string }> {
    const res = await this.send('pull_requests.create', '/pullrequests', {
      method: 'POST',
      json: { sourceRefName: `${HEADS}${pr.head}`, targetRefName: `${HEADS}${pr.base}`, title: whole(pr.title.slice(0, AZURE_TITLE_MAX)), description: description(pr.body) },
    })
    // an open pull request of the branch exists already (a resumed export): that one is the export's
    if (res.status === 409) {
      const open = await this.findOpenPullRequest(repo, pr.head, pr.base)
      if (open) return open
    }
    const { pullRequestId } = objectOf(this.ok('pull_requests.create', res))
    if (typeof pullRequestId !== 'number') throw new AzureHostRequestError('pull_requests.create', res.status, 'Azure DevOps gave no pull request number.', false)
    return this.pageOf(pullRequestId)
  }

  async updatePullRequestBody(_repo: RepoRef, number: number, body: string): Promise<void> {
    this.ok('pull_requests.update', await this.send('pull_requests.update', `/pullrequests/${number}`, { method: 'PATCH', json: { description: description(body) } }))
  }

  /** Abandoned, as it is called there (https://learn.microsoft.com/rest/api/azure/devops/git/pull-requests/update?view=azure-devops-rest-7.1, read 2026-12-31). */
  async closePullRequest(_repo: RepoRef, number: number): Promise<void> {
    this.ok('pull_requests.update', await this.send('pull_requests.update', `/pullrequests/${number}`, { method: 'PATCH', json: { status: 'abandoned' } }))
  }

  async readPullRequest(_repo: RepoRef, number: number): Promise<PullRequestState | null> {
    const pr = await this.pullRequest(number)
    return pr ? { state: pr.state, branch: pr.sourceBranch, headSha: pr.sha, mergeCommitSha: pr.mergeCommitSha, body: pr.description } : null
  }

  async pullRequestsOf(_repo: RepoRef, commitSha: string, max: number): Promise<HostChangeText[]> {
    if (!SHA.test(commitSha)) throw new TypeError('pullRequestsOf takes a commit id')
    const queries = ['lastMergeCommit', 'commit'].map((type) => ({ type, items: [commitSha] }))
    const answer = await this.find('pull_requests.query', '/pullrequestquery', { method: 'POST', json: { queries } })
    const merged = new Map<number, boolean>()
    for (const byCommit of Array.isArray(answer?.results) ? answer.results : []) {
      for (const p of Object.values(obj(byCommit)).flat()) {
        const { pullRequestId, status } = obj(p)
        if (typeof pullRequestId === 'number') merged.set(pullRequestId, status === 'completed')
      }
    }
    const numbers = [...merged].sort((a, b) => Number(b[1]) - Number(a[1])).map(([number]) => number)
    const found = await Promise.all(numbers.slice(0, max).map((number) => this.changeOf(number, true)))
    return found.filter((c) => c !== null)
  }

  /** The newest first by number. A description comes with its first 400 characters, as Azure DevOps lists it. */
  async mergedRequests(_repo: RepoRef, since: Date | null, cursor: string | null): Promise<MergedRequestsPage> {
    const page = pageNumberOf(cursor, 0)
    const which = `completed${since ? `&searchCriteria.queryTimeRangeType=closed&searchCriteria.minTime=${enc(since.toISOString())}` : ''}`
    const found = itemsOf(this.ok('pull_requests.list', await this.send('pull_requests.list', `/pullrequests?searchCriteria.status=${which}&$top=${MERGED_REQUESTS_PAGE}&$skip=${page * MERGED_REQUESTS_PAGE}`)))
    const requests = await Promise.all(
      found.map(async (item): Promise<HostMergedRequest[]> => {
        const pr = pullRequestOf(item)
        if (!pr?.mergedAt || (since && pr.mergedAt <= since)) return []
        return [{ ...(await this.pageOf(pr.number)), name: `!${pr.number}`, title: changeText(pr.title), body: withoutIds(pr.description), comments: [], people: namesOf(item.createdBy), mergedAt: pr.mergedAt, commit: pr.mergeCommitSha }]
      }),
    )
    return { requests: requests.flat(), next: found.length < MERGED_REQUESTS_PAGE ? null : String(page + 1) }
  }

  async readIssue(_repo: RepoRef, kind: 'issue' | 'merge_request', number: number): Promise<HostChangeText | null> {
    return kind === 'merge_request' ? this.changeOf(number, false) : null
  }

  /** What people wrote on a pull request, the oldest comment first; null when there is none with this number. */
  private async changeOf(number: number, comments: boolean): Promise<HostChangeText | null> {
    const pr = await this.find('pull_requests.get', `/pullrequests/${number}`)
    if (!pr) return null
    const threads = comments ? itemsOf(this.ok('threads.list', await this.send('threads.list', `/pullRequests/${number}/threads`))) : []
    const said = threads
      .filter((t) => t.isDeleted !== true && Array.isArray(t.comments))
      .flatMap((t) => (t.comments as unknown[]).map(obj))
      .filter((c) => c.isDeleted !== true && c.commentType !== 'system' && text(c.content) && !byProgram(c))
      .sort((a, b) => (day(a.publishedDate)?.getTime() ?? 0) - (day(b.publishedDate)?.getTime() ?? 0))
      .slice(0, CHANGE_COMMENTS_MAX)
    const { url } = await this.pageOf(number)
    return { name: `!${number}`, title: changeText(pr.title), body: withoutIds(pr.description), url, comments: said.map((c) => withoutIds(c.content)), people: [pr.createdBy, ...said.map((c) => c.author)].flatMap(namesOf) }
  }

  /** `labels`: asked for apart when the answer has none, which does not say whether there are any. */
  async pullRequest(number: number, opts: { labels?: boolean } = {}): Promise<AzurePullRequest | null> {
    const found = await this.find('pull_requests.get', `/pullrequests/${number}`)
    if (!found) return null
    if (opts.labels && !Array.isArray(found.labels)) found.labels = (await this.find('labels.list', `/pullRequests/${number}/labels`))?.value
    const pr = pullRequestOf(found)
    if (!pr) throw new AzureHostRequestError('pull_requests.get', 200, 'Azure DevOps gave the pull request no state or branch.', false)
    return pr
  }

  // ── SPC-12: the pull requests that work items follow ─────────────────────

  /**
   * The pull request, the newest status of each name of its last push, and how its branch policies stand (none when the
   * connection may not read them). Azure DevOps does not say when an open one last changed.
   */
  async followedRequest(number: number, wanted?: (pr: ListedRequest) => boolean): Promise<FollowedRequest | null> {
    const found = await this.find('pull_requests.get', `/pullrequests/${number}`)
    if (!found) return null
    const pr = pullRequestOf(found)
    if (!pr) throw new AzureHostRequestError('pull_requests.get', 200, 'Azure DevOps gave the pull request no state or branch.', false)
    if (wanted && !wanted({ number, title: pr.title, body: pr.description, headRef: pr.sourceBranch })) return null
    const all = azureStatusesOf(objectOf(this.ok('statuses.list', await this.send('statuses.list', `/pullRequests/${number}/statuses`))))
    const iteration = all.some((s) => s.iteration !== null) ? azureLastIterationOf(objectOf(this.ok('iterations.list', await this.send('iterations.list', `/pullRequests/${number}/iterations`)))) : 0
    const project = text(obj(obj(found.repository).project).id) ?? (await this.projectOf())
    const policies = await this.policiesOf(project, number)
    const { url } = await this.pageOf(number)
    const votes = (Array.isArray(found.reviewers) ? found.reviewers : []).map((r) => obj(r).vote).filter((v): v is number => typeof v === 'number')
    return followedOf({
      number,
      title: pr.title,
      body: pr.description,
      url,
      state: pr.state,
      draft: pr.draft,
      headRef: pr.sourceBranch,
      author: text(obj(found.createdBy).displayName),
      updatedAt: pr.state === 'open' ? null : whenOf(found.closedDate),
      mergedAt: pr.mergedAt,
      checks: azureChecks({ statuses: azureNewestStatuses(all, iteration), policies, url }),
      review: azureReview(votes, policies),
    })
  }

  private async policiesOf(project: string, number: number) {
    try {
      const res = await this.send('policies.list', `/${enc(project)}/_apis/policy/evaluations?artifactId=${enc(`vstfs:///CodeReview/CodeReviewId/${project}/${number}`)}&api-version=7.1-preview.1`)
      return res.status === 200 ? azurePoliciesOf(objectOf(res)) : []
    } catch (err) {
      if (err instanceof HostScopeError) return []
      throw err
    }
  }

  /**
   * PRQ-9: the checks that speak of the push with `headSha`. A branch policy goes on saying how the build of an earlier push ended until its next one is queued, which for a policy that
   * people start by hand may be never; and a status does not have to name its push. So a build counts when it was queued after the push came
   * (https://learn.microsoft.com/en-us/rest/api/azure/devops/build/builds/get), and such a status when it was written after it. Null: the connection may not see the builds.
   */
  async checksOfPush(number: number, headSha: string): Promise<HostCheck[] | null> {
    const pushes = itemsOf(this.ok('iterations.list', await this.send('iterations.list', `/pullRequests/${number}/iterations`)))
    const push = pushes.findLast((i) => sha(obj(i.sourceRefCommit).commitId) === headSha)
    const came = whenOf(push?.createdDate)?.getTime() ?? Infinity
    const listed = itemsOf(this.ok('statuses.list', await this.send('statuses.list', `/pullRequests/${number}/statuses`)))
    const old = new Set(listed.filter((s) => typeof s.iterationId !== 'number' && !((whenOf(s.creationDate)?.getTime() ?? 0) >= came)).map((s) => s.id))
    const statuses = azureStatusesOf({ value: listed }).filter((s) => !old.has(s.id))
    const project = await this.projectOf()
    const policies: AzurePolicy[] = []
    for (const p of await this.policiesOf(project, number)) {
      if (p.type !== AZURE_POLICY.build || p.buildId === null || p.status === 'notApplicable') {
        policies.push(p)
        continue
      }
      const queued = await this.queuedAt(project, p.buildId)
      if (queued === null) return null
      policies.push(queued >= came ? p : { ...p, status: 'queued' })
    }
    return azureChecks({ statuses: azureNewestStatuses(statuses, typeof push?.id === 'number' ? push.id : 0), policies, url: (await this.pageOf(number)).url }).map(checkOf)
  }

  /** When a build was queued. Null: we may not see it. One that was deleted meanwhile is an old one. */
  private async queuedAt(project: string, build: number): Promise<number | null> {
    try {
      const res = await this.send('builds.get', `/${enc(project)}/_apis/build/builds/${build}`)
      if (res.status === 403) return null
      if (res.status === 404) return 0
      return whenOf(objectOf(this.ok('builds.get', res)).queueTime)?.getTime() ?? 0
    } catch (err) {
      // a personal token without the scope is refused like one that ended, which would have been refused before
      if (err instanceof HostScopeError || err instanceof HostAccessError) return null
      throw err
    }
  }

  /** `GET /pullrequests`, pages of 100. A list has only the first 400 characters of a description: a longer one is asked for. */
  async followedRequests(wanted: RequestsWanted, max: number): Promise<ListedRequest[]> {
    const out: ListedRequest[] = []
    const since = wanted.state === 'open' ? null : wanted.since
    const which = since ? `${wanted.state === 'merged' ? 'completed' : 'abandoned'}&searchCriteria.queryTimeRangeType=closed&searchCriteria.minTime=${enc(since.toISOString())}` : 'active'
    for (let skip = 0; out.length < max; skip += REQUESTS_PAGE) {
      const items = itemsOf(this.ok('pull_requests.list', await this.send('pull_requests.list', `/pullrequests?searchCriteria.status=${which}&$top=${REQUESTS_PAGE}&$skip=${skip}`)))
      for (const item of items) {
        const pr = pullRequestOf(item)
        if (!pr || out.length >= max || (since && ((wanted.state === 'merged' ? pr.mergedAt : whenOf(item.closedDate))?.getTime() ?? 0) < since.getTime())) continue
        const body = pr.description.length < LISTED_DESCRIPTION_MAX ? pr.description : ((await this.pullRequest(pr.number))?.description ?? pr.description)
        out.push({ number: pr.number, title: pr.title, body, headRef: pr.sourceBranch })
      }
      if (items.length < REQUESTS_PAGE) break
    }
    return out
  }

  // ── PRQ-4: a pull request to read ────────────────────────────────────────

  async openRequests(max: number): Promise<{ items: OpenRequest[]; isMore: boolean }> {
    const items: OpenRequest[] = []
    for (let skip = 0; items.length <= max; skip += REQUESTS_PAGE) {
      const page = itemsOf(this.ok('pull_requests.list', await this.send('pull_requests.list', `/pullrequests?searchCriteria.status=active&$top=${REQUESTS_PAGE}&$skip=${skip}`)))
      for (const item of page) {
        const pr = pullRequestOf(item)
        if (pr) items.push(openRequestOf(pr, item, (await this.pageOf(pr.number)).url))
      }
      if (page.length < REQUESTS_PAGE) return { items: items.slice(0, max), isMore: items.length > max }
    }
    return { items: items.slice(0, max), isMore: true }
  }

  /** The pull request with its statuses and branch policies, and how many files its last push changes. */
  async requestToRead(number: number): Promise<RequestToRead | null> {
    const found = await this.find('pull_requests.get', `/pullrequests/${number}`)
    if (!found) return null
    const pr = pullRequestOf(found)
    if (!pr) throw new AzureHostRequestError('pull_requests.get', 200, 'Azure DevOps gave the pull request no state or branch.', false)
    const project = text(obj(obj(found.repository).project).id) ?? (await this.projectOf())
    const [all, last, policies, files, { url }] = await Promise.all([
      this.send('statuses.list', `/pullRequests/${number}/statuses`).then((res) => azureStatusesOf(objectOf(this.ok('statuses.list', res)))),
      this.lastIteration(number),
      this.policiesOf(project, number),
      this.listPullRequestFiles(number, COUNTED_FILES, 0),
      this.pageOf(number),
    ])
    const reviewers = azureReviewersOf(found.reviewers)
    const votes = (Array.isArray(found.reviewers) ? found.reviewers : []).map((r) => obj(r).vote).filter((v): v is number => typeof v === 'number')
    const checks = azureChecks({ statuses: azureNewestStatuses(all, last?.id ?? 0), policies, url })
    const wanted = policies.filter((p) => p.blocking && p.type === AZURE_POLICY.minimumReviewers && p.status !== 'approved' && p.status !== 'notApplicable').map((p) => count(p.settings.minimumApproverCount))
    return {
      ...openRequestOf(pr, found, url),
      ...summaryOf(pr.state, pr.draft, checks, azureReview(votes, policies)),
      headSha: pr.sha ?? last?.head ?? null,
      body: pr.description,
      baseSha: sha(obj(found.lastMergeTargetCommit).commitId),
      checks: checks.map(checkOf),
      reviewers,
      approvalsMissing: wanted.length > 0 ? Math.max(1, Math.max(...wanted) - reviewers.filter((r) => r.state === 'approved').length) : null,
      additions: null,
      deletions: null,
      files: files.files.length,
      commits: null,
      changedAt: pr.state === 'open' ? null : (whenOf(found.closedDate)?.toISOString() ?? null),
      mergedAt: pr.mergedAt?.toISOString() ?? null,
      closedAt: pr.state === 'closed' ? (whenOf(found.closedDate)?.toISOString() ?? null) : null,
      mergeCommit: pr.mergeCommitSha,
    }
  }

  /** `GET …/pullRequests/{id}/commits` (https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-commits/get-pull-request-commits), the newest first. */
  async commitsToRead(number: number, max: number, whole = false): Promise<{ commits: CommitToRead[]; isMore: boolean }> {
    const found: CommitToRead[] = []
    for (let after = ''; ; ) {
      const res = this.ok('pull_requests.commits', await this.send('pull_requests.commits', `/pullRequests/${number}/commits?$top=${Math.min(max + 1, COMMITS_PAGE)}${after ? `&continuationToken=${enc(after)}` : ''}`))
      for (const c of itemsOf(res)) {
        const id = sha(c.commitId)
        if (!id) continue
        // the list has only the beginning of a long message, and what says who made the commit is its end
        const message = whole && c.commentTruncated === true ? text((await this.find('commits.get', `/commits/${id}`))?.comment) : text(c.comment)
        found.push({ sha: id, title: (text(c.comment) ?? '').split('\n')[0]!, author: text(obj(c.author).name), at: whenOf(obj(c.author).date)?.toISOString() ?? null, ...madeBy(message) })
      }
      const next = res.headers.get('x-ms-continuationtoken') ?? ''
      if (found.length > max || !next || next === after) return { commits: found.slice(0, max).reverse(), isMore: found.length > max }
      after = next
    }
  }

  async filesToRead(number: number, max: number): Promise<{ files: FileToRead[]; isMore: boolean }> {
    const { files, truncated } = await this.listPullRequestFiles(number, max)
    return { files: files.map((f) => fileOf(f, false)), isMore: truncated }
  }

  // ── drift checks on pull requests ────────────────────────────────────────

  /** The pull request's last iteration (each push to its branch makes one) with its head commit; null when it has none. */
  private async lastIteration(number: number): Promise<{ id: number; head: string | null } | null> {
    return (await this.iterations(number)).at(-1) ?? null
  }

  /** All of them, the oldest first. */
  private async iterations(number: number): Promise<Array<{ id: number; head: string | null }>> {
    const list = itemsOf(this.ok('iterations.list', await this.send('iterations.list', `/pullRequests/${number}/iterations`)))
    return list.flatMap((i) => (typeof i.id === 'number' ? [{ id: i.id, head: sha(obj(i.sourceRefCommit).commitId) }] : [])).sort((a, b) => a.id - b.id)
  }

  /** The last iteration that has `headSha` as its newest commit, and what it changes, without diffs; null: there is none (yet). */
  async iterationAt(number: number, headSha: string): Promise<{ id: number; files: Change[] } | null> {
    const found = (await this.iterations(number)).findLast((i) => i.head === headSha)
    return found ? { id: found.id, files: (await this.changesIn(number, found.id, AZURE_COMPARE_MAX_FILES)).files } : null
  }

  /** Files with their diffs, those of the first `diffs`. */
  diffsOf(files: readonly Change[], diffs = files.length): Promise<ComparedFileChanges[]> {
    return this.withDiffs(NO_REF, files, diffs)
  }

  /** The files the pull request changes, at most `max`, with the diffs of the first `diffs`; `truncated` when it changes more. */
  async listPullRequestFiles(number: number, max: number, diffs = max): Promise<{ files: ComparedFileChanges[]; truncated: boolean }> {
    const iteration = await this.lastIteration(number)
    if (iteration === null) return { files: [], truncated: false }
    const { files, isMore } = await this.changesIn(number, iteration.id, max)
    return { files: await this.withDiffs(NO_REF, files.slice(0, max), Math.min(max, diffs)), truncated: isMore || files.length > max }
  }

  /** What an iteration changes against what it has in common with the target branch: `max` files, or a page more. */
  private async changesIn(number: number, iteration: number, max: number): Promise<{ files: Change[]; isMore: boolean }> {
    const changes: unknown[] = []
    let files: Change[] = []
    let next: number | null = 0
    while (next !== null && files.length <= max) {
      const res = this.ok('iterations.changes', await this.send('iterations.changes', `/pullRequests/${number}/iterations/${iteration}/changes?$top=${CHANGES_PAGE}&$skip=${next}`, { timeoutMs: LONG_TIMEOUT_MS }))
      const page = objectOf(res)
      if (Array.isArray(page.changeEntries)) changes.push(...page.changeEntries)
      files = changesOf(changes)
      next = count(page.nextSkip) > next ? count(page.nextSkip) : null
    }
    return { files, isMore: next !== null }
  }

  /**
   * Makes the pull request show a status (the drift check's, or that of `context`) for the commit `headSha`: on its last iteration, where a branch
   * policy reads it, once (`shown`: it is there already). `older`: the pull request has newer commits, and nothing is
   * written; a status of an older commit would take the place of theirs. A push whose iteration is not made yet is asked
   * for again. A pull request of more than 100,000 files has no iterations: the status is then the whole pull request's.
   */
  async showStatus(number: number, headSha: string, s: { state: AzureStatusState; description: string; targetUrl: string | null; context?: { genre: string; name: string } }): Promise<'set' | 'shown' | 'older'> {
    const context = s.context ?? AZURE_DRIFT_STATUS
    const iteration = await this.lastIteration(number)
    if (iteration?.head && iteration.head !== headSha) {
      if ((await this.pullRequest(number))?.sha !== headSha) return 'older'
      throw new AzureHostRequestError('iterations.list', 200, 'Azure DevOps has not looked at the last push to the pull request yet.', true)
    }
    const wanted = [...s.description].slice(0, 255).join('')
    const newest = itemsOf(this.ok('statuses.list', await this.send('statuses.list', `/pullRequests/${number}/statuses`)))
      .filter((v) => obj(v.context).genre === context.genre && obj(v.context).name === context.name && typeof v.id === 'number' && (v.iterationId ?? null) === (iteration?.id ?? null))
      .sort((a, b) => (b.id as number) - (a.id as number))[0]
    if (newest?.state === s.state && (s.state === 'pending' || newest.description === wanted)) return 'shown'
    const json = { state: s.state, description: wanted, context, ...(s.targetUrl ? { targetUrl: s.targetUrl } : {}), ...(iteration ? { iterationId: iteration.id } : {}) }
    this.ok('statuses.create', await this.send('statuses.create', `/pullRequests/${number}/statuses`, { method: 'POST', json }))
    return 'set'
  }

  /** The id of the connection's identity: the author of the comment the drift check writes. */
  async currentUserId(): Promise<string> {
    const me = text(obj(objectOf(this.ok('connection.get', await this.send('connection.get', '/_apis/connectionData?connectOptions=none&api-version=7.1-preview.1'))).authenticatedUser).id)
    if (!me) throw new AzureHostRequestError('connection.get', 200, 'Azure DevOps gave the identity no id.', false)
    return me.toLowerCase()
  }

  /** The first comment of each thread of the pull request that people or programs wrote. */
  async listComments(number: number): Promise<AzureComment[]> {
    const threads = itemsOf(this.ok('threads.list', await this.send('threads.list', `/pullRequests/${number}/threads`)))
    return threads.flatMap((t) => {
      const c = obj(Array.isArray(t.comments) ? t.comments[0] : null)
      if (t.isDeleted === true || c.isDeleted === true || c.commentType === 'system' || typeof t.id !== 'number' || typeof c.id !== 'number') return []
      return [{ threadId: t.id, commentId: c.id, body: typeof c.content === 'string' ? c.content : '', authorId: text(obj(c.author).id)?.toLowerCase() ?? null }]
    })
  }

  /** A comment on the pull request, in a thread of its own that is closed from the start. */
  async createComment(number: number, body: string): Promise<{ threadId: number; commentId: number }> {
    const made = objectOf(this.ok('threads.create', await this.send('threads.create', `/pullRequests/${number}/threads`, { method: 'POST', json: { comments: [{ parentCommentId: 0, content: body, commentType: 'text' }], status: 'closed' } })))
    const comment = obj(Array.isArray(made.comments) ? made.comments[0] : null)
    if (typeof made.id !== 'number' || typeof comment.id !== 'number') throw new AzureHostRequestError('threads.create', 200, 'Azure DevOps gave the comment no id.', false)
    return { threadId: made.id, commentId: comment.id }
  }

  async updateComment(number: number, at: { threadId: number; commentId: number }, body: string): Promise<'updated' | 'gone'> {
    const res = await this.send('comments.update', `/pullRequests/${number}/threads/${at.threadId}/comments/${at.commentId}`, { method: 'PATCH', json: { content: body } })
    if (res.status === 404) return 'gone'
    this.ok('comments.update', res)
    return 'updated'
  }
}

/** Files that are counted for the size of a pull request in a list. */
const COUNTED_FILES = 2_000
const COMMITS_PAGE = 1_000

function openRequestOf(pr: AzurePullRequest, found: Record<string, unknown>, url: string): OpenRequest {
  const by = obj(found.createdBy)
  return {
    number: pr.number, title: pr.title, state: pr.draft ? 'draft' : 'open', url, headRef: pr.sourceBranch, baseRef: pr.targetBranch, headSha: pr.sha,
    author: personOf(by.id, by.uniqueName, by.displayName), isByProgram: byKindOfProgram(by),
    openedAt: whenOf(found.creationDate)?.toISOString() ?? null, changedAt: null,
  }
}

const NO_REF: RepoRef = { orgId: '', repositoryId: '', owner: '', name: '' }
/** A build service or an app of the organisation wrote it, by the kind of its identity, or this platform did with a person's token. */
const byKindOfProgram = (identity: Record<string, unknown>) => /^(?:svc|aadsp|s2s)\./.test(text(identity.descriptor) ?? '')
const byProgram = (comment: Record<string, unknown>) => byKindOfProgram(obj(comment.author)) || String(comment.content).startsWith('<!-- nexgile-')
const namesOf = (person: unknown) => [obj(person).displayName, obj(person).uniqueName].flatMap((name) => text(name) ?? [])
const withoutIds = (v: unknown) => changeText(v).replace(MENTION, '@somebody')
const description = (body: string) => shortened(body, AZURE_DESCRIPTION_MAX, '_This text is cut: Azure DevOps takes 4,000 characters here._')

/** Azure DevOps' answer for a pull request; null when it is not one. */
export function pullRequestOf(v: Record<string, unknown>): AzurePullRequest | null {
  const state = v.status === 'active' ? 'open' : v.status === 'completed' ? 'merged' : v.status === 'abandoned' ? 'closed' : null
  const [sourceBranch, targetBranch] = [branchOf(v.sourceRefName), branchOf(v.targetRefName)]
  if (typeof v.pullRequestId !== 'number' || !state || !sourceBranch || !targetBranch) return null
  const author = obj(v.createdBy)
  const authorId = text(author.id)
  return {
    number: v.pullRequestId,
    state,
    draft: v.isDraft === true,
    title: text(v.title) ?? '',
    description: text(v.description) ?? '',
    sourceBranch,
    targetBranch,
    sha: sha(obj(v.lastMergeSourceCommit).commitId),
    fork: Object.keys(obj(v.forkSource)).length > 0,
    labels: (Array.isArray(v.labels) ? v.labels : []).flatMap((l) => text(obj(l).name) ?? []),
    author: authorId ? { id: authorId, login: text(author.uniqueName) ?? text(author.displayName) ?? '' } : null,
    mergedAt: state === 'merged' ? day(v.closedDate) : null,
    mergeCommitSha: state === 'merged' ? sha(obj(v.lastMergeCommit).commitId) : null,
  }
}
