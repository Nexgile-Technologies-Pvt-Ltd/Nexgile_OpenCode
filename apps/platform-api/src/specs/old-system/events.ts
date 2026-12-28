/** OLD-1: what happens to an old system, as the project's activity has it. Codes and amounts only, never a name. */
import type { OrgTx } from '@nexgile/db'
import type { OldSystemChange } from '@nexgile/platform-client'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { SystemRow } from './store.ts'

export async function said(tx: OrgTx, ctx: SpecsEventContext, actor: SpecsChangeActor, system: Pick<SystemRow, 'id' | 'projectId'>, change: OldSystemChange, more: { repositories?: number; budget_usd?: number; step?: 'sort' | 'write' | 'check' | 'compare' } = {}): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: system.projectId,
    verb: 'specs.old_system.changed',
    objectType: 'old_system',
    objectId: system.id,
    ...eventActor(actor),
    meta: actor.meta,
    data: { project_id: system.projectId, change, ...more },
  })
}
