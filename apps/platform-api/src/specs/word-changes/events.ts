/** OLD-6: the switch of changes of words, and what one writes into the project's activity. */
import type { OrgTx } from '@nexgile/db'
import type { WordChangeEvent, WordChangePause, WordTextKind } from '@nexgile/platform-client'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { ChangeRow } from './store.ts'

export const WORD_CHANGES_FLAG = 'specs.word_changes'

/** Writes what happened to a change of words: who did it, or the service itself without an `actor`. Counts and codes only, never a word. */
export async function said(
  tx: OrgTx,
  ctx: SpecsEventContext,
  actor: SpecsChangeActor | null,
  change: Pick<ChangeRow, 'id' | 'projectId'>,
  what: WordChangeEvent,
  more: { rules?: number; names?: number; tests?: number; kind?: WordTextKind; reason?: WordChangePause } = {},
): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: change.projectId,
    verb: 'specs.word_change.changed',
    objectType: 'word_change',
    objectId: change.id,
    ...(actor ? { ...eventActor(actor), meta: actor.meta } : { source: 'system' as const }),
    data: { project_id: change.projectId, change: what, ...more },
  })
}
