/**
 * What waits for the tests of today's behaviour (IMP-2 step 4). An item of the spec waits for a holding item when one of
 * its criteria changes a rule that is held there. Neighbours, which the spec does not change, are near all of its changes:
 * every item that changes a rule waits for those. While no item of the spec names a criterion that changes a rule, nobody
 * can tell which one does, and the items that name no criterion wait.
 *
 * It runs when the holding items are made, and after each generation and sync of `tasks.md`, because a spec's own items
 * often come later. A dependency is made once: one that a person took away again is in the item's history, and stays away.
 */
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { addDependency, type WorkItemActor, type WorkItemsContext } from '../work-items/service.ts'

export async function waitForHolds(tx: OrgTx, work: WorkItemsContext, actor: WorkItemActor | null, specId: string): Promise<number> {
  const missing = await tx.named('specs.holds.waits')<{ itemId: string; holdId: string }>`
    with hold as (
      select h.item_id as id, p.key || '-' || w.number as key, array_agg(h.rule_id) as rules
      from spec_rule_holds h
      join work_items w on w.org_id = h.org_id and w.id = h.item_id and w.status not in ('done', 'canceled')
      join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
      where h.org_id = ${tx.orgId} and h.spec_id = ${specId} group by h.item_id, p.key, w.number
    ), changed as (
      select criterion_id, rule_id from spec_rule_changes where org_id = ${tx.orgId} and spec_id = ${specId} and status = 'active' and criterion_gone_at is null
    ), own as (
      select i.id, i.number, i.requirement_ids from work_items i
      where i.org_id = ${tx.orgId} and i.spec_id = ${specId} and i.status not in ('done', 'canceled') and not exists (select 1 from spec_rule_holds h where h.org_id = i.org_id and h.item_id = i.id)
    ), named as (
      select exists (select 1 from own join changed c on c.criterion_id = any(own.requirement_ids)) as is_known
    )
    select own.id as "itemId", hold.id as "holdId" from own cross join hold cross join named
    where case when named.is_known then exists (
        select 1 from changed c where c.criterion_id = any(own.requirement_ids)
          and (c.rule_id = any(hold.rules) or exists (select 1 from unnest(hold.rules) as r(id) where not exists (select 1 from changed o where o.rule_id = r.id))))
      else cardinality(own.requirement_ids) = 0 end
      and not exists (select 1 from work_item_dependencies d where d.org_id = ${tx.orgId} and d.item_id = own.id and d.waits_for_id = hold.id)
      and not exists (select 1 from work_item_events e where e.org_id = ${tx.orgId} and e.item_id = own.id and e.field = 'dependencies' and e.new ->> 'waitsFor' = hold.key)
    order by own.number, hold.key`
  let made = 0
  for (const { itemId, holdId } of missing) {
    try {
      await addDependency(tx, work, actor, itemId, holdId, 'record', actor ? {} : { source: 'system' })
      made++
    } catch (err) {
      // the tests wait for the item themselves, as somebody set it, or the item waits for fifty others
      if (!(err instanceof ApiError) || (err.code !== 'dependency_cycle' && err.code !== 'limit_reached')) throw err
      work.logger?.info('An item does not wait for the tests of today’s behaviour', { event: 'specs.holds.wait_left_out', item_id: itemId, reason: err.code })
    }
  }
  return made
}
