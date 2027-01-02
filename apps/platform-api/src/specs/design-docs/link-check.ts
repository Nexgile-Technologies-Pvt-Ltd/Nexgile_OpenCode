/**
 * SPC-09 step 5: checks a document's code links against its repository's default branch.
 *
 * The repository is a system design document's own (`repository_id`), else the project's first connected one (the
 * one links are resolved against). RPO-1: links that name other connected repositories are checked against those,
 * grouped by repository, so each repository's tree is read once; one that cannot be read keeps its own links' last
 * status and is recorded beside the others (`spec_document_link_repository_checks`), which are checked all the same. The
 * job then tries again when any of them is worth it. A link into a repository the project is not connected to stays
 * `unchecked`, and no request is made for it. Through SPC-13's `GitHostClient`, with PLT-05's `spec_link_check` installation
 * token (contents and metadata read) or RPO-2.1's GitLab connection token, the check asks for the default branch head, has
 * its recursive tree once per head commit (GitHub's in tree-cache.ts for 10 minutes, GitLab's, which comes in pages, in
 * tree-store.ts) and gives each of the document's first 500 code links (`linksChecked`) a
 * status:
 *
 * - `ok`: the path is a file or folder of the tree (a line anchor within the file's lines);
 * - `missing`: it is not, or the anchor is past the last line (or on a folder);
 * - `unchecked`: the tree was truncated and does not list it, the anchor is on a file over 1 MB (never read whole), or the
 *   link is past the 500th.
 *
 * RPO-11: a link into a submodule, a folder that is a commit of another repository, is checked in that repository at the
 * commit that is pinned, when the project is connected to it (submodules.ts); its file then counts there. A link into any
 * other submodule is `unchecked`: nobody here can say whether its file is there.
 *
 * RPO-10: a document that describes a release (document-release.ts) is checked at the branch, tag or commit the release
 * names in each repository (`getReleaseCommit`), whose files are read as a submodule's are (submodules.ts' `treeAt`), not
 * kept with the default branch's lists. When the host has no such branch, tag or commit any more, or the release was
 * deleted, the check says `release_not_found`; when the release names nothing in the repository, `release_without_code`:
 * no retry, and the links keep what was found. Nothing of these links is followed up, and while `specs.code_releases` is
 * off they are not checked.
 *
 * `outside_repo` links were set when the links were stored and are never sent to the host; external links are never
 * fetched. A line anchor reads the file once per blob (its lines are counted and the text dropped: never stored,
 * logged or returned). Statuses are written by `href`, so a rebuild of the links meanwhile keeps the statuses of the
 * links it kept.
 *
 * When the check cannot read the host, the links keep their last status and `spec_document_link_checks` records why:
 * `installation_suspended` or `installation_removed` (PLT-05's `GitHubInstallationUnavailableError`: no retry),
 * `repository_removed` (the repository or its default branch is gone: no retry), `rate_limited` (retried at the host's
 * reset time), `github_unavailable` or, for GitLab, `host_unavailable` (an error or timeout: the job retries with backoff,
 * 5 attempts, then is dead), `access_refused` and `missing_scope` (GitLab refuses the connection's token, or it lacks
 * `read_api`: no retry), `reading_files` (GitLab's list of files is still being read: the job that reads it queues the
 * check again), `not_supported` (a repository of another host, GitLab's while `specs.gitlab_code` is off, or Azure DevOps' while
 * `cloud.azure_devops` is), and
 * `no_repository` when the project has none connected.
 *
 * BRN-3 step 3: when links that were `ok` at an earlier commit are `missing` now, `follow` (moved-links.ts) is given
 * them before the statuses are written: it asks the host what happened to their files and suggests the new path of a
 * moved one or comments on a deleted one, and takes back what it suggested before when the head made that wrong. Its failure is logged (`specs.links.follow_failed`) and the check goes on.
 *
 * Metrics: `specs_link_check_duration_seconds{result}`, `specs_link_check_github_calls_total{result}`,
 * `specs_link_tree_cache_total{result}`, `specs_links_status_total{status}`. Logs: `specs.links.checked` (the
 * document id, counts per status, the commit and the duration) and `specs.links.check_failed` (the document id, the
 * error and GitHub's status code); never paths or hrefs.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { DESIGN_DOC_LIMITS, REPOSITORY_PATH_LIMITS, type DocumentLinkStatus, type RepositoryPathList } from '@nexgile/platform-client'
import { SOURCE_FILE_MAX_BYTES } from '@nexgile/shared/codebase-index/file-rules'
import type { CodeReleaseRef } from '@nexgile/shared/protocol'
import { fuzzyFilter } from '@nexgile/shared/search'
import { RetryJobAt } from '../../jobs/registry.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { blobUpTo, type GitHostClient, type RepoRef } from '../repo-sync/git-host.ts'
import { goneError, hostFailureOf } from '../repo-sync/host-errors.ts'
import { connectedRepository, type ConnectedRepository } from '../repo-sync/store.ts'
import { releaseOfDocument } from './document-release.ts'
import type { FollowInput } from './moved-links.ts'
import { linkRepositoryOf } from './link-repository.ts'
import { projectRepositories } from './project-repositories.ts'
import { documentRepositoryOf, rebuildDocumentLinks } from './store.ts'
import { linksIntoSubmodules, submoduleFolderOf, submodulesOf, treeAt, withFoldersAbove, type LinkThroughSubmodule, type SubmoduleRepository, type SubmodulesEnv } from './submodules.ts'
import { countLines, LINES_UNKNOWN, TreeCache, treeOf, type RepositoryTree } from './tree-cache.ts'
import { keepsTrees, knownBlob, loadTree, readyCommit, TreeFailedError, TreeReadingError, type TreeStoreEnv } from './tree-store.ts'

/** Files larger than this are not read for a line anchor (the anchor stays `unchecked`): the largest that the index reads. */
export const LINE_ANCHOR_MAX_BYTES = SOURCE_FILE_MAX_BYTES

