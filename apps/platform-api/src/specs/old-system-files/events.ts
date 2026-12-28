/** OLD-7: the switch of publishing an old system, and what a publishing writes into the project's activity and the audit log: ids, codes and counts. */
import type { OrgTx } from '@nexgile/db'
import type { OldSystemFileRules, OldSystemForm } from '@nexgile/platform-client'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'

export const OLD_SYSTEM_FILES_FLAG = 'specs.old_system_files'

export async function saidPublished(
  tx: OrgTx,
  ctx: SpecsEventContext,
  publication: { id: string; projectId: string; number: number; requestedBy: string | null; rules: OldSystemFileRules; forms: readonly OldSystemForm[]; hasAreas: boolean },
  made: { rules: number; confirmed: number; bytes: number; leftOut: number; named: boolean },
): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: publication.projectId,
    verb: 'specs.old_system.published',
    objectType: 'old_system_publication',
    objectId: publication.id,
    ...(publication.requestedBy ? { source: 'person' as const, actorUserId: publication.requestedBy } : { source: 'system' as const }),
    data: { project_id: publication.projectId, number: publication.number, forms: [...publication.forms], choice: publication.rules, areas: publication.hasAreas, rules: made.rules, confirmed: made.confirmed, left_out: made.leftOut, names: made.named, bytes: made.bytes },
  })
}
