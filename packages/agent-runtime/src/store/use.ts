/**
 * What the agents of an area have done in any days: how much they were used, how fast they were and what they cost, by one thing or by two (SEE-4,
 * #2197). What costs money comes from `usage_days`, where each day has its sums to the last digit. How long runs worked, which failed and which waited
 * for a person comes from `run_facts`, by the day on which each run began.
 *
 * Every number of a line is added up from the rows of the same question as the total, so what may be added up has the same sum by whatever it is asked.
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { Decimal } from '../contracts/json.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { isTimed, RUNS_WITH } from './run-asks.ts'
import { BAD_RUN_STATES, roughOf, withOwnPlan } from './run-facts.ts'
import type { UsagePayerKind } from './usage.ts'

export const USE_BY = ['package', 'agent', 'workflow', 'release', 'model', 'person', 'cost_centre', 'day', 'week', 'month'] as const
export type UseBy = (typeof USE_BY)[number]
export const TIMES_OF_USE = ['day', 'week', 'month'] as const satisfies readonly UseBy[]
const isTime = (by: UseBy | null): by is (typeof TIMES_OF_USE)[number] => (TIMES_OF_USE as readonly (UseBy | null)[]).includes(by)
/** One run can stand in several lines of these. */
const inSeveral = (by: UseBy | null): by is 'agent' | 'model' => by === 'agent' || by === 'model'

/** Both of them are in it, as `2026-12-31`. */
export interface UseDays {
  from: string
  to: string
}

/** How many minutes of a person each run that went well saves, or each conversation with an agent. */
export interface SavedTime {
  package: string
  workflow?: string | undefined
  agent?: string | undefined
  minutes: number
}

export interface UseQuestion {
  days: UseDays
  /** What stands beside it. Null: nothing. */
  beside: UseDays | null
  by: UseBy
  /** Within each line of `by`. */
  then: UseBy | null
  saves: readonly SavedTime[]
  /** What of the runs is asked for. What is not asked for is null and costs no time. */
  asks: { runs: boolean; firstWord: boolean; scores: boolean }
}

/** What costs money, and what was used for it. All of it adds up. */
export interface UsedUp {
  /** In US dollars, to the last digit that the record has. */
  costUsd: Decimal
  calls: number
  callsWithoutPrice: number
  /** With those of the cache. */
  tokensIn: number
  tokensCached: number
  /** With those for thinking. */
  tokensOut: number
  /** Null: no vendor has told any. */
  tokensThinking: number | null
  tools: number
}

/** Times in milliseconds, never less than they were and at most a hundredth more. */
export interface UseTimes {
  /** So many runs have one. */
  runs: number
  middle: number
  mean: number
  p95: number
}

/** What is known of all runs that began in these days, also of those that asked no model. */
export interface UseOfRuns {
  all: number
  /** Conversations that began. */
  talks: number
  failed: number
  /** They waited for a person at least once. */
  waited: number
  /** How long they worked, without the waiting. Null: none of them is over. */
  worked: UseTimes | null
  /** Minutes of people. Null: the area has said of none of these how much they save. */
  savedMinutes: number | null
}

export interface UseSums extends UsedUp {
  /** Those that asked a model. Null: nobody knows which agent asked which model in which run. */
  runs: number | null
  /** For whom agents have asked models. Null: the area names nobody. */
  people: number | null
  ofRuns: UseOfRuns | null
  /** Until the first word that a person could read. */
  firstWord: UseTimes | null
  /** Of the judges, from 1 to 5. */
  score: { judged: number; mean: number } | null
  /** What the same line had in the days beside it. Null: they are not asked for, or nothing stands beside this line. */
  before: { costUsd: Decimal; runs: number | null } | null
}

/** What a line is about. */
export type UseKey =
  | { by: 'package'; package: string }
  /** `agent` empty: a step without an agent. */
  | { by: 'agent'; package: string; agent: string }
  | { by: 'workflow'; package: string; workflow: string }
  | { by: 'release'; package: string; release: string; version: string | null }
  /** Both empty: no model was asked. */
  | { by: 'model'; connection: string; model: string }
  | { by: 'person'; kind: UsagePayerKind; id: string; name: string | null; email: string | null }
  /** Empty: none. */
  | { by: 'cost_centre'; costCentre: string }
  /** The day, the Monday of the week, or the month as `2026-12`. */
  | { by: 'day' | 'week' | 'month'; at: string }

