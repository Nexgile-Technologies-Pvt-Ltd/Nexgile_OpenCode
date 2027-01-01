/** What looks and proposals have cost that a person began by hand (EVA-8). Their orders are deleted after some weeks, so the sum of each month is kept, as `studio_watch_months` keeps it for those that began by themselves. */
import type { Tx } from '@nexgile/db'

/** Puts each order that is over into the sum of its month, once, across organisations. */
export async function countByHand(tx: Tx): Promise<void> {
  await tx.named('studio.findings.count_by_hand')`
    with looks as (
      update studio_wrong_looks l set is_counted = true from studio_runtime_orders o
      where l.watch_id is null and not l.is_counted and o.org_id = l.org_id and o.id = l.id and o.state not in ('waiting', 'taken') returning l.org_id, l.project_id, l.cost_usd, o.created_at
    ), changes as (
      update studio_improvements i set is_counted = true from studio_runtime_orders o
      where i.watch_id is null and not i.is_counted and o.org_id = i.org_id and o.id = i.id and o.state not in ('waiting', 'taken') returning i.org_id, i.project_id, i.cost_usd, o.created_at
    ), sums as (
      select org_id, project_id, date_trunc('month', created_at at time zone 'UTC')::date as month, sum(cost_usd) as usd from (select * from looks union all select * from changes) b group by 1, 2, 3
    )
    insert into studio_look_costs (org_id, project_id, month, usd) select org_id, project_id, month, usd from sums where usd > 0
    on conflict (org_id, project_id, month) do update set usd = studio_look_costs.usd + excluded.usd`
}
