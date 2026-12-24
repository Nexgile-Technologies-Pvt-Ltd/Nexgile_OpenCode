/**
 * RPO-8: one look at the default branch of a connected repository, after a push: which files came since the last look,
 * and which of them no document of the project covers.
 *
 * - **From where.** From the commit of the last look (`spec_project_repositories.new_code_commit`), so pushes whose
 *   message never came, came twice or in another order, and several pushes at once, are all told right. The first look
 *   starts at the commit the push says the branch was at; a branch that was just made has none, and then only the commit
 *   is kept: what a branch had from its first day is not new code.
 * - **What came.** The host's comparison says it for most pushes. A large one is cut and one after a forced push starts
 *   too early: then the two lists of files are compared (`changes.ts`). When the older list cannot be had any more
 *   (the host dropped the commit, or it is a very long list of a GitLab repository that nothing kept), nothing is listed
 *   and the next look starts here (`baseline`).
 * - **What counts.** Files of the repository's own code (CIX-5's rules, as the code coverage has them) that a document
 *   would speak of: no tests, settings or texts (`isWorthDocumenting`), none of the project's own documents, and none a
 *   document links, by itself or by a folder above it.
 * - **A project without any code link** documents no code yet: everything would be new. Nothing is read from the host and
 *   nothing is listed; the first push after the first link starts the list.
 *
 * The rows are written under a lock of the connection. When another look was faster, this one starts again from where
 * that one ended. The host's failures are thrown (`jobs.ts` decides about another try).
 *
 * Logs: `specs.new_code.looked` with ids, a short commit and counts; never a path.
 */
import type { OrgTx } from '@nexgile/db'
import { canBeMember } from '@nexgile/shared/codebase-index/file-rules'
import { isWorthDocumenting } from '@nexgile/shared/codebase-index/worth-documenting'
import { isCovered } from '../../drift/uncovered.ts'
import type { CommitComparison } from '../../modules/git/github/client.ts'
import { repositoryCode, type ProjectRepository } from '../design-docs/code-rules.ts'
import { exclusionsOf, isCodeFile, readProject, unreadable, type CoverageEnv, type ProjectLinks } from '../design-docs/coverage.ts'
import { defaultBranchTree } from '../design-docs/link-check.ts'
import { treeOf, type RepositoryTree } from '../design-docs/tree-cache.ts'
import { applyChanges, listOfCommit, loadTree } from '../design-docs/tree-store.ts'
import type { GitHostClient, GitTreeEntry, TreePage, RepoRef } from '../repo-sync/git-host.ts'
import { hostFailureOf } from '../repo-sync/host-errors.ts'
import { changesOfComparison, changesOfTrees, renamesOf, type BranchChanges } from './changes.ts'
import { foldersAfter } from './folders.ts'
import { foldersOfConnection, lookedAt, saveFolders, setLookedAt, targetsIn } from './store.ts'

export interface LookInput {
  orgId: string
  projectId: string
  /** The project's connection. */
  repositoryId: string
  /** The commit the push left the default branch at. */
  commit: string
  /** The one it was at before; null for a branch that was just made, or when the host does not say. */
  before: string | null
}

/**
 * `gone`: the connection is no more. `paused`: its host is not read now, or it is a fork of another repository of the project. `no_links`: no document links code yet.
 * `baseline`: nothing to compare with. `looked`: the rows are up to date.
 */
export type LookOutcome = { result: 'gone' | 'paused' | 'no_links' | 'baseline' } | { result: 'looked'; added: number; moved: number; folders: number }

/** Looks that start again because another one was faster. */
const ROUNDS = 5
/** Pages (100 entries each) of an earlier list read here when nothing kept it and the host's comparison is cut. */
const EARLIER_PAGES = 50

/** The whole list of a commit from a host that gives it in pages; null when it is longer than `EARLIER_PAGES` or gone. */
async function pagedFiles(host: GitHostClient, ref: RepoRef, commit: string): Promise<GitTreeEntry[] | null> {
  const entries: GitTreeEntry[] = []
  let cursor: string | null = null
  for (let page = 0; page < EARLIER_PAGES; page++) {
    const read: TreePage | null = (await host.readTreePage?.(ref, commit, cursor)) ?? null
    if (!read) return null
    entries.push(...read.entries)
    cursor = read.next
    if (cursor === null) return entries
  }
  return null
}

/** The files of a commit the branch was at before; null when the host does not have them any more. */
export async function earlierFiles(host: GitHostClient, ref: RepoRef, env: CoverageEnv, repo: ProjectRepository, commit: string, now: RepositoryTree): Promise<RepositoryTree | null> {
  const known = env.trees.tree(repo.id, commit)
  if (known) return known
  if (!host.readTreePage) {
    const found = await host.getCommit(ref, commit)
    return found ? treeOf(repo.id, commit, await listOfCommit(env.db, host, ref, repo.gitRepositoryId, found)) : null
  }
  const kept = await loadTree(env.db, { orgId: ref.orgId, gitRepositoryId: repo.gitRepositoryId, commitSha: commit })
  if (kept) return treeOf(repo.id, commit, kept)
  // a host that lists files in pages: the list of now with the changes back to then costs one call
  const back = await host.changedFiles?.(ref, now.commitSha, commit)
  if (!back || back.truncated) {
    const read = await pagedFiles(host, ref, commit)
    return read && treeOf(repo.id, commit, { entries: read, truncated: false })
  }
  const entries = [...now.files].map(([path, f]) => ({ path, mode: f.type === 'commit' ? '160000' : f.link ? '120000' : '100644', type: f.type, sha: f.sha }))
  return treeOf(repo.id, commit, { entries: applyChanges(entries, back.files), truncated: now.truncated })
}