export interface UseLine {
  key: UseKey
  sums: UseSums
}
export interface UseReport {
  total: UseSums
  /** The dearest first, and times in their order. */
  lines: Array<UseLine & { lines: UseLine[] }>
}

/** From when on the numbers of an area are whole. */
export interface UseKnown {
  timeZone: string
  /** The first day of which something is counted. Null: nothing is. */
  firstDay: string | null
  /** On this day and before it the record from before is still being counted. Null: all of it is. `infinity`: no day is whole yet. */
  countingUntil: string | null
  /** The vendors were not asked before this day how many tokens went into thinking. Null: they always were. */
  thinkingSince: string | null
}

/** Null: nothing is counted in this area. */
export async function knownUse(tx: AreaTx): Promise<UseKnown | null> {
  return one(await sqlOf(tx)<UseKnown>`
    select a.time_zone as "timeZone", (select min(day)::text from usage_days where area_id = a.area_id) as "firstDay", (a.thinking_since at time zone a.time_zone)::date::text as "thinkingSince",
      (greatest(a.left_before, (select before_at from run_payers_left where area_id = a.area_id), (select before_at from run_facts_left where area_id = a.area_id), (select before_at from run_sums_left where area_id = a.area_id))
        at time zone a.time_zone)::date::text as "countingUntil"
    from usage_areas a where a.area_id = ${tx.area}`)
}

/** Between the parts of a key. No name can have it. */
const SEAM = '\u001f'

const days = (tx: AreaTx, day: SqlFragment, { from, to }: UseDays): SqlFragment => partOf(tx)`${day} between ${from}::text::date and ${to}::text::date`
const dayNumber = (day: string): number => Date.parse(day) / 86_400_000

/** The text of a day, of its week or of its month. */
function timeKey(tx: AreaTx, by: (typeof TIMES_OF_USE)[number], day: SqlFragment): SqlFragment {
  const part = partOf(tx)
  switch (by) {
    case 'day': return part`to_char(${day}, 'YYYY-MM-DD')`
    case 'week': return part`to_char(date_trunc('week', ${day}), 'YYYY-MM-DD')`
    case 'month': return part`to_char(${day}, 'YYYY-MM')`
  }
}

/** On which day of `days` a day of `beside` stands: the first beside the first. Null: weeks or months do not lie beside each other. */
function movedDay(tx: AreaTx, by: (typeof TIMES_OF_USE)[number], day: SqlFragment, { days: now, beside }: UseQuestion): SqlFragment | null {
  const part = partOf(tx)
  if (!beside) return null
  const by_days = dayNumber(now.from) - dayNumber(beside.from)
  if (by === 'month') {
    if (!now.from.endsWith('-01') || !beside.from.endsWith('-01')) return null
    const months = (day: string): number => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7))
    return part`(${day} + ${months(now.from) - months(beside.from)}::int * interval '1 month')::date`
  }
  if (by === 'week' && by_days % 7 !== 0) return null
  return part`(${day} + ${by_days}::int)`
}

/** The text of the key in the lines of the days `l`, on the day `day`. */
function keyOfLine(tx: AreaTx, by: UseBy | null, day: SqlFragment): SqlFragment {
  const part = partOf(tx)
  switch (by) {
    case null: return part`''`
    case 'package': return part`l.package`
    case 'agent': return part`l.package || ${SEAM} || l.agent`
    case 'workflow': return part`l.package || ${SEAM} || l.workflow`
    case 'release': return part`l.package || ${SEAM} || l.release_id`
    case 'model': return part`l.connection || '/' || l.model`
    case 'person': return part`l.payer_kind || ${SEAM} || l.payer`
    case 'cost_centre': return part`l.cost_centre`
    default: return timeKey(tx, by, day)
  }
}

/** What the area says about its days and its people, as values of a question over many runs. */
interface AreaOfUse {
  timeZone: string
  /** From when on people are named. Null: they are not. */
  namedSince: string | null
}

