/**
 * BRN-2 steps 1 and 4: the code coverage of a project, from the code links of its documents.
 *
 * For each connected repository, the files counted are those the code index takes (text files within the size limit
 * of their kind that are the repository's own code: no copied library, no generated file; CIX-5, `code-rules.ts`) at
 * its default branch head, read as the link checks read it (link-check.ts' `defaultBranchTree`, the instance's tree
 * cache; the head the cache saw in the last 30 seconds). The index's own list lives in each workspace's runner, so
 * the same rules are applied to the tree. The project's own documents are not code: files under the connection's
 * specs and steering folders and the export path of each system design document are not counted. Nor are its tests (DBR-7,
 * `isTestPath`): documents describe the product, and a test that none names would be a gap that nobody has to close.
 *
 * Every other file has exactly one reason why it is not counted (CIX-1, `leftOutOf`): the index's own reasons,
 * `project_document` or `tests`. They are counted by reason and by extension, folder or rule file (`leftOut`), and
 * `leftOutFiles` names the files of one of those rows, at most 200, for whoever may see the coverage. Submodules and
 * symbolic links are no files of the repository: the index does not read them either. A repository the project had
 * before those rules answers with `newlyLeftOut` how much of it is not counted any more, until someone who may change
 * the project's repositories puts that note away.
 *
 * A file is covered when a code link of a live document (not deleted, not in a deleted spec) that points into that
 * repository (RPO-1, link-repository.ts: the one the link names, else a system design document's own repository or the
 * project's first) names the file itself or a folder above it. Line anchors cover the whole file; a link to a path that
 * is not on the branch covers nothing. Nothing is read but the tree and the repository's rule files (`.gitattributes`,
 * `.nexgileignore`): never the text of another file.
 *
 * Folders are summarised to two levels with their counts, and the uncovered ones are named: each top-level folder with
 * no covered file, and each second-level folder with none inside a top-level folder that has some. While
 * `specs.repo_sync` is off nothing is read from the Git hosts and each repository answers `paused`; one that cannot be
 * read answers why (`failureOf`, as a link check) and the others are still counted. RPO-2.1: GitLab repositories are read
 * too, while `specs.gitlab_code` is on. The first list of a large one takes some minutes (`reading_files`, tree-store.ts);
 * after that the last commit whose files are known is counted while a newer one is read. GitLab does not tell how large a
 * file is, so one over the size limit counts until a workspace has indexed the repository and reported it.
 *
 * RPO-11: `submodules` names the repository's submodules and says of each why its files are not read, when they are not
 * (submodules.ts). The files of one that is read count in its own repository, and so do the links into it.
 *
 * RPO-6: all code files are counted here, also those of a repository that the code index holds in part; `partlyIndexed`
 * says how much it holds and which folders come first.
 *
 * RPO-10: a document that describes a release (document-release.ts) covers nothing here. Asked for a release, the same
 * answer counts that release's documents against the files at the branch, tag or commit it names in each repository
 * (`releaseCode`). Such a list of files is read when it is asked for and kept for some minutes only (tree-cache.ts); of a
 * host that gives it in pages (GitLab) at most `CODE_COVERAGE_LIMITS.releasePages` are read, and the answer says that it is a part.
 *
 * RPO-15: a repository that is a fork of another one of the project is left out: the documents describe the base, and what a
 * fork does differently is in its own table (product-forks).
 *
 * The route `specs.designDocs.coverage` (the Design page's Code coverage panel) and MCP's `get_code_coverage` answer
 * the same `projectCoverage`; `specs.designDocs.coverageLeftOut` (the panel's Show files) answers `projectLeftOut`.
 * RPL-4: `projectLastChanges` says when folders were last changed (`get_code_coverage` with `lastChanged`: one read of
 * the host's commits for each, never a commit's message or author).
 * Logs: `specs.coverage.repository_failed`, `specs.coverage.submodules_failed` and `specs.coverage.last_changes_failed` (the connection, the error and GitHub's status); never paths.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  CODE_COVERAGE_LIMITS,
  type CodeCoverage,
  type CodeCoverageError,
  type ReleaseCoverageError,
  type CoverageCounts,
  type CoverageFolder,
  type CoverageLeftOutFiles,
  type CoverageLeftOutReason,
  type CoverageLeftOutRow,
  type RepositoryCoverage,
} from '@nexgile/platform-client'
import { asTextLabel, classifyPath, LeftOutCounter, leftOutLabel, manyUnknownTypes, type LeftOut } from '@nexgile/shared/codebase-index/file-rules'
import type { RuleVerdict } from '@nexgile/shared/codebase-index/repository-rules'
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'
import type { CodeReleaseRef } from '@nexgile/shared/protocol'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { atMost } from '../at-most.ts'
import type { GitHostClient, GitTreeEntry, RepoRef } from '../repo-sync/git-host.ts'
import { readsFilesOf, type ConnectedRepository } from '../repo-sync/store.ts'
import { areaIndexes, partlyIndexed } from './code-areas.ts'
import { noLongerCounted, repositoryCode, type CodeRulesEnv, type ProjectRepository, type RepositoryCode } from './code-rules.ts'
import { releaseRefs } from './document-release.ts'
import { defaultBranchTree, failureOf, ReleaseGoneError, type LinkCheckMetrics } from './link-check.ts'
import { linkFilePathSql, linkFileRepositorySql } from './link-repository.ts'
import { projectRepositories } from './project-repositories.ts'
import { submodulesOf } from './submodules.ts'
import { treeOf, type RepositoryTree, type TreeCache, type TreeFile } from './tree-cache.ts'

export { projectRepositories }

// ── the counts (pure) ───────────────────────────────────────────────────────

/** A code link of a document: the repository path it names (`''` for the whole repository: a link to a submodule's folder). */
export interface CoverageLink {
  documentId: string
  targetPath: string
}

