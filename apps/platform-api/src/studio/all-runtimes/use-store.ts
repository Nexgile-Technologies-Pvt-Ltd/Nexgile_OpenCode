/**
 * What the reports over all Runtimes read from the database (SEE-4, docs/agents/all-runtimes.md). Every number of a line is added up from the rows of the same
 * question as the total. A day of an area that does not let Studio know its use has the numbers that every Runtime tells (`studio_runtime_numbers`), so that
 * the cost of its work is never missing from the whole; what such an area does not say has a line of its own. Those numbers are without runs for tests, and
 * have of a run that another run started its cost alone: the page says so.
 */
import type { OrgTx } from '@nexgile/db'
import type { StudioUseBy, StudioUseSums } from '@nexgile/platform-client'
import { textList, uuidList } from '../lists.ts'

export interface Days {
  from: string
  to: string
}
export interface UseQuestion {
  days: Days
  beside: Days | null
  by: StudioUseBy
  then: StudioUseBy | null
  /** Those that the reader may see, and the unit of each that has one. */
  runtimes: readonly string[]
  units: ReadonlyMap<string, string>
  /** Packages of projects that are shut to the reader. */
  hidden: ReadonlySet<string>
}

export type Fragment = ReturnType<OrgTx['fragment']>
/** Between the parts of a key, and in the place of a name that an area does not tell. No name can have them. */
export const SEAM = '\u001f'
export const NOT_TOLD = '\u001c'

const TIMES = ['day', 'week', 'month'] as const
export type Time = (typeof TIMES)[number]
export const isTime = (by: string | null): by is Time => (TIMES as readonly (string | null)[]).includes(by)
/** A run with two agents stands in the lines of both, so those are rows of their own, and what is above them is not their sum. */
const rowsOf = (by: StudioUseBy | null): string | null => (by === 'agent' || by === 'workflow' || by === 'release' || by === 'model' ? by : null)

export function timeKey(tx: OrgTx, by: Time, day: Fragment): Fragment {
  switch (by) {
    case 'day': return tx.fragment`to_char(${day}, 'YYYY-MM-DD')`
    case 'week': return tx.fragment`to_char(date_trunc('week', ${day}), 'YYYY-MM-DD')`
    case 'month': return tx.fragment`to_char(${day}, 'YYYY-MM')`
  }
}
const dayNumber = (day: string): number => Date.parse(day) / 86_400_000
/** On which day of `days` a day of `beside` stands: the first beside the first. Null: weeks or months do not lie beside each other. */
export function movedDay(tx: OrgTx, by: Time, now: Days, beside: Days): Fragment | null {
  const apart = dayNumber(now.from) - dayNumber(beside.from)
  if (by === 'month') {
    if (!now.from.endsWith('-01') || !beside.from.endsWith('-01')) return null
    const months = (day: string): number => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7))
    return tx.fragment`(s.day + ${months(now.from) - months(beside.from)}::int * interval '1 month')::date`
  }
  return by === 'week' && apart % 7 !== 0 ? null : tx.fragment`(s.day + ${apart}::int)`
}

/** The text of what a row `s` belongs to. */
function keyOf(tx: OrgTx, by: StudioUseBy | null, { units }: UseQuestion, day: Fragment): Fragment {
  const f = tx.fragment
  switch (by) {
    case null: return f`''`
    case 'runtime': return f`s.runtime_id::text`
    case 'area': return f`s.runtime_id::text || ${SEAM} || s.area`
    case 'unit': return f`coalesce(${{ of: Object.fromEntries(units) }}::jsonb -> 'of' ->> s.runtime_id::text, '')`
    case 'package': return f`s.package`
    case 'agent': case 'workflow': case 'release': return f`s.package || ${SEAM} || coalesce(s.name, ${NOT_TOLD})`
    case 'model': return f`coalesce(s.name, ${NOT_TOLD})`
    case 'person': return f`coalesce(s.who_key, ${NOT_TOLD})`
    case 'cost_centre': return f`coalesce(s.cost_centre, ${NOT_TOLD})`
    default: return timeKey(tx, by, day)
  }
}

/**
 * The rows of these days. What the lines of a day do not say stands there without a name, so that the lines add up to the whole: a day of a Runtime that keeps
 * back the names of its agents, and one of an area that lets Studio know its runs, failures, cost and scores alone.
 */