/** The same in the facts `f` of a run that began on `day`. Of an agent and of a model it is what stands before each of the names that `listOfRun` has. */
function keyOfRun(tx: AreaTx, by: UseBy | null, day: SqlFragment, { namedSince }: AreaOfUse): SqlFragment {
  const part = partOf(tx)
  const isNamed = part`f.at >= ${namedSince ?? 'infinity'}::text::timestamptz`
  switch (by) {
    case null: return part`''`
    case 'package': return part`f.package`
    case 'agent': return part`f.package || ${SEAM}`
    case 'workflow': return part`f.package || ${SEAM} || f.workflow`
    case 'release': return part`f.package || ${SEAM} || f.release_id`
    case 'model': return part`''`
    // whoever the area did not name when the run began is not named here either. Of a run that goes on, it is looked up
    case 'person': return part`case when f.payer_kind = 'key' then 'key' || ${SEAM} || f.payer when f.payer_kind = 'nobody' then 'nobody' || ${SEAM}
      when f.payer_kind is not null then case when ${isNamed} then f.payer_kind || ${SEAM} || f.payer else 'people' || ${SEAM} end
      when f.state in ('done', 'failed', 'canceled', 'overdue') then 'nobody' || ${SEAM}
      when ${isNamed} or payer_now(f.area_id, f.run_id) !~ '^(person|gone)' then payer_now(f.area_id, f.run_id)
      else 'people' || ${SEAM} end`
    case 'cost_centre': return part`coalesce(f.cost_centre, '')`
    default: return timeKey(tx, by, day)
  }
}

/**
 * A run counts in each month in which it asked a model, as in the reports of a month, when the days are in one month and begin with it. In all other
 * days it counts on the day on which it began.
 */
export const countsByMonth = ({ days: now, beside, by, then }: Pick<UseQuestion, 'days' | 'beside' | 'by' | 'then'>): boolean => {
  const isMonth = ({ from, to }: UseDays): boolean => from.endsWith('-01') && from.slice(0, 7) === to.slice(0, 7)
  return isMonth(now) && (beside === null || isMonth(beside)) && !isTime(then) && (!isTime(by) || (by === 'day' && then === null))
}

/** Which of the counted runs of a month belong to a line of this kind: each of them is in it once. */
function countedRuns(tx: AreaTx, kinds: ReadonlyArray<UseBy | null>): SqlFragment {
  const part = partOf(tx)
  if (kinds.includes('day')) return part`d.day_runs`
  if (kinds.includes('agent') && kinds.includes('model')) return part`d.both_runs`
  return kinds.includes('agent') ? part`d.agent_runs` : kinds.includes('model') ? part`d.model_runs` : part`d.runs`
}

/** The first two are quick, and true for almost every run that asked one. */
const askedModel = (tx: AreaTx): SqlFragment => partOf(tx)`(f.cost_usd > 0 or f.tokens_out > 0 or names_in_uses(f.uses, 'model:') <> '')`

interface Place {
  /** 0: everything. 1: a line of `by`. 2: one within it. */
  level: number
  k1: string | null
  k2: string | null
}
/** Whatever stands beside no line of these days has no key. */
const isPlace = ({ level, k1, k2 }: Place): boolean => level === 0 || (k1 !== null && (level === 1 || k2 !== null))
/** Where a line stands: nothing for everything, else what it is about behind that of the line above it. A key can be empty, so each has a sign before it. */
const placeOf = ({ level, k1, k2 }: Place): string => (level === 0 ? '' : level === 1 ? `\n${k1!}` : `\n${k1!}\n${k2!}`)
const keysOf = (place: string): string[] => place.split('\n').slice(1)
const levelOf = (place: string): number => keysOf(place).length

interface OfDays extends UsedUp {
  /** Null: these days cannot say it. */
  runs: number | null
  people: number | null
  /** False: only the days beside have it. */
  isThere: boolean
  before: { costUsd: Decimal; runs: number | null }
}

