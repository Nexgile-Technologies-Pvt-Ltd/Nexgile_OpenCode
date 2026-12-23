/** RPO-15: the switch of the comparisons of forks, and what they write into the project's activity. */
import type { OrgTx } from '@nexgile/db'
import type { ForkChange } from '@nexgile/platform-client'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'

export const PRODUCT_FORKS_FLAG = 'specs.product_forks'

/** Where the jobs of a comparison write what they did. */
export interface ForkEvents {
  events: SpecsEventContext
}

/** Writes what happened to the forks of a project, or to one of them (`repositoryId`): who did it, or the service itself without an `actor`. */
export async function said(
  tx: OrgTx,
  ctx: SpecsEventContext,
  actor: SpecsChangeActor | null,
  about: { projectId: string; repositoryId?: string },
  change: ForkChange,
  counts: { forks?: number; cells?: number; findings?: number; behind?: number | null } = {},
): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: about.projectId,
    verb: 'specs.product_fork.changed',
    objectType: 'product_fork',
    objectId: about.repositoryId ?? about.projectId,
    ...(actor ? { ...eventActor(actor), meta: actor.meta } : { source: 'system' as const }),
    data: { project_id: about.projectId, change, ...counts },
  })
}
