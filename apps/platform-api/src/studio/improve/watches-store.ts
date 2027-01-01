/** How often the work of an agent is looked at by itself, in the database (EVA-7; migration 0601_studio_findings.sql). Rules are in watches.ts and looking.ts. */
import type { OrgTx, Tx } from '@nexgile/db'
import type { StudioSeverity, StudioWatch, StudioWatchProblem } from '@nexgile/platform-client'
import type { OrderFailure } from '../runtimes/orders.ts'
import { textList, uuidList } from '../lists.ts'
import type { Without } from '../../jobs/whose-turn.ts'
import { titleLine } from './findings-store.ts'
import { holdLimit, limitsOf, monthOf, openCosts, type LimitRow } from './limits-store.ts'

export interface WatchPlace {
  projectId: string
  runtimeId: string
  area: string
  agent: string
}
export interface WatchRow extends WatchPlace, Pick<StudioWatch, 'isOn' | 'every' | 'afterLow' | 'timeZone' | 'proposeFrom' | 'problem' | 'version'> {
  id: string
  runtimeName: string
  /** The line of its file (`titleIn`). */
  agentTitle: string | null
  /** Its own. It counts for nothing as long as the agent shares a limit with others. */
  monthUsd: string
  /** Of this month, with what its open orders have cost until now. */
  spentUsd: string
  /** What is left of this month when each open order costs as much as it may: of its own limit, or of the one that it shares. */
  leftUsd: string
  limitId: string | null
  shared: LimitRow | null
  nextAt: Date | null
  lookedAt: Date | null
  isLooking: boolean
  setBy: string | null
  setByName: string | null
}

const watchesWith = (tx: OrgTx, now: Date) => tx.fragment`
  w.id, w.project_id as "projectId", w.runtime_id as "runtimeId", r.name as "runtimeName", w.area, w.agent, (
    select ${titleLine(tx)} from studio_files a where a.org_id = w.org_id and a.project_id = w.project_id and a.path = 'agents/' || w.agent || '.yaml' and a.to_version is null) as "agentTitle", w.is_on as "isOn", w.every, w.after_low as "afterLow", w.time_zone as "timeZone", trim_scale(w.month_usd)::text as "monthUsd",
  w.propose_from as "proposeFrom", w.version, w.next_at as "nextAt", w.looked_at as "lookedAt", w.problem, w.set_by as "setBy", u.display_name as "setByName", w.limit_id as "limitId",
  trim_scale(coalesce(m.usd, 0) + n.spent)::text as "spentUsd", trim_scale(w.month_usd - coalesce(m.usd, 0) - n.held)::text as "leftUsd",
  exists (select 1 from studio_wrong_looks l join studio_runtime_orders o on o.org_id = l.org_id and o.id = l.id where l.org_id = w.org_id and l.watch_id = w.id and not l.is_counted and o.state in ('waiting', 'taken')) as "isLooking"
  from studio_agent_watches w join studio_runtimes r on r.org_id = w.org_id and r.id = w.runtime_id left join users u on u.id = w.set_by
  left join studio_watch_months m on m.org_id = w.org_id and m.watch_id = w.id and m.month = ${monthOf(tx, now)}
  cross join lateral ${openCosts(tx)} n`

