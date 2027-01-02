/**
 * RPO-14: what the Releases page and a work item say about the fixes of release branches: the rows of `release_fixes`
 * with the names people know them by.
 */
import type { OrgTx } from '@nexgile/db'
import { RELEASE_FIX_LIMITS, type GitProvider, type ReleaseBranch, type ReleaseFix, type ReleaseFixes } from '@nexgile/platform-client'
import { automationsForEvent } from '../../automations/triggers/store.ts'
import { commitPage, filePage } from '../repo-sync/host-pages.ts'
import { branchesOfProject, fixesOfProject, type AnsweredPlace, type StoredFix } from './store.ts'
import { anyWatches, branchesOfReleases, type BranchOfReleases } from './watched.ts'

interface Repository {
  id: string
  gitRepositoryId: string
  provider: GitProvider
  fullName: string
  htmlUrl: string | null
  defaultBranch: string | null
}

/** The project's connected repositories, by connection. */
export async function repositoriesOf(tx: OrgTx, projectId: string): Promise<Map<string, Repository>> {
  const rows = await tx.named('specs.release_fixes.repositories')<Repository>`
    select c.id, r.id as "gitRepositoryId", r.provider, r.full_name as "fullName", r.html_url as "htmlUrl", r.default_branch as "defaultBranch"
    from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId}`
  return new Map(rows.map((r) => [r.id, r]))
}

const ids = (tx: OrgTx, list: readonly string[]) => tx.fragment`array(select value::uuid from jsonb_array_elements_text(${JSON.stringify([...new Set(list)])}::text::jsonb))`

async function namesOf(tx: OrgTx, userIds: readonly string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map()
  const rows = await tx.named('specs.release_fixes.people')<{ id: string; name: string | null }>`select id, display_name as name from users where id = any(${ids(tx, userIds)})`
  return new Map(rows.flatMap((r) => (r.name ? [[r.id, r.name.slice(0, 200)] as const] : [])))
}

async function itemsOf(tx: OrgTx, itemIds: readonly string[]): Promise<Map<string, NonNullable<ReleaseFix['item']>>> {
  if (itemIds.length === 0) return new Map()
  const rows = await tx.named('specs.release_fixes.items')<{ id: string; key: string; title: string; status: string }>`
    select w.id, p.key || '-' || w.number as key, w.title, w.status from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
    where w.org_id = ${tx.orgId} and w.id = any(${ids(tx, itemIds)})`
  return new Map(rows.map((r) => [r.id, { key: r.key, title: r.title, status: r.status }]))
}

/** The files of a change, each with the place that says most about it: one that is missing, else one that cannot be told. */
export function filesOf(places: readonly AnsweredPlace[]): Array<{ path: string; line: number | null; answer: AnsweredPlace['answer'] }> {
  const rank = { missing: 0, unclear: 1, there: 2 }
  const files = new Map<string, AnsweredPlace>()
  for (const p of places) {
    const known = files.get(p.path)
    if (!known || rank[p.answer] < rank[known.answer]) files.set(p.path, p)
  }
  return [...files.values()].sort((a, b) => rank[a.answer] - rank[b.answer]).map(({ path, line, answer }) => ({ path, line, answer }))
}

/** `release/5` in the releases of its connection's repository; of several branches, each release once, in their order. */
const releasesAt = (named: readonly BranchOfReleases[], gitRepositoryId: string, branches: readonly string[]): string[] => {
  const found = new Map(branches.flatMap((branch) => (named.find((b) => b.gitRepositoryId === gitRepositoryId && b.branch === branch)?.releases ?? []).map((r) => [r.id, r.name] as const)))
  return [...found.values()].slice(0, 5).map((name) => name.slice(0, 200))
}

export async function releaseFixesView(tx: OrgTx, projectId: string, on: { fixes: boolean; releases: boolean }): Promise<ReleaseFixes> {
  if (!on.fixes) return { state: 'off', watched: false, branches: [], open: [], closed: [] }
  const repositories = await repositoriesOf(tx, projectId)
  const named = on.releases ? await branchesOfReleases(tx, projectId) : []
  const looked = await branchesOfProject(tx, projectId)
  const gone = (repositoryId: string, branch: string) => looked.some((b) => b.repositoryId === repositoryId && b.branch === branch && b.goneAt !== null)
  const byGitId = new Map([...repositories.values()].map((r) => [r.gitRepositoryId, r]))
  const triggers = (await automationsForEvent(tx, projectId, ['code_push'])).flatMap((a) => a.triggers.filter((t) => t.type === 'code_push' && t.releaseBranches !== undefined && byGitId.has(t.repositoryId)))
  const branches = named.flatMap((b): ReleaseBranch[] => {
    const repo = byGitId.get(b.gitRepositoryId)
    // the default branch is watched by itself
    if (!repo || b.branch === repo.defaultBranch) return []
    return [{ repositoryId: repo.id, gitRepositoryId: b.gitRepositoryId, branch: b.branch, releases: releasesAt(named, b.gitRepositoryId, [b.branch]), gone: gone(repo.id, b.branch), watched: anyWatches(triggers, b.gitRepositoryId, { name: b.branch, defaultBranch: repo.defaultBranch, ofRelease: true }) }]
  })

  const { open, closed } = await fixesOfProject(tx, projectId)
  const all = [...open, ...closed]
  const people = await namesOf(tx, all.flatMap((f) => (f.closedBy ? [f.closedBy] : [])))
  const items = await itemsOf(tx, all.flatMap((f) => (f.itemId ? [f.itemId] : [])))
  const json = (f: StoredFix): ReleaseFix[] => {
    const repo = repositories.get(f.repositoryId)
    if (!repo) return []
    const files = filesOf(f.places)
    return [
      {
        id: f.id,
        repositoryId: f.repositoryId,
        repository: repo.fullName,
        provider: repo.provider,
        branch: f.branch,
        alsoOn: f.alsoOn,
        // Also of the other branches it was made on: a fix found on a hotfix branch first belongs to that release as well
        releases: releasesAt(named, repo.gitRepositoryId, [f.branch, ...f.alsoOn]),
        branchGone: gone(f.repositoryId, f.branch),
        mainBranch: repo.defaultBranch,
        commit: f.commit,
        commitUrl: commitPage(repo, f.commit),
        answer: f.answer,
        files: files.slice(0, RELEASE_FIX_LIMITS.files).map((file) => ({ ...file, url: filePage(repo, { path: file.path, commit: f.commit, from: file.line }) })),
        moreFiles: Math.max(0, files.length - RELEASE_FIX_LIMITS.files),
        foundAt: f.foundAt.toISOString(),
        item: (f.itemId && items.get(f.itemId)) || null,
        closed:
          f.closedAt && f.outcome
            ? {
                at: f.closedAt.toISOString(),
                outcome: f.outcome,
                commit: f.onMainCommit,
                commitUrl: f.onMainCommit && commitPage(repo, f.onMainCommit),
                by: (f.closedBy && people.get(f.closedBy)) || null,
                reason: f.closeReason,
              }
            : null,
      },
    ]
  }
  return { state: 'ready', watched: triggers.length > 0, branches: branches.slice(0, RELEASE_FIX_LIMITS.branches), open: open.flatMap(json), closed: closed.flatMap(json) }
}