/** What the days say, and how many runs asked a model in them when the days are a month. */
async function sumDays(tx: AreaTx, question: UseQuestion, countsRuns: boolean): Promise<Map<string, OfDays>> {
  const part = partOf(tx)
  const { by, then, days: now, beside } = question
  type Row = Place & Record<'usd' | 'calls' | 'withoutPrice' | 'tokensIn' | 'tokensCached' | 'tokensOut' | 'tools' | 'runs' | 'usdBefore' | 'runsBefore' | 'people', string> & { tokensThinking: string | null; isThere: boolean; isUnnamed: boolean }
  const time = isTime(by) ? by : isTime(then) ? then : null
  const isNow = days(tx, part`d.day`, now)
  const isBefore = beside ? days(tx, part`d.day`, beside) : part`false`
  // days that stand beside each other have one key, so they are kept apart until then
  const [one1, two] = [countedRuns(tx, [by]), countedRuns(tx, [by, then])]
  /** With two times, such as a month and its days, the finer one says which rows belong together. */
  const isTimed = time !== null
  const moved = (kind: UseBy | null): SqlFragment | null => (isTime(kind) ? movedDay(tx, kind, part`d.on_day`, question) : part`d.on_day`)
  const keyNow = (kind: UseBy | null): SqlFragment => keyOfLine(tx, kind, part`d.on_day`)
  const keyBefore = (kind: UseBy | null): SqlFragment => {
    const day = moved(kind)
    return day ? keyOfLine(tx, kind, day) : part`null::text`
  }
  const counted = (which: SqlFragment): SqlFragment =>
    part`case 2 - grouping(k1)::int - grouping(k2)::int when 0 then sum(runs0) filter (where ${which}) when 1 then sum(runs1) filter (where ${which}) else sum(runs2) filter (where ${which}) end`
  const rows = all(await sqlOf(tx)<Row>`
    with added as (
      select d.line, ${isTimed ? part`d.day` : part`null::date`} as on_day, side.is_now,
        sum(d.usd) as usd, sum(d.calls) as calls, sum(d.calls_without_price) as without_price, sum(d.tokens_in) as tokens_in, sum(d.tokens_cached) as tokens_cached, sum(d.tokens_out) as tokens_out,
        sum(d.tokens_thinking) as tokens_thinking, sum(d.tools) as tools, sum(d.runs) as runs0, sum(${one1}) as runs1, sum(${two}) as runs2
      from usage_days d cross join (values (true), (false)) side (is_now)
      where d.area_id = ${tx.area} and d.day between least(${now.from}, ${beside?.from ?? now.from})::text::date and greatest(${now.to}, ${beside?.to ?? now.to})::text::date
        and case when side.is_now then ${isNow} else ${isBefore} end
      group by 1, 2, 3
    ), keyed as (
      select case when d.is_now then ${keyNow(by)} else ${keyBefore(by)} end as k1, case when d.is_now then ${keyNow(then)} else ${keyBefore(then)} end as k2,
        case when d.is_now and d.calls > 0 and l.payer_kind in ('person', 'gone') then l.payer_kind || ${SEAM} || l.payer end as payer, d.is_now and d.calls > 0 and l.payer_kind = 'people' as is_unnamed, d.*
      from added d join usage_lines l on l.area_id = ${tx.area} and l.id = d.line
    )
    select 2 - grouping(k1)::int - grouping(k2)::int as level, k1, k2, trim_scale(coalesce(sum(usd) filter (where is_now), 0))::text as usd, coalesce(sum(calls) filter (where is_now), 0)::text as calls,
      coalesce(sum(without_price) filter (where is_now), 0)::text as "withoutPrice", coalesce(sum(tokens_in) filter (where is_now), 0)::text as "tokensIn", coalesce(sum(tokens_cached) filter (where is_now), 0)::text as "tokensCached",
      coalesce(sum(tokens_out) filter (where is_now), 0)::text as "tokensOut", (sum(tokens_thinking) filter (where is_now))::text as "tokensThinking", coalesce(sum(tools) filter (where is_now), 0)::text as tools,
      coalesce(${counted(part`is_now`)}, 0)::text as runs,
      trim_scale(coalesce(sum(usd) filter (where not is_now), 0))::text as "usdBefore",
      coalesce(${counted(part`not is_now`)}, 0)::text as "runsBefore",
      count(distinct payer)::text as people, coalesce(bool_or(is_unnamed), false) as "isUnnamed", coalesce(bool_or(is_now), false) as "isThere"
    from keyed group by grouping sets ((), (k1), (k1, k2))`)
  return new Map(rows.filter(isPlace).map((row) => [placeOf(row), {
    costUsd: row.usd, calls: Number(row.calls), callsWithoutPrice: Number(row.withoutPrice), tokensIn: Number(row.tokensIn), tokensCached: Number(row.tokensCached), tokensOut: Number(row.tokensOut),
    tokensThinking: row.tokensThinking === null ? null : Number(row.tokensThinking), tools: Number(row.tools), runs: countsRuns ? Number(row.runs) : null, people: row.isUnnamed ? null : Number(row.people),
    isThere: row.isThere, before: { costUsd: row.usdBefore, runs: countsRuns ? Number(row.runsBefore) : null },
  }]))
}