function seen(tx: OrgTx, of: string, { from, to }: Days, { runtimes, hidden }: UseQuestion): Fragment {
  const f = tx.fragment
  const within = (row: Fragment): Fragment =>
    f`${row}.org_id = ${tx.orgId} and ${row}.runtime_id = any(${uuidList(tx, runtimes)}) and ${row}.day between ${from}::date and ${to}::date ${hidden.size === 0 ? f`` : f`and ${row}.package <> all(${textList(tx, [...hidden])})`}`
  const sameDay = (row: Fragment): Fragment => f`t.org_id = ${row}.org_id and t.runtime_id = ${row}.runtime_id and t.area = ${row}.area and t.day = ${row}.day`
  const told = (name: Fragment): Fragment => f`
    select u.runtime_id, u.area, u.day, u.package, ${name} as name, u.cost_centre, u.who_kind, u.who_key, u.runs, u.all_runs, u.talks, u.failed, u.waited, u.worked_ms, u.worked_steps, u.worked_times,
      u.first_ms, u.first_steps, u.first_times, u.saved_minutes, u.cost_usd, u.calls, u.calls_without_price, u.tokens_in, u.tokens_cached, u.tokens_out, u.tokens_thinking, u.judged, u.score_sum
    from studio_runtime_use u where ${within(f`u`)}`
  return f`
    ${told(f`u.name`)} and u.of = ${of}
    ${of === 'all' ? f`` : f`union all ${told(f`null`)} and u.of = 'all' and not exists (select 1 from studio_runtime_use t where ${sameDay(f`u`)} and t.of = ${of})`}
    union all
    select n.runtime_id, n.area, n.day, n.package, null, null, null, null, r.runs, r.runs, null, case when not 'failed' = any(n.kept_back) then n.failed end, null, null, null, null,
      null, null, null, null, case when not 'cost' = any(n.kept_back) then n.cost_usd end, null, null, null, null, null, null, n.judged, n.score_sum
    from studio_runtime_numbers n cross join lateral (select case when not 'runs' = any(n.kept_back) then n.started end as runs) r
    where ${within(f`n`)} and not exists (select 1 from studio_runtime_use t where ${sameDay(f`n`)})`
}

export interface Place {
  /** 0: everything. 1: a line of `by`. 2: one within it. */
  level: number
  k1: string | null
  k2: string | null
}
/** Where a line stands: nothing for everything, else what it is about behind that of the line above it. A key can be empty, so each has a sign before it. */
export const placeOf = ({ level, k1, k2 }: Place): string => (level === 0 ? '' : level === 1 ? `\n${k1!}` : `\n${k1!}\n${k2!}`)
export const keysOf = (place: string): string[] => place.split('\n').slice(1)
export const isPlace = ({ level, k1, k2 }: Place): boolean => level === 0 || (k1 !== null && (level === 1 || k2 !== null))

export interface PersonOfUse {
  kind: 'person' | 'key' | 'gone' | 'people' | 'nobody'
  name: string | null
  email: string | null
}
export interface SummedUse {
  places: Map<string, StudioUseSums>
  /** By their key. */
  people: Map<string, PersonOfUse>
}

/** The three levels of a report. Without a second grouping the last one says what the second says, and nobody looks at it. */
export const LEVEL = (tx: OrgTx): Fragment => tx.fragment`(case when grouping(k1) = 1 then 0 when grouping(k2) = 1 then 1 else 2 end)`

/** From which rows the lines are read, and what they are by. Both null: the whole alone. */
interface Lines {
  of: string
  by: StudioUseBy | null
  then: StudioUseBy | null
}

