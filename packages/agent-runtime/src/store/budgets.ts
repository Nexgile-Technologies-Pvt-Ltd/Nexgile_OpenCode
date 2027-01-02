/**
 * Budgets for a day, a week and a month (ORG-2, #2054): what an area, a package, an agent, a person and an access key have used, and what the
 * runs at work have set aside. The numbers are counted by triggers in the transaction that writes the record (migration 0090). Hours and windows
 * that roll have sums of their own, by the hour and by the second (BLD-10, migration 0173).
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { Decimal, JsonObject } from '../contracts/json.ts'
import type { StudioShare } from './admin.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { VISITORS } from './public-agents.ts'

export type BudgetSubjectKind = 'area' | 'package' | 'agent' | 'person' | 'key'
export type BudgetWhat = 'money' | 'tokens' | 'runs'

/** Nobody asks for a budget for longer than a month, and a week can begin in the month before. */
const KEPT_DAYS = 62
/** The longest window that rolls has seven days, and its first hour may have begun up to an hour before. */
const KEPT_FINE_DAYS = 8
/** The month of a limit of a unit is counted by the hours of UTC, because its time zone can be another one than that of the area. */
const KEPT_LONG_DAYS = 33
const DAY = 86_400_000

/** Whether the days of this area are counted, and in its time zone. */
export async function hasCountedBudgetDays(tx: AreaTx): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from budget_areas b join areas a on a.id = b.area_id and a.time_zone = b.time_zone where b.area_id = ${tx.area}`).length > 0
}

/** Counts them from the record, from the day `from` on, unless another program did it a moment ago. Runs that write down what they use wait meanwhile. */
export async function countBudgetDays(tx: AreaTx, { timeZone, from, at, dearest }: { timeZone: string; from: string; at: Date; dearest: DearestPrice }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`select hold_budget_days(${tx.area}, true)`
  if (await hasCountedBudgetDays(tx)) return
  await sql`select count_budget_days(${tx.area}, ${timeZone}, ${from}::text::date, ${at}, ${dearest.input}::numeric, ${dearest.output}::numeric)`
  // while the part was off, runs began without being asked: they wait for nothing
  await sql`
    update budget_runs b set waits_budget = null, waits_subject = null, begun_at = s.begun_at from starts s
    where b.area_id = ${tx.area} and b.waits_budget is not null and s.area_id = b.area_id and s.run_id = b.run_id and s.begun_at is not null`
}

/** How far back the hours are needed. `minutes`: a month there begins in the middle of an hour of UTC, so its first minutes are needed too. */
export type FineReach = 'days' | 'month' | 'month_minutes'
const fineFrom = (at: Date, reach: FineReach): Date => new Date(at.getTime() - (reach === 'days' ? KEPT_FINE_DAYS : KEPT_LONG_DAYS) * DAY)

/** Whether the hours, the minutes and the seconds of this area are counted too, as far back as somebody needs them. */
export async function hasCountedBudgetTimes(tx: AreaTx, at: Date, reach: FineReach): Promise<boolean> {
  // a day less, because the oldest ones are deleted once a day
  return (await sqlOf(tx)`select 1 from budget_areas where area_id = ${tx.area} and fine_from <= ${new Date(fineFrom(at, reach).getTime() + DAY)}`).length > 0
}

/** Counts them from the record, as far back as a window can reach, unless another program did it a moment ago. The days have to be counted before. */
export async function countBudgetTimes(tx: AreaTx, { at, reach, dearest }: { at: Date; reach: FineReach; dearest: DearestPrice }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`select hold_budget_days(${tx.area}, true)`
  if (await hasCountedBudgetTimes(tx, at, reach)) return
  await sql`select count_budget_times(${tx.area}, ${fineFrom(at, 'days')}, ${dearest.input}::numeric, ${dearest.output}::numeric, ${fineFrom(at, reach)}, ${reach === 'month_minutes'})`
}

/** What calls count for whose price nobody knows: US dollars for a million tokens. */
export interface DearestPrice {
  input: Decimal
  output: Decimal
}

export async function setDearestPrice(tx: AreaTx, { input, output }: DearestPrice): Promise<void> {
  await sqlOf(tx)`update budget_areas set dearest_in = ${input}::numeric, dearest_out = ${output}::numeric where area_id = ${tx.area} and (dearest_in, dearest_out) is distinct from (${input}::numeric, ${output}::numeric)`
}

/** What no page shows any more. The record of the area keeps what was given, and which budget held something back. */
export async function deleteOldBudgetRows(tx: AreaTx, today: string, now: Date, reach: FineReach = 'days'): Promise<void> {
  const sql = sqlOf(tx)
  await sql`update budget_areas set fine_from = greatest(fine_from, ${fineFrom(now, reach)}) where area_id = ${tx.area} and fine_from is not null`
  await sql`
    delete from budget_times where area_id = ${tx.area}
      and at < case unit when 's' then ${fineFrom(now, 'days')}::timestamptz when 'm' then ${fineFrom(now, reach === 'month' ? 'days' : reach)}::timestamptz else ${fineFrom(now, reach)}::timestamptz end`
  await sql`delete from budget_turns where area_id = ${tx.area} and until < ${now}`
  await sql`delete from budget_rests where area_id = ${tx.area} and until < ${new Date(now.getTime() - DAY)}`
  await sql`delete from budget_days where area_id = ${tx.area} and day < ${today}::text::date - ${KEPT_DAYS}::int`
  await sql`delete from budget_marks where area_id = ${tx.area} and at < ${today}::text::date - ${KEPT_DAYS}::int`
  await sql`delete from budget_extras where area_id = ${tx.area} and given_at < ${today}::text::date - ${KEPT_DAYS}::int`
}

/** The hours that are over get one part each: nobody writes to them side by side any more, and a look at seven days reads them again and again. */
export async function gatherBudgetHours(tx: AreaTx, now: Date): Promise<void> {
  const sql = sqlOf(tx)
  await sql`select hold_budget_days(${tx.area}, false)`
  await sql`
    with gone as (
      delete from budget_times where area_id = ${tx.area} and unit = 'h' and at < ${new Date(now.getTime() - 2 * HOUR)} and part <> 0 returning kind, subject, at, usd, guessed_usd, tokens, runs
    )
    insert into budget_times as d (area_id, kind, subject, unit, at, part, usd, guessed_usd, tokens, runs)
      select ${tx.area}, kind, subject, 'h', at, 0, sum(usd), sum(guessed_usd), sum(tokens), sum(runs) from gone group by kind, subject, at order by kind, subject, at
    on conflict (area_id, kind, subject, unit, at, part) do update set usd = d.usd + excluded.usd, guessed_usd = d.guessed_usd + excluded.guessed_usd, tokens = d.tokens + excluded.tokens, runs = d.runs + excluded.runs`
}

// --- What runs may use ------------------------------------------------------------------------------------------------------------------------

/** The most that a run, or one agent in it, may use by the limits of its package. */
export interface MostUse {
  usd: Decimal
  tokens: number
}

export interface NewBudgetRun {
  runId: string
  package: string
  personId: string | null
  accessKey: string | null
  /** The packages of the runs above, of a run with which another package was called. Nothing for one that somebody or something started. */
  callers?: readonly string[]
  most: MostUse
  /** Each agent that the run can ask, by its id. */
  agents: Readonly<Record<string, MostUse>>
  at: Date
  until: Date | null
}

/** The budget for which a run waits, with whose it is when the budget is for each person or each key. */
export interface WaitsFor {
  budget: string
  subject: string
  /** What the budget held in that moment. */
  said: JsonObject
}

export async function addBudgetRun(tx: AreaTx, run: NewBudgetRun, waits: WaitsFor | null = null): Promise<void> {
  const agents = Object.fromEntries(Object.entries(run.agents).map(([id, { usd, tokens }]) => [id, { usd, tokens }]))
  await sqlOf(tx)`
    insert into budget_runs (area_id, run_id, package, person_id, access_key, asked_at, until, most_usd, most_tokens, agents, callers, waits_budget, waits_subject, waits)
    values (${tx.area}, ${run.runId}, ${run.package}, ${run.personId}, ${run.accessKey}, ${run.at}, ${run.until}, ${run.most.usd}::numeric, ${run.most.tokens}, ${JSON.stringify(agents)}::text::jsonb,
      array(select jsonb_array_elements_text(${JSON.stringify(run.callers ?? [])}::text::jsonb)), ${waits?.budget ?? null}, ${waits?.subject ?? null}, ${waits ? JSON.stringify(waits.said) : null}::text::jsonb)
    on conflict (area_id, run_id) do nothing`
}

/** These runs begin: what they may use is set aside, and each counts as a run of today. */
export async function beginBudgetRuns(tx: AreaTx, runIds: readonly string[], at: Date): Promise<void> {
  if (runIds.length > 0) await sqlOf(tx)`select begin_budget_runs(${tx.area}, array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)), ${at})`
}

/** Each of these runs waits for a budget from now on, or for another one than before. */
export async function waitForBudgets(tx: AreaTx, runs: ReadonlyArray<{ runId: string } & WaitsFor>): Promise<void> {
  if (runs.length === 0) return
  await sqlOf(tx)`
    update budget_runs b set waits_budget = w.budget, waits_subject = w.subject, waits = w.said from jsonb_to_recordset(${JSON.stringify(runs)}::text::jsonb) as w ("runId" text, budget text, subject text, said jsonb)
    where b.area_id = ${tx.area} and b.run_id = w."runId" and b.begun_at is null`
}

/** Whoever stands in the line of a limit that Studio divides reads why, and until when, as it is now: a larger share did not come after all, or can come. */
export async function tellWaitingRuns(tx: AreaTx, { budget, subject, said }: WaitsFor): Promise<void> {
  await sqlOf(tx)`
    update budget_runs set waits = ${JSON.stringify(said)}::text::jsonb
    where area_id = ${tx.area} and waits_budget = ${budget} and waits_subject = ${subject} and begun_at is null and waits -> 'share' is distinct from ${JSON.stringify(said)}::text::jsonb -> 'share'`
}

/** Whoever asks whether a run may begin does it alone in its area, until the end of the transaction. */
export async function holdBudgets(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`budgets:${tx.area}`}, 0))`
}