export type LinkCheckError =
  | 'github_unavailable'
  | 'host_unavailable'
  | 'rate_limited'
  | 'installation_suspended'
  | 'installation_removed'
  | 'repository_removed'
  | 'access_refused'
  | 'missing_scope'
  | 'reading_files'
  | 'not_supported'
  | 'no_repository'
  | 'release_not_found'
  | 'release_without_code'

export interface LinkCheckMetrics {
  duration?: { observe(labels: { result: string }, seconds: number): void }
  githubCalls?: { inc(labels: { result: string }): void }
  gitlabCalls?: { inc(labels: { result: string }): void }
  azureCalls?: { inc(labels: { result: string }): void }
  bitbucketCalls?: { inc(labels: { result: string }): void }
  treeCache?: { inc(labels: { result: string }): void }
  statuses?: { inc(labels: { status: string }, value?: number): void }
}

export interface LinkCheckEnv {
  db: Db
  /** The Git host of a connected repository (GitHub with `spec_link_check` tokens, GitLab; memory in unit tests). */
  host: (orgId: string, repo: ConnectedRepository) => GitHostClient
  trees: TreeCache
  now: () => number
  logger: Logger
  /** Whether repositories of this one's host are read for the organisation; every one when not given (unit tests). */
  supported?: (orgId: string, repo: Pick<ConnectedRepository, 'provider'>) => boolean
  metrics?: LinkCheckMetrics
  /** `specs.submodules` for the organisation (RPO-11); on when not given (unit tests). */
  submodules?: (orgId: string) => boolean
  /** `specs.code_releases` for the organisation (RPO-10); on when not given (unit tests). */
  releases?: (orgId: string) => boolean
  /** BRN-3: follows up the links a push made `missing` (moved-links.ts' `followMissingLinks`); none in unit tests. */
  follow?: (input: FollowInput) => Promise<unknown>
  /** RPO-12: keeps who owns the code of a repository whose list of files was read (code-owners/files.ts); it never fails. None in unit tests. */
  owners?: (input: { orgId: string; host: GitHostClient; repo: ConnectedRepository; tree: RepositoryTree }) => Promise<void>
}

/** The trees of this instance (link checks and the path picker share them). */
export const sharedTrees = new TreeCache()

/** What `defaultBranchTree` needs: the instance's trees and, for a host that lists files in pages, the kept lists. */
export type TreeEnv = Pick<LinkCheckEnv, 'trees' | 'metrics'> & Partial<TreeStoreEnv>

/**
 * The tree of the repository's default branch head, read once per head commit (`trees`; tree-store.ts for a host that
 * lists files in pages, and for a repository that GitHub does not list whole in one call). With `cachedHead` (the picker) the head the cache saw in the last 30 seconds is used. With
 * `stale` the answer may be the tree of an earlier head while the host's list of the newest is being read, or the host
 * does not answer: `commitSha` says which. `call` wraps each GitHub call (metrics).
 */
export async function defaultBranchTree(
  env: TreeEnv,
  host: GitHostClient,
  ref: RepoRef,
  repo: ConnectedRepository,
  opts: { cachedHead?: boolean; stale?: boolean; call?: <T>(fn: () => Promise<T>) => Promise<T> } = {},
): Promise<RepositoryTree> {
  const call = opts.call ?? (<T>(fn: () => Promise<T>) => fn())
  let head = opts.cachedHead ? env.trees.head(repo.id) : null
  if (!head) {
    head = await call(() => host.getBranchHead(ref, repo.defaultBranch ?? 'main'))
    if (!head) throw goneError(repo.provider, 'the default branch is gone')
    env.trees.putHead(repo.id, head)
  }
  let tree = env.trees.tree(repo.id, head.commitSha)
  env.metrics?.treeCache?.inc({ result: tree ? 'hit' : 'miss' })
  if (!tree) {
    const { treeSha, commitSha } = head
    const { db } = env
    const kept = () => keptTree(env, host, ref, repo, commitSha, opts.stale ?? false)
    if (host.readTreePage) tree = await kept()
    // RPO-6: a repository that was too large for one call is not asked for in one again
    else if (host.readTreePart && db && (await keepsTrees(db, ref.orgId, repo.gitRepositoryId))) tree = await kept()
    else {
      const listing = await call(() => host.readTreeListing(ref, treeSha))
      tree = listing.truncated && host.readTreePart && db ? await kept() : treeOf(repo.id, commitSha, listing)
    }
    env.trees.putTree(tree)
  }
  return tree
}

