/** OLD-2: the switch of the sorting of code, and what a sorting writes into the project's activity. */
import type { OrgTx } from '@nexgile/db'
import type { CodeSortChange, CodeSortKind, CodeSortPause } from '@nexgile/platform-client'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { SortRow } from './store.ts'

export const CODE_SORTS_FLAG = 'specs.code_sorts'

/** Writes what happened to a sorting: who did it, or the service itself without an `actor`. Counts and codes only. */
export async function said(
  tx: OrgTx,
  ctx: SpecsEventContext,
  actor: SpecsChangeActor | null,
  sort: Pick<SortRow, 'id' | 'projectId'>,
  change: CodeSortChange,
  more: { pieces?: number; repositories?: number; kind?: CodeSortKind; reason?: CodeSortPause } = {},
): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: sort.projectId,
    verb: 'specs.code_sort.changed',
    objectType: 'code_sort',
    objectId: sort.id,
    ...(actor ? { ...eventActor(actor), meta: actor.meta } : { source: 'system' as const }),
    data: { project_id: sort.projectId, change, ...more },
  })
}
