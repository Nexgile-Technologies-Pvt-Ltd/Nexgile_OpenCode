/**
 * BRN-2 steps 1 and 4: the code coverage of a project, from the code links of its documents.
 *
 * For each connected repository, the files counted are those the code index takes (`isIndexedPath` of
 * `@nexgile/shared/codebase-index/file-rules`: text files outside dependency, VCS and generated folders, at most
 * 512 KB) at its default branch head, read as the link checks read it (link-check.ts' `defaultBranchTree`, the
 * instance's tree cache; the head the cache saw in the last 30 seconds). The index's own list lives in each
 * workspace's runner, so the same rules are applied to the tree; Git's tree holds no ignored file. The project's own
 * documents are not code: files under the connection's specs and steering folders and the export path of each system
 * design document are not counted.
 *
 * A file is covered when a code link of a live document (not deleted, not in a deleted spec) that points into that
 * repository (RPO-1, link-repository.ts: the one the link names, else a system design document's own repository or the
 * project's first) names the file itself or a folder above it. Line anchors cover the whole file; a link to a path that is not on the
 * branch covers nothing. Nothing is read but the tree: never a file's text.
 *
 * Folders are summarised to two levels with their counts, and the uncovered ones are named: each top-level folder with
 * no covered file, and each second-level folder with none inside a top-level folder that has some. While
 * `specs.repo_sync` is off nothing is read from GitHub and each repository answers `paused`; a repository GitHub cannot
 * read answers why (`failureOf`, as a link check) and the others are still counted.
 *
 * The route `specs.designDocs.coverage` (the Design page's Code coverage panel) and MCP's `get_code_coverage` answer
 * the same `projectCoverage`. Logs: `specs.coverage.repository_failed` (the connection, the error and GitHub's status);
 * never paths.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { CODE_COVERAGE_LIMITS, type CodeCoverage, type CodeCoverageError, type CoverageCounts, type CoverageFolder, type RepositoryCoverage } from '@nexgile/platform-client'
import { INDEXED_FILE_MAX_BYTES, isIndexedPath } from '@nexgile/shared/codebase-index/file-rules'
import type { Logger } from '../../observability/logger.ts'
import type { GitHostClient, RepoRef } from '../repo-sync/git-host.ts'
import type { ConnectedRepository } from '../repo-sync/store.ts'
import { defaultBranchTree, failureOf, type LinkCheckMetrics } from './link-check.ts'
import { linkRepositorySql } from './link-repository.ts'
import type { RepositoryTree, TreeCache, TreeFile } from './tree-cache.ts'

// ── the counts (pure) ───────────────────────────────────────────────────────

/** A code link of a document: the repository path it names. */
export interface CoverageLink {
  documentId: string
  targetPath: string
}

/** What is not code in a repository: the project's document folders and files. */
export interface CoverageExclusions {
  folders: readonly string[]
  files: ReadonlySet<string>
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
}

const NO_EXCLUSIONS: CoverageExclusions = { folders: [], files: new Set() }

