/** NXT-1: the switch of the list of what to do in all connected systems, and what it writes into the project's activity. */
import type { OrgTx } from '@nexgile/db'
import type { OutsideActionEvent, OutsideActionKind } from '@nexgile/platform-client'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'

export const OUTSIDE_ACTIONS_FLAG = 'specs.outside_actions'

/** Who did it, or the service itself without an `actor`. Counts and codes only, never a title or a sentence. */
export async function told(tx: OrgTx, ctx: SpecsEventContext, actor: SpecsChangeActor | null, list: { id: string; projectId: string }, what: OutsideActionEvent, more: { kind?: OutsideActionKind; count?: number; reason?: string } = {}): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: list.projectId,
    verb: 'specs.outside_actions.changed',
    objectType: 'outside_action_list',
    objectId: list.id,
    ...(actor ? { ...eventActor(actor), meta: actor.meta } : { source: 'system' as const }),
    data: { project_id: list.projectId, change: what, ...more },
  })
}