async function sums(tx: OrgTx, question: UseQuestion, lines: Lines): Promise<Map<string, Omit<StudioUseSums, 'before'>>> {
  const { of, by, then } = lines
  const { days } = question
  const day = tx.fragment`s.day`
  const keyed = tx.fragment`seen as (${seen(tx, of, days, question)}), keyed as (select ${keyOf(tx, by, question, day)} as k1, ${keyOf(tx, then, question, day)} as k2, s.* from seen s)`
  type Row = Place & Record<'runs' | 'allRuns' | 'talks' | 'failed' | 'waited' | 'calls' | 'withoutPrice' | 'tokensIn' | 'tokensCached' | 'tokensOut' | 'tokensThinking' | 'judged' | 'workedMs' | 'firstMs' | 'people', number | null> & {
    savedMinutes: string | null
    costUsd: string | null
    scoreSum: string | null
  }
  const f = tx.fragment
  const n = (column: Fragment) => f`sum(${column})::float8`
  const rows = await tx.named('studio.use.sums')<Row>`
    with ${keyed}
    select ${LEVEL(tx)} as level, k1, k2, ${n(f`runs`)} as runs, ${n(f`all_runs`)} as "allRuns", ${n(f`talks`)} as talks, ${n(f`failed`)} as failed, ${n(f`waited`)} as waited, ${n(f`calls`)} as calls, ${n(f`calls_without_price`)} as "withoutPrice",
      ${n(f`tokens_in`)} as "tokensIn", ${n(f`tokens_cached`)} as "tokensCached", ${n(f`tokens_out`)} as "tokensOut", ${n(f`tokens_thinking`)} as "tokensThinking", ${n(f`judged`)} as judged, trim_scale(sum(score_sum))::text as "scoreSum",
      trim_scale(sum(saved_minutes))::text as "savedMinutes", trim_scale(sum(cost_usd))::text as "costUsd", ${n(f`worked_ms`)} as "workedMs", ${n(f`first_ms`)} as "firstMs",
      case when bool_and(who_kind is not null and who_kind <> 'people') then count(distinct who_key) filter (where who_kind in ('person', 'gone') and coalesce(calls, 1) > 0) end::float8 as people
    from keyed group by grouping sets ((), (k1), (k1, k2))`
  // Many days have the same rough times, so they are added up once for the smallest lines, and those then for the larger ones. The database cannot know how few
  // different ones there are, and would sort millions of them on the disk
  await tx.named('studio.use.by_hash')`select set_config('enable_sort', 'off', true)`
  const times = await tx.named('studio.use.times')<Place & { worked: boolean; runs: number; middle: number; p95: number }>`
    with ${keyed}, each as (
      select true as worked, k1, k2, unnest(worked_steps) as ms, unnest(worked_times) as times from keyed union all select false, k1, k2, unnest(first_steps), unnest(first_times) from keyed
    ), fine as (
      select worked, k1, k2, ms, sum(times) as n from each group by worked, k1, k2, ms
    ), steps as (
      select worked, ${LEVEL(tx)} as level, k1, k2, ms, sum(n) as n from fine group by grouping sets ((worked, ms), (worked, k1, ms), (worked, k1, k2, ms))
    ), places as (
      select *, sum(n) over (partition by worked, level, k1, k2 order by ms) as until, sum(n) over (partition by worked, level, k1, k2) as timed from steps
    )
    select worked, level, k1, k2, max(timed)::float8 as runs, (min(ms) filter (where until >= ceil(timed * 0.5)))::float8 as middle, (min(ms) filter (where until >= ceil(timed * 0.95)))::float8 as p95
    from places group by worked, level, k1, k2`
  await tx.named('studio.use.any_way')`select set_config('enable_sort', 'on', true)`
  const [worked, first] = [true, false].map((which) => new Map(times.filter((row) => row.worked === which).map((row) => [placeOf(row), row]))) as [Map<string, (typeof times)[number]>, Map<string, (typeof times)[number]>]
  const timesOf = (one: { runs: number; middle: number; p95: number } | undefined, ms: number | null) => (one ? { runs: one.runs, middle: one.middle, mean: Math.round((ms ?? 0) / one.runs), p95: one.p95 } : null)
  return new Map(rows.filter(isPlace).map(({ level, k1, k2, workedMs, firstMs, judged, scoreSum, withoutPrice, ...numbers }) => {
    const place = placeOf({ level, k1, k2 })
    return [place, {
      ...numbers, callsWithoutPrice: withoutPrice, worked: timesOf(worked.get(place), workedMs), firstWord: timesOf(first.get(place), firstMs),
      score: judged ? { judged, mean: Math.round((Number(scoreSum) / judged) * 100) / 100 } : null,
    }]
  }))
}

