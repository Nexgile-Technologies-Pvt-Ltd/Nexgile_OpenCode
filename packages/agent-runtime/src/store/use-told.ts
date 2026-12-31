/**
 * What an area tells Studio of the use of its agents (SEE-4, `../studio-link/use.ts`): the same numbers as its own reports (`use.ts`), but a day at a time
 * and in lines that Studio can add up with those of other days, areas and Runtimes. So a time stands there with how often it was there, and never as a middle.
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { Decimal } from '../contracts/json.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { isTimed, RUNS_WITH } from './run-asks.ts'
import { BAD_RUN_STATES, roughOf, withOwnPlan } from './run-facts.ts'
import { type AreaOfUse, askedModel, eachName, keyOfRun, namesOf, SEAM, type UseKey } from './use-keys.ts'
import { knownUse, type SavedTime } from './use.ts'

/** A run with two agents or two models stands in the lines of both, and once in each of the others. */
export const TOLD_USE_OF = ['all', 'agent', 'workflow', 'release', 'model'] as const
export type ToldUseOf = (typeof TOLD_USE_OF)[number]

/** How often each time was there, from the shortest, and their sum in milliseconds. */
export interface ToldTimes {
  sum: number
  steps: Array<[ms: number, times: number]>
}
export interface ToldUse {
  of: ToldUseOf
  /** Empty: none, and always for `all`. A release has its version. A model goes without its connection, whose name means nothing in another Runtime: a run that asked one model over two of them has it once. */
  name: string
  package: string
  costCentre: string
  /** Null: it was not asked for. */
  who: Omit<Extract<UseKey, { by: 'person' }>, 'by'> | null
  /** Those that asked a model, of `allRuns`, which began on this day. */
  runs: number
  allRuns: number
  talks: number
  failed: number
  waited: number
  worked: ToldTimes
  firstWord: ToldTimes
  savedMinutes: Decimal | null
  costUsd: Decimal
  calls: number
  callsWithoutPrice: number
  tokensIn: number
  tokensCached: number
  tokensOut: number
  tokensThinking: number | null
  judged: number
  scoreSum: Decimal
}

/**
 * What the area lets Studio know, and to whom: a text with the pairing, and with whatever else changes the numbers of days that are over. When one of them is
 * another one than before, every day is told again. `no`: nothing is left to tell, and Studio hears elsewhere that it has to forget what it has.
 */
export async function setToldUse(tx: AreaTx, tells: 'no' | 'numbers' | 'people', to: string): Promise<void> {
  const sql = sqlOf(tx)
  if (tells === 'no') {
    await sql`delete from studio_use_areas where area_id = ${tx.area}`
    await sql`delete from studio_use_days where area_id = ${tx.area}`
    return
  }
  const changed = await sql`
    insert into studio_use_areas as t (area_id, tells, told_to) select area_id, ${tells}, ${to} from usage_areas where area_id = ${tx.area}
    on conflict (area_id) do update set tells = excluded.tells, told_to = excluded.told_to where (t.tells, t.told_to) <> (excluded.tells, excluded.told_to) returning area_id`
  if (changed.length === 0) return
  await sql`delete from studio_use_days where area_id = ${tx.area}`
  await sql`select note_all_use_days(${tx.area})`
}

/** Something was used in these runs at these times, so the days of both are told again. Call it in the transaction that deletes the notes of the events. */
export async function noteUseDays(tx: AreaTx, { runs, times = [] }: { runs: readonly string[]; times?: readonly Date[] }): Promise<void> {
  if (runs.length === 0) return
  await sqlOf(tx)`
    insert into studio_use_days as d (area_id, day)
      select distinct t.area_id, (x.at at time zone u.time_zone)::date as day from studio_use_areas t join usage_areas u on u.area_id = t.area_id
        cross join lateral (select value::timestamptz as at from jsonb_array_elements_text(${JSON.stringify(times)}::text::jsonb)
          union select f.at from run_facts f where f.area_id = t.area_id and f.run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runs)}::text::jsonb)))) x
        where t.area_id = ${tx.area} order by day
      on conflict (area_id, day) do update set version = d.version + 1`
}

export interface UntoldDay {
  day: string
  version: number
}
/** The days that changed since Studio heard of them, the newest first. One that is still counted out of the record of before is not among them. */
export async function listUntoldUse(tx: AreaTx, limit: number): Promise<UntoldDay[]> {
  const until = (await knownUse(tx))?.countingUntil ?? null
  return all(await sqlOf(tx)<UntoldDay>`
    select day::text as day, version from studio_use_days where area_id = ${tx.area} and told < version and day > ${until ?? '-infinity'}::text::date order by studio_use_days.day desc limit ${limit}`)
}
/** Studio has these. What came in the meantime stays to be told. */
export async function markUseTold(tx: AreaTx, days: readonly UntoldDay[], to: string): Promise<void> {
  await sqlOf(tx)`
    update studio_use_days d set told = x.version from jsonb_to_recordset(${JSON.stringify(days)}::text::jsonb) as x (day date, version int)
    where d.area_id = ${tx.area} and d.day = x.day and d.told < x.version and exists (select 1 from studio_use_areas where area_id = ${tx.area} and told_to = ${to})`
  // Studio shows no older ones
  await sqlOf(tx)`delete from studio_use_days where area_id = ${tx.area} and day < current_date - 402`
}

