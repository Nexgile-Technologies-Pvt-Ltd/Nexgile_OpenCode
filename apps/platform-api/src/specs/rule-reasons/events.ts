/** SOU-5: the switch of the reasons of all rules, and what a comparison writes into the project's activity. */
import type { OrgTx } from '@nexgile/db'
import type { RuleReasonChange, RuleReasonPause } from '@nexgile/platform-client'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'

export { FULL_DEPTH_FLAG } from '../full-depth.ts'

/** Writes what happened: who did it, or the service itself without an `actor`. Counts and codes only. */
export async function said(
  tx: OrgTx,
  ctx: SpecsEventContext,
  actor: SpecsChangeActor | null,
  check: { id: string; projectId: string },
  change: RuleReasonChange,
  more: { rules?: number; reason?: RuleReasonPause } = {},
): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: check.projectId,
    verb: 'specs.rule_reasons.changed',
    objectType: 'rule_reasons',
    objectId: check.id,
    ...(actor ? { ...eventActor(actor), meta: actor.meta } : { source: 'system' as const }),
    data: { project_id: check.projectId, change, ...more },
  })
}
