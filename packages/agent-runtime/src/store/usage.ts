/**
 * What the agents of an area cost each day, for whom and for which cost centre (OBS-3, #2049). The numbers are counted by a trigger in the
 * transaction that writes the record (migration 0125), and stay when the runs are deleted.
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { Decimal } from '../contracts/json.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'

/** From this moment on, what the area uses is counted. False: it was so already. What the record has from before is left to `countOldUsage`. */
export async function beginUsage(tx: AreaTx, { timeZone, at }: { timeZone: string; at: Date }): Promise<boolean> {
  return one(await sqlOf(tx)<{ isNew: boolean }>`select begin_usage(${tx.area}, ${timeZone}, ${at}) as "isNew"`)!.isNew
}

/** Counts the newest events of those that nobody has counted yet, `most` of them, and none from before the day `from`. True: there is more. */
export async function countOldUsage(tx: AreaTx, { from, most }: { from: string; most: number }): Promise<boolean> {
  return one(await sqlOf(tx)<{ more: boolean }>`select count_old_usage(${tx.area}, (select ${from}::text::date::timestamp at time zone time_zone from usage_areas where area_id = ${tx.area}), ${most}::int) as more`)!.more
}

/** The cost centres of an area as `cost_centre_of` in the database reads them. */
export interface CentreRules {
  all: string[]
  /** The first one that fits counts. */
  groups: Array<[group: string, centre: string]>
  /** Where the input of a case says its cost centre. */
  field?: string[]
  otherwise?: string
}

/** What the settings say from now on. When people are not to be named any more, what there is about each of them becomes one line for all of them. */
export async function setUsageRules(tx: AreaTx, { byPerson, centres, timeZone }: { byPerson: boolean; centres: CentreRules; timeZone: string }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`select set_usage_rules(${tx.area}, ${byPerson}, ${JSON.stringify(centres)}::text::jsonb)`
  await sql`update usage_areas set time_zone = ${timeZone} where area_id = ${tx.area} and time_zone <> ${timeZone}`
}

/** Somebody has left: nobody finds their name in what the area has used any more. The number that stands in its place. Null: nothing is counted here. */
export async function forgetUsagePerson(tx: AreaTx, personId: string, at: Date): Promise<number | null> {
  return one(await sqlOf(tx)<{ number: number | null }>`select forget_usage_person(${tx.area}, ${personId}, ${at}) as number`)!.number
}

/**
 * The runs of somebody who has left are those of their number too, for one of those who have left and are not done yet. False: there is nobody. It is a
 * transaction of its own, because the runs of years can be many and nobody who writes a call has to wait for them.
 */
export async function forgetRunPayer(tx: AreaTx): Promise<boolean> {
  return one(await sqlOf(tx)<{ done: number }>`select forget_run_payer(${tx.area}) as done`)!.done > 0
}

/** Those who are still named although their account is closed, or although somebody has said that they left and they have no role here any more. */
export async function listUsageLeavers(tx: AreaTx): Promise<string[]> {
  const rows = await sqlOf(tx)<{ id: string }>`
    select p.id from (select distinct payer from usage_lines where area_id = ${tx.area} and payer_kind = 'person') l join people p on p.id = l.payer
    where p.deactivated_at is not null or (not exists (select 1 from area_roles r where r.area_id = ${tx.area} and r.person_id = p.id)
      and exists (select 1 from area_events e where e.area_id = ${tx.area} and e.type = 'role.taken' and e.details ->> 'person' = p.id and e.details ->> 'hasLeft' = 'true'))
    order by p.id`
  return rows.map(({ id }) => id)
}