/** What is not code in a repository: the project's document folders and files. */
export interface CoverageExclusions {
  folders: readonly string[]
  files: ReadonlySet<string>
  /** DBR-7: tests are not counted either: how much of the code documents describe. Else they are code like any other. */
  tests?: boolean
  /** CIX-5: what the repository's rules say of its files; by the path and size alone when they are not known. */
  code?: (path: string, size: number | null) => Pick<RuleVerdict, 'verdict' | 'label' | 'asText'>
}

export type CoverageTree = Pick<RepositoryTree, 'files' | 'folders' | 'truncated'>

export interface CoverageNumbers {
  files: number
  covered: number
  rootFiles: CoverageCounts
  /** The documents whose links cover at least one counted file. */
  documents: Set<string>
  folders: CoverageFolder[]
  foldersTruncated: boolean
  uncovered: string[]
  uncoveredTruncated: boolean
  /** The files that are not counted, by reason. */
  leftOut: LeftOut<CoverageLeftOutReason>
}

type CoverageFile = Pick<TreeFile, 'size' | 'type' | 'link'>

const NO_EXCLUSIONS: CoverageExclusions = { folders: [], files: new Set() }

/** Whether an entry of the tree is a file of the repository: no submodule and no symbolic link. */
export const isFile = (file: CoverageFile): boolean => file.type === 'blob' && !file.link

const TESTS = { reason: 'tests', label: null } as const

/**
 * The row of a file that the coverage says something about: why it is not counted, with what tells it apart, or `as_text`
 * for one that is counted although the index has it as plain text only (CIX-8). Null for every other file that is counted.
 */
function rowOf(path: string, file: CoverageFile, excluded: CoverageExclusions): { reason: CoverageLeftOutRow['reason']; label: string | null } | null {
  if (excluded.files.has(path) || excluded.folders.some((f) => path.startsWith(`${f}/`))) return { reason: 'project_document', label: null }
  if (excluded.code) {
    const { verdict, label, asText } = excluded.code(path, file.size)
    if (verdict !== 'indexed') return { reason: verdict, label }
    if (excluded.tests && isTestPath(path)) return TESTS
    return asText ? { reason: 'as_text', label: asTextLabel(path) } : null
  }
  const verdict = classifyPath(path, file.size)
  if (verdict !== 'indexed') return { reason: verdict, label: leftOutLabel(path, verdict) }
  return excluded.tests && isTestPath(path) ? TESTS : null
}