/** Between the names of a list, and between the parts by which the runs are added up first. As the seam, no name can have them. */
const COMMA = '\u001d'
const FENCE = '\u001e'
/** Whatever stands beside nothing. */
const NOWHERE = '\u001c'

/** The names of its agents or of its models, as one text. Empty: it has none, or it is about something else. */
const listOfRun = (tx: AreaTx, by: UseBy | null): SqlFragment => (inSeveral(by) ? partOf(tx)`names_in_uses(f.uses, ${`${by}:`})` : partOf(tx)`''`)
/** A row for each name in such a text `list`, and one for none. */
const eachName = (tx: AreaTx, by: 'agent' | 'model', list: SqlFragment, name: SqlFragment): SqlFragment =>
  partOf(tx)`cross join lateral unnest(case when ${list} = '' then array[${by === 'agent' ? '' : '/'}::text] else string_to_array(substr(${list}, 2), ${COMMA}) end) ${name}`

/** What is added up of the runs that began in some days. */
interface OfRuns {
  all: number
  asked: number
  talks: number
  failed: number
  waited: number
  times: UseTimes | null
  savedMinutes: number | null
}

/**
 * `beside`: only how many asked a model, in the days beside. All runs are read once, by all helpers at the same time, and added up by the finest lines.
 * A run with two agents is one row until then, and is taken once for each of them in their lines and once in what stands above them.
 */