type OwnRow = Omit<WatchRow, 'shared'>
async function withLimits(tx: OrgTx, rows: readonly OwnRow[], now: Date): Promise<WatchRow[]> {
  const limits = await limitsOf(tx, [...new Set(rows.flatMap(({ limitId }) => limitId ?? []))], now)
  return rows.map((row) => {
    const shared = (row.limitId !== null && limits.get(row.limitId)) || null
    return { ...row, shared, leftUsd: shared?.leftUsd ?? row.leftUsd }
  })
}
export async function listWatches(tx: OrgTx, projectId: string, now: Date): Promise<WatchRow[]> {
  return withLimits(tx, await tx.named('studio.watches.list')<OwnRow>`select ${watchesWith(tx, now)} where w.org_id = ${tx.orgId} and w.project_id = ${projectId} order by w.agent, lower(r.name), w.area`, now)
}
export async function findWatch(tx: OrgTx, { projectId, runtimeId, area, agent }: WatchPlace, now: Date): Promise<WatchRow | null> {
  const rows = await tx.named('studio.watches.find')<OwnRow>`
    select ${watchesWith(tx, now)} where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.runtime_id = ${runtimeId} and w.area = ${area} and w.agent = ${agent}`
  return (await withLimits(tx, rows, now))[0] ?? null
}
export async function readWatch(tx: OrgTx, id: string, now: Date): Promise<WatchRow | null> {
  return (await withLimits(tx, await tx.named('studio.watches.read')<OwnRow>`select ${watchesWith(tx, now)} where w.org_id = ${tx.orgId} and w.id = ${id}`, now))[0] ?? null
}
/** What is set in these places, held until the end of the transaction, by `placeKey`. */
export async function holdWatches(tx: OrgTx, places: readonly WatchPlace[], now: Date): Promise<Map<string, WatchRow>> {
  const held = await tx.named('studio.watches.hold_many')<{ id: string }>`
    select w.id from studio_agent_watches w join jsonb_to_recordset(${JSON.stringify(places)}::text::jsonb) as p ("projectId" uuid, "runtimeId" uuid, area text, agent text)
      on w.project_id = p."projectId" and w.runtime_id = p."runtimeId" and w.area = p.area and w.agent = p.agent
    where w.org_id = ${tx.orgId} order by w.id for update of w`
  const rows = held.length === 0 ? [] : await tx.named('studio.watches.held')<OwnRow>`select ${watchesWith(tx, now)} where w.org_id = ${tx.orgId} and w.id = any(${uuidList(tx, held.map(({ id }) => id))})`
  return new Map((await withLimits(tx, rows, now)).map((row) => [placeKey(row), row]))
}
export const placeKey = ({ projectId, runtimeId, area, agent }: WatchPlace): string => `${projectId} ${runtimeId} ${area} ${agent}`

export interface AgentOfProject {
  agent: string
  title: string | null
}
/** In the newest version of the project. */
export function agentsOf(tx: OrgTx, projectId: string): Promise<AgentOfProject[]> {
  return tx.named('studio.watches.agents')<AgentOfProject>`
    select substring(path from '^agents/([a-z0-9][a-z0-9-]*)\\.yaml$') as agent, ${titleLine(tx)} as title from studio_files a
    where org_id = ${tx.orgId} and project_id = ${projectId} and to_version is null and path ~ '^agents/[a-z0-9][a-z0-9-]*\\.yaml$' order by path`
}

/** The next time that the clock says, after `now`: a full hour, six in the morning, or six in the morning of a Monday. */
const nextAfter = (tx: OrgTx, now: Date, every: StudioWatch['every'], timeZone: string) => tx.fragment`(case ${every}::text
  when 'hour' then date_trunc('hour', ${now}::timestamptz) + interval '1 hour'
  when 'day' then (date_trunc('day', (${now}::timestamptz at time zone ${timeZone}) - interval '6 hours') + interval '1 day 6 hours') at time zone ${timeZone}
  when 'week' then (date_trunc('week', (${now}::timestamptz at time zone ${timeZone}) - interval '6 hours') + interval '7 days 6 hours') at time zone ${timeZone} end)`

export async function knowsTimeZone(tx: OrgTx, name: string): Promise<boolean> {
  return (await tx.named('studio.watches.time_zone')`select 1 from pg_timezone_names where name = ${name}`).length > 0
}

export type WatchToPut = WatchPlace & { package: string } & Pick<StudioWatch, 'isOn' | 'every' | 'afterLow' | 'timeZone' | 'monthUsd' | 'proposeFrom'> & { limitId: string | null; by: string | null; now: Date; /** It is looked at within a minute. */ isNow: boolean }
/** Null: somebody else has set it since `version`. */
export async function putWatch(tx: OrgTx, { projectId, runtimeId, area, package: name, agent, isOn, every, afterLow, timeZone, monthUsd, proposeFrom, limitId, by, now, isNow }: WatchToPut, version: number): Promise<string | null> {
  const next = isNow ? tx.fragment`${now}::timestamptz` : nextAfter(tx, now, every, timeZone)
  const nextAt = isOn ? next : tx.fragment`null::timestamptz`
  const [row] = version === 0
    ? await tx.named('studio.watches.insert')<{ id: string }>`
        insert into studio_agent_watches (org_id, id, project_id, runtime_id, area, package, agent, is_on, every, after_low, time_zone, month_usd, propose_from, limit_id, set_by, set_at, next_at)
        values (${tx.orgId}, ${Bun.randomUUIDv7()}, ${projectId}, ${runtimeId}, ${area}, ${name}, ${agent}, ${isOn}, ${every}, ${afterLow}, ${timeZone}, ${monthUsd}::numeric, ${proposeFrom}, ${limitId}, ${by}, ${now}, ${nextAt})
        on conflict do nothing returning id`
    : await tx.named('studio.watches.update')<{ id: string }>`
        update studio_agent_watches set package = ${name}, is_on = ${isOn}, every = ${every}, after_low = ${afterLow}, time_zone = ${timeZone}, month_usd = ${monthUsd}::numeric, propose_from = ${proposeFrom}, limit_id = ${limitId}, set_by = ${by}, set_at = ${now},
          next_at = ${nextAt}, try_at = null, problem = null, version = version + 1
        where org_id = ${tx.orgId} and project_id = ${projectId} and runtime_id = ${runtimeId} and area = ${area} and agent = ${agent} and version = ${version} returning id`
  return row?.id ?? null
}