/** What each line had in the days beside. A line of which nothing was there has none; `alone`: these lines have no day beside them at all. */
async function sumsBeside(tx: OrgTx, question: UseQuestion, lines: Lines): Promise<{ places: Map<string, NonNullable<StudioUseSums['before']>>; alone: (level: number) => boolean }> {
  const { of, by, then } = lines
  const { days, beside } = question
  const dayOf = (kind: StudioUseBy | null): Fragment | null => (isTime(kind) ? movedDay(tx, kind, days, beside!) : tx.fragment`s.day`)
  const [one, two] = [dayOf(by), dayOf(then)]
  const rows = await tx.named('studio.use.beside')<Place & { runs: number | null; costUsd: string | null }>`
    with seen as (${seen(tx, of, beside!, question)}), keyed as (select ${one ? keyOf(tx, by, question, one) : tx.fragment`null::text`} as k1, ${two ? keyOf(tx, then, question, two) : tx.fragment`null::text`} as k2, s.runs, s.cost_usd from seen s)
    select ${LEVEL(tx)} as level, k1, k2, sum(runs)::float8 as runs, trim_scale(sum(cost_usd))::text as "costUsd" from keyed group by grouping sets ((), (k1), (k1, k2))`
  return {
    places: new Map(rows.filter(isPlace).map((row) => [placeOf(row), { runs: row.runs, costUsd: row.costUsd }])),
    alone: (level) => (level > 0 && one === null) || (level > 1 && two === null),
  }
}

const NOTHING_BEFORE = { runs: 0, costUsd: '0' }

export async function sumUseOfAll(tx: OrgTx, question: UseQuestion): Promise<SummedUse> {
  const { by, then, beside } = question
  /** Of the whole, of the lines, and of those within them. */
  const ofLevel = ['all', rowsOf(by) ?? 'all', rowsOf(by) ?? rowsOf(then) ?? 'all']
  const all = new Map<string, StudioUseSums>()
  for (const of of new Set(ofLevel)) {
    const lines: Lines = { of, by: ofLevel[1] === of || ofLevel[2] === of ? by : null, then: ofLevel[2] === of ? then : null }
    const places = await sums(tx, question, lines)
    const before = beside ? await sumsBeside(tx, question, lines) : null
    for (const [place, one] of places) {
      const level = keysOf(place).length
      if (ofLevel[level] !== of || (level === 2 && then === null)) continue
      all.set(place, { ...one, before: !before || before.alone(level) ? null : (before.places.get(place) ?? NOTHING_BEFORE) })
    }
  }
  return { places: all, people: by === 'person' || then === 'person' ? await peopleIn(tx, question) : new Map() }
}

/** Who they are, with the name that was told last. */
async function peopleIn(tx: OrgTx, { days: { from, to }, runtimes, hidden }: UseQuestion): Promise<Map<string, PersonOfUse>> {
  const rows = await tx.named('studio.use.people')<PersonOfUse & { key: string }>`
    select distinct on (who_key) who_key as key, who_kind as kind, who_name as name, who_email as email from studio_runtime_use
    where org_id = ${tx.orgId} and of = 'all' and runtime_id = any(${uuidList(tx, runtimes)}) and day between ${from}::date and ${to}::date and package <> all(${textList(tx, [...hidden])}) and who_key is not null
    order by who_key, day desc, who_name nulls last`
  return new Map(rows.map(({ key, ...one }) => [key, one]))
}

/** What each area lets Studio know now. Null: its program is older than that. */
export const toldNow = (tx: OrgTx): Promise<Array<{ runtimeId: string; area: string; tells: 'no' | 'numbers' | 'people' | null }>> =>
  tx.named('studio.use.told_now')`select runtime_id as "runtimeId", area, tells_use as tells from studio_runtime_areas where org_id = ${tx.orgId}`

/** Which day it is where the organisation is: a time with a name begins and ends there. The database reads the zone, because it is who took its name. */
export const zoneOf = (tx: OrgTx): Fragment => tx.fragment`coalesce((select settings->>'timeZone' from organizations where id = ${tx.orgId}), 'UTC')`
export async function todayOf(tx: OrgTx, now: number): Promise<string> {
  const [row] = await tx.named('studio.use.today')<{ today: string }>`select (${new Date(now)}::timestamptz at time zone ${zoneOf(tx)})::date::text as today`
  return row!.today
}