/** Why a file of the repository is not counted, with what tells it apart; null when it is counted. */
export function leftOutOf(path: string, file: CoverageFile, excluded: CoverageExclusions): { reason: CoverageLeftOutReason; label: string | null } | null {
  const row = rowOf(path, file, excluded)
  return row === null || row.reason === 'as_text' ? null : { reason: row.reason, label: row.label }
}

/** Whether a file of the tree is counted: a file the index takes, not one of the project's documents. */
export function isCodeFile(path: string, file: CoverageFile, excluded: CoverageExclusions = NO_EXCLUSIONS): boolean {
  return isFile(file) && leftOutOf(path, file, excluded) === null
}

/**
 * The files of one row of `leftOut.groups`, by path: those of the reason with that label or, without one, those that no
 * other row of the reason names. The rows of `leftOut.asText` have the reason `as_text`.
 */
export function leftOutFiles(
  tree: Pick<CoverageTree, 'files'>,
  row: { reason: CoverageLeftOutRow['reason']; label?: string | null },
  excluded: CoverageExclusions = NO_EXCLUSIONS,
  limit: number = CODE_COVERAGE_LIMITS.leftOutFiles,
): { items: Array<{ path: string; size: number | null }>; files: number } {
  const label = row.label ?? null
  const counter = new LeftOutCounter<CoverageLeftOutReason>()
  const ofReason: Array<{ path: string; size: number | null; label: string | null }> = []
  for (const [path, file] of tree.files) {
    if (!isFile(file)) continue
    const out = rowOf(path, file, excluded)
    if (!out) continue
    if (out.reason !== 'as_text') counter.add(out.reason, out.label)
    if (out.reason === row.reason) ofReason.push({ path, size: file.size, label: out.label })
  }
  const named = new Set(counter.result().groups.filter((g) => g.reason === row.reason && g.label !== null).map((g) => g.label))
  const matching = ofReason.filter((f) => (label === null ? !named.has(f.label) : f.label === label)).sort((a, b) => byName(a.path, b.path))
  return { items: matching.slice(0, limit).map(({ path, size }) => ({ path, size })), files: matching.length }
}

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * The coverage of one repository's `tree` by `links` (see the file comment). `limits` cuts the folder rows (top-level
 * folders first) and the uncovered names.
 */
export function coverageOf(
  tree: CoverageTree,
  links: readonly CoverageLink[],
  excluded: CoverageExclusions = NO_EXCLUSIONS,
  limits: { folders: number; uncovered: number } = CODE_COVERAGE_LIMITS,
): CoverageNumbers {
  // the linked files and folders of the tree, with the documents that link each
  const linked = new Map<string, Set<string>>()
  for (const l of links) {
    if (l.targetPath !== '' && !tree.files.has(l.targetPath) && !tree.folders.has(l.targetPath)) continue
    let docs = linked.get(l.targetPath)
    if (!docs) linked.set(l.targetPath, (docs = new Set()))
    docs.add(l.documentId)
  }
  const covering = new Set<string>()
  const top = new Map<string, CoverageCounts>()
  const second = new Map<string, CoverageCounts>()
  const rootFiles: CoverageCounts = { files: 0, covered: 0 }
  const bump = (m: Map<string, CoverageCounts>, key: string, isCovered: boolean) => {
    let c = m.get(key)
    if (!c) m.set(key, (c = { files: 0, covered: 0 }))
    c.files++
    if (isCovered) c.covered++
  }
  let files = 0
  let covered = 0
  const leftOut = new LeftOutCounter<CoverageLeftOutReason>()
  for (const [path, file] of tree.files) {
    if (!isFile(file)) continue
    const out = rowOf(path, file, excluded)
    if (out && out.reason !== 'as_text') {
      leftOut.add(out.reason, out.label)
      continue
    }
    if (out) leftOut.addAsText(path)
    files++
    let isCovered = false
    for (const whole of [path, '']) {
      if (!linked.has(whole)) continue
      isCovered = true
      covering.add(whole)
    }
    for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) {
      const folder = path.slice(0, i)
      if (linked.has(folder)) {
        isCovered = true
        covering.add(folder)
      }
    }
    if (isCovered) covered++
    const a = path.indexOf('/')
    if (a < 0) {
      rootFiles.files++
      if (isCovered) rootFiles.covered++
      continue
    }
    bump(top, path.slice(0, a), isCovered)
    const b = path.indexOf('/', a + 1)
    if (b >= 0) bump(second, path.slice(0, b), isCovered)
  }
  const documents = new Set<string>()
  for (const p of covering) for (const d of linked.get(p)!) documents.add(d)

  // two levels of folders: every top-level folder first, then their folders while the rows last
  const tops = [...top.keys()].sort(byName)
  const children = new Map<string, string[]>()
  for (const path of [...second.keys()].sort(byName)) {
    const parent = path.slice(0, path.indexOf('/'))
    const list = children.get(parent)
    if (list) list.push(path)
    else children.set(parent, [path])
  }
  const keptTops = tops.slice(0, limits.folders)
  let room = limits.folders - keptTops.length
  const keptChildren = new Map<string, string[]>()
  for (const t of keptTops) {
    const list = children.get(t) ?? []
    const kept = list.slice(0, Math.max(0, room))
    room -= kept.length
    keptChildren.set(t, kept)
  }
  const folders: CoverageFolder[] = []
  for (const t of keptTops) {
    folders.push({ path: t, depth: 1, ...top.get(t)! })
    for (const c of keptChildren.get(t)!) folders.push({ path: c, depth: 2, ...second.get(c)! })
  }

  // the uncovered folders by name: a top-level one with nothing covered, or the empty ones of one that has some
  const uncoveredAll: string[] = []
  for (const t of tops) {
    if (top.get(t)!.covered === 0) uncoveredAll.push(t)
    else for (const c of children.get(t) ?? []) if (second.get(c)!.covered === 0) uncoveredAll.push(c)
  }
  return {
    files,
    covered,
    rootFiles,
    documents,
    folders,
    foldersTruncated: folders.length < tops.length + second.size,
    uncovered: uncoveredAll.slice(0, limits.uncovered),
    uncoveredTruncated: uncoveredAll.length > limits.uncovered,
    leftOut: leftOut.result(),
  }
}