// ── what is due ──────────────────────────────────────────────────────────────

/** Low marks that no look has read are told every few minutes, so what was told before the last look says nothing. */
const lowIsDue = (tx: Tx, now: Date) => tx.fragment`
  (w.after_low is not null and coalesce(w.looked_at, '-infinity') < ${now}::timestamptz - interval '1 hour' and exists (
    select 1 from studio_runtime_agents a where a.org_id = w.org_id and a.runtime_id = w.runtime_id and a.area = w.area and a.package = w.package and a.agent = w.agent and a.low_waiting >= w.after_low and a.told_at > coalesce(w.looked_at, '-infinity')))`

export interface DueWatch {
  orgId: string
  id: string
}
/** Across organisations, those that wait the longest first: the clock says so, there are enough low marks, or an order of theirs is over. */
export function dueWatches(tx: Tx, now: Date, limit: number, without: Without = []): Promise<DueWatch[]> {
  return tx.named('studio.watches.due')<DueWatch>`
    select w.org_id as "orgId", w.id from studio_agent_watches w join organizations o on o.id = w.org_id and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null
      join studio_projects p on p.org_id = w.org_id and p.id = w.project_id and p.deleted_at is null
    where w.org_id <> all(${uuidList(tx, without)}) and ((w.is_on and coalesce(w.try_at, '-infinity') <= ${now}::timestamptz and (w.next_at <= ${now}::timestamptz or ${lowIsDue(tx, now)}))
      or exists (select 1 from studio_wrong_looks l join studio_runtime_orders r on r.org_id = l.org_id and r.id = l.id where l.org_id = w.org_id and l.watch_id = w.id and not l.is_counted and r.state not in ('waiting', 'taken'))
      or exists (select 1 from studio_improvements i join studio_runtime_orders r on r.org_id = i.org_id and r.id = i.id where i.org_id = w.org_id and i.watch_id = w.id and not i.is_counted and r.state not in ('waiting', 'taken')))
    order by w.next_at nulls first, w.org_id, w.id limit ${limit}`
}

/** Held until the end of the transaction. Null: another program is at it, or it is gone. */
export async function holdWatch(tx: OrgTx, id: string, now: Date): Promise<(WatchRow & { isDue: boolean }) | null> {
  const [held] = await tx.named('studio.watches.hold')<{ isDue: boolean; limitId: string | null }>`
    select limit_id as "limitId", is_on and coalesce(try_at, '-infinity') <= ${now}::timestamptz and coalesce(next_at <= ${now}::timestamptz or ${lowIsDue(tx, now)}, false) as "isDue"
    from studio_agent_watches w where org_id = ${tx.orgId} and id = ${id} for update of w skip locked`
  if (held?.limitId) await holdLimit(tx, held.limitId)
  const row = held && (await readWatch(tx, id, now))
  return row ? { ...row, isDue: held.isDue } : null
}

export interface OverOrder {
  id: string
  kind: 'look' | 'change'
  state: 'done' | 'failed' | 'stopped'
  failed: OrderFailure | null
  /** Of a look. */
  ended: 'all' | 'money' | 'no_model' | null
  /** Of a change. */
  groupId: string | null
}
/** Puts what its orders have cost that are over into the sum of their month, once. */
export async function countOver(tx: OrgTx, id: string): Promise<OverOrder[]> {
  return tx.named('studio.watches.count_over')<OverOrder>`
    with looks as (
      update studio_wrong_looks l set is_counted = true from studio_runtime_orders o
      where l.org_id = ${tx.orgId} and l.watch_id = ${id} and not l.is_counted and o.org_id = l.org_id and o.id = l.id and o.state not in ('waiting', 'taken')
      returning l.id, 'look' as kind, o.state, o.failed, l.ended, null::uuid as group_id, l.cost_usd, o.created_at
    ), changes as (
      update studio_improvements i set is_counted = true from studio_runtime_orders o
      where i.org_id = ${tx.orgId} and i.watch_id = ${id} and not i.is_counted and o.org_id = i.org_id and o.id = i.id and o.state not in ('waiting', 'taken')
      returning i.id, 'change' as kind, o.state, o.failed, null as ended, i.group_id, i.cost_usd, o.created_at
    ), of_all as (select * from looks union all select * from changes), sums as (
      insert into studio_watch_months (org_id, watch_id, project_id, month, usd)
      select w.org_id, w.id, w.project_id, date_trunc('month', b.created_at at time zone w.time_zone)::date, sum(b.cost_usd) from of_all b join studio_agent_watches w on w.org_id = ${tx.orgId} and w.id = ${id} group by 1, 2, 3, 4
      on conflict (org_id, watch_id, month) do update set usd = studio_watch_months.usd + excluded.usd
    )
    select id, kind, state, failed, ended, group_id as "groupId" from of_all order by created_at, id`
}