// --- What a budget holds ----------------------------------------------------------------------------------------------------------------------

export interface BudgetAsked {
  id: string
  kind: BudgetSubjectKind
  /** As in `budget_days`. */
  subject: string
  /** Of the budget for all other packages: those that have one of their own. */
  without?: readonly string[]
  /** Of the budget of a unit in Studio: the packages that belong to it. */
  those?: readonly string[]
  what: BudgetWhat
  /** The first and the last day of its window, and the name of the window. */
  from: string
  to: string
  window: string
  /** Of an hour and of a window that rolls: only what was used after this moment. It is read to the second, and from and to say nothing. */
  since?: Date
}

// --- Limits of units over all areas -----------------------------------------------------------------------------------------------------------

/**
 * A limit of a unit in Studio is one for all areas of this Runtime. `read` sees the budgets of all of them, one after the other in the whole Runtime,
 * and writes nothing: whoever calls it makes one sum of what it reads, and shows no row of another area.
 */
export async function overAreas<T>(tx: AreaTx, read: () => Promise<T>): Promise<T> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended('budget_units', 0)), set_config('agent_runtime.area_id', '*', true)`
  const result = await read()
  await sqlOf(tx)`select set_config('agent_runtime.area_id', ${tx.area}, true)`
  return result
}

/** The shares of this Runtime in the limits of units, as Studio said last, and when Studio was heard last. */
export async function readStudioShares(tx: AreaTx): Promise<{ shares: Readonly<Record<string, StudioShare>>; wanted: Readonly<Record<string, WantedShare>>; heardAt: Date | null }> {
  const row = one(await sqlOf(tx)<{ shares: string; wanted: string; heardAt: Date | null }>`select shares::text as shares, shares_wanted::text as wanted, heard_at as "heardAt" from studio_link`)
  return row ? { shares: JSON.parse(row.shares) as Record<string, StudioShare>, wanted: JSON.parse(row.wanted) as Record<string, WantedShare>, heardAt: row.heardAt } : { shares: {}, wanted: {}, heardAt: null }
}

/** Somebody waits for a larger share than the one with this number. */
export interface WantedShare {
  number: number
  /** Milliseconds. */
  since: number
}
/** The first one says since when, for every program. What was said before `oldest` is forgotten. */
export async function wantLargerShare(tx: AreaTx, limit: string, { number, since }: WantedShare, oldest: number): Promise<void> {
  await sqlOf(tx)`
    update studio_link set shares_wanted = shares_wanted || jsonb_build_object(${limit}::text, jsonb_build_object('number', ${number}::int, 'since', ${since}::bigint))
    where ((shares_wanted #>> array[${limit}, 'number'])::int = ${number} and (shares_wanted #>> array[${limit}, 'since'])::bigint between ${oldest} and ${since}) is not true`
}

/** What whoever waits for these budgets needs next: the first runs in the line, and whether steps wait before a call. */
export async function readBudgetNeeds(tx: AreaTx, budgets: ReadonlyArray<{ id: string; what: BudgetWhat }>, now: Date, areas: readonly string[]): Promise<Array<{ line: Decimal; resting: number }>> {
  return all(await sqlOf(tx)<{ line: Decimal; resting: number }>`
    select coalesce((select sum(n) from (select case b.what when 'money' then r.most_usd when 'tokens' then r.most_tokens else 1 end as n from budget_runs r
        where ${areaIs(tx, partOf(tx)`r.area_id`, areas)} and r.waits_budget = b.id and r.begun_at is null and (r.until is null or r.until > ${now}) order by r.asked_at limit ${NEXT_IN_LINE}) one), 0)::text as line,
      (select count(*)::int from budget_rests w where ${areaIs(tx, partOf(tx)`w.area_id`, areas)} and w.budget = b.id and w.until > ${now}) as resting
    from jsonb_to_recordset(${JSON.stringify(budgets.map((one, place) => ({ ...one, place })))}::text::jsonb) as b (id text, what text, place int) order by b.place`)
}
const NEXT_IN_LINE = 20

/** Everything in the unit of the budget: US dollars, tokens or runs. */
export interface BudgetNumbers {
  id: string
  subject: string
  used: Decimal
  /** The part of it that is for calls whose price nobody knows. */
  guessed: Decimal
  /** What the runs at work may still use. */
  held: Decimal
  /** What somebody gave on top, for this window. */
  more: Decimal
  /** Somebody waits for it already. */
  hasLine: boolean
  /** Runs of it that are at work, and do not wait for a budget in the middle. */
  working: number
}

/** What `b` counts in a row of `budget_days`, or of one of the finer tables. */
const counted = (tx: AreaTx): SqlFragment => partOf(tx)`sum(case b.what when 'money' then d.usd + d.guessed_usd when 'tokens' then d.tokens else d.runs end) as used, sum(case b.what when 'money' then d.guessed_usd else 0 end) as guessed`

/** The areas that count: that of the transaction, or for a limit of a unit in Studio all of them (`overAreas`). */
type Areas = readonly string[] | undefined
const areaIs = (tx: AreaTx, column: SqlFragment, areas: Areas): SqlFragment => (areas ? partOf(tx)`${column} = any(string_to_array(${areas.join(' ')}, ' '))` : partOf(tx)`${column} = ${tx.area}`)

/**
 * The rows `d` in which the use of the window of `b` stands: those of its days; or for an hour and for a window that rolls, the hours that lie in it as
 * a whole, the minutes of the hour in which it begins, and the seconds of its first minute.
 */
const usesOf = (tx: AreaTx, kind: SqlFragment, which: SqlFragment, areas?: Areas): SqlFragment => partOf(tx)`(
  select d.subject, d.usd, d.guessed_usd, d.tokens, d.runs from budget_days d where b.since is null and ${areaIs(tx, partOf(tx)`d.area_id`, areas)} and d.kind = ${kind} and d.day between b."from" and b."to" and ${which}
  union all select d.subject, d.usd, d.guessed_usd, d.tokens, d.runs from budget_times d where b.since is not null and ${areaIs(tx, partOf(tx)`d.area_id`, areas)} and d.kind = ${kind} and d.unit = 'h' and d.at >= b.hours and ${which}
  union all select d.subject, d.usd, d.guessed_usd, d.tokens, d.runs from budget_times d where b.since is not null and ${areaIs(tx, partOf(tx)`d.area_id`, areas)} and d.kind = ${kind} and d.unit = 'm' and d.at >= b.minutes and d.at < b.hours and ${which}
  union all select d.subject, d.usd, d.guessed_usd, d.tokens, d.runs from budget_times d where b.since is not null and ${areaIs(tx, partOf(tx)`d.area_id`, areas)} and d.kind = ${kind} and d.unit = 's' and d.at > b.since and d.at < b.minutes and ${which}) d`

/** What a run `r` of `budget_runs` may still use, in the unit of the budget `b`. A budget of runs has them in its days already. */
const left = (tx: AreaTx): SqlFragment => partOf(tx)`case
  when b.what = 'runs' then 0
  when b.kind = 'agent' then greatest(0, case b.what
    when 'money' then (r.agents #>> array[split_part(b.subject, '/', 2), 'usd'])::numeric - coalesce((r.agents #>> array[split_part(b.subject, '/', 2), 'usedUsd'])::numeric, 0)
    else (r.agents #>> array[split_part(b.subject, '/', 2), 'tokens'])::numeric - coalesce((r.agents #>> array[split_part(b.subject, '/', 2), 'usedTokens'])::numeric, 0) end)
  when b.what = 'money' then greatest(0, r.most_usd - r.used_usd)
  else greatest(0, r.most_tokens - r.used_tokens) end`

/** Whether the budget `b` for packages is about this one. */
const isOf = (tx: AreaTx, name: SqlFragment): SqlFragment => partOf(tx)`case when b.those is not null then b.those ? ${name} when b.without is not null then not b.without ? ${name} else b.subject = ${name} end`

/**
 * What packages have used because others called them, in a row of `called`. With a budget that is about the caller and not about the one that was
 * called, it belongs to the caller as well. The run itself is none of its own; and when the budget is about both, the call is no second run.
 */
const calledToo = (tx: AreaTx, areas: Areas): SqlFragment => partOf(tx)`
  select case b.what when 'runs' then case when c.own then - c.runs else 0 end when 'money' then case when c.own then 0 else c.usd + c.guessed_usd end else case when c.own then 0 else c.tokens end end as used,
    case when b.what = 'money' and not c.own then c.guessed_usd else 0 end as guessed
  from (
    select d.usd, d.guessed_usd, d.tokens, d.runs, ${isOf(tx, partOf(tx)`p.names[1]`)} as own, (select bool_or(${isOf(tx, partOf(tx)`one`)}) from unnest(p.names[2:]) one) as calls
    from ${usesOf(tx, partOf(tx)`'called'`, partOf(tx)`b.kind = 'package'`, areas)} cross join lateral (select string_to_array(d.subject, ' ') as names) p
  ) c where c.calls`

const MINUTE = 60_000
const HOUR = 3_600_000
/** Where the reading of a window begins that is read to the second: a second counts until all of it has left, and what lies in the window as a whole has its sum. */
function fineOf(since: Date | undefined): { since: Date | null; minutes: Date | null; hours: Date | null } {
  const next = (ms: number): Date | null => (since ? new Date(Math.ceil(since.getTime() / ms) * ms) : null)
  return { since: since ? new Date(since.getTime() - 1000) : null, minutes: next(MINUTE), hours: next(HOUR) }
}

/** Of a run `r` that waits for a budget in the middle, nothing is set aside meanwhile. */
const rests = (tx: AreaTx, now: Date): SqlFragment => partOf(tx)`exists (select 1 from budget_rests w where w.area_id = r.area_id and (w.first_run = r.run_id or w.run_id = r.run_id) and w.until > ${now})`

/** What is set aside for the runs at work of the budget `b`, and how many these are. */
const heldOf = (tx: AreaTx, now: Date, areas: Areas): SqlFragment => partOf(tx)`
      cross join lateral (select coalesce(sum(${left(tx)}), 0) as held, count(*)::int as working from budget_runs r where ${areaIs(tx, partOf(tx)`r.area_id`, areas)} and r.working > 0 and (r.until is null or r.until > ${now}) and not ${rests(tx, now)}
        and case b.kind when 'area' then r.callers = '{}' when 'person' then r.callers = '{}' and r.person_id = b.subject when 'key' then r.callers = '{}' and r.access_key = b.subject
          when 'agent' then r.package = split_part(b.subject, '/', 1) and r.agents ? split_part(b.subject, '/', 2)
          -- what another package calls is a part of what it may use itself
          else ${isOf(tx, partOf(tx)`r.package`)} and not exists (select 1 from unnest(r.callers) one where ${isOf(tx, partOf(tx)`one`)}) end) h`

export async function readBudgets(tx: AreaTx, asked: readonly BudgetAsked[], now: Date, { usedAlone = false, areas }: { /** Before a call of a model: what is set aside for whole runs says nothing there, so nobody looks for it. */ usedAlone?: boolean; areas?: readonly string[] } = {}): Promise<BudgetNumbers[]> {
  if (asked.length === 0) return []
  // it is read before each call of a model, where every part of it takes time: only those stand in it that one of these budgets needs
  const uses = [
    ...(asked.some(({ without, those }) => !without && !those) ? [partOf(tx)`b.without is null and b.those is null and d.subject = b.subject`] : []),
    ...(asked.some(({ without }) => without) ? [partOf(tx)`b.without is not null and not b.without ? d.subject`] : []),
    ...(asked.some(({ those }) => those) ? [partOf(tx)`b.those is not null and b.those ? d.subject`] : []),
  ].map((which) => partOf(tx)`select ${counted(tx)} from ${usesOf(tx, partOf(tx)`b.kind`, which, areas)}`)
  if (asked.some(({ kind }) => kind === 'package')) uses.push(calledToo(tx, areas))
  return all(await sqlOf(tx)<BudgetNumbers>`
    select b.id, b.subject, trim_scale(u.used)::text as used, trim_scale(u.guessed)::text as guessed, trim_scale(x.more)::text as more, ${usedAlone
      ? partOf(tx)`'0' as held, 0 as working, false as "hasLine"`
      : partOf(tx)`trim_scale(h.held)::text as held, h.working, coalesce((select true from budget_runs w where ${areaIs(tx, partOf(tx)`w.area_id`, areas)} and w.waits_budget = b.id and w.waits_subject = b.subject limit 1), false) as "hasLine"`}
    from jsonb_to_recordset(${JSON.stringify(asked.map((one, place) => ({ ...one, ...fineOf(one.since), place })))}::text::jsonb) as b (id text, kind text, subject text, without jsonb, those jsonb, what text, "from" date, "to" date, "window" text, since timestamptz, minutes timestamptz, hours timestamptz, place int)
      cross join lateral (select coalesce(sum(used), 0) as used, coalesce(sum(guessed), 0) as guessed from (
        ${uses.reduce((all, one) => partOf(tx)`${all} union all ${one}`)}
      ) one) u
      ${usedAlone ? partOf(tx)`` : heldOf(tx, now, areas)}
      cross join lateral (select coalesce(sum(e.amount), 0) as more from budget_extras e where e.area_id = ${tx.area} and e.budget = b.id and e."window" = b."window" and e.what = b.what and e.subject in ('', b.subject) and (e.ends_at is null or e.ends_at > ${now})) x
    order by b.place`)
}

/**
 * When so much of what a window that rolls holds has left it: the first moment at which that is so. Null: also all of it together is not so much. It is
 * asked only when something is held back, because it goes through the window.
 */
export async function whenSoMuchHasLeft(tx: AreaTx, asked: BudgetAsked & { since: Date }, { amount, lengthMs, areas }: { amount: Decimal; lengthMs: number; areas?: readonly string[] }): Promise<Date | null> {
  const b = partOf(tx)`jsonb_to_record(${JSON.stringify({ ...asked, ...fineOf(asked.since) })}::text::jsonb) as b (kind text, subject text, without jsonb, those jsonb, what text, since timestamptz, minutes timestamptz, hours timestamptz)`
  const used = partOf(tx)`case b.what when 'money' then d.usd + d.guessed_usd when 'tokens' then d.tokens else d.runs end`
  const own = (kind: SqlFragment): SqlFragment => partOf(tx)`${areaIs(tx, partOf(tx)`d.area_id`, areas)} and d.kind = ${kind} and case when b.without is not null then not b.without ? d.subject when b.those is not null then b.those ? d.subject else d.subject = b.subject end`
  const kind = partOf(tx)`b.kind`
  // the hour in which it is so. A package that others call counts here only for itself: then the moment is too late by little, and nobody begins too early
  const rows = all(await sqlOf(tx)<{ hour: Date; enough: boolean; before: Decimal }>`
    select hour, coalesce(sum(used) over (order by hour rows between unbounded preceding and 1 preceding), 0)::text as before, sum(used) over (order by hour) >= ${amount}::numeric as enough
    from (select hour, sum(used) as used from (
      select date_trunc('hour', d.at, 'UTC') as hour, ${used} as used from ${b}, budget_times d where ${own(kind)} and d.unit = 's' and d.at > b.since and d.at < b.hours
      union all select d.at, ${used} from ${b}, budget_times d where ${own(kind)} and d.unit = 'h' and d.at >= b.hours) one group by hour) two order by hour`)
  const found = rows.find(({ enough }) => enough)
  if (!found) return null
  const row = one(await sqlOf(tx)<{ at: Date }>`
    select at from (select d.at, sum(sum(${used})) over (order by d.at) as so_far from ${b}, budget_times d
      where ${own(kind)} and d.unit = 's' and d.at > b.since and d.at >= ${found.hour} and d.at < ${new Date(found.hour.getTime() + HOUR)} group by d.at) one
    where so_far + ${found.before}::numeric >= ${amount}::numeric order by at limit 1`)
  // a second leaves when all of it is over
  return row && new Date(row.at.getTime() + 1000 + lengthMs)
}

/** Of a budget for each person or each key: those who have used the most in its window, and how many have used anything. */
export async function readBudgetSubjects(tx: AreaTx, asked: Pick<BudgetAsked, 'kind' | 'what' | 'from' | 'to' | 'since'>, { without = [], least = '0', limit }: { /** These are left out. */ without?: readonly string[]; least?: Decimal; limit: number }): Promise<Array<{ subject: string; used: Decimal; of: number }>> {
  return all(await sqlOf(tx)<{ subject: string; used: Decimal; of: number }>`
    select d.subject, trim_scale(d.used)::text as used, count(*) over ()::int as "of" from (
      select d.subject, sum(case b.what when 'money' then d.usd + d.guessed_usd when 'tokens' then d.tokens else d.runs end) as used
      from jsonb_to_record(${JSON.stringify({ ...asked, ...fineOf(asked.since) })}::text::jsonb) as b (kind text, what text, "from" date, "to" date, since timestamptz, minutes timestamptz, hours timestamptz) cross join lateral ${usesOf(tx, partOf(tx)`b.kind`, partOf(tx)`d.subject <> all(array(select jsonb_array_elements_text(${JSON.stringify(without)}::text::jsonb)))`)} group by d.subject) d
    where d.used > 0 and d.used >= ${least}::numeric and not (${asked.kind} = 'person' and starts_with(d.subject, ${`${VISITORS}:`})) order by d.used desc, d.subject limit ${limit}`)
}

// --- Who waits --------------------------------------------------------------------------------------------------------------------------------

export interface BudgetLine {
  budget: string
  subject: string
  waiting: number
  /** When the first of them was asked for. */
  since: Date
}

export async function listBudgetLines(tx: AreaTx): Promise<BudgetLine[]> {
  return all(await sqlOf(tx)<BudgetLine>`
    select waits_budget as budget, waits_subject as subject, count(*)::int as waiting, min(asked_at) as since from budget_runs
    where area_id = ${tx.area} and waits_budget is not null group by waits_budget, waits_subject order by 1, 2`)
}

/** Runs that wait, by their ids, the one first that was asked for first. One that `listUnknownRuns` has is not among them. */
export async function listWaitingRuns(tx: AreaTx, runIds: readonly string[]): Promise<NewBudgetRun[]> {
  if (runIds.length === 0) return []
  const rows = await sqlOf(tx)<Omit<NewBudgetRun, 'most' | 'agents'> & { usd: Decimal; tokens: string; agents: string }>`
    select run_id as "runId", package, person_id as "personId", access_key as "accessKey", asked_at as at, until, most_usd::text as usd, most_tokens::text as tokens, agents::text as agents
    from budget_runs where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) order by asked_at, run_id`
  return rows.map(({ usd, tokens, agents, ...row }) => ({ ...row, most: { usd, tokens: Number(tokens) }, agents: JSON.parse(agents) as Record<string, MostUse> }))
}

/** Runs that wait and were asked for before the area had budgets, or by an older program: nobody has written down what they may use. */
export async function listUnknownRuns(tx: AreaTx, limit: number): Promise<Array<Pick<NewBudgetRun, 'runId' | 'package' | 'personId' | 'accessKey' | 'at' | 'until'> & { workflow: string; releaseDigest: string }>> {
  return all(await sqlOf(tx)<Pick<NewBudgetRun, 'runId' | 'package' | 'personId' | 'accessKey' | 'at' | 'until'> & { workflow: string; releaseDigest: string }>`
    select r.id as "runId", r.package, r.workflow, l.digest as "releaseDigest", p.person_id as "personId", p.access_key as "accessKey", s.asked_at as at, r.deadline_at as until
    from starts s join runs r on r.area_id = s.area_id and r.id = s.run_id join releases l on l.area_id = r.area_id and l.id = r.release_id cross join lateral payer_of_run(r.area_id, r.id) p
    where s.area_id = ${tx.area} and s.begun_at is null and s.given_at is null and r.ended_at is null and not exists (select 1 from budget_runs b where b.area_id = s.area_id and b.run_id = s.run_id)
    order by s.asked_at, s.run_id limit ${limit}`)
}

/** What a run waits for, or has waited for, before its first step. Null: for no budget. */
export async function budgetWaitOf(tx: AreaTx, runId: string): Promise<{ budget: string | null; said: JsonObject; askedAt: Date; begunAt: Date | null } | null> {
  const row = one(await sqlOf(tx)<{ budget: string | null; said: string; askedAt: Date; begunAt: Date | null }>`
    select waits_budget as budget, waits::text as said, asked_at as "askedAt", begun_at as "begunAt" from budget_runs where area_id = ${tx.area} and run_id = ${runId} and waits is not null`)
  return row && { ...row, said: JSON.parse(row.said) as JsonObject }
}

// --- Before each call of a model ----------------------------------------------------------------------------------------------------------------

/** For whom a run counts: the packages above it, and whoever began it all. */
export interface PayerOfRun {
  firstRun: string
  package: string
  /** Those of the runs above, without its own. */
  callers: string[]
  personId: string | null
  accessKey: string | null
  /** The run is a test: somebody has started it to see how it ends. */
  isTest: boolean
}

export async function payerOf(tx: AreaTx, runId: string): Promise<PayerOfRun | null> {
  const row = one(await sqlOf(tx)<Omit<PayerOfRun, 'callers'> & { callers: string }>`
    select a.ids[cardinality(a.ids)] as "firstRun", a.packages[1] as package, to_jsonb(array_remove(a.packages, a.packages[1]))::text as callers, p.person_id as "personId", p.access_key as "accessKey",
      (select r.is_test from runs r where r.area_id = ${tx.area} and r.id = ${runId}) as "isTest"
    from runs_above(${tx.area}, ${runId}) a cross join lateral payer_of_run(${tx.area}, a.ids[cardinality(a.ids)]) p where a.ids is not null`)
  return row && { ...row, callers: JSON.parse(row.callers) as string[] }
}

export interface BudgetTurn {
  runId: string
  /** The step as it is named in `addBudgetRest`. */
  step: string
  /** The key of the step in which the call is made. */
  callKey: string
  /** Each budget that it has asked, with whose it is. */
  budgets: readonly string[]
  most: MostUse
  at: Date
  until: Date
}

/**
 * Whoever asks before a call of a model does it alone in its area, until the end of the transaction. Starts do not wait for it. To plan the reading of the
 * budgets anew each time takes five times as long as to read them, and every plan for it is the same.
 */
export async function holdBudgetTurns(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`select set_config('plan_cache_mode', 'force_generic_plan', true), pg_advisory_xact_lock(hashtextextended(${`budget_turns:${tx.area}`}, 0))`
}

/** The calls that are on their way for a budget, and the steps that wait for it before a call. */
export interface BudgetTurns {
  calls: number
  usd: Decimal
  tokens: number
  resting: number
}

/** For each of these budgets, without this call itself. */
export async function countBudgetTurns(tx: AreaTx, budgets: readonly string[], but: { runId: string; callKey: string }, now: Date, areas?: readonly string[]): Promise<BudgetTurns[]> {
  return all(await sqlOf(tx)<BudgetTurns>`
    select (select count(*)::int from budget_rests w join runs r on r.area_id = w.area_id and r.id = w.run_id where ${areaIs(tx, partOf(tx)`w.area_id`, areas)} and w.until > ${now} and r.ended_at is null and w.budget = split_part(b.name, ' ', 1) and w.subject = substring(b.name from position(' ' in b.name) + 1)) as resting,
      count(t.run_id)::int as calls, coalesce(sum(t.most_usd), 0)::text as usd, coalesce(sum(t.most_tokens), 0)::float8 as tokens
    from jsonb_array_elements_text(${JSON.stringify(budgets)}::text::jsonb) with ordinality b (name, place)
      left join budget_turns t on ${areaIs(tx, partOf(tx)`t.area_id`, areas)} and t.until > ${now} and b.name = any (t.budgets) and (t.area_id, t.run_id, t.call_key) <> (${tx.area}, ${but.runId}, ${but.callKey})
    group by b.place, b.name order by b.place`)
}

/** This call goes now. After a stop of the program the same one takes its place again. */
export async function addBudgetTurn(tx: AreaTx, { runId, step, callKey, budgets, most, at, until }: BudgetTurn): Promise<{ isResting: boolean }> {
  return one(await sqlOf(tx)<{ isResting: boolean }>`
    insert into budget_turns (area_id, run_id, call_key, budgets, most_usd, most_tokens, at, until)
    values (${tx.area}, ${runId}, ${callKey}, array(select jsonb_array_elements_text(${JSON.stringify(budgets)}::text::jsonb)), ${most.usd}::numeric, ${most.tokens}, ${at}, ${until})
    on conflict (area_id, run_id, call_key) do update set budgets = excluded.budgets, most_usd = excluded.most_usd, most_tokens = excluded.most_tokens, at = excluded.at, until = excluded.until
    returning exists (select 1 from budget_rests w where w.area_id = ${tx.area} and w.run_id = ${runId} and w.step = ${step}) as "isResting"`)!
}

/**
 * The call is over. Most of the time the record has taken it away already. Tells whether somebody of the area may wait before a call. When it was still there, that is a yes: somebody who
 * begins to wait right now has seen it on its way, and is seen only after this transaction.
 */
export async function endBudgetTurn(tx: AreaTx, { runId, callKey }: { runId: string; callKey: string }): Promise<boolean> {
  return (await sqlOf(tx)`
    with gone as (delete from budget_turns where area_id = ${tx.area} and run_id = ${runId} and call_key = ${callKey} returning 1)
    select 1 from gone union all (select 1 from budget_rests where area_id = ${tx.area} limit 1)`).length > 0
}

/** A step that waits before a call of a model. */
export interface BudgetRest extends WaitsFor {
  runId: string
  step: string
  firstRun: string
  since: Date
  until: Date
}

export async function addBudgetRest(tx: AreaTx, { runId, step, firstRun, budget, subject, said, since, until }: BudgetRest): Promise<void> {
  await sqlOf(tx)`
    insert into budget_rests (area_id, run_id, step, first_run, budget, subject, said, since, until) values (${tx.area}, ${runId}, ${step}, ${firstRun}, ${budget}, ${subject}, ${JSON.stringify(said)}::text::jsonb, ${since}, ${until})
    on conflict (area_id, run_id, step) do update set budget = excluded.budget, subject = excluded.subject, said = excluded.said, until = excluded.until, woken_at = null`
}

export async function endBudgetRest(tx: AreaTx, { runId, step }: { runId: string; step: string }): Promise<void> {
  await sqlOf(tx)`delete from budget_rests where area_id = ${tx.area} and run_id = ${runId} and step = ${step}`
}

/** What a run in the middle waits for before a call of a model: itself, or one that it has started. The step that has waited the longest comes first. */
export async function budgetRestOf(tx: AreaTx, runId: string): Promise<{ said: JsonObject; since: Date } | null> {
  const row = one(await sqlOf(tx)<{ said: string; since: Date }>`
    select w.said::text as said, w.since from budget_rests w join runs r on r.area_id = w.area_id and r.id = w.run_id where w.area_id = ${tx.area} and (w.run_id = ${runId} or w.first_run = ${runId}) and r.ended_at is null order by w.since limit 1`)
  return row && { ...row, said: JSON.parse(row.said) as JsonObject }
}

/** After it was woken, a step asks again within this time. One that does not has no program that works on it, and somebody else gets the turn. */
const WAKES_WITHIN_MS = 30_000

/** Those that wait, the one first that has waited the longest. One of a run that is over is not among them. `isWoken`: it is about to ask again. `wasWoken`: now or before. */
export async function listBudgetRests(tx: AreaTx, now: Date): Promise<Array<Omit<BudgetRest, 'said' | 'firstRun'> & { isWoken: boolean; wasWoken: boolean }>> {
  return all(await sqlOf(tx)<Omit<BudgetRest, 'said' | 'firstRun'> & { isWoken: boolean; wasWoken: boolean }>`
    select w.run_id as "runId", w.step, w.budget, w.subject, w.since, w.until, coalesce(w.woken_at > ${new Date(now.getTime() - WAKES_WITHIN_MS)}, false) as "isWoken", w.woken_at is not null as "wasWoken" from budget_rests w join runs r on r.area_id = w.area_id and r.id = w.run_id
    where w.area_id = ${tx.area} and w.until > ${now} and r.ended_at is null order by w.since, w.run_id, w.step`)
}

export async function wakeBudgetRests(tx: AreaTx, those: ReadonlyArray<Pick<BudgetRest, 'runId' | 'step'>>, now: Date): Promise<void> {
  await sqlOf(tx)`update budget_rests w set woken_at = ${now} from jsonb_to_recordset(${JSON.stringify(those)}::text::jsonb) as t ("runId" text, step text) where w.area_id = ${tx.area} and w.run_id = t."runId" and w.step = t.step`
}

/** Whether a model has answered this step before, or the step to which this one belongs: that of a helper, and another attempt. */
export async function hasAskedBefore(tx: AreaTx, runId: string, step: string): Promise<boolean> {
  return (await sqlOf(tx)`
    select 1 from run_events e where e.area_id = ${tx.area} and e.run_id = ${runId} and e.type = 'model.called' and (e.details ->> 'step' = ${step} or starts_with(${step}, (e.details ->> 'step') || '/')) limit 1`).length > 0
}

// --- Give more, and what was reached ----------------------------------------------------------------------------------------------------------

export interface BudgetExtra {
  id: string
  budget: string
  /** Empty: for everybody. */
  subject: string
  window: string
  what: BudgetWhat
  amount: Decimal
  reason: string
  by: string
  at: Date
  /** Until when it is there. Null: until the end of the window. */
  endsAt: Date | null
}

/** The same request was here before. */
export async function hasBudgetExtra(tx: AreaTx, id: string): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from budget_extras where area_id = ${tx.area} and id = ${id}`).length > 0
}

export async function addBudgetExtra(tx: AreaTx, extra: BudgetExtra): Promise<void> {
  await sqlOf(tx)`
    insert into budget_extras (area_id, id, budget, subject, "window", what, amount, reason, given_by, given_at, ends_at)
    values (${tx.area}, ${extra.id}, ${extra.budget}, ${extra.subject}, ${extra.window}, ${extra.what}, ${extra.amount}::numeric, ${extra.reason}, ${extra.by}, ${extra.at}, ${extra.endsAt})`
}

/** Those that hold in these windows now. */
export async function listBudgetExtras(tx: AreaTx, windows: readonly string[], now: Date): Promise<Array<BudgetExtra & { byName: string | null }>> {
  return all(await sqlOf(tx)<BudgetExtra & { byName: string | null }>`
    select e.id, e.budget, e.subject, e."window", e.what, trim_scale(e.amount)::text as amount, e.reason, e.given_by as by, shown_name(p) as "byName", e.given_at as at, e.ends_at as "endsAt"
    from budget_extras e left join people p on p.id = e.given_by
    where e.area_id = ${tx.area} and e."window" = any(array(select jsonb_array_elements_text(${JSON.stringify(windows)}::text::jsonb))) and (e.ends_at is null or e.ends_at > ${now}) order by e.given_at, e.id`)
}

export type BudgetMarkName = '50' | '80' | '100' | 'stopped'
export interface BudgetMark {
  budget: string
  subject: string
  window: string
  /** With what was given on top. */
  limit: Decimal
  mark: BudgetMarkName
  used: Decimal
  at: Date
}

/** Writes down what was reached, and gives those that nobody had written down before. */
export async function addBudgetMarks(tx: AreaTx, marks: readonly BudgetMark[]): Promise<BudgetMark[]> {
  if (marks.length === 0) return []
  return all(await sqlOf(tx)<BudgetMark>`
    insert into budget_marks (area_id, budget, subject, "window", "limit", mark, used, at)
    select ${tx.area}, m.budget, m.subject, m."window", m."limit", m.mark, m.used, m.at from jsonb_to_recordset(${JSON.stringify(marks)}::text::jsonb) as m (budget text, subject text, "window" text, "limit" numeric, mark text, used numeric, at timestamptz)
    on conflict do nothing returning budget, subject, "window", trim_scale("limit")::text as "limit", mark, trim_scale(used)::text as used, at`)
}

/** What was reached in these windows, the oldest first. */
export async function listBudgetMarks(tx: AreaTx, windows: readonly string[]): Promise<BudgetMark[]> {
  return all(await sqlOf(tx)<BudgetMark>`
    select budget, subject, "window", trim_scale("limit")::text as "limit", mark, trim_scale(used)::text as used, at from budget_marks
    where area_id = ${tx.area} and "window" = any(array(select jsonb_array_elements_text(${JSON.stringify(windows)}::text::jsonb))) order by at, mark`)
}