async function sumRuns(tx: AreaTx, question: UseQuestion, area: AreaOfUse, what: 'worked' | 'first_word' | 'beside'): Promise<Map<string, OfRuns>> {
  const part = partOf(tx)
  type Row = Place & Record<'all' | 'asked' | 'talks' | 'failed' | 'waited' | 'timed', string> & { middle: string | null; p95: string | null; spent: string | null; saved: string | null }
  const { by, then } = question
  const saves = what === 'worked' ? question.saves.map(({ package: name, workflow, agent, minutes }) => ({ package: name, workflow: workflow ?? `chat:${agent}`, talks: workflow === undefined, minutes })) : []
  const { from, to } = what === 'beside' ? question.beside! : question.days
  const edge = (day: SqlFragment): SqlFragment => part`(${day}::timestamp at time zone ${area.timeZone})`
  const day = part`(f.at at time zone ${area.timeZone})::date`
  const key = (kind: UseBy | null): SqlFragment => {
    const on = what === 'beside' && isTime(kind) ? movedDay(tx, kind, day, question) : day
    return on ? keyOfRun(tx, kind, on, area) : part`${NOWHERE}`
  }
  const ms = part`f.${what === 'first_word' ? part`first_word_ms` : part`worked_ms`}`
  const sums = part`sum(n) as n, sum(spent) as spent, sum(asked) as asked, sum(talks) as talks, sum(failed) as failed, sum(waited) as waited, sum(saved) as saved`
  const [one1, one2] = [inSeveral(by) ? part`k1 || name1` : part`k1`, inSeveral(then) ? part`k2 || name2` : part`k2`]
  const [each1, each2] = [inSeveral(by) ? eachName(tx, by, part`l1`, part`name1`) : part``, inSeveral(then) ? eachName(tx, then, part`l2`, part`name2`) : part``]
  // which agent asked which model stands with the calls, and not with the runs
  const hasSecond = then !== null && !(inSeveral(by) && inSeveral(then))
  const rows = await withOwnPlan(tx, {}, async () => all(await sqlOf(tx)<Row>`
    with found as (
      select ${key(by)} || ${FENCE} || ${listOfRun(tx, by)} || ${FENCE} || ${hasSecond ? key(then) : part`''`} || ${FENCE} || ${hasSecond ? listOfRun(tx, then) : part`''`} as key,
        ${what === 'beside' ? part`null::bigint` : what === 'worked' ? part`case when ${isTimed(tx)} then ${roughOf(tx, ms)} end` : roughOf(tx, ms)} as ms, ${ms} as spent,
        ${askedModel(tx)} as asked, f.begins_talk as talks, f.state = any(string_to_array(${BAD_RUN_STATES.join(',')}, ',')) as failed, ${RUNS_WITH.wait(tx)} as waited,
        ${saves.length > 0 ? part`case when s.talks then case when f.begins_talk then s.minutes end when f.state = 'done' then s.minutes end` : part`null::numeric`} as saved
      from run_facts f
        ${saves.length > 0 ? part`left join jsonb_to_recordset(${JSON.stringify(saves)}::text::jsonb) s (package text, workflow text, talks boolean, minutes numeric) on s.package = f.package and s.workflow = f.workflow` : part``}
      where f.area_id = ${tx.area} and f.at >= ${edge(part`${from}::text::date`)} and f.at < ${edge(part`(${to}::text::date + 1)`)} ${what === 'first_word' ? part`and f.first_word_ms is not null` : part``}
      -- it hides from PostgreSQL what the key is made of. Then it believes in few of them, and lets each of its helpers add up what it has read
      offset '0'::bigint
    ), added as (
      select key, ms, count(*) as n, coalesce(sum(spent) filter (where ms is not null), 0) as spent, count(*) filter (where asked) as asked, count(*) filter (where talks) as talks,
        count(*) filter (where failed) as failed, count(*) filter (where waited) as waited, sum(saved) as saved
      from found group by key, ms
    ), groups as materialized (
      select nullif(split_part(key, ${FENCE}, 1), ${NOWHERE}) as k1, split_part(key, ${FENCE}, 2) as l1, nullif(split_part(key, ${FENCE}, 3), ${NOWHERE}) as k2, split_part(key, ${FENCE}, 4) as l2, a.* from added a
    ), levels as (
      select 0 as level, null as k1, null as k2, ms, ${sums} from groups group by ms
      union all select 1, ${one1}, null, ms, ${sums} from groups ${each1} group by 2, ms
      ${hasSecond ? part`union all select 2, ${one1}, ${one2}, ms, ${sums} from groups ${each1} ${each2} group by 2, 3, ms` : part``}
    ), places as (
      select *, sum(n) filter (where ms is not null) over (partition by level, k1, k2 order by ms) as until, sum(n) filter (where ms is not null) over (partition by level, k1, k2) as timed from levels
    )
    select level, k1, k2, sum(n)::text as all, sum(asked)::text as asked, sum(talks)::text as talks, sum(failed)::text as failed, sum(waited)::text as waited, coalesce(max(timed), 0)::text as timed,
      (min(ms) filter (where until >= ceil(timed * 0.5)))::text as middle, (min(ms) filter (where until >= ceil(timed * 0.95)))::text as p95, sum(spent)::text as spent, sum(saved)::text as saved
    from places group by level, k1, k2`))
  return new Map(rows.filter(isPlace).map((row) => [placeOf(row), {
    all: Number(row.all), asked: Number(row.asked), talks: Number(row.talks), failed: Number(row.failed), waited: Number(row.waited), savedMinutes: row.saved === null ? null : Number(row.saved),
    times: Number(row.timed) === 0 ? null : { runs: Number(row.timed), middle: Number(row.middle), mean: Math.round(Number(row.spent) / Number(row.timed)), p95: Number(row.p95) },
  }]))
}

