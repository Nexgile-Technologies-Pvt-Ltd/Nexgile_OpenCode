/**
 * SYNC-6 (a): the changed files of a pull request (or GitLab merge request) that no document of the project covers, by
 * BRN-2's coverage rules (`specs/design-docs/coverage.ts`): a file is covered when a code link of a live document of
 * the project that points into this repository names the file itself or a folder above it. Files the code index does
 * not take (copied libraries, generated and binary files: `specs/design-docs/code-rules.ts`, with the repository's
 * files and rule files as they are on the default branch and the files the change adds) and the project's own documents
 * (the connection's spec and steering folders, each system design document's export path) are not code, and a removed
 * file is not listed. Where the default branch's list cannot be read (GitLab, GitHub not answering), the names of the
 * changed files, the project's folder choices and what a workspace's code index reported decide.
 *
 * Information only: the list never changes a check's conclusion. It is read once, when the agent's verdict arrives
 * (`drift-check-kind.ts`), from the host's list of the changed files (GitHub `GET /repos/{owner}/{repo}/pulls/{n}/files`
 * with the `drift_check` token; GitLab `GET /projects/:id/merge_requests/:iid/diffs` with the connection's token), at
 * most `DRIFT_MAX_FILES` of them, and kept in the job's report (`verdict.uncovered`: at most
 * `DRIFT_UNCOVERED_LISTED_MAX` paths, masked, with the total). When the list cannot be read the check goes on without
 * it (`drift.uncovered_unread`, logged with the error's class only).
 */
import type { OrgTx } from '@nexgile/db'
import { DRIFT_UNCOVERED_LISTED_MAX } from '@nexgile/platform-client'
import { isIndexedPath } from '@nexgile/shared/codebase-index/file-rules'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { codeOfChange, codeOfPaths, type ProjectRepository } from '../specs/design-docs/code-rules.ts'
import { exclusionsOf, readProject, unreadable, type CoverageExclusions } from '../specs/design-docs/coverage.ts'
import { defaultBranchTree } from '../specs/design-docs/link-check.ts'
import { connectedDriftHost } from './connected-host.ts'
import type { DriftEnv } from './env.ts'

/** One changed file as the host lists it. */
export interface ChangedFile {
  path: string
  /** The change removes the file. */
  removed: boolean
  /** Where a file that moved was before. */
  from?: string
  /** Its difference; null or absent for a binary file, or one the host finds too large. */
  patch?: string | null
}

export interface UncoveredFiles {
  /** At most `DRIFT_UNCOVERED_LISTED_MAX`, by name. */
  paths: string[]
  total: number
  /** The pull request changes more files than were read. */
  truncated: boolean
}

/** What the project's documents cover in one repository: the paths their code links name, and what is not code. */
export interface RepositoryCoverageLinks {
  targets: ReadonlySet<string>
  excluded: CoverageExclusions
  /** The project's connection to the repository, with its folder choices. */
  repository?: ProjectRepository
}

const tidy = (p: string): string => p.replace(/^\.?\/+/, '').replace(/\/+$/, '')

/** Whether `path` is named by a link target or sits in a folder one names (`''`: a link to the whole repository, as a submodule). */
export function isCovered(path: string, targets: ReadonlySet<string>): boolean {
  if (targets.has(path) || targets.has('')) return true
  for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) if (targets.has(path.slice(0, i))) return true
  return false
}

/** The changed files no link covers (pure): code files only, not removed, each once, by name. */
export function uncoveredFilesOf(changed: readonly ChangedFile[], links: RepositoryCoverageLinks, truncated: boolean, max = DRIFT_UNCOVERED_LISTED_MAX): UncoveredFiles {
  const out = new Set<string>()
  const code = links.excluded.code
  const isCode = (path: string) => (code ? code(path, null).verdict === 'indexed' : isIndexedPath(path))
  for (const f of changed) {
    const path = tidy(f.path)
    if (f.removed || !path || out.has(path) || !isCode(path)) continue
    if (links.excluded.files.has(path) || links.excluded.folders.some((d) => path.startsWith(`${d}/`))) continue
    if (isCovered(path, links.targets)) continue
    out.add(path)
  }
  const all = [...out].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return { paths: all.slice(0, max).map((p) => redactSecretsInText(p).slice(0, 1000)), total: all.length, truncated }
}

/** The code links of the project's live documents that point into `gitRepositoryId`, or null when it is not connected or a fork, whose code the documents do not describe (RPO-15). */
export async function coverageLinksOf(tx: OrgTx, projectId: string, gitRepositoryId: string): Promise<RepositoryCoverageLinks | null> {
  const project = await readProject(tx, projectId)
  const connection = project.repositories.find((r) => r.gitRepositoryId === gitRepositoryId)
  if (!connection || connection.forkOf) return null
  return {
    targets: new Set(project.links.filter((l) => l.repositoryId === connection.id).flatMap((l) => (l.targetPath === '' ? [''] : tidy(l.targetPath) || []))),
    excluded: exclusionsOf(project, connection),
    repository: connection,
  }
}

/** Which of the changed files are the repository's own code (see the file comment). */
async function changedCode(env: DriftEnv, orgId: string, repo: ProjectRepository, changed: readonly ChangedFile[]): Promise<CoverageExclusions['code']> {
  if (!env.code) return undefined
  const paths = changed.filter((f) => !f.removed).map((f) => tidy(f.path)).filter((p) => p.length > 0)
  // `specs.repo_sync` off, or a host that is not read: nothing is read of the branch, as for the coverage
  if (!unreadable(env.code, orgId, repo)) {
    try {
      const host = env.code.host(orgId, repo)
      const tree = await defaultBranchTree(env.code, host, { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }, repo, { cachedHead: true, stale: true })
      return (await codeOfChange(env.code, orgId, host, repo, tree, paths)).of
    } catch (err) {
      env.logger.info('The default branch of a drift check could not be read', { event: 'drift.branch_unread', org_id: orgId, repository_id: repo.gitRepositoryId, error: err instanceof Error ? err.name : 'unknown' })
    }
  }
  return (await codeOfPaths(env.code, orgId, repo, paths)).of
}

