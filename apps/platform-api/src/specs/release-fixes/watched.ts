/**
 * RPO-14: the release branches of a project: the branches its releases name, and the ones an automation of it watches (a
 * code push trigger's `releaseBranches`). A release that names a tag or a commit names no branch, and nothing is pushed there.
 */
import type { OrgTx } from '@nexgile/db'
import type { AutomationTrigger } from '@nexgile/platform-client'
import { watchesAsRelease } from '../../automations/triggers/branches.ts'
import { releasesWithCode } from '../releases/code.ts'

export const RELEASE_FIXES_FLAG = 'specs.release_fixes'

/** What is turned on for an organisation, as main.ts reads the kill switches. */
export interface ReleaseBranchSwitches {
  /** `specs.release_fixes`: release branches are watched at all. */
  watched(orgId: string): boolean
  /** `specs.code_releases`: releases name code. Without it only patterns name branches. */
  releases(orgId: string): boolean
}

export interface BranchOfReleases {
  /** The Git repository, as triggers name it (`repositories.id`). */
  gitRepositoryId: string
  branch: string
  releases: Array<{ id: string; name: string }>
}

/** The branches that the project's releases name, the planned releases' first. */
export async function branchesOfReleases(tx: OrgTx, projectId: string, only?: ReadonlySet<string>): Promise<BranchOfReleases[]> {
  const out = new Map<string, BranchOfReleases>()
  for (const release of await releasesWithCode(tx, projectId, only))
    for (const at of release.code) {
      if (at.ref.type !== 'branch') continue
      const key = `${at.repositoryId}\n${at.ref.name}`
      const known = out.get(key) ?? { gitRepositoryId: at.repositoryId, branch: at.ref.name, releases: [] }
      known.releases.push({ id: release.id, name: release.name })
      out.set(key, known)
    }
  return [...out.values()]
}

/** The releases that name one branch; none while releases name no code. */
export async function releasesOfBranch(tx: OrgTx, o: { projectId: string; gitRepositoryId: string; branch: string; on: boolean }): Promise<Array<{ id: string; name: string }>> {
  if (!o.on) return []
  return (await branchesOfReleases(tx, o.projectId, new Set([o.gitRepositoryId]))).find((b) => b.branch === o.branch)?.releases ?? []
}

/** Whether any of the triggers watches the branch of the repository as a release branch. */
export const anyWatches = (triggers: readonly AutomationTrigger[], gitRepositoryId: string, branch: { name: string; defaultBranch: string | null; ofRelease: boolean }): boolean =>
  triggers.some((t) => t.type === 'code_push' && t.repositoryId === gitRepositoryId && watchesAsRelease(t, branch))
