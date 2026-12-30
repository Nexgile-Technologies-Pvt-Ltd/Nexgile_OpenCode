/** PAS-1: the switch of the past work, and what its reading writes into the project's activity. */
import type { OrgTx } from '@nexgile/db'
import type { PastWorkChange, PastWorkPause } from '@nexgile/platform-client'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { PastWorkRow } from './store.ts'

export const FULL_DEPTH_FLAG = 'specs.full_depth'

/** Writes what happened to the reading: who did it, or the service itself without an `actor`. Counts and codes only. */
export async function said(
  tx: OrgTx,
  ctx: SpecsEventContext,
  actor: SpecsChangeActor | null,
  p: Pick<PastWorkRow, 'id' | 'projectId'>,
  change: PastWorkChange,
  more: { items?: number; phases?: number; repositories?: number; reason?: PastWorkPause } = {},
): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: p.projectId,
    verb: 'specs.past_work.changed',
    objectType: 'past_work',
    objectId: p.id,
    ...(actor ? { ...eventActor(actor), meta: actor.meta } : { source: 'system' as const }),
    data: { project_id: p.projectId, change, ...more },
  })
}
