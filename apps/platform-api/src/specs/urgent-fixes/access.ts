/** What people may do in the project of an urgent fix (IMP-5). */
import type { OrgTx } from '@nexgile/db'
import { allowedSpecsActions, findLiveProject, type SpecsAction } from '../authz.ts'

/** The specs actions `userId` has on the live project; none when the project is gone or they have no role on it. */
export async function projectActionsOf(tx: OrgTx, projectId: string, userId: string): Promise<ReadonlySet<SpecsAction>> {
  const project = await findLiveProject(tx, projectId)
  return new Set(project ? (await allowedSpecsActions(tx, { userId }, project)).allowed : [])
}

/** Whether `userId` may owe the spec: they may edit the project's work items. */
export async function mayOwn(tx: OrgTx, projectId: string, userId: string | null): Promise<boolean> {
  return userId !== null && (await projectActionsOf(tx, projectId, userId)).has('workItem.write')
}