/** What has no use any more: days from before `keepFrom`, with what helps to count the months before `month`, and who had left in them. How many days went. */
export async function deleteOldUsage(tx: AreaTx, { keepFrom, month }: { keepFrom: string; month: string }): Promise<number> {
  const sql = sqlOf(tx)
  if ((await sql`select 1 from usage_areas where area_id = ${tx.area}`).length === 0) return 0
  await sql`select hold_usage(${tx.area}, true)`
  const days = await sql`delete from usage_days where area_id = ${tx.area} and day < ${keepFrom}::text::date returning 1 as ok`
  if (days.length > 0) await sql`delete from usage_lines l where l.area_id = ${tx.area} and not exists (select 1 from usage_days d where d.area_id = l.area_id and d.line = l.id)`
  // an event from the last seconds of a month can be written down in the next one
  await sql`delete from usage_runs where area_id = ${tx.area} and last_day < ${month}::text::date - 3`
  await sql`
    delete from usage_gone g using usage_areas a where g.area_id = ${tx.area} and a.area_id = g.area_id and a.left_before is null and g.runs_too
      and (g.at < (${month}::text::date - 3)::timestamp at time zone a.time_zone
        -- somebody who came back
        or exists (select 1 from area_roles r join people p on p.id = r.person_id where r.area_id = g.area_id and r.person_id = g.person_id and p.deactivated_at is null))`
  return days.length
}

// --- Reports ----------------------------------------------------------------------------------------------------------------------------------

export const USAGE_BY = ['package', 'agent', 'workflow', 'release', 'model', 'person', 'cost_centre', 'day', 'all'] as const
export type UsageBy = (typeof USAGE_BY)[number]
/** `people`: the area does not say who. `nobody`: a time, an event or a test began it. */
export type UsagePayerKind = 'person' | 'key' | 'gone' | 'people' | 'nobody'

export interface UsageSums {
  /** In US dollars, to the last digit that the record has. */
  costUsd: Decimal
  /** Runs that asked a model. One that asked two is in the line of each. */
  runs: number
  calls: number
  callsWithoutPrice: number
  /** With those from the cache. */
  tokensIn: number
  tokensCached: number
  tokensOut: number
  /** How often a tool was asked for. */
  tools: number
}

/** What a line is about. Only what the question groups by is there. */
export interface UsageLine extends UsageSums {
  payer: { kind: UsagePayerKind; /** Of the person or of the access key; of somebody who has left, their number. */ id: string; name: string | null; email: string | null } | null
  package: string | null
  workflow: string | null
  release: { id: string; version: string | null } | null
  /** Empty: the workflow itself used the tool. */
  agent: string | null
  /** Both empty: no model was asked before the tool. */
  connection: string | null
  model: string | null
  day: string | null
  /** Of a report by person or by cost centre, and of the whole one: each that is in the line, the dearest first. Empty text: none. */
  centres: string[]
  /** The same in the month before. Null for a day. */
  before: { costUsd: Decimal; runs: number } | null
  /** Only of a report by package. */
  across?: UsageAcross
}

/** What packages have used because others have called them (docs/agents/other-packages.md). It is in the line of the one that was called, and in no sum twice. */
export interface UsageAcross {
  /** What this package has used of others by calling them. It is in their lines and not in this one. */
  inOthers: { costUsd: Decimal; runs: number }
  /** The same for each of them, the dearest first. */
  others: UsageOfOther[]
  /** How much of this line the package has used because others have called it. */
  forOthers: { costUsd: Decimal; runs: number }
  /** The same for each of them. A call that goes on to a third package counts there for both above it, so these can be more than `forOthers`. */
  calledBy: UsageOfOther[]
}

export interface UsageOfOther {
  package: string
  costUsd: Decimal
  runs: number
}

export interface UsageReport {
  total: UsageSums
  before: { costUsd: Decimal; runs: number }
  lines: UsageLine[]
}

const COLUMNS = ['payer_kind', 'payer', 'package', 'workflow', 'release_id', 'agent', 'connection', 'model', 'cost_centre', 'day'] as const
type Column = (typeof COLUMNS)[number]
const GROUPS: Record<UsageBy, readonly Column[]> = {
  package: ['package'],
  agent: ['package', 'agent'],
  workflow: ['package', 'workflow'],
  release: ['package', 'release_id'],
  model: ['connection', 'model'],
  person: ['payer_kind', 'payer'],
  cost_centre: ['cost_centre'],
  day: ['day'],
  all: ['payer_kind', 'payer', 'package', 'workflow', 'release_id', 'agent', 'connection', 'model', 'cost_centre'],
}