/** It was looked at now, and the clock says the next time. */
export async function putLooked(tx: OrgTx, { id, every, timeZone }: WatchRow, now: Date): Promise<void> {
  await tx.named('studio.watches.looked')`
    update studio_agent_watches set looked_at = ${now}, next_at = ${nextAfter(tx, now, every, timeZone)}, try_at = null, problem = null where org_id = ${tx.orgId} and id = ${id}`
}
/** The look of before still goes on: this time is left out. */
export async function leaveOut(tx: OrgTx, { id, every, timeZone }: WatchRow, now: Date): Promise<void> {
  await tx.named('studio.watches.leave_out')`update studio_agent_watches set next_at = ${nextAfter(tx, now, every, timeZone)} where org_id = ${tx.orgId} and id = ${id}`
}
/** No look runs, and why. It is still due, and tried again after `tryAt`. */
export async function putProblem(tx: OrgTx, id: string, problem: StudioWatchProblem, { tryAt, isDue = false }: { tryAt: Date | null; isDue?: boolean }): Promise<void> {
  await tx.named('studio.watches.problem')`
    update studio_agent_watches set problem = ${problem}, try_at = ${tryAt}, next_at = case when ${isDue} and is_on then least(next_at, ${tryAt}) else next_at end where org_id = ${tx.orgId} and id = ${id}`
}

/** Orders that Studio has begun by itself and that did not end, of all agents of a Runtime: the others there have to have room too. */
export async function openByItself(tx: OrgTx, runtimeId: string): Promise<number> {
  const [row] = await tx.named('studio.watches.open')<{ n: number }>`
    select count(*)::int as n from studio_runtime_orders o where o.org_id = ${tx.orgId} and o.runtime_id = ${runtimeId} and o.state in ('waiting', 'taken') and (
      exists (select 1 from studio_wrong_looks l where l.org_id = o.org_id and l.id = o.id and l.watch_id is not null) or exists (select 1 from studio_improvements i where i.org_id = o.org_id and i.id = o.id and i.watch_id is not null))`
  return row!.n
}

/** The worst finding of this agent for which a change can be tried by itself. */
export async function wantsChange(tx: OrgTx, { projectId, runtimeId, area, agent }: WatchPlace, from: readonly StudioSeverity[], tries: number): Promise<{ id: string; groupId: string } | null> {
  const [row] = await tx.named('studio.watches.wants_change')<{ id: string; groupId: string }>`
    select f.id, f.group_id as "groupId" from studio_findings f
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.runtime_id = ${runtimeId} and f.area = ${area} and f.agent = ${agent} and f.joined_into is null
      and f.state in ('new', 'seen', 'back') and f.cases > 1 and f.proposed_at is null and f.proposed_tries < ${tries} and f.severity = any(${textList(tx, from)})
      and not exists (select 1 from studio_improvements i join studio_runtime_orders o on o.org_id = i.org_id and o.id = i.id
        where i.org_id = f.org_id and i.project_id = f.project_id and i.group_id = f.group_id and o.state in ('waiting', 'taken'))
    order by array_position(array['critical', 'high', 'medium', 'low'], f.severity), f.cases desc, f.id limit 1 for update of f`
  return row ?? null
}

/** A change of this watch is being tried. */
export async function hasOpenChange(tx: OrgTx, id: string): Promise<boolean> {
  return (await tx.named('studio.watches.open_change')`
    select 1 from studio_improvements i join studio_runtime_orders o on o.org_id = i.org_id and o.id = i.id where i.org_id = ${tx.orgId} and i.watch_id = ${id} and not i.is_counted and o.state in ('waiting', 'taken') limit 1`).length > 0
}
