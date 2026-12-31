/** Whether anything says when a work item is done: what an agent builds until then, and what another one checks (CWK-6, CWK-8). */
import type { OrgTx } from '@nexgile/db'
import { criteriaOfItem, specInfo, subItemsOf, type WorkItemRow } from './records.ts'
import { ofToday } from '../past-work/today.ts'

/** Whether anything says when the item is done: a line of its own, a criterion of its spec, or one of its open sub-items'. */
export async function saysWhenDone(tx: OrgTx, item: WorkItemRow): Promise<{ said: boolean; levels: number }> {
  const spec = item.specId ? await specInfo(tx, item.specId) : null
  const subItems = await subItemsOf(tx, spec, item)
  const some = (of: { acceptance: readonly string[]; criteria: ReadonlyArray<{ text: string | null }> }) => of.acceptance.some((line) => line.trim() !== '') || of.criteria.some((c) => c.text)
  const said = some({ acceptance: item.acceptance, criteria: await criteriaOfItem(tx, spec, item) }) || subItems.some((sub) => sub.status !== 'done' && some(sub))
  if (subItems.length === 0) return { said, levels: 0 }
  const [deep] = await tx.named('specs.work_items.levels')<{ n: number }>`
    select count(*)::int as n from work_items c join work_items d on d.org_id = c.org_id and d.parent_id = c.id and d.status <> 'canceled'
    where c.org_id = ${tx.orgId} and c.parent_id = ${item.id} and c.status <> 'canceled' and ${ofToday(tx, 'c')}`
  return { said, levels: deep && deep.n > 0 ? 2 : 1 }
}