/** The tree from the kept lists (tree-store.ts), through the instance's own. */
async function keptTree(env: TreeEnv, host: GitHostClient, ref: RepoRef, repo: ConnectedRepository, head: string, stale: boolean): Promise<RepositoryTree> {
  const { db, now, logger, limits } = env
  if (!db || !now || !logger) throw new TypeError('a host that lists files in pages needs the kept lists (db, now and logger)')
  const commitSha = await readyCommit({ db, now, logger, ...(limits ? { limits } : {}) }, { orgId: ref.orgId, repo, ref, host, commitSha: head, stale })
  const known = env.trees.tree(repo.id, commitSha)
  if (known) return known
  const listing = await loadTree(db, { orgId: ref.orgId, gitRepositoryId: repo.gitRepositoryId, commitSha })
  // two newer lists came in the moment between: the next try finds them
  if (!listing) throw new TreeReadingError(0, null)
  return treeOf(repo.id, commitSha, listing)
}

/**
 * How well a path the fuzzy search found fits a picker query: 2 when its file or folder name starts with the last
 * word, plus 1 when each earlier word starts a folder of its path. `billing inv` fits `src/billing/invoice.ts` (3)
 * better than `src/billing-invoice-legacy/x.ts` (1: only the folder fits).
 */
export function pickerFit(path: string, words: readonly string[]): number {
  const segments = path.toLowerCase().split('/')
  const name = segments.pop() ?? ''
  const last = words.at(-1) ?? ''
  const folders = words.slice(0, -1).every((w) => segments.some((s) => s.startsWith(w)))
  return (name.startsWith(last) ? 2 : 0) + (folders ? 1 : 0)
}

/**
 * The 50 best matches of `q` among the tree's files and folders: `fuzzyFilter` (the app's search) finds and ranks
 * them; a path whose name starts with the last word comes first (`pickerFit`), one that has the words
 * as they are typed (`gate-web/` before another `web/`) before one that has their parts, then the shorter name (`invoice.ts`
 * before `invoices/` and `invoice.test.ts`), then the fuzzy rank.
 */