/** The host's comparison; null when a commit is not there, or when the comparison is too much for the host. */
export async function compare(host: GitHostClient, ref: RepoRef, from: string, to: string): Promise<CommitComparison | null> {
  try {
    return (await host.compareCommits?.(ref, from, to)) ?? null
  } catch (err) {
    if (hostFailureOf(err)?.kind === 'unavailable') return null
    throw err
  }
}

/** What came to the branch between `from` and the commit of `tree`; null when nothing can tell. */
export async function changesSince(env: CoverageEnv, host: GitHostClient, ref: RepoRef, repo: ProjectRepository, from: string, tree: RepositoryTree): Promise<BranchChanges | null> {
  if (from === tree.commitSha) return { added: [], moved: new Map() }
  const comparison = await compare(host, ref, from, tree.commitSha)
  const said = comparison && changesOfComparison(comparison)
  if (said) return said
  const before = await earlierFiles(host, ref, env, repo, from, tree)
  // a list the host cut does not have every file: one that is not on it may have been there
  return before && !before.truncated ? changesOfTrees(before.files, tree.files, renamesOf(comparison)) : null
}

async function newCodeOf(env: CoverageEnv, orgId: string, host: GitHostClient, project: ProjectLinks, repo: ProjectRepository, tree: RepositoryTree): Promise<(path: string) => boolean> {
  const { of } = await repositoryCode(env, orgId, host, repo, tree)
  const excluded = { ...exclusionsOf(project, repo), code: of }
  const targets = targetsIn(project, repo.id)
  return (path) => {
    if (!isWorthDocumenting(path) || isCovered(path, targets)) return false
    const file = tree.files.get(path)
    // a list the host cut: what is not on it may be there, and only its name is known
    return file ? isCodeFile(path, file, excluded) : tree.truncated && !canBeMember(path)
  }
}

/** Writes what a look found, under the lock of the connection; false when another look came first. */
async function saveLook(env: CoverageEnv, input: LookInput, from: string | null, commit: string | null, write: (tx: OrgTx) => Promise<void>): Promise<boolean> {
  return env.db.withOrg(
    input.orgId,
    async (tx) => {
      if ((await lookedAt(tx, input.repositoryId, true)) !== from) return false
      await write(tx)
      if (commit !== from) await setLookedAt(tx, input.repositoryId, commit)
      return true
    },
    { name: 'specs.new_code.save' },
  )
}

/** One look; null when another one was faster. */
async function lookOnce(env: CoverageEnv, input: LookInput): Promise<LookOutcome | null> {
  const { orgId, projectId, repositoryId } = input
  const at = { projectId, repositoryId }
  const { project, from, listed } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const from = await lookedAt(tx, repositoryId)
      return { project: await readProject(tx, projectId), from, listed: (await foldersOfConnection(tx, repositoryId)).length > 0 }
    },
    { name: 'specs.new_code.read' },
  )
  const repo = project.repositories.find((r) => r.id === repositoryId)
  if (!repo || from === undefined) return { result: 'gone' }
  if (project.links.length === 0) {
    const saved = await saveLook(env, input, from, null, async (tx) => {
      const rows = await foldersOfConnection(tx, repositoryId)
      await saveFolders(tx, at, rows, rows.filter((r) => r.leftOut))
    })
    return saved ? { result: 'no_links' } : null
  }
  // RPO-15: what a fork does differently is in its own table
  if (repo.forkOf || unreadable(env, orgId, repo)) return { result: 'paused' }

  const host = env.host(orgId, repo)
  const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  const tree = await defaultBranchTree(env, host, ref, repo)
  const base = from ?? input.before
  const changes = base === null ? null : await changesSince(env, host, ref, repo, base, tree)
  const found = changes ?? { added: [], moved: new Map<string, string>() }
  const counts = { folders: 0, dropped: 0 }
  // the rules of the repository are read only when there is something to judge
  const isUncovered = listed || found.added.length + found.moved.size > 0 ? await newCodeOf(env, orgId, host, project, repo, tree) : null
  const saved = await saveLook(env, input, from, tree.commitSha, async (tx) => {
    if (!isUncovered) return
    const before = await foldersOfConnection(tx, repositoryId)
    const after = foldersAfter(before, { changes: found, files: tree.files, truncated: tree.truncated, isUncovered, commit: tree.commitSha, at: new Date(env.now()) })
    await saveFolders(tx, at, before, after.rows)
    counts.folders = after.rows.filter((r) => !r.leftOut).length
    counts.dropped = after.dropped
  })
  if (!saved) return null
  env.logger.info('New code of a repository was compared with the documents of its project', {
    event: 'specs.new_code.looked',
    org_id: orgId,
    project_id: projectId,
    repository_id: repositoryId,
    commit: tree.commitSha.slice(0, 12),
    result: changes ? 'looked' : 'baseline',
    added: found.added.length,
    moved: found.moved.size,
    ...counts,
  })
  return changes ? { result: 'looked', added: found.added.length, moved: found.moved.size, folders: counts.folders } : { result: 'baseline' }
}

export async function lookForNewCode(env: CoverageEnv, input: LookInput): Promise<LookOutcome> {
  for (let round = 0; round < ROUNDS; round++) {
    const outcome = await lookOnce(env, input)
    if (outcome) return outcome
  }
  throw new Error('Other looks at the repository were faster each time')
}