// ── the project ─────────────────────────────────────────────────────────────

export interface CoverageEnv extends CodeRulesEnv {
  db: Db
  /** The Git host of a connected repository (GitHub with `spec_link_check` tokens, GitLab; memory in unit tests). */
  host: (orgId: string, repo: ConnectedRepository) => GitHostClient
  trees: TreeCache
  now: () => number
  logger: Logger
  /** False while `specs.repo_sync` is off for the organisation: nothing is read from a Git host. */
  enabled: (orgId: string) => boolean
  /** False when the GitHub App is not configured. */
  githubConfigured: boolean
  /** `specs.submodules` for the organisation (RPO-11); on when not given (unit tests). */
  submodules?: (orgId: string) => boolean
  /** False while the switch of a host is off for the organisation (`specs.gitlab_code`, `cloud.azure_devops`, `cloud.bitbucket`): its repositories are not read. On when not given. */
  hostOn?: (orgId: string, provider: string) => boolean
  metrics?: Pick<LinkCheckMetrics, 'treeCache'>
}

/** Why nothing is read of a repository, before its host is asked; null when it can be. */
export function unreadable(env: Pick<CoverageEnv, 'enabled' | 'githubConfigured' | 'hostOn'>, orgId: string, repo: Pick<ConnectedRepository, 'provider' | 'removed'>): CodeCoverageError | null {
  if (!env.enabled(orgId)) return 'paused'
  if (!readsFilesOf(repo.provider)) return 'not_supported'
  if (env.hostOn && !env.hostOn(orgId, repo.provider)) return 'paused'
  if (repo.removed) return 'repository_removed'
  return repo.provider !== 'github' || env.githubConfigured ? null : 'github_unavailable'
}

/** The host of a repository for an answer: absent for GitHub, as the schemas have it. */
export const hostIn = (repo: Pick<ConnectedRepository, 'provider'>): { provider?: ConnectedRepository['provider'] } => (repo.provider === 'github' ? {} : { provider: repo.provider })

/** The code of a failure for an answer about a whole repository. */
export function coverageErrorOf(err: unknown, now: number): { error: CodeCoverageError; githubStatus: number | null } {
  const f = failureOf(err, now)
  // a release is asked for by its own coverage only, which looks for these itself
  const error = f.error === 'no_repository' || f.error === 'release_not_found' || f.error === 'release_without_code' ? 'repository_removed' : f.error
  return { error, githubStatus: f.githubStatus }
}