type RawSums = Omit<UsageSums, 'tokensIn' | 'tokensCached' | 'tokensOut'> & { tokensIn: string; tokensCached: string; tokensOut: string }
const sumsOf = ({ costUsd, runs, calls, callsWithoutPrice, tokensIn, tokensCached, tokensOut, tools }: RawSums): UsageSums =>
  ({ costUsd, runs, calls, callsWithoutPrice, tokensIn: Number(tokensIn), tokensCached: Number(tokensCached), tokensOut: Number(tokensOut), tools })

/** Which of the counted runs belong to a line of this kind: each of them is in the line once. */
function runsOf(tx: AreaTx, by: UsageBy): SqlFragment {
  const part = partOf(tx)
  switch (by) {
    case 'agent': return part`d.agent_runs`
    case 'model': return part`d.model_runs`
    case 'day': return part`d.day_runs`
    case 'all': return part`d.both_runs`
    default: return part`d.runs`
  }
}

/** A month of the area, such as `2026-12`, by one thing. The dearest line first; the days in their order. */
export async function sumUsage(tx: AreaTx, { month, by }: { month: string; by: UsageBy }): Promise<UsageReport> {
  type Row = RawSums & Record<Column, string | null> & { isTotal: boolean; version: string | null; name: string | null; email: string | null; centres: string; costBefore: Decimal; runsBefore: number }
  const part = partOf(tx)
  const isIn = (column: Column): boolean => GROUPS[by].includes(column)
  const key = (column: Column, value: SqlFragment): SqlFragment => (isIn(column) ? value : part`null::text`)
  const [first, runs] = [part`${`${month}-01`}::text::date`, runsOf(tx, by)] as const
  const rows = all(await sqlOf(tx)<Row>`
    with days as (
      -- first by the number of the line, which is quick, and then by what stands in it. For a day, it does not matter which line that is
      select ${by === 'day' ? part`min(d.line)` : part`d.line`} as line, ${by === 'day' ? part`d.day` : part`null::date`} as on_day, coalesce(sum(d.usd) filter (where d.day >= ${first}), 0) as usd, coalesce(sum(d.runs) filter (where d.day >= ${first}), 0) as all_runs,
        coalesce(sum(${runs}) filter (where d.day >= ${first}), 0) as runs, coalesce(sum(d.calls) filter (where d.day >= ${first}), 0) as calls,
        coalesce(sum(d.calls_without_price) filter (where d.day >= ${first}), 0) as calls_without_price, coalesce(sum(d.tokens_in) filter (where d.day >= ${first}), 0) as tokens_in,
        coalesce(sum(d.tokens_cached) filter (where d.day >= ${first}), 0) as tokens_cached, coalesce(sum(d.tokens_out) filter (where d.day >= ${first}), 0) as tokens_out, coalesce(sum(d.tools) filter (where d.day >= ${first}), 0) as tools,
        coalesce(sum(d.usd) filter (where d.day < ${first}), 0) as usd_before, coalesce(sum(d.runs) filter (where d.day < ${first}), 0) as all_runs_before, coalesce(sum(${runs}) filter (where d.day < ${first}), 0) as runs_before,
        bool_or(d.day >= ${first}) as is_there
      from usage_days d where d.area_id = ${tx.area} and d.day >= (${first} - interval '1 month')::date and d.day < (${first} + interval '1 month')::date group by ${by === 'day' ? part`d.day` : part`d.line`}
    ), keyed as (
      select ${key('payer_kind', part`l.payer_kind`)} as payer_kind, ${key('payer', part`l.payer`)} as payer, ${key('package', part`l.package`)} as package, ${key('workflow', part`l.workflow`)} as workflow,
        ${key('release_id', part`l.release_id`)} as release_id, ${key('agent', part`l.agent`)} as agent, ${key('connection', part`l.connection`)} as connection, ${key('model', part`l.model`)} as model,
        ${key('day', part`to_char(d.on_day, 'YYYY-MM-DD')`)} as day, ${isIn('cost_centre') || by === 'person' ? part`l.cost_centre` : part`null::text`} as cost_centre, d.*
      from days d join usage_lines l on l.area_id = ${tx.area} and l.id = d.line
    ), centred as (
      -- a person can have more than one cost centre in a month
      select grouping(payer_kind)::int as level, payer_kind, payer, package, workflow, release_id, agent, connection, model, day, cost_centre, sum(usd) as usd, sum(all_runs) as all_runs, sum(runs) as runs, sum(calls) as calls,
        sum(calls_without_price) as calls_without_price, sum(tokens_in) as tokens_in, sum(tokens_cached) as tokens_cached, sum(tokens_out) as tokens_out, sum(tools) as tools,
        sum(usd_before) as usd_before, sum(all_runs_before) as all_runs_before, sum(runs_before) as runs_before, bool_or(is_there) as is_there
      from keyed group by grouping sets ((), (payer_kind, payer, package, workflow, release_id, agent, connection, model, day, cost_centre))
    ), lines as (
      select level = 1 as is_total, payer_kind, payer, package, workflow, release_id, agent, connection, model, day, coalesce(jsonb_agg(cost_centre order by usd desc, cost_centre) filter (where cost_centre is not null and is_there), '[]') as centres,
        sum(usd) as usd, sum(case when level = 1 then all_runs else runs end) as runs, sum(calls) as calls, sum(calls_without_price) as calls_without_price, sum(tokens_in) as tokens_in, sum(tokens_cached) as tokens_cached,
        sum(tokens_out) as tokens_out, sum(tools) as tools, sum(usd_before) as usd_before, sum(case when level = 1 then all_runs_before else runs_before end) as runs_before, bool_or(is_there) as is_there
      from centred group by 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, ${isIn('cost_centre') ? part`cost_centre` : part`level`}
    )
    , called as materialized (select p.id, shown_name(p) as name, p.email from people p where p.id in (select payer from lines where payer_kind = 'person'))
    select l.is_total as "isTotal", l.payer_kind, l.payer, l.package, l.workflow, l.release_id, l.agent, l.connection, l.model, l.day, null as cost_centre, l.centres::text as centres,
      r.version, coalesce(w.name, k.name) as name, w.email, trim_scale(coalesce(l.usd, 0))::text as "costUsd", coalesce(l.runs, 0)::int as runs, coalesce(l.calls, 0)::int as calls,
      coalesce(l.calls_without_price, 0)::int as "callsWithoutPrice", coalesce(l.tokens_in, 0)::text as "tokensIn", coalesce(l.tokens_cached, 0)::text as "tokensCached", coalesce(l.tokens_out, 0)::text as "tokensOut",
      coalesce(l.tools, 0)::int as tools, trim_scale(coalesce(l.usd_before, 0))::text as "costBefore", coalesce(l.runs_before, 0)::int as "runsBefore"
    from lines l left join releases r on r.area_id = ${tx.area} and r.id = l.release_id left join called w on l.payer_kind = 'person' and w.id = l.payer
      left join access_keys k on l.payer_kind = 'key' and k.area_id = ${tx.area} and k.id = l.payer
    where l.is_total or l.is_there
    order by l.is_total desc, l.day, l.usd desc, l.tokens_in desc, l.payer_kind, name, l.payer, l.package, l.workflow, l.release_id, l.agent, l.connection, l.model, centres`)
  const [total, ...lines] = rows as [Row, ...Row[]]
  const beforeOf = (row: Row) => ({ costUsd: row.costBefore, runs: row.runsBefore })
  const report: UsageReport = {
    total: sumsOf(total),
    before: beforeOf(total),
    lines: lines.map((row) => ({
      ...sumsOf(row),
      payer: row.payer_kind === null ? null : { kind: row.payer_kind as UsagePayerKind, id: row.payer!, name: row.name, email: row.email },
      package: row.package,
      workflow: row.workflow,
      release: row.release_id === null ? null : { id: row.release_id, version: row.version },
      agent: row.agent,
      connection: row.connection,
      model: row.model,
      day: row.day,
      centres: JSON.parse(row.centres) as string[],
      before: by === 'day' ? null : beforeOf(row),
    })),
  }
  return by === 'package' ? withOthers(report, await usageOfCalled(tx, month)) : report
}

