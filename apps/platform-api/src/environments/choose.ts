/**
 * With which build a new workspace begins (MCH-3, `ChooseDisk` of modules/runners/disk-start.ts): the newest good one of an environment of the
 * repositories that the workspace has.
 *
 * - What is on the disk is what was cloned for the build, not what the environment names today. So a build counts only when every repository of its
 *   commits is one of the workspace's: nobody gets the code of a repository that the workspace was not made for, also not the one that somebody took
 *   out of the environment after it was built.
 * - Of several environments, the one whose build has the most of the workspace's repositories, then the one of the repository's root rather than of a
 *   folder, then the oldest. What the build has not is cloned at the start.
 * - While somebody pinned a build of the environment ("use this version again", MCH-4), only that one counts: a newer one is not used, and neither is
 *   another one when the pinned one does not fit.
 * - Only a person's workspace, on the machines of this installation: the copy is on their host. The workspaces of agents begin empty.
 */
import type { OrgTx } from '@nexgile/db'
import type { ChooseDisk } from '../modules/runners/disk-start.ts'
import type { WorkspaceRow } from '../modules/runners/store.ts'
import { uuids } from './store.ts'

/** For the services of the runners: nothing is chosen where the switch is off. */
export const diskChooser = (flagOn: (orgId: string) => boolean): ChooseDisk => async (tx, ws) => (flagOn(ws.orgId) ? chooseBuild(tx, ws) : null)

export async function chooseBuild(tx: OrgTx, ws: Pick<WorkspaceRow, 'id' | 'kind' | 'ownMachineId'>): Promise<string | null> {
  if (ws.kind !== 'interactive' || ws.ownMachineId) return null
  const mine = await tx.named('environments.choose_repositories')<{ id: string }>`select repository_id as id from workspace_repositories where org_id = ${tx.orgId} and workspace_id = ${ws.id} order by position`
  const buildId = await chooseBuildOf(tx, mine.map((r) => r.id))
  if (!buildId) return null
  // Held against the clean-up, which would mark it as one that goes: it sees the workspace that needs it then, and waits for its first start.
  const [held] = await tx.named('environments.choose_hold')<{ id: string }>`
    select id from environment_builds where org_id = ${tx.orgId} and id = ${buildId} and copy_state = 'kept' for share`
  return held?.id ?? null
}

/** The build that a workspace of these repositories starts from now; null: none fits. */
export async function chooseBuildOf(tx: OrgTx, repositoryIds: readonly string[]): Promise<string | null> {
  if (repositoryIds.length === 0) return null
  const mine = uuids(repositoryIds.map((id) => id.toLowerCase()))
  const [found] = await tx.named('environments.choose')<{ id: string }>`
    select b.id from environments e
    cross join lateral (
      select b.id, jsonb_array_length(b.commits) as covers from environment_builds b
      where b.org_id = e.org_id and b.environment_id = e.id and b.state = 'good' and b.copy_state = 'kept' and jsonb_array_length(b.commits) > 0
        and (e.pinned_number is null or b.number = e.pinned_number)
        and not exists (select 1 from jsonb_array_elements(b.commits) c where lower(c->>'repositoryId') <> all(${mine}::text[]))
      order by b.number desc limit 1
    ) b
    where e.org_id = ${tx.orgId} and e.deleted_at is null and not e.is_trial
      and exists (select 1 from environment_repositories er where er.org_id = e.org_id and er.environment_id = e.id and er.repository_id = any(${mine}::uuid[]))
    order by b.covers desc, (e.folder = '') desc, e.created_at, e.id limit 1`
  return found?.id ?? null
}