/** The same of a repository that may have been read at what a release names. */
export function releaseCoverageErrorOf(err: unknown, now: number): { error: ReleaseCoverageError; githubStatus: number | null } {
  return err instanceof ReleaseGoneError ? { error: 'release_not_found', githubStatus: null } : coverageErrorOf(err, now)
}

export interface ProjectLinks {
  repositories: ProjectRepository[]
  links: Array<CoverageLink & { repositoryId: string | null }>
  exportPaths: Array<{ path: string; repositoryId: string | null }>
}

/**
 * The project's connected repositories, the code links of its live documents with the connection each points into,
 * and its system design documents' export paths (also SYNC-6's drift checks: `drift/uncovered.ts`): of the documents that
 * describe the project as it is today, or with `releaseId` of those that describe that release (RPO-10).
 */
export async function readProject(tx: OrgTx, projectId: string, releaseId: string | null = null): Promise<ProjectLinks> {
  // one query at a time on the transaction (Bun's SQL could hang on queries sent together)
  const repositories = await projectRepositories(tx, projectId)
  if (repositories.length === 0) return { repositories, links: [], exportPaths: [] }
  const first = repositories[0]!.id
  const links = await tx.named('specs.design_docs.coverage.links')<CoverageLink & { repositoryId: string | null }>`
    select l.document_id as "documentId", ${linkFilePathSql(tx)} as "targetPath", ${linkFileRepositorySql(tx)} as "repositoryId"
    from spec_document_links l
    join spec_documents d on d.org_id = l.org_id and d.id = l.document_id
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where l.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and d.retired_at is null and (d.spec_id is null or s.deleted_at is null)
      and d.code_release_id is not distinct from ${releaseId}::uuid
      and l.kind = 'code' and l.target_path is not null`
  const exportPaths = await tx.named('specs.design_docs.coverage.export_paths')<{ path: string; repositoryId: string | null }>`
    select d.export_path as path, coalesce(d.repository_id, ${first}::uuid) as "repositoryId"
    from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'system_design' and d.deleted_at is null and d.export_path is not null`
  return { repositories, links, exportPaths }
}

/** What is not code in one connected repository: its spec and steering folders and the export paths that land in it. */
export function exclusionsOf(project: Pick<ProjectLinks, 'exportPaths'>, repo: Pick<ConnectedRepository, 'id' | 'specsRoot' | 'steeringRoot'>): CoverageExclusions {
  return {
    folders: [repo.specsRoot, repo.steeringRoot].map((f) => f.replace(/\/+$/, '')).filter((f) => f.length > 0),
    files: new Set(project.exportPaths.filter((e) => e.repositoryId === repo.id).map((e) => e.path)),
  }
}

/**
 * The tree of a connected repository's default branch head, as the link checks read it, and which of its files are the
 * repository's own code. With `stale` it may be an earlier head's (link-check.ts): a figure of a moment ago is better than
 * none.
 */
export async function headCode(env: Omit<CoverageEnv, 'enabled' | 'githubConfigured' | 'hostOn'>, orgId: string, repo: ProjectRepository, opts: { stale: boolean; cachedHead?: boolean }): Promise<{ tree: RepositoryTree; code: RepositoryCode }> {
  const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  const host = env.host(orgId, repo)
  const tree = await defaultBranchTree(env, host, ref, repo, { cachedHead: opts.cachedHead ?? true, stale: opts.stale })
  return { tree, code: await repositoryCode(env, orgId, host, repo, tree) }
}

/** The same as `headCode` at what a release names in the repository (see the file comment). */
export async function releaseCode(env: Omit<CoverageEnv, 'enabled' | 'githubConfigured' | 'hostOn'>, orgId: string, repo: ProjectRepository, at: CodeReleaseRef): Promise<{ tree: RepositoryTree; code: RepositoryCode }> {
  const tree = await treeOfCommit(env, orgId, repo, at)
  return { tree, code: await repositoryCode(env, orgId, env.host(orgId, repo), repo, tree) }
}