/** Pages of 100 read from GitHub (`DRIFT_MAX_FILES` files at most). */
const GITHUB_FILE_PAGES = 3

/** The files a GitHub pull request changes (`GET /repos/{owner}/{repo}/pulls/{n}/files`), at most 300. */
export async function githubChangedFiles(env: DriftEnv, orgId: string, repo: { installationId: string; repositoryId: string; fullName: string }, prNumber: number): Promise<{ files: ChangedFile[]; truncated: boolean }> {
  const tokens = env.github.tokens
  if (!tokens) throw new Error('github_app_missing')
  const token = (await tokens.installationToken({ orgId, installationId: repo.installationId, repositoryIds: [repo.repositoryId], permissionSet: 'drift_check', purpose: 'platform' })).token
  const [owner, name] = repo.fullName.split('/') as [string, string]
  const files: ChangedFile[] = []
  for (let page = 1; page <= GITHUB_FILE_PAGES; page++) {
    const res = await env.github.client.request<unknown>({
      endpoint: 'drift.pull_request_files',
      path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/pulls/${prNumber}/files`,
      query: { per_page: 100, page },
      auth: { kind: 'token', token },
    })
    env.metrics?.githubRequests.inc({ op: 'read_files', status: String(res.status) })
    const list = Array.isArray(res.data) ? (res.data as Array<{ filename?: unknown; previous_filename?: unknown; status?: unknown; patch?: unknown }>) : []
    for (const f of list) if (typeof f.filename === 'string') files.push({ path: f.filename, removed: f.status === 'removed', ...(f.status === 'renamed' && typeof f.previous_filename === 'string' ? { from: f.previous_filename } : {}), patch: typeof f.patch === 'string' ? f.patch : null })
    if (list.length < 100) return { files, truncated: false }
  }
  return { files, truncated: true }
}

/** The files the pull request (or merge request) of a check changes. Throws when the repository is gone or the host does not answer. `diffs`: with what changed in each, which some hosts are asked for by the file. */
export async function readChangedFiles(env: DriftEnv, orgId: string, check: { repositoryId: string; prNumber: number }, opts: { diffs?: boolean } = {}): Promise<{ files: ChangedFile[]; truncated: boolean }> {
  const repo = await env.db.withOrg(orgId, (tx) => checkedRepository(tx, check.repositoryId), { name: 'drift.changed_repository' })
  if (!repo) throw new Error('repository_gone')
  return changedFilesOf(env, orgId, repo, check, opts)
}

interface CheckedRepository {
  installationId: string
  fullName: string
  provider: string
}

async function checkedRepository(tx: OrgTx, repositoryId: string): Promise<CheckedRepository | null> {
  const [repo] = await tx.named('drift.uncovered_repository')<{ installationId: string | null; fullName: string; provider: string; removed: boolean }>`
    select installation_id as "installationId", full_name as "fullName", provider, removed_at is not null as removed
    from repositories where org_id = ${tx.orgId} and id = ${repositoryId}`
  return repo && !repo.removed && repo.installationId ? { installationId: repo.installationId, fullName: repo.fullName, provider: repo.provider } : null
}

async function changedFilesOf(env: DriftEnv, orgId: string, repo: CheckedRepository, check: { repositoryId: string; prNumber: number }, opts: { diffs?: boolean } = {}): Promise<{ files: ChangedFile[]; truncated: boolean }> {
  if (repo.provider === 'github') return githubChangedFiles(env, orgId, { installationId: repo.installationId, repositoryId: check.repositoryId, fullName: repo.fullName }, check.prNumber)
  const host = connectedDriftHost(env, repo.provider, orgId, { installationId: repo.installationId, gitRepositoryId: check.repositoryId })
  if (!host) throw new Error('provider_not_supported')
  return host.listChangedFiles(check.prNumber, opts)
}

/**
 * The uncovered files of a check (see the file comment), or null when they could not be read: the repository or its
 * connection is gone, or the host did not answer.
 */
export async function readUncoveredFiles(env: DriftEnv, orgId: string, check: { projectId: string; repositoryId: string; prNumber: number }): Promise<UncoveredFiles | null> {
  try {
    const found = await env.db.withOrg(
      orgId,
      async (tx) => {
        const repo = await checkedRepository(tx, check.repositoryId)
        const links = repo ? await coverageLinksOf(tx, check.projectId, check.repositoryId) : null
        return repo && links ? { repo, links } : null
      },
      { name: 'drift.uncovered_read' },
    )
    if (!found) return null
    const { repo, links } = found
    if (repo.provider !== 'github' && !connectedDriftHost(env, repo.provider, orgId, { installationId: repo.installationId, gitRepositoryId: check.repositoryId })) return null
    const changed = await changedFilesOf(env, orgId, repo, check)
    const code = links.repository ? await changedCode(env, orgId, links.repository, changed.files) : undefined
    return uncoveredFilesOf(changed.files, { ...links, excluded: { ...links.excluded, ...(code ? { code } : {}) } }, changed.truncated)
  } catch (err) {
    env.logger.warn('The changed files of a drift check could not be read', { event: 'drift.uncovered_unread', org_id: orgId, repository_id: check.repositoryId, pr_number: check.prNumber, error: err instanceof Error ? err.name : 'unknown' })
    return null
  }
}
