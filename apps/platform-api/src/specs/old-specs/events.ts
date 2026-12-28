/** RUL-9: the switch of the comparison of old specs, and what its plans write into the project's activity. */
import type { OrgTx } from '@nexgile/db'
import type { OldSpecChange, OldSpecOutcome, OldSpecPause } from '@nexgile/platform-client'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { PlanRow } from './store.ts'

export const OLD_SPECS_FLAG = 'specs.old_specs'

/** Writes what happened to a plan: who did it, or the service itself without an `actor`. Counts and codes only. */
export async function said(
  tx: OrgTx,
  ctx: SpecsEventContext,
  actor: SpecsChangeActor | null,
  plan: Pick<PlanRow, 'id' | 'projectId'>,
  change: OldSpecChange,
  more: { files?: number; rules?: number; run?: number; reason?: OldSpecPause; differences?: number; outcome?: OldSpecOutcome } = {},
): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: plan.projectId,
    verb: 'specs.old_specs.changed',
    objectType: 'old_spec_plan',
    objectId: plan.id,
    ...(actor ? { ...eventActor(actor), meta: actor.meta } : { source: 'system' as const }),
    data: { project_id: plan.projectId, change, ...more },
  })
}
