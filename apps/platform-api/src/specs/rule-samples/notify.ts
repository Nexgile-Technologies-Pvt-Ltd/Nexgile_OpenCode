/** OLD-5: who is asked to grade hears of it, unless they asked themselves: one notification for a sample, without a rule's words. */
import type { OrgTx } from '@nexgile/db'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import type { SampleRow } from './store.ts'

export async function notifyAsked(tx: OrgTx, env: { notifier: SpecsNotifier }, sample: Pick<SampleRow, 'id' | 'projectId' | 'size'>, systemId: string, actorId: string, asked: readonly string[]): Promise<void> {
  const others = asked.filter((id) => id !== actorId)
  if (others.length === 0) return
  const [about] = await tx.named('specs.rule_samples.notify')<{ key: string; actorName: string | null }>`
    select p.key, (select left(u.display_name, 200) from users u where u.id = ${actorId}::uuid) as "actorName" from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${sample.projectId}`
  if (!about) return
  for (const id of others) {
    await env.notifier.notify(tx, {
      type: 'specs.rule_samples.asked',
      orgId: tx.orgId,
      recipients: [id],
      payload: { projectId: sample.projectId, projectKey: about.key, systemId, count: sample.size, actorName: about.actorName },
      actorId,
      // asked again after somebody took them out: they were told
      dedupeKey: `rule-samples:${sample.id}:${id}:asked`,
    })
  }
}
