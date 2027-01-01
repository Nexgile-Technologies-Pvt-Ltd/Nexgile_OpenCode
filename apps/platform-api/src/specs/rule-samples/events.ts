/** OLD-5: the switch of the samples, and what happens to one, as the project's activity and the audit log have it: ids, codes and counts, never a rule's words. */
import type { OrgTx } from '@nexgile/db'
import type { RuleGrade, RuleSampleChange } from '@nexgile/platform-client'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { SampleRow } from './store.ts'

export const RULE_SAMPLES_FLAG = 'specs.rule_samples'

export async function said(
  tx: OrgTx,
  ctx: SpecsEventContext,
  actor: SpecsChangeActor,
  sample: Pick<SampleRow, 'id' | 'projectId' | 'number'>,
  change: RuleSampleChange,
  more: { rules?: number; people?: number; place?: number; answer?: RuleGrade; file?: number } = {},
): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: sample.projectId,
    verb: 'specs.rule_sample.changed',
    objectType: 'rule_sample',
    objectId: sample.id,
    ...eventActor(actor),
    meta: actor.meta,
    data: { project_id: sample.projectId, change, sample: sample.number, ...more },
  })
}
