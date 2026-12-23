/** RUL-7: the switch of the looks at what changed, and what they write into the project's activity. */
import type { OrgTx } from '@nexgile/db'
import type { RecheckChange } from '@nexgile/platform-client'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { RecheckRow } from './store.ts'

export const FEATURE_RECHECKS_FLAG = 'specs.feature_rechecks'

/** Where the jobs of a look write what they did. */
export interface RecheckEvents {
  events: SpecsEventContext
}

/** Writes what happened to a look: who did it, or the service itself without an `actor`. */
export async function said(tx: OrgTx, ctx: SpecsEventContext, actor: SpecsChangeActor | null, recheck: Pick<RecheckRow, 'id' | 'projectId'>, change: RecheckChange, counts: { features?: number; changed?: number; suggestions?: number } = {}): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: recheck.projectId,
    verb: 'specs.feature_recheck.changed',
    objectType: 'feature_recheck',
    objectId: recheck.id,
    ...(actor ? { ...eventActor(actor), meta: actor.meta } : { source: 'system' as const }),
    data: { project_id: recheck.projectId, change, ...counts },
  })
}