export function searchPaths(trees: TreeCache, tree: RepositoryTree, q: string): RepositoryPathList {
  const words = q.toLowerCase().split(/[^\p{L}\d']+/u).filter(Boolean)
  // the words as typed too, so that a whole file name (`accounts.ts`) finds the file of that name first
  const typed = q.toLowerCase().split(/[\s/]+/).filter(Boolean)
  const found = fuzzyFilter(trees.pickerPaths(tree), q, (p) => p.path).map((r, rank) => {
    const fit = words.length > 0 ? Math.max(pickerFit(r.item.path, words), pickerFit(r.item.path, typed) + 0.5) : 0
    const name = r.item.path.slice(r.item.path.lastIndexOf('/') + 1)
    // the name without its extensions (`invoice` of `invoice.test.ts`), then the whole path, when the name fits
    return { item: r.item, fit, stem: fit >= 2 ? name.split('.')[0]!.length : 0, length: fit >= 2 ? r.item.path.length : 0, rank }
  })
  found.sort((a, b) => b.fit - a.fit || a.stem - b.stem || a.length - b.length || a.rank - b.rank)
  return { items: found.slice(0, REPOSITORY_PATH_LIMITS.results).map((r) => r.item), commitSha: tree.commitSha, truncated: tree.truncated }
}

/** A code link as the check reads it. */
export interface CheckedLink {
  href: string
  targetPath: string
  lineFrom: number | null
  lineTo: number | null
  /** The stored status and the commit it was found at (the document check reads them; BRN-3's follow-up). */
  status?: DocumentLinkStatus
  checkedCommitSha?: string | null
  /** It is past the document's first `linksChecked` links: not checked. */
  past?: boolean
}

/**
 * A link's status against `tree`: `'read'` when its anchor needs the file's lines and they are not known yet
 * (`lines` gives the known count of a blob).
 */
export function linkStatus(link: CheckedLink, tree: RepositoryTree, lines: (blobSha: string) => number | undefined): DocumentLinkStatus | 'read' {
  const file = tree.files.get(link.targetPath)
  if (file) {
    if (link.lineFrom === null) return 'ok'
    // a host that lists files in pages does not tell their sizes: such a file is read up to the limit
    if (file.type !== 'blob' || !file.sha || (file.size !== null && file.size > LINE_ANCHOR_MAX_BYTES)) return 'unchecked'
    const count = lines(file.sha)
    if (count === undefined) return 'read'
    if (count === LINES_UNKNOWN) return 'unchecked'
    return Math.max(link.lineFrom, link.lineTo ?? link.lineFrom) <= count ? 'ok' : 'missing'
  }
  if (tree.folders.has(link.targetPath)) return link.lineFrom === null ? 'ok' : 'missing'
  return tree.truncated ? 'unchecked' : 'missing'
}

export interface LinkCheckOutcome {
  result: 'checked' | 'failed' | 'skipped'
  counts?: Record<DocumentLinkStatus, number>
  commitSha?: string
  error?: LinkCheckError
}

/** The links of a document that are checked against one repository. */
interface Group {
  /** Null for the document's own repository while the project has none connected. */
  repository: ConnectedRepository | null
  /** The document's own repository: its result is the document's row in `spec_document_link_checks`. */
  own: boolean
  links: CheckedLink[]
}

interface Target {
  projectId: string
  /** RPO-10: the release the document describes, with the code it names in each repository. */
  release: { id: string; refs: Map<string, CodeReleaseRef>; deleted: boolean } | null
  groups: Group[]
  /** The links into a repository the project is not connected to: never checked. */
  unconnected: string[]
  /** RPO-11: the project's repositories, for the links into submodules. */
  repositories: SubmoduleRepository[]
}

/** The document's code links by the repository each points into (link-repository.ts), its own repository first. */
async function targetOf(tx: OrgTx, documentId: string): Promise<Target | null> {
  const doc = await documentRepositoryOf(tx, documentId)
  if (!doc) return null
  const rows = await tx.named('specs.design_docs.check.links')<CheckedLink & { repository: string | null; repositoryId: string | null }>`
    select href, link_repository as repository, link_repository_id as "repositoryId", target_path as "targetPath", line_from as "lineFrom", line_to as "lineTo",
           status, checked_commit_sha as "checkedCommitSha"
    from spec_document_links
    where org_id = ${tx.orgId} and document_id = ${documentId} and kind = 'code' and target_path is not null
    order by position`
  const own: CheckedLink[] = []
  const others = new Map<string, CheckedLink[]>()
  const unconnected: string[] = []
  rows.forEach(({ repository, repositoryId, ...link }, i) => {
    const into = linkRepositoryOf(doc, { repository, repositoryId })
    // the document's first links are checked, whatever repository each is in
    const l: CheckedLink = i < DESIGN_DOC_LIMITS.linksChecked ? link : { ...link, past: true }
    if (into === null && repository !== null) unconnected.push(link.href)
    else if (into === doc.repositoryId || into === null) own.push(l)
    else others.set(into, [...(others.get(into) ?? []), l])
  })
  const groups: Group[] = [{ repository: doc.repositoryId ? await connectedRepository(tx, doc.projectId, doc.repositoryId) : null, own: true, links: own }]
  for (const [id, links] of others) groups.push({ repository: await connectedRepository(tx, doc.projectId, id), own: false, links })
  return { projectId: doc.projectId, release: await releaseOfDocument(tx, documentId), groups, unconnected, repositories: await projectRepositories(tx, doc.projectId) }
}

interface CheckRecord {
  repositoryId: string | null
  own: boolean
  attemptedAt: Date
  /** The commit read and when; undefined for a failed try, which keeps the last ones. */
  done?: { commitSha: string | null; checkedAt: Date }
  error?: LinkCheckError
  githubStatus?: number | null
  nextCheckAt?: Date | null
}

/**
 * Records a try: the document's own repository's in `spec_document_link_checks`, another's in its own row beside it. False when a check that began
 * later has written there already (a push came while this one waited for the host): what this one found is older, and is left.
 */
async function record(tx: OrgTx, documentId: string, r: CheckRecord): Promise<boolean> {
  const done = r.done !== undefined
  const commit = r.done?.commitSha ?? null
  const checkedAt = r.done?.checkedAt ?? null
  if (r.own) {
    const rows = await tx.named('specs.design_docs.check.record')`
      insert into spec_document_link_checks as c (org_id, document_id, repository_id, commit_sha, checked_at, attempted_at, next_check_at, error, github_status)
      values (${tx.orgId}, ${documentId}, ${r.repositoryId}, ${commit}, ${checkedAt}, ${r.attemptedAt}, ${r.nextCheckAt ?? null}, ${r.error ?? null}, ${r.githubStatus ?? null})
      on conflict (org_id, document_id) do update set repository_id = excluded.repository_id, attempted_at = excluded.attempted_at,
        commit_sha = case when ${done} then excluded.commit_sha else c.commit_sha end, checked_at = case when ${done} then excluded.checked_at else c.checked_at end,
        next_check_at = excluded.next_check_at, error = excluded.error, github_status = excluded.github_status
      where c.attempted_at is null or c.attempted_at <= excluded.attempted_at returning 1`
    return rows.length > 0
  }
  // a repository disconnected while it was read: its row went with the connection, and none is made again
  const rows = await tx.named('specs.design_docs.check.record_repository')`
    insert into spec_document_link_repository_checks as c (org_id, document_id, repository_id, commit_sha, checked_at, attempted_at, next_check_at, error, github_status)
    select ${tx.orgId}, ${documentId}, p.id, ${commit}, ${checkedAt}, ${r.attemptedAt}, ${r.nextCheckAt ?? null}, ${r.error ?? null}, ${r.githubStatus ?? null}
    from spec_project_repositories p where p.org_id = ${tx.orgId} and p.id = ${r.repositoryId}
    on conflict (org_id, document_id, repository_id) do update set attempted_at = excluded.attempted_at,
      commit_sha = case when ${done} then excluded.commit_sha else c.commit_sha end, checked_at = case when ${done} then excluded.checked_at else c.checked_at end,
      next_check_at = excluded.next_check_at, error = excluded.error, github_status = excluded.github_status
    where c.attempted_at is null or c.attempted_at <= excluded.attempted_at returning 1`
  return rows.length > 0
}

/** The error a failure records, whether the job tries again, and when. */
export function failureOf(err: unknown, now: number): { error: LinkCheckError; githubStatus: number | null; retry: 'no' | 'backoff' | Date } {
  // the list of files is still being read: the job that reads it queues the check again (tree-store.ts)
  if (err instanceof TreeReadingError) return { error: 'reading_files', githubStatus: null, retry: 'no' }
  if (err instanceof ReleaseGoneError) return { error: 'release_not_found', githubStatus: null, retry: 'no' }
  if (err instanceof TreeFailedError) return { error: err.error as LinkCheckError, githubStatus: null, retry: 'no' }
  const f = hostFailureOf(err)
  // the App is not configured (503 github_app_not_configured): no retry helps; anything that is no host's answer is tried again
  if (!f) return { error: 'github_unavailable', githubStatus: null, retry: err instanceof ApiError ? 'no' : 'backoff' }
  const githubStatus = f.status
  switch (f.kind) {
    case 'suspended':
      return { error: 'installation_suspended', githubStatus, retry: 'no' }
    case 'removed':
      return { error: 'installation_removed', githubStatus, retry: 'no' }
    case 'gone':
      return { error: 'repository_removed', githubStatus, retry: 'no' }
    case 'access':
      return { error: 'access_refused', githubStatus, retry: 'no' }
    case 'scope':
      return { error: 'missing_scope', githubStatus, retry: 'no' }
    case 'rate_limited':
      return { error: 'rate_limited', githubStatus, retry: new Date(Math.max(f.retryAt, now + 1000)) }
    case 'unavailable':
      // a 5xx, timeout or no answer is tried again; a 4xx or a refused token is not
      return {
        error: f.provider === 'github' ? 'github_unavailable' : 'host_unavailable',
        githubStatus,
        retry: !f.retry ? 'no' : f.retryAt !== null ? new Date(Math.max(f.retryAt, now + 1000)) : 'backoff',
      }
  }
}

/** RPO-10: the host has no such branch, tag or commit any more. */
export class ReleaseGoneError extends Error {
  override readonly name = 'ReleaseGoneError'
  constructor() {
    super('The branch, tag or commit of the release is not in the repository.')
  }
}

/** The files at the commit a release names now, as far as the paths of `links` need them. */
export async function releaseTree(env: Pick<TreeEnv, 'trees'>, host: GitHostClient, ref: RepoRef, at: CodeReleaseRef, links: ReadonlyArray<Pick<CheckedLink, 'targetPath'>>): Promise<RepositoryTree> {
  const commit = await host.getReleaseCommit(ref, at)
  if (!commit) throw new ReleaseGoneError()
  return treeAt(env.trees, host, ref, commit, withFoldersAbove(links.map((l) => l.targetPath)))
}

/** RPO-11: what the links into submodules need. */
export interface SubmoduleCheck {
  env: SubmodulesEnv
  repositories: readonly SubmoduleRepository[]
  readable: (repo: SubmoduleRepository) => boolean
}

/**
 * The statuses of the first 500 of `links` at the default branch head of `repo`, or at what `at` names (RPO-10), the rest
 * not in the map, and the commit read: the tree once per head commit, and each file with a line anchor once per blob (its lines counted,
 * its text dropped). `through`: the links that are in a submodule of it, with where their files are (`into`; without it
 * they are `unchecked`). The host's errors are thrown.
 */
export async function checkLinksAgainst(
  env: TreeEnv,
  host: GitHostClient,
  ref: RepoRef,
  repo: ConnectedRepository,
  links: readonly CheckedLink[],
  into?: SubmoduleCheck,
  at?: CodeReleaseRef,
): Promise<{ commitSha: string; statuses: Map<string, DocumentLinkStatus>; tree: RepositoryTree; through: Map<string, LinkThroughSubmodule | null> }> {
  const calls = { gitlab: env.metrics?.gitlabCalls, azure_devops: env.metrics?.azureCalls, bitbucket: env.metrics?.bitbucketCalls }[repo.provider as string] ?? env.metrics?.githubCalls
  const call = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      const out = await fn()
      calls?.inc({ result: 'ok' })
      return out
    } catch (err) {
      // that a release's branch is gone is an answer
      calls?.inc({ result: err instanceof ReleaseGoneError ? 'ok' : hostFailureOf(err)?.kind === 'rate_limited' ? 'rate_limited' : 'error' })
      throw err
    }
  }
  const checked = links.filter((l) => !l.past).slice(0, DESIGN_DOC_LIMITS.linksChecked)
  const tree = at ? await call(() => releaseTree(env, host, ref, at, checked)) : await defaultBranchTree(env, host, ref, repo, { call })
  const inSubmodule = checked.filter((l) => submoduleFolderOf(tree, l.targetPath) !== null)
  const inside = new Set(inSubmodule.map((l) => l.href))
  const statuses = await statusesIn(env, host, ref, repo, tree, checked.filter((l) => !inside.has(l.href)), call)
  const through = new Map<string, LinkThroughSubmodule | null>()
  const parent = into?.repositories.find((r) => r.id === repo.id)
  if (into && parent && inSubmodule.length > 0) {
    const within = inSubmodule.map((l) => l.targetPath)
    const submodules = await call(() => submodulesOf(into.env, ref.orgId, parent, tree, into.repositories, { readable: into.readable, within, strict: true }))
    const found = await linksIntoSubmodules(into.env, ref.orgId, inSubmodule, submodules, (other, files, own) =>
      statusesIn(env, into.env.host(ref.orgId, other), { orgId: ref.orgId, repositoryId: other.id, owner: other.owner, name: other.name }, other, files, own, call),
    )
    for (const [href, link] of found) {
      statuses.set(href, link.status)
      through.set(href, link.through)
    }
  }
  for (const l of inSubmodule) {
    // the submodule's own folder is there, whatever is known of its files
    if (tree.files.has(l.targetPath)) statuses.set(l.href, l.lineFrom === null ? 'ok' : 'unchecked')
    else if (!statuses.has(l.href)) statuses.set(l.href, 'unchecked')
    if (!through.has(l.href)) through.set(l.href, null)
  }
  return { commitSha: tree.commitSha, statuses, tree, through }
}

