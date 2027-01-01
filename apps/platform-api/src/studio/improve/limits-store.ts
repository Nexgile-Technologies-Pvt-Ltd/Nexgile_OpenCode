/**
 * The money for the looks and proposals that begin by themselves, in the database (EVA-7, EVA-8): what the orders of a month have cost, and one limit that
 * several agents share (`studio_watch_limits`, migration 0656_studio_findings_of_all.sql). Rules are in watches.ts and all/many.ts.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import { uuidList } from '../lists.ts'

/** The month of a watch `w`, by its own clock. */
export const monthOf = (tx: OrgTx, now: Date) => tx.fragment`date_trunc('month', ${now}::timestamptz at time zone w.time_zone)::date`
/** What the orders of a watch `w` cost that are not in the sum of the month yet: `spent` until now, and `held`: when each open one costs as much as it may. */
export const openCosts = (tx: OrgTx) => tx.fragment`(
  select coalesce(sum(c.cost_usd), 0) as spent, coalesce(sum(case when c.state in ('waiting', 'taken') then greatest(c.usd, c.cost_usd) else c.cost_usd end), 0) as held from (
    select o.state, l.usd, l.cost_usd from studio_wrong_looks l join studio_runtime_orders o on o.org_id = l.org_id and o.id = l.id where l.org_id = w.org_id and l.watch_id = w.id and not l.is_counted
    union all select o.state, i.usd, i.cost_usd from studio_improvements i join studio_runtime_orders o on o.org_id = i.org_id and o.id = i.id where i.org_id = w.org_id and i.watch_id = w.id and not i.is_counted) c)`

export interface LimitRow {
  id: string
  monthUsd: string
  /** By all of its agents in this month, whoever asks. */
  spentUsd: string
  leftUsd: string
  /** Those that the person sees who asks. */
  agents: number
  version: number
}
export async function limitsOf(tx: OrgTx, ids: readonly string[], now: Date): Promise<Map<string, LimitRow>> {
  if (ids.length === 0) return new Map()
  const seen = new Map((await tx.named('studio.limits.agents')<{ id: string; n: number }>`
    select limit_id as id, count(distinct (project_id, agent))::int as n from studio_agent_watches where org_id = ${tx.orgId} and limit_id = any(${uuidList(tx, ids)}) group by 1`).map(({ id, n }) => [id, n]))
  // the sum says nothing of a project, and somebody who does not see all of them has to know that the money is used up
  const rows = await forNobody(tx, () => tx.named('studio.limits.read')<Omit<LimitRow, 'agents'>>`
    select t.id, trim_scale(t.month_usd)::text as "monthUsd", t.version, trim_scale(s.spent)::text as "spentUsd", trim_scale(t.month_usd - s.held)::text as "leftUsd"
    from studio_watch_limits t cross join lateral (
      select coalesce(sum(coalesce(m.usd, 0) + n.spent), 0) as spent, coalesce(sum(coalesce(m.usd, 0) + n.held), 0) as held
      from studio_agent_watches w left join studio_watch_months m on m.org_id = w.org_id and m.watch_id = w.id and m.month = ${monthOf(tx, now)} cross join lateral ${openCosts(tx)} n
      where w.org_id = t.org_id and w.limit_id = t.id) s
    where t.org_id = ${tx.orgId} and t.id = any(${uuidList(tx, ids)})`)
  return new Map(rows.map((row) => [row.id, { ...row, agents: seen.get(row.id) ?? 0 }]))
}

/** Until the end of the transaction no other agent of the limit gets money out of it. Whoever holds a watch as well holds the watch first. */
export async function holdLimit(tx: OrgTx, id: string): Promise<{ version: number; monthUsd: string; setBy: string | null } | null> {
  const [row] = await tx.named('studio.limits.hold')<{ version: number; monthUsd: string; setBy: string | null }>`
    select version, trim_scale(month_usd)::text as "monthUsd", set_by as "setBy" from studio_watch_limits where org_id = ${tx.orgId} and id = ${id} for no key update`
  return row ?? null
}
/** False: there is one with this id already. */
export async function insertLimit(tx: OrgTx, { id, monthUsd, by, now }: { id: string; monthUsd: string; by: string | null; now: Date }): Promise<boolean> {
  return (await tx.named('studio.limits.insert')`
    insert into studio_watch_limits (org_id, id, month_usd, set_by, set_at) values (${tx.orgId}, ${id}, ${monthUsd}::numeric, ${by}, ${now}) on conflict do nothing returning id`).length > 0
}
export async function putLimit(tx: OrgTx, { id, monthUsd, by, now }: { id: string; monthUsd: string; by: string | null; now: Date }): Promise<void> {
  await tx.named('studio.limits.put')`update studio_watch_limits set month_usd = ${monthUsd}::numeric, set_by = ${by}, set_at = ${now}, version = version + 1 where org_id = ${tx.orgId} and id = ${id}`
}
/** Of these, the ones that no agent shares any more. */
export async function dropLimits(tx: OrgTx, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  // held by statements of their own: one that waited here for somebody who has just chosen the limit for an agent would take it away from the agent
  await forNobody(tx, () => tx.named('studio.limits.hold_left')`select from studio_watch_limits where org_id = ${tx.orgId} and id = any(${uuidList(tx, ids)}) order by id for update`)
  await forNobody(tx, () => tx.named('studio.limits.drop')`
    delete from studio_watch_limits l where l.org_id = ${tx.orgId} and l.id = any(${uuidList(tx, ids)}) and not exists (select 1 from studio_agent_watches w where w.org_id = l.org_id and w.limit_id = l.id)`)
}