interface Line {
  of: ToldUseOf
  name: string
  package: string
  centre: string
  who: string
}
const placeOf = ({ of, name, package: named, centre, who }: Line): string => [of, name, named, centre, who].join('\n')
/** The models of a run, each once. */
const eachModel = (tx: AreaTx, models: SqlFragment): SqlFragment =>
  partOf(tx)`cross join lateral (select distinct substr(name1, strpos(name1, '/') + 1) as name from (select 1) one ${eachName(tx, 'model', models, partOf(tx)`name1`)})`
const NO_TIMES: ToldTimes = { sum: 0, steps: [] }

/** Everything that was used on this day, and what became of the runs that began on it. `people`: apart for each person and program, as the area names them. */
export async function readToldUse(tx: AreaTx, day: string, { people, saves }: { people: boolean; saves: readonly SavedTime[] }): Promise<ToldUse[]> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const area = one(await sql<AreaOfUse>`select time_zone as "timeZone", named_since::text as "namedSince" from usage_areas where area_id = ${tx.area}`)
  if (!area) return []
  const whoRan = people ? keyOfRun(tx, 'person', part`null::date`, area) : part`''`

  const used = all(await sql<Line & Record<'usd' | 'calls' | 'withoutPrice' | 'tokensIn' | 'tokensCached' | 'tokensOut', string> & { tokensThinking: string | null }>`
    select k.of, k.name, l.package, l.cost_centre as centre, ${people ? part`l.payer_kind || ${SEAM} || l.payer` : part`''`} as who, trim_scale(sum(d.usd))::text as usd, sum(d.calls)::text as calls, sum(d.calls_without_price)::text as "withoutPrice",
      sum(d.tokens_in)::text as "tokensIn", sum(d.tokens_cached)::text as "tokensCached", sum(d.tokens_out)::text as "tokensOut", sum(d.tokens_thinking)::text as "tokensThinking"
    from usage_days d join usage_lines l on l.area_id = d.area_id and l.id = d.line
      cross join lateral (values ('all', ''), ('agent', l.agent), ('workflow', l.workflow), ('release', l.release_id), ('model', l.model)) k (of, name)
    where d.area_id = ${tx.area} and d.day = ${day}::text::date group by 1, 2, 3, 4, 5`)

  const minutes = saves.map(({ package: name, workflow, agent, minutes: each }) => ({ package: name, workflow: workflow ?? `chat:${agent}`, talks: workflow === undefined, minutes: each }))
  type OfRuns = Line & Record<'runs' | 'allRuns' | 'talks' | 'failed' | 'waited' | 'sum', string> & { saved: string | null; steps: Array<[number, number]> | null }
  const runsWith = async (ms: SqlFragment, isThere: SqlFragment, only: SqlFragment) => all(await sql<OfRuns>`
    with found as (
      select f.package, f.workflow, f.release_id, coalesce(f.cost_centre, '') as centre, ${whoRan} as who, names_in_uses(f.uses, 'agent:') as agents, names_in_uses(f.uses, 'model:') as models,
        case when ${isThere} then ${roughOf(tx, ms)} end as rough, case when ${isThere} then ${ms} end as spent,
        ${askedModel(tx)} as asked, coalesce(f.begins_talk, false) as talks, f.state = any(string_to_array(${BAD_RUN_STATES.join(',')}, ',')) as failed, ${RUNS_WITH.wait(tx)} as waited,
        case when s.talks then case when f.begins_talk then s.minutes end when f.state = 'done' then s.minutes end as saved
      from run_facts f left join jsonb_to_recordset(${JSON.stringify(minutes)}::text::jsonb) s (package text, workflow text, talks boolean, minutes numeric) on s.package = f.package and s.workflow = f.workflow
      where f.area_id = ${tx.area} and f.at >= ${day}::text::date::timestamp at time zone ${area.timeZone} and f.at < (${day}::text::date + 1)::timestamp at time zone ${area.timeZone} ${only}
    ), lines as (
      select 'all' as of, '' as name, f.* from found f union all select 'workflow', f.workflow, f.* from found f union all select 'release', f.release_id, f.* from found f
      union all select 'agent', name1, f.* from found f ${eachName(tx, 'agent', part`f.agents`, part`name1`)}
      union all select 'model', m.name, f.* from found f ${eachModel(tx, part`f.models`)} m
    ), steps as (
      select of, name, package, centre, who, rough, count(*) as n, coalesce(sum(spent), 0) as spent, count(*) filter (where asked) as asked, count(*) filter (where talks) as talks,
        count(*) filter (where failed) as failed, count(*) filter (where waited) as waited, sum(saved) as saved
      from lines group by 1, 2, 3, 4, 5, 6
    )
    select of, name, package, centre, who, sum(asked)::text as runs, sum(n)::text as "allRuns", sum(talks)::text as talks, sum(failed)::text as failed, sum(waited)::text as waited, trim_scale(sum(saved))::text as saved,
      sum(spent)::text as sum, json_agg(json_build_array(rough, n) order by rough) filter (where rough is not null) as steps
    from steps group by 1, 2, 3, 4, 5`)
  const [runs, firsts] = await withOwnPlan(tx, {}, async () => [
    await runsWith(part`f.worked_ms`, isTimed(tx), part``), await runsWith(part`f.first_word_ms`, part`true`, part`and f.first_word_ms is not null`),
  ] as const)

  // the score of a run is about one of its agents, and stands in the line of each of its models
  const judged = all(await sql<Line & { judged: string; score: string }>`
    with judged as (
      select f.package, f.workflow, f.release_id, coalesce(f.cost_centre, '') as centre, ${whoRan} as who, names_in_uses(f.uses, 'model:') as models, q.agent, q.score
      from quality_runs q join run_facts f on f.area_id = q.area_id and f.run_id = q.run_id
      where q.area_id = ${tx.area} and q.why = 'sample' and q.state = 'judged' and q.score is not null
        and f.at >= ${day}::text::date::timestamp at time zone ${area.timeZone} and f.at < (${day}::text::date + 1)::timestamp at time zone ${area.timeZone}
    ), lines as (
      select k.of, k.name, f.* from judged f cross join lateral (values ('all', ''), ('agent', f.agent), ('workflow', f.workflow), ('release', f.release_id)) k (of, name)
      union all select 'model', m.name, f.* from judged f ${eachModel(tx, part`f.models`)} m
    )
    select of, name, package, centre, who, count(*)::text as judged, trim_scale(sum(score))::text as score from lines group by 1, 2, 3, 4, 5`)

  const by = <T extends Line>(rows: readonly T[]): Map<string, T> => new Map(rows.map((row) => [placeOf(row), row]))
  const [ofUsed, ofRuns, ofFirsts, ofScores] = [by(used), by(runs), by(firsts), by(judged)]
  const places = new Map([...used, ...runs, ...judged].map(({ of, name, package: named, centre, who }): [string, Line] => {
    const line = { of, name, package: named, centre, who }
    return [placeOf(line), line]
  }))
  const lines = [...places.values()]
  const nameOf = await namesOf(tx, [...(people ? lines : []).map(({ who }) => ({ by: 'person' as const, text: who })), ...lines.filter(({ of }) => of === 'release').map((line) => ({ by: 'release' as const, text: `${line.package}${SEAM}${line.name}` }))])
  const times = (row: OfRuns | undefined): ToldTimes => (row?.steps ? { sum: Number(row.sum), steps: row.steps.map(([ms, n]) => [Number(ms), Number(n)]) } : NO_TIMES)
  return [...places].map(([place, line]): ToldUse => {
    const [use, run, score] = [ofUsed.get(place), ofRuns.get(place), ofScores.get(place)]
    const { by: _, ...who } = nameOf('person', line.who) as Extract<UseKey, { by: 'person' }>
    const release = line.of === 'release' ? (nameOf('release', `${line.package}${SEAM}${line.name}`) as Extract<UseKey, { by: 'release' }>).version : null
    return {
      of: line.of, name: release ?? line.name, package: line.package, costCentre: line.centre, who: people ? who : null,
      runs: Number(run?.runs ?? 0), allRuns: Number(run?.allRuns ?? 0), talks: Number(run?.talks ?? 0), failed: Number(run?.failed ?? 0), waited: Number(run?.waited ?? 0),
      worked: times(run), firstWord: times(ofFirsts.get(place)), savedMinutes: run?.saved ?? null,
      costUsd: use?.usd ?? '0', calls: Number(use?.calls ?? 0), callsWithoutPrice: Number(use?.withoutPrice ?? 0), tokensIn: Number(use?.tokensIn ?? 0), tokensCached: Number(use?.tokensCached ?? 0), tokensOut: Number(use?.tokensOut ?? 0),
      tokensThinking: use?.tokensThinking == null ? null : Number(use.tokensThinking), judged: Number(score?.judged ?? 0), scoreSum: score?.score ?? '0',
    }
  }).toSorted((a, b) => TOLD_USE_OF.indexOf(a.of) - TOLD_USE_OF.indexOf(b.of) || Number(b.costUsd) - Number(a.costUsd) || b.allRuns - a.allRuns)
}