/** The scores of the judges, by the agent that they are about. Their sample is so small that it is read by itself. */
async function sumScores(tx: AreaTx, { by, then, days: { from, to } }: UseQuestion, area: AreaOfUse): Promise<Map<string, { judged: number; mean: number }>> {
  const part = partOf(tx)
  const day = part`(f.at at time zone ${area.timeZone})::date`
  // of a run with two models, the score stands in the line of each
  const key = (kind: UseBy | null, name: SqlFragment): SqlFragment =>
    kind === 'agent' ? part`f.package || ${SEAM} || q.agent` : kind === 'model' ? name : keyOfRun(tx, kind, day, area)
  const each = (kind: UseBy | null, table: SqlFragment): SqlFragment => (kind === 'model' ? eachName(tx, kind, listOfRun(tx, kind), table) : part``)
  const hasSecond = then !== null && !(inSeveral(by) && inSeveral(then))
  const rows = all(await sqlOf(tx)<Place & { judged: string; sum: string }>`
    with judged as (
      select q.area_id, q.run_id, q.agent, q.score from quality_runs q where q.area_id = ${tx.area} and q.why = 'sample' and q.state = 'judged' and q.score is not null
    ), found as (
      select q.agent, q.run_id, q.score, ${key(by, part`name1`)} as k1, ${key(hasSecond ? then : null, part`name2`)} as k2
      from judged q join run_facts f on f.area_id = q.area_id and f.run_id = q.run_id ${each(by, part`name1`)} ${each(hasSecond ? then : null, part`name2`)}
      where f.at >= ${from}::text::date::timestamp at time zone ${area.timeZone} and f.at < (${to}::text::date + 1)::timestamp at time zone ${area.timeZone}
    )
    select 0 as level, null as k1, null as k2, count(*)::text as judged, sum(score)::text as sum from (select distinct run_id, agent, score from found) once
    union all select 1, k1, null, count(*)::text, sum(score)::text from (select distinct run_id, agent, score, k1 from found) once group by k1
    union all select 2, k1, k2, count(*)::text, sum(score)::text from found where ${hasSecond}::boolean group by k1, k2`)
  return new Map(rows.filter((row) => isPlace(row) && Number(row.judged) > 0).map((row) => [placeOf(row), { judged: Number(row.judged), mean: Number(row.sum) / Number(row.judged) }]))
}

const NOTHING: OfDays = { costUsd: '0', calls: 0, callsWithoutPrice: 0, tokensIn: 0, tokensCached: 0, tokensOut: 0, tokensThinking: null, tools: 0, runs: 0, people: 0, isThere: false, before: { costUsd: '0', runs: 0 } }