/** The files of the repository at what a release names. */
export async function treeOfCommit(env: Pick<CoverageEnv, 'host' | 'trees'>, orgId: string, repo: ProjectRepository, at: CodeReleaseRef): Promise<RepositoryTree> {
  const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  const host = env.host(orgId, repo)
  const commit = await host.getReleaseCommit(ref, at)
  if (!commit) throw new ReleaseGoneError()
  const known = env.trees.tree(repo.id, commit.commitSha)
  if (known) return known
  const tree = treeOf(repo.id, commit.commitSha, host.readTreePage ? await firstPages(host, ref, commit.commitSha) : await host.readTreeListing(ref, commit.treeSha))
  env.trees.putTree(tree)
  return tree
}

async function firstPages(host: GitHostClient, ref: RepoRef, commitSha: string): Promise<{ entries: GitTreeEntry[]; truncated: boolean }> {
  const entries: GitTreeEntry[] = []
  let cursor: string | null = null
  for (let page = 0; page < CODE_COVERAGE_LIMITS.releasePages; page++) {
    const got = await host.readTreePage!(ref, commitSha, cursor)
    if (!got) throw new ReleaseGoneError()
    entries.push(...got.entries)
    cursor = got.next
    if (!cursor) return { entries, truncated: got.truncated ?? false }
  }
  return { entries, truncated: true }
}

const unread = (repo: ConnectedRepository, links: number, index: RepositoryCoverage['partlyIndexed'], error: ReleaseCoverageError | null, at?: CodeReleaseRef): RepositoryCoverage => ({
  repositoryId: repo.id,
  fullName: repo.fullName,
  ...hostIn(repo),
  defaultBranch: repo.defaultBranch,
  ...(at ? { release: at } : {}),
  commitSha: null,
  files: null,
  covered: null,
  rootFiles: null,
  leftOut: null,
  newlyLeftOut: null,
  documents: null,
  links,
  folders: [],
  foldersTruncated: false,
  uncovered: [],
  uncoveredTruncated: false,
  truncated: false,
  partlyIndexed: index,
  error,
})

/** The submodules of a repository for an answer; none when they cannot be listed this time. */
async function submodulesIn(
  env: CoverageEnv,
  orgId: string,
  repo: ProjectRepository,
  tree: RepositoryTree,
  repositories: readonly ProjectRepository[],
  readable: (repo: Pick<ProjectRepository, 'provider' | 'removed' | 'gitRepositoryId'>) => boolean,
): Promise<NonNullable<RepositoryCoverage['submodules']>> {
  try {
    return (await submodulesOf(env, orgId, repo, tree, repositories, { readable })).map(({ path, repository, host, state }) => ({ path, repository, host, state }))
  } catch (err) {
    const f = failureOf(err, env.now())
    env.logger.warn('The submodules of a repository could not be listed', { event: 'specs.coverage.submodules_failed', repository_id: repo.id, error: f.error, github_status: f.githubStatus })
    return []
  }
}

/** The release whose code is counted; 404 for one that is not the project's or is deleted. */
async function releaseToCount(tx: OrgTx, projectId: string, releaseId: string): Promise<{ id: string; name: string }> {
  const [release] = await tx.named('specs.design_docs.coverage.release')<{ id: string; name: string }>`
    select id, name from spec_releases where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${releaseId} and deleted_at is null`
  if (!release) throw new ApiError('not_found', 'The project has no such release.')
  return release
}

/**
 * The code coverage of the project's connected repositories (see the file comment). BRN-4: `opts.skip` leaves out
 * repositories (by their Git repository id, `repositories.id`, not the connection's) that the agent may not read for
 * the person who asks (the MCP tool's caller). `opts.releaseId`: that release's documents and code (RPO-10); 404 for one
 * that is not the project's or is deleted.
 */
