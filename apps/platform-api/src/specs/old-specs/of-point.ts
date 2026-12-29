/** OLD-4: the difference that an open point stands for, for the page of the point. Apart from the decisions, which change open points themselves. */
import type { OrgTx } from '@nexgile/db'
import type { OpenPointDetail, OpenPointState } from '@nexgile/platform-client'
import { differencesOf, shown } from './differences.ts'
import { isWaiting } from './known.ts'

/** Null when the point is decided, stands for none, or for one that this reader cannot decide now. */
export async function differenceOfPoint(tx: OrgTx, point: { id: string; projectId: string; state: OpenPointState }): Promise<OpenPointDetail['oldDifference']> {
  if (!isWaiting(point.state)) return null
  // that there is one says nothing of the file: what it says is asked for as the reader below
  const plans = await tx.readFilesAs('platform', () => tx.named('specs.old_specs.point_plans')<{ id: string }>`
    select p.id from old_spec_plans p where p.org_id = ${tx.orgId} and p.project_id = ${point.projectId}
      and exists (select 1 from old_spec_findings x where x.org_id = p.org_id and x.plan_id = p.id and x.point_id = ${point.id}) order by p.created_at desc, p.id desc`)
  for (const plan of plans) {
    const mine = (await differencesOf(tx, { id: plan.id, projectId: point.projectId }, null)).all.filter((d) => d.point?.id === point.id && d.state !== 'decided')
    // several old statements about one rule: "the handbook is right" would not say which of them
    if (mine.length !== 1) continue
    const [d] = await shown(tx, point.projectId, mine)
    if (!d!.handbook?.hidden && !d!.today.changed) return { planId: plan.id, id: d!.id }
  }
  return null
}