/** Null: nothing is counted in this area. */
export async function sumUse(tx: AreaTx, question: UseQuestion): Promise<UseReport | null> {
  const { by, then, beside, asks } = question
  const area = one(await sqlOf(tx)<AreaOfUse>`select time_zone as "timeZone", named_since::text as "namedSince" from usage_areas where area_id = ${tx.area}`)
  if (!area) return null
  const byMonth = countsByMonth(question)
  const used = await sumDays(tx, question, byMonth)
  const ofRuns = asks.runs || !byMonth ? await sumRuns(tx, question, area, 'worked') : new Map<string, OfRuns>()
  const besides = beside && !byMonth ? await sumRuns(tx, question, area, 'beside') : new Map<string, OfRuns>()
  const firsts = asks.firstWord ? await sumRuns(tx, question, area, 'first_word') : new Map<string, OfRuns>()
  const scores = asks.scores ? await sumScores(tx, question, area) : new Map<string, { judged: number; mean: number }>()

  /** The runs of which nobody knows which agent asked which model. */
  const isUnknown = (place: string): boolean => levelOf(place) === 2 && inSeveral(by) && inSeveral(then)
  /** No day stands beside these. */
  const isAlone = (place: string): boolean => {
    const kinds = [by, then].slice(0, levelOf(place)).filter(isTime)
    return kinds.some((kind) => movedDay(tx, kind, partOf(tx)`null::date`, question) === null)
  }
  const sumsOf = (place: string): UseSums => {
    const runs = ofRuns.get(place)
    const { runs: counted, people, before, isThere: _, ...sums } = used.get(place) ?? NOTHING
    return {
      ...sums, people,
      runs: byMonth ? counted : isUnknown(place) ? null : (runs?.asked ?? 0),
      ofRuns: !asks.runs || isUnknown(place) ? null : { all: runs?.all ?? 0, talks: runs?.talks ?? 0, failed: runs?.failed ?? 0, waited: runs?.waited ?? 0, worked: runs?.times ?? null, savedMinutes: runs?.savedMinutes ?? null },
      firstWord: firsts.get(place)?.times ?? null,
      score: scores.get(place) ?? null,
      before: !beside || isAlone(place) ? null : { costUsd: before.costUsd, runs: byMonth ? before.runs : isUnknown(place) ? null : (besides.get(place)?.asked ?? 0) },
    }
  }
  // what stands only in the days beside has no line, as in the report of a month
  const places = new Set([...[...used].filter(([, { isThere }]) => isThere).map(([place]) => place), ...ofRuns.keys()])
  const known = [...places].filter((place) => place !== '').map((place) => ({ place, keys: keysOf(place) }))
  const nameOf = await namesOf(tx, known.flatMap(({ keys }) => keys.map((text, index) => ({ by: [by, then][index]!, text }))))
  const order = (kind: UseBy) => (a: { text: string; line: UseLine }, b: { text: string; line: UseLine }): number =>
    (isTime(kind) ? 0 : Number(b.line.sums.costUsd) - Number(a.line.sums.costUsd) || (b.line.sums.ofRuns?.all ?? 0) - (a.line.sums.ofRuns?.all ?? 0)) || (a.text < b.text ? -1 : 1)
  const linesOf = (kind: UseBy, those: typeof known): Array<{ text: string; line: UseLine }> =>
    those.map(({ place, keys }) => ({ text: keys.at(-1)!, line: { key: nameOf(kind, keys.at(-1)!), sums: sumsOf(place) } })).toSorted(order(kind))
  const within = Map.groupBy(known.filter(({ keys }) => keys.length === 2), ({ keys }) => keys[0]!)
  return {
    total: sumsOf(''),
    lines: linesOf(by, known.filter(({ keys }) => keys.length === 1)).map(({ text, line }) => ({ ...line, lines: then ? linesOf(then, within.get(text) ?? []).map((one) => one.line) : [] })),
  }
}

/** What the keys say, with the names that somebody or something has now. */
async function namesOf(tx: AreaTx, keys: ReadonlyArray<{ by: UseBy; text: string }>): Promise<(by: UseBy, text: string) => UseKey> {
  const sql = sqlOf(tx)
  const behind = (is: (text: string) => boolean, by: UseBy): string => JSON.stringify([...new Set(keys.filter((key) => key.by === by && is(key.text)).map(({ text }) => text.split(SEAM)[1]!))])
  const [people, programs, releases] = [behind((text) => text.startsWith('person'), 'person'), behind((text) => text.startsWith('key'), 'person'), behind(() => true, 'release')]
  type Named = { id: string; name: string | null; email: string | null }
  const read = async (ids: string, rows: () => Promise<readonly Named[]>): Promise<Map<string, Named>> => new Map(ids === '[]' ? [] : (await rows()).map((row) => [row.id, row]))
  const persons = await read(people, () => sql<Named>`select id, name, email from people where id = any(array(select jsonb_array_elements_text(${people}::text::jsonb)))`)
  const access = await read(programs, () => sql<Named>`select id, name, null as email from access_keys where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${programs}::text::jsonb)))`)
  const versions = await read(releases, () => sql<Named>`select id, version as name, null as email from releases where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${releases}::text::jsonb)))`)
  return (by, text) => {
    const [first, second = ''] = text.split(SEAM) as [string, string?]
    switch (by) {
      case 'package': return { by, package: first }
      case 'agent': return { by, package: first, agent: second }
      case 'workflow': return { by, package: first, workflow: second }
      case 'release': return { by, package: first, release: second, version: versions.get(second)?.name ?? null }
      case 'model': {
        // the name of a connection has no such sign, and that of a model can have many
        const at = text.indexOf('/')
        return { by, connection: text.slice(0, at), model: text.slice(at + 1) }
      }
      case 'person': {
        const who = first === 'person' ? persons.get(second) : first === 'key' ? access.get(second) : undefined
        return { by, kind: first as UsagePayerKind, id: second, name: who?.name ?? null, email: who?.email ?? null }
      }
      case 'cost_centre': return { by, costCentre: text }
      default: return { by, at: text }
    }
  }
}