/** Whether a file of the tree is counted: a blob the index takes, not one of the project's documents. */
export function isCodeFile(path: string, file: Pick<TreeFile, 'size' | 'type'>, excluded: CoverageExclusions = NO_EXCLUSIONS): boolean {
  if (file.type !== 'blob') return false
  if (file.size !== null && file.size > INDEXED_FILE_MAX_BYTES) return false
  if (!isIndexedPath(path)) return false
  if (excluded.files.has(path)) return false
  return !excluded.folders.some((f) => path.startsWith(`${f}/`))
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
    if (!tree.files.has(l.targetPath) && !tree.folders.has(l.targetPath)) continue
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
  for (const [path, file] of tree.files) {
    if (!isCodeFile(path, file, excluded)) continue
    files++
    let isCovered = false
    if (linked.has(path)) {
      isCovered = true
      covering.add(path)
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
  }
}

// ── the project ─────────────────────────────────────────────────────────────

export interface CoverageEnv {
  db: Db
  /** The Git host of a connected repository (GitHub with `spec_link_check` tokens; memory in unit tests). */
  host: (orgId: string, repo: ConnectedRepository) => GitHostClient
  trees: TreeCache
  now: () => number
  logger: Logger
  /** False while `specs.repo_sync` is off for the organisation: nothing is read from GitHub. */
  enabled: (orgId: string) => boolean
  /** False when the GitHub App is not configured. */
  githubConfigured: boolean
  metrics?: Pick<LinkCheckMetrics, 'treeCache'>
}

export interface ProjectLinks {
  repositories: ConnectedRepository[]
  links: Array<CoverageLink & { repositoryId: string | null }>
  exportPaths: Array<{ path: string; repositoryId: string | null }>
}

/** The project's connected repositories, the first connected first (the one a document's links point into by default). */
export async function projectRepositories(tx: OrgTx, projectId: string): Promise<ConnectedRepository[]> {
  const rows = await tx.named('specs.design_docs.coverage.repositories')<Omit<ConnectedRepository, 'owner' | 'name'>>`
    select c.id, c.project_id as "projectId", c.git_repository_id as "gitRepositoryId", r.installation_id as "installationId", r.provider,
           r.full_name as "fullName", r.default_branch as "defaultBranch", c.specs_root as "specsRoot", c.steering_root as "steeringRoot",
           (r.removed_at is not null) as removed
    from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId}
    order by c.created_at, c.id
    limit ${CODE_COVERAGE_LIMITS.repositories}`
  return rows.map((r) => {
    const [owner, name] = r.fullName.split('/')
    return { ...r, owner: owner ?? '', name: name ?? '' }
  })
}

/**
 * The project's connected repositories, the code links of its live documents with the connection each points into,
 * and its system design documents' export paths (also SYNC-6's drift checks: `drift/uncovered.ts`).
 */
export async function readProject(tx: OrgTx, projectId: string): Promise<ProjectLinks> {
  // one query at a time on the transaction (Bun's SQL could hang on queries sent together)
  const repositories = await projectRepositories(tx, projectId)
  if (repositories.length === 0) return { repositories, links: [], exportPaths: [] }
  const first = repositories[0]!.id
  const links = await tx.named('specs.design_docs.coverage.links')<CoverageLink & { repositoryId: string | null }>`
    select l.document_id as "documentId", l.target_path as "targetPath", ${linkRepositorySql(tx)} as "repositoryId"
    from spec_document_links l
    join spec_documents d on d.org_id = l.org_id and d.id = l.document_id
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where l.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)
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

const unread = (repo: ConnectedRepository, links: number, error: CodeCoverageError | null): RepositoryCoverage => ({
  repositoryId: repo.id,
  fullName: repo.fullName,
  defaultBranch: repo.defaultBranch,
  commitSha: null,
  files: null,
  covered: null,
  rootFiles: null,
  documents: null,
  links,
  folders: [],
  foldersTruncated: false,
  uncovered: [],
  uncoveredTruncated: false,
  truncated: false,
  error,
})

/**
 * The code coverage of the project's connected repositories (see the file comment). BRN-4: `opts.skip` leaves out
 * repositories (by their Git repository id, `repositories.id`, not the connection's) that the agent may not read for
 * the person who asks (the MCP tool's caller).
 */
export async function projectCoverage(env: CoverageEnv, orgId: string, projectId: string, opts: { skip?: ReadonlySet<string> } = {}): Promise<CodeCoverage> {
  const project = await env.db.withOrg(orgId, (tx) => readProject(tx, projectId), { name: 'specs.design_docs.coverage.read' })
  const enabled = env.enabled(orgId)
  const covering = new Set<string>()
  const repositories = await Promise.all(
    project.repositories.filter((repo) => !opts.skip?.has(repo.gitRepositoryId.toLowerCase())).map(async (repo): Promise<RepositoryCoverage> => {
      const links = project.links.filter((l) => l.repositoryId === repo.id)
      if (!enabled) return unread(repo, links.length, 'paused')
      if (repo.provider !== 'github') return unread(repo, links.length, 'not_supported')
      if (repo.removed) return unread(repo, links.length, 'repository_removed')
      if (!env.githubConfigured) return unread(repo, links.length, 'github_unavailable')
      const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
      let tree: RepositoryTree
      try {
        tree = await defaultBranchTree(env, env.host(orgId, repo), ref, repo, { cachedHead: true })
      } catch (err) {
        const f = failureOf(err, env.now())
        env.logger.warn('The code coverage of a repository could not be read', {
          event: 'specs.coverage.repository_failed',
          repository_id: repo.id,
          error: f.error,
          github_status: f.githubStatus,
        })
        return unread(repo, links.length, f.error === 'no_repository' ? 'repository_removed' : f.error)
      }
      const excluded = exclusionsOf(project, repo)
      const n = coverageOf(tree, links, excluded)
      for (const d of n.documents) covering.add(d)
      return {
        repositoryId: repo.id,
        fullName: repo.fullName,
        defaultBranch: repo.defaultBranch,
        commitSha: tree.commitSha,
        files: n.files,
        covered: n.covered,
        rootFiles: n.rootFiles,
        documents: n.documents.size,
        links: links.length,
        folders: n.folders,
        foldersTruncated: n.foldersTruncated,
        uncovered: n.uncovered,
        uncoveredTruncated: n.uncoveredTruncated,
        truncated: tree.truncated,
        error: null,
      }
    }),
  )
  const counted = repositories.filter((r) => r.error === null)
  return {
    repositories,
    totals: { files: counted.reduce((s, r) => s + r.files!, 0), covered: counted.reduce((s, r) => s + r.covered!, 0), documents: covering.size },
    paused: !enabled,
  }
}