/** The status of each link whose path is in `tree`, one repository's list of files, with the lines of the files that need them. */
async function statusesIn(
  env: Pick<TreeEnv, 'trees'>,
  host: GitHostClient,
  ref: RepoRef,
  repo: ConnectedRepository,
  tree: RepositoryTree,
  links: readonly CheckedLink[],
  call: <T>(fn: () => Promise<T>) => Promise<T>,
): Promise<Map<string, DocumentLinkStatus>> {
  // the lines of a mainframe file are others with another code page (CIX-9)
  const counted = (sha: string) => (repo.codePage ? `${sha}:${repo.codePage}` : sha)
  const lines = (sha: string) => env.trees.lineCount(counted(sha))
  const toRead = new Set<string>()
  for (const l of links) {
    if (l.lineFrom !== null && tree.files.get(l.targetPath)?.sha === '') await call(() => knownBlob(host, ref, tree, l.targetPath))
    if (linkStatus(l, tree, lines) === 'read') toRead.add(tree.files.get(l.targetPath)!.sha)
  }
  for (const sha of toRead) {
    const bytes = await call(() => blobUpTo(host, ref, sha, LINE_ANCHOR_MAX_BYTES))
    env.trees.putLineCount(counted(sha), bytes ? countLines(bytes, repo.codePage) : LINES_UNKNOWN)
  }
  return new Map(links.map((l) => [l.href, linkStatus(l, tree, lines) as DocumentLinkStatus]))
}