export async function projectCoverage(env: CoverageEnv, orgId: string, projectId: string, opts: { skip?: ReadonlySet<string>; releaseId?: string } = {}): Promise<CodeCoverage> {
  const { project, indexes, release, refs } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const release = opts.releaseId === undefined ? null : await releaseToCount(tx, projectId, opts.releaseId)
      const project = await readProject(tx, projectId, release?.id ?? null)
      // how much of a repository the code search holds is said of its default branch
      const indexes = release ? new Map() : await areaIndexes(tx, projectId, project.repositories.map((r) => r.gitRepositoryId))
      return { project, indexes, release, refs: release ? await releaseRefs(tx, release.id) : new Map<string, CodeReleaseRef>() }
    },
    { name: 'specs.design_docs.coverage.read' },
  )
  const enabled = env.enabled(orgId)
  const covering = new Set<string>()
  const toCount = project.repositories.filter((repo) => !repo.forkOf && !opts.skip?.has(repo.gitRepositoryId.toLowerCase()))
  const notCounted = Math.max(0, toCount.length - CODE_COVERAGE_LIMITS.repositories)
  const repositories = await Promise.all(
    toCount.slice(0, CODE_COVERAGE_LIMITS.repositories).map(async (repo): Promise<RepositoryCoverage> => {
      const links = project.links.filter((l) => l.repositoryId === repo.id)
      // what the code search holds is the default branch
      const index = release ? null : partlyIndexed(indexes.get(repo.gitRepositoryId))
      const at = refs.get(repo.id)
      const why = unreadable(env, orgId, repo) ?? (release && !at ? 'release_without_code' : null)
      if (why) return unread(repo, links.length, index, why, at)
      let tree: RepositoryTree
      let code: RepositoryCode
      try {
        ;({ tree, code } = at ? await releaseCode(env, orgId, repo, at) : await headCode(env, orgId, repo, { stale: true }))
      } catch (err) {
        const f = releaseCoverageErrorOf(err, env.now())
        env.logger.warn('The code coverage of a repository could not be read', {
          event: 'specs.coverage.repository_failed',
          repository_id: repo.id,
          error: f.error,
          github_status: f.githubStatus,
        })
        return unread(repo, links.length, index, f.error, at)
      }
      const n = coverageOf(tree, links, { ...exclusionsOf(project, repo), tests: true, code: code.of })
      const readable = (r: Pick<ProjectRepository, 'provider' | 'removed' | 'gitRepositoryId'>) => unreadable(env, orgId, r) === null && !opts.skip?.has(r.gitRepositoryId.toLowerCase())
      const submodules = await submodulesIn(env, orgId, repo, tree, project.repositories, readable)
      for (const d of n.documents) covering.add(d)
      return {
        repositoryId: repo.id,
        fullName: repo.fullName,
        ...hostIn(repo),
        defaultBranch: repo.defaultBranch,
        ...(at ? { release: at } : {}),
        commitSha: tree.commitSha,
        files: n.files,
        covered: n.covered,
        rootFiles: n.rootFiles,
        leftOut: { ...n.leftOut, asText: n.leftOut.asText ?? [], manyUnknown: manyUnknownTypes(n.files, n.leftOut) },
        newlyLeftOut: repo.codeRulesNote && !at ? noLongerCounted(tree, code) : null,
        documents: n.documents.size,
        links: links.length,
        folders: n.folders,
        foldersTruncated: n.foldersTruncated,
        uncovered: n.uncovered,
        uncoveredTruncated: n.uncoveredTruncated,
        truncated: tree.truncated,
        partlyIndexed: index,
        ...(submodules.length > 0 ? { submodules } : {}),
        error: null,
      }
    }),
  )
  const counted = repositories.filter((r) => r.error === null)
  return {
    repositories,
    ...(notCounted > 0 ? { notCounted } : {}),
    totals: { files: counted.reduce((s, r) => s + r.files!, 0), covered: counted.reduce((s, r) => s + r.covered!, 0), documents: covering.size },
    ...(release ? { release: { ...release, deleted: false } } : {}),
    paused: !enabled,
  }
}

/**
 * The files of one row of a connected repository's `leftOut` (the panel's Show files): null when the project has no such
 * connection, or its repository cannot be read (`unreadable`). The host's own failures are thrown (the route answers them).
 */