/** `package` null: everything that `caller` has used of others. `caller` null: everything that the package has used for others. */
interface Called {
  package: string | null
  caller: string | null
  costUsd: Decimal
  runs: number
}

async function usageOfCalled(tx: AreaTx, month: string): Promise<Called[]> {
  return all(await sqlOf(tx)<Called>`
    with used as (
      select l.package, l.callers, sum(d.usd) as usd, sum(d.runs) as runs from usage_lines l join usage_days d on d.area_id = l.area_id and d.line = l.id
        where l.area_id = ${tx.area} and l.callers <> '' and d.day >= ${`${month}-01`}::text::date and d.day < (${`${month}-01`}::text::date + interval '1 month')::date
        group by 1, 2 having sum(d.calls) > 0 or sum(d.usd) > 0
    )
    select package, null as caller, trim_scale(sum(usd))::text as "costUsd", sum(runs)::int as runs from used group by 1
    union all select * from (
      select u.package, one.caller, trim_scale(sum(u.usd))::text, sum(u.runs)::int from used u cross join lateral unnest(string_to_array(u.callers, ' ')) one (caller) group by grouping sets ((1, 2), (2)) order by sum(u.usd) desc, 1, 2) each`)
}

function withOthers({ lines, ...report }: UsageReport, called: readonly Called[]): UsageReport {
  const nothing = { costUsd: '0', runs: 0 }
  const totalOf = (is: (one: Called) => boolean): { costUsd: Decimal; runs: number } => {
    const found = called.find(is)
    return found ? { costUsd: found.costUsd, runs: found.runs } : nothing
  }
  // a package can do all its work with others, and asks no model itself
  const without = called.flatMap(({ package: name, caller }) => (name === null && caller !== null && !lines.some((line) => line.package === caller) ? [caller] : []))
  const empty = without.map((name): UsageLine => ({
    payer: null, package: name, workflow: null, release: null, agent: null, connection: null, model: null, day: null, centres: [], before: nothing,
    ...nothing, calls: 0, callsWithoutPrice: 0, tokensIn: 0, tokensCached: 0, tokensOut: 0, tools: 0,
  }))
  return {
    ...report,
    lines: [...lines, ...empty].map((line) => ({
      ...line,
      across: {
        inOthers: totalOf((one) => one.package === null && one.caller === line.package),
        others: called.flatMap(({ caller, package: name, ...one }) => (caller === line.package && name !== null ? [{ package: name, ...one }] : [])),
        forOthers: totalOf((one) => one.caller === null && one.package === line.package),
        calledBy: called.flatMap(({ caller, package: name, ...one }) => (name === line.package && caller !== null ? [{ package: caller, ...one }] : [])),
      },
    })),
  }
}

export interface UsageMonths {
  timeZone: string
  /** Those with any use, the newest first, as `2026-12`. */
  months: string[]
  /** The record is not counted yet before this moment. Null: all of it is. */
  leftBefore: Date | null
  byPerson: boolean
}

/** Null: nothing is counted here. */
export async function usageMonths(tx: AreaTx): Promise<UsageMonths | null> {
  return one(
    await sqlOf(tx)<UsageMonths>`
      select a.time_zone as "timeZone", a.left_before as "leftBefore", a.by_person as "byPerson", array(
        select to_char(m, 'YYYY-MM') from (select min(day) as first, max(day) as last from usage_days where area_id = a.area_id) span, generate_series(date_trunc('month', span.first), span.last, interval '1 month') m
        where exists (select 1 from usage_days d where d.area_id = a.area_id and d.day >= m::date and d.day < (m + interval '1 month')::date) order by m desc) as months
      from usage_areas a where a.area_id = ${tx.area}`,
  )
}