interface GroupOutcome {
  rows: Array<{ href: string; status: DocumentLinkStatus; checked: boolean }>
  commitSha: string | null
  failure?: { error: LinkCheckError; retry: 'no' | 'backoff' | Date; cause?: unknown }
}

/** Checks one repository's links and records its result; a failure is recorded and returned, never thrown. */
async function checkGroup(
  env: LinkCheckEnv,
  orgId: string,
  documentId: string,
  group: Group,
  release: Target['release'],
  repositories: readonly SubmoduleRepository[],
  at: Date,
  retryAfterMs: number | undefined,
): Promise<GroupOutcome> {
  const repo = group.repository
  const fail = async (f: ReturnType<typeof failureOf>, cause?: unknown): Promise<GroupOutcome> => {
    const nextCheckAt = f.retry instanceof Date ? f.retry : f.retry === 'backoff' && retryAfterMs !== undefined ? new Date(env.now() + retryAfterMs) : null
    await env.db.withOrg(
      orgId,
      (tx) => record(tx, documentId, { repositoryId: repo?.id ?? null, own: group.own, attemptedAt: at, error: f.error, githubStatus: f.githubStatus, nextCheckAt }),
      { name: 'specs.design_docs.check.failed' },
    )
    return { rows: [], commitSha: null, failure: { error: f.error, retry: f.retry, cause } }
  }
  if (!repo || repo.removed) return fail({ error: repo ? 'repository_removed' : 'no_repository', githubStatus: null, retry: 'no' })
  if (env.supported && !env.supported(orgId, repo)) return fail({ error: 'not_supported', githubStatus: null, retry: 'no' })
  if (release?.deleted) return fail({ error: 'release_not_found', githubStatus: null, retry: 'no' })
  const releaseRef = release?.refs.get(repo.id)
  if (release && !releaseRef) return fail({ error: 'release_without_code', githubStatus: null, retry: 'no' })

  const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  const host = env.host(orgId, repo)
  let commitSha: string
  let statuses: Map<string, DocumentLinkStatus>
  let tree: RepositoryTree
  let through: Map<string, LinkThroughSubmodule | null>
  const readable = (r: SubmoduleRepository) => !r.removed && (!env.supported || env.supported(orgId, r))
  try {
    ;({ commitSha, statuses, tree, through } = await checkLinksAgainst(env, host, ref, repo, group.links, { env, repositories, readable }, releaseRef))
  } catch (err) {
    const f = failureOf(err, env.now())
    // what the release names is gone: nothing failed, and no further try helps
    if (f.error === 'release_not_found') return fail(f)
    if (f.error === 'reading_files') env.logger.info("The links of a document wait for the list of the repository's files", { event: 'specs.links.check_waits', document_id: documentId, repository_id: repo.id })
    else env.logger.warn('The links of a document could not be checked', { event: 'specs.links.check_failed', document_id: documentId, repository_id: repo.id, error: f.error, github_status: f.githubStatus })
    return fail(f, err)
  }
  // who owns the code is what the file says today, not in a release
  if (!release) await env.owners?.({ orgId, host, repo, tree })

  // BRN-3: links found at an earlier commit and missing now; followed up before the statuses say so, so a retried
  // check still sees them (the follow-up writes each thing once per head commit). A file of a submodule is moved or
  // deleted in another repository, whose history the follow-up does not read. Asked without a missing link too: a push
  // can make an earlier follow-up's suggestion wrong
  const missing = group.links.flatMap((l) =>
    l.status === 'ok' && l.checkedCommitSha && l.checkedCommitSha !== commitSha && statuses.get(l.href) === 'missing' && !through.has(l.href) ? [{ href: l.href, targetPath: l.targetPath, checkedCommitSha: l.checkedCommitSha }] : [],
  )
  if (env.follow && !release) {
    try {
      await env.follow({ orgId, documentId, repo, ref, host, tree, missing })
    } catch (err) {
      env.logger.warn('The links a push made missing could not be followed up', {
        event: 'specs.links.follow_failed',
        document_id: documentId,
        error: err instanceof Error ? err.name : 'unknown',
        github_status: hostFailureOf(err)?.status ?? null,
      })
    }
  }

  const rows = group.links.map((l) => ({
    href: l.href,
    status: statuses.get(l.href) ?? ('unchecked' as const),
    checked: statuses.has(l.href),
    submodule_repository_id: through.get(l.href)?.repositoryId ?? null,
    submodule_path: through.get(l.href)?.path ?? null,
  }))
  const checkedAt = new Date(env.now())
  await env.db.withOrg(
    orgId,
    async (tx) => {
      // the document describes another release since it was read: the check queued then says what holds now
      const [now] = await tx.named('specs.design_docs.check.release')<{ releaseId: string | null }>`
        select code_release_id as "releaseId" from spec_documents where org_id = ${tx.orgId} and id = ${documentId} for key share`
      if ((now?.releaseId ?? null) !== (release?.id ?? null)) return
      if (!(await record(tx, documentId, { repositoryId: repo.id, own: group.own, attemptedAt: at, done: { commitSha, checkedAt } }))) return
      if (rows.length > 0) {
        // a link whose repository changed meanwhile (connected, disconnected) is not this group's any more
        await tx.named('specs.design_docs.check.write')`
          update spec_document_links l
          set status = r.status, checked_commit_sha = case when r.checked then ${commitSha} else null end, checked_at = case when r.checked then ${checkedAt}::timestamptz else null end,
              submodule_repository_id = (select p.id from spec_project_repositories p where p.org_id = l.org_id and p.id = r.submodule_repository_id),
              submodule_path = r.submodule_path
          from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as r(href text, status text, checked boolean, submodule_repository_id uuid, submodule_path text)
          where l.org_id = ${tx.orgId} and l.document_id = ${documentId} and l.kind = 'code' and l.href = r.href
            and (l.link_repository_id = ${repo.id} or (${group.own} and l.link_repository is null))`
      }
    },
    { name: 'specs.design_docs.check.write' },
  )
  return { rows, commitSha }
}