export async function projectLeftOut(
  env: CoverageEnv,
  orgId: string,
  projectId: string,
  row: CoverageLeftOutRow & { repositoryId: string },
  releaseId?: string,
): Promise<CoverageLeftOutFiles | null> {
  const { project, refs } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const release = releaseId === undefined ? null : await releaseToCount(tx, projectId, releaseId)
      return { project: await readProject(tx, projectId, release?.id ?? null), refs: release ? await releaseRefs(tx, release.id) : null }
    },
    { name: 'specs.design_docs.coverage.left_out' },
  )
  const repo = project.repositories.find((r) => r.id === row.repositoryId.toLowerCase())
  if (!repo || unreadable(env, orgId, repo)) return null
  const at = refs?.get(repo.id)
  if (refs && !at) return null
  const { tree, code } = at ? await releaseCode(env, orgId, repo, at) : await headCode(env, orgId, repo, { stale: true })
  return { ...leftOutFiles(tree, row, { ...exclusionsOf(project, repo), tests: true, code: code.of }), commitSha: tree.commitSha }
}

/** RPL-4: a folder or file with the repository that has it and its last change (null: not found, or not known). */
export interface LastChange {
  path: string
  repository: string | null
  changedAt: string | null
}

/** Reads of the hosts at once for the last changes. */
const LAST_CHANGES_AT_ONCE = 5

/** Repositories whose list of files is read at once, where all of a project's are looked through. */
export const TREES_AT_ONCE = 20

/**
 * RPL-4: when each of `paths` was last changed at its repository's default branch head. A path is from a repository's
 * root (the first connected repository that has it), or `owner/name//path`. One that no repository has, one of a
 * repository that is not read (see `projectCoverage`) and one its host does not answer for say null: the date is a help
 * for a person who decides, and its absence stops nothing.
 */
export async function projectLastChanges(env: CoverageEnv, orgId: string, projectId: string, paths: readonly string[], opts: { skip?: ReadonlySet<string> } = {}): Promise<LastChange[]> {
  if (!env.enabled(orgId)) return paths.map((path) => ({ path, repository: null, changedAt: null }))
  const project = await env.db.withOrg(orgId, (tx) => readProject(tx, projectId), { name: 'specs.design_docs.coverage.last_changes' })
  const readable = project.repositories.filter((r) => unreadable(env, orgId, r) === null && !opts.skip?.has(r.gitRepositoryId.toLowerCase()))
  const failed = (repo: ConnectedRepository, err: unknown) => {
    const f = failureOf(err, env.now())
    env.logger.warn('The last changes of a repository could not be read', { event: 'specs.coverage.last_changes_failed', repository_id: repo.id, error: f.error, github_status: f.githubStatus })
  }
  const refOf = (repo: ConnectedRepository): RepoRef => ({ orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name })
  const namedIn = (given: string) => readable.find((r) => given.toLowerCase().startsWith(`${r.fullName.toLowerCase()}//`))
  // a path that names its repository is looked for there only
  const wanted = paths.every(namedIn) ? new Set(paths.map((p) => namedIn(p)!.id)) : null
  const trees = new Map<string, RepositoryTree | null>()
  const slot = atMost(TREES_AT_ONCE)
  await Promise.all(
    readable.filter((r) => wanted?.has(r.id) ?? true).map((repo) => slot(async () => {
      trees.set(repo.id, await defaultBranchTree(env, env.host(orgId, repo), refOf(repo), repo, { cachedHead: true }).catch((err: unknown) => (failed(repo, err), null)))
    })),
  )
  const changeOf = async (given: string): Promise<LastChange> => {
    const named = namedIn(given)
    const path = (named ? given.slice(named.fullName.length + 2) : given).replace(/^(?:\.?\/)+/, '').replace(/\/+$/, '')
    const has = (r: ConnectedRepository) => {
      const tree = trees.get(r.id)
      return !!tree && (tree.files.has(path) || tree.folders.has(path))
    }
    const repo = (named ? [named] : readable).find(has)
    if (!repo) return { path: given, repository: null, changedAt: null }
    const host = env.host(orgId, repo)
    try {
      const at = (await host.lastChangeOf?.(refOf(repo), trees.get(repo.id)!.commitSha, path))?.at
      return { path: given, repository: repo.fullName, changedAt: at ? at.toISOString() : null }
    } catch (err) {
      failed(repo, err)
      return { path: given, repository: repo.fullName, changedAt: null }
    }
  }
  const out: LastChange[] = []
  for (let i = 0; i < paths.length; i += LAST_CHANGES_AT_ONCE) out.push(...(await Promise.all(paths.slice(i, i + LAST_CHANGES_AT_ONCE).map(changeOf))))
  return out
}
