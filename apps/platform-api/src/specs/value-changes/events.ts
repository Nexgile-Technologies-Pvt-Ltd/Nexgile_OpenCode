/** SOU-3: the switch of the plan "Specs in full depth" (#2219), and what a changed value writes into the project's activity. */
import type { OrgTx } from '@nexgile/db'
import type { ValueChangeEvent } from '@nexgile/platform-client'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { ChangeRow } from './store.ts'

export const FULL_DEPTH_FLAG = 'specs.full_depth'

/** Writes what happened to a changed value: who did it, or the service itself without an `actor`. Counts and codes only, never a value or a sentence. */
export async function said(
  tx: OrgTx,
  ctx: SpecsEventContext,
  actor: SpecsChangeActor | null,
  change: Pick<ChangeRow, 'id' | 'projectId' | 'documentId' | 'kind'>,
  what: ValueChangeEvent,
  more: { places?: number; same?: number; other?: number; changed?: number; suggested?: number; flagged?: number; left?: number } = {},
): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: change.projectId,
    documentId: change.documentId,
    verb: 'specs.value_change.changed',
    objectType: 'value_change',
    objectId: change.id,
    ...(actor ? { ...eventActor(actor), meta: actor.meta } : { source: 'system' as const }),
    data: { project_id: change.projectId, document_id: change.documentId, change: what, kind: change.kind, ...more },
  })
}