/**
 * Checks the code links of `documentId` (see the file comment), one repository after another. Throws `RetryJobAt` for a
 * rate limit and the error itself for one worth trying again (the job's backoff) once every repository was tried;
 * other failures are recorded and answered `failed`. The outcome's commit is that of the document's own repository
 * when it was read, else of the first other one.
 */
export async function checkDocumentLinks(
  env: LinkCheckEnv,
  orgId: string,
  documentId: string,
  /** `retryAfterMs`: when the job tries again after an error of the host (none on its last attempt). */
  opts: { retryAfterMs?: number } = {},
): Promise<LinkCheckOutcome> {
  const started = performance.now()
  const target = await env.db.withOrg(
    orgId,
    async (tx) => {
      // what the links lead to, before the host is asked about those that lead to no document
      await rebuildDocumentLinks(tx, documentId)
      return targetOf(tx, documentId)
    },
    { name: 'specs.design_docs.check.read' },
  )
  if (!target) return { result: 'skipped' }
  if (target.release && env.releases && !env.releases(orgId)) return { result: 'skipped' }
  const at = new Date(env.now())
  const outcomes: GroupOutcome[] = []
  for (const group of target.groups) {
    // no link points into the document's own repository, but some name others: there is nothing to read there
    if (group.own && group.links.length === 0 && target.groups.length > 1) {
      const repositoryId = group.repository?.id ?? null
      await env.db.withOrg(orgId, (tx) => record(tx, documentId, { repositoryId, own: true, attemptedAt: at, done: { commitSha: null, checkedAt: at } }), { name: 'specs.design_docs.check.write' })
      continue
    }
    outcomes.push(await checkGroup(env, orgId, documentId, group, target.release, target.repositories, at, opts.retryAfterMs))
  }
  // the results of repositories the document no longer links into
  const linked = target.groups.flatMap((g) => (g.own || !g.repository ? [] : [g.repository.id]))
  await env.db.withOrg(
    orgId,
    (tx) => tx.named('specs.design_docs.check.forget')`
      delete from spec_document_link_repository_checks
      where org_id = ${tx.orgId} and document_id = ${documentId} and repository_id <> all (${`{${linked.join(',')}}`}::uuid[])`,
    { name: 'specs.design_docs.check.forget' },
  )

  const rows = outcomes.flatMap((o) => o.rows)
  const counts: Record<DocumentLinkStatus, number> = { ok: 0, missing: 0, outside_repo: 0, unchecked: target.unconnected.length }
  for (const r of rows) counts[r.status]++
  const seconds = (performance.now() - started) / 1000
  const failures = outcomes.flatMap((o) => (o.failure ? [o.failure] : []))
  const read = outcomes.filter((o) => !o.failure)
  if (read.length > 0) {
    for (const [status, n] of Object.entries(counts)) if (n > 0) env.metrics?.statuses?.inc({ status }, n)
    env.metrics?.duration?.observe({ result: 'ok' }, seconds)
    env.logger.info('The links of a document were checked', {
      event: 'specs.links.checked',
      document_id: documentId,
      ok: counts.ok,
      missing: counts.missing,
      unchecked: counts.unchecked,
      commit: read[0]!.commitSha,
      ...(target.groups.length > 1 ? { repositories: read.length, failed: failures.length } : {}),
      duration_ms: Math.round(seconds * 1000),
    })
  }
  const tried = failures.filter((f) => f.cause !== undefined)
  if (tried.length > 0) {
    // a check that waits for a list of files did not fail (the alert SpecsLinkChecksFailing counts failures)
    if (tried.some((f) => f.error !== 'reading_files')) env.metrics?.duration?.observe({ result: 'failed' }, seconds)
    // the earliest rate limit first, then an error the job's backoff is for: every repository is read again then
    const dates = tried.flatMap((f) => (f.retry instanceof Date ? [f.retry] : [])).sort((a, b) => a.getTime() - b.getTime())
    if (dates[0]) throw new RetryJobAt(dates[0], 'The Git host limits calls')
    const again = tried.find((f) => f.retry === 'backoff')
    if (again) throw again.cause
  }
  if (read.length > 0) return { result: 'checked', counts, commitSha: read[0]!.commitSha!, ...(failures[0] ? { error: failures[0].error } : {}) }
  if (failures[0]) return { result: tried.length > 0 ? 'failed' : 'skipped', error: failures[0].error }
  return { result: 'checked', counts }
}
