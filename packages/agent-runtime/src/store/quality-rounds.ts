/**
 * Rounds of judging (EVA-4, #2189): the runs that somebody chose, the judges that look at them now, and what came of it. Nothing here touches the rows and
 * the money of the daily sample, `quality.ts` and `quality-work.ts`, so a round bends no chart and starts no alert.
 */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import type { JudgedPlace } from '@nexgile/agent-spec/judges'
import type { Severity } from '@nexgile/agent-spec/schema'
import type { Decimal, JsonObject } from '../contracts/index.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { ScoreRow } from './quality.ts'
import { type AgentOfPackage, kindOfRun } from './quality-work.ts'
import { mayBeSeen, type RunFinder, thatFit, withOwnPlan } from './run-facts.ts'

const listOf = (all: readonly string[]): string => JSON.stringify(all)

// --- Which runs ------------------------------------------------------------------------------------------------------------------------------

/**
 * Why a run cannot be judged. `at_work`: it goes on. `deleted`: its record or its data is gone. `test`: nobody did real work in it. `outside`: an agent of another kit
 * worked there, and the Runtime does not see what it wrote. `no_agent`: no agent worked in it, or none of those that were asked for. `no_release`: its package cannot be read any more.
 */
export const LEFT_OUT = ['at_work', 'deleted', 'test', 'outside', 'no_agent', 'no_release'] as const
export type LeftOut = (typeof LEFT_OUT)[number]
export type LeftOutRuns = Partial<Record<LeftOut, number>>

export interface RunsToChoose {
  /** What a filter finds, or the runs that somebody ticked. The caller sees to what may be seen: `runsOf`. */
  finder: RunFinder
  runs?: readonly string[] | undefined
  /** Only the work of these. Left out: of every agent. */
  agents?: readonly AgentOfPackage[] | undefined
  /** So many at most, drawn by lot out of all that can be judged. */
  most: number
}
export interface ChosenRuns {
  found: number
  /** Of these, so many can be judged. */
  able: number
  /** In the order of the lot, which is the same each time. */
  runs: string[]
  leftOut: LeftOutRuns
}

const isOneOf = (tx: AreaTx, agents: readonly AgentOfPackage[] | undefined) =>
  agents === undefined ? partOf(tx)`true` : partOf(tx)`exists (select 1 from jsonb_to_recordset(${JSON.stringify(agents)}::text::jsonb) as a (package text, agent text) where a.package = w.package and a.agent = w.agent)`

/** The runs that a round would take now. The lot is the digest of the number of a run, so it says nothing about the hour or about what came of the run. */
export async function chooseRunsToJudge(tx: AreaTx, { finder, runs, agents, most }: RunsToChoose): Promise<ChosenRuns> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const [row] = await withOwnPlan(tx, finder, () => sql<{ counts: string | null; ids: string | null }>`
    with looked as materialized (
      select r.id, case
          when r.is_test or c.is_try then 'test'
          when r.ended_at is null then 'at_work'
          when r.record_deleted_by is not null or r.values_deleted_at is not null or c.data_key_destroyed_at is not null then 'deleted'
          when r.door_agent is not null then 'outside'
          when not exists (select 1 from (select r.package, substr(u, 7) as agent from unnest(f.uses) u where u ^@ 'agent:') w where ${isOneOf(tx, agents)}) then 'no_agent'
          else 'able' end as why
      from run_facts f join runs r on r.area_id = f.area_id and r.id = f.run_id join cases c on c.area_id = r.area_id and c.id = r.case_id
      where ${mayBeSeen(tx, finder)} and ${thatFit(tx, finder)} ${runs === undefined ? part`` : part`and f.run_id = any(array(select jsonb_array_elements_text(${listOf(runs)}::text::jsonb)))`}
    ), taken as (select id from looked where why = 'able' order by md5(id), id limit ${most})
    select (select jsonb_object_agg(why, count) from (select why, count(*) from looked group by why) n)::text as counts, (select jsonb_agg(id order by md5(id), id) from taken)::text as ids`)
  const { able = 0, ...leftOut } = JSON.parse(row!.counts ?? '{}') as Partial<Record<LeftOut | 'able', number>>
  return { found: able + Object.values(leftOut).reduce((sum, count) => sum + count, 0), able, leftOut, runs: JSON.parse(row!.ids ?? '[]') as string[] }
}

/** What one agent did in one run. */
export interface WorkInRun extends AgentOfPackage {
  runId: string
  caseId: string
  workflow: string
  kind: 'run' | 'answer'
  version: string
  releaseDigest: string
}
/** The work of the agents in these runs, in the order in which the runs are named. */
export async function listWorkInRuns(tx: AreaTx, runs: readonly string[], agents?: readonly AgentOfPackage[]): Promise<WorkInRun[]> {
  if (runs.length === 0) return []
  return all(await sqlOf(tx)<WorkInRun>`
    select r.id as "runId", r.case_id as "caseId", r.package, r.workflow, w.agent, ${kindOfRun(tx, partOf(tx)`w.agent`)} as kind, l.version, l.digest as "releaseDigest"
    from jsonb_array_elements_text(${listOf(runs)}::text::jsonb) with ordinality n (id, place) join runs r on r.area_id = ${tx.area} and r.id = n.id join run_facts f on f.area_id = r.area_id and f.run_id = r.id
      join releases l on l.area_id = r.area_id and l.id = r.release_id cross join lateral (select distinct r.package, substr(u, 7) as agent from unnest(f.uses) u where u ^@ 'agent:') w
    where ${isOneOf(tx, agents)} order by n.place, w.agent`)
}

// --- A round ---------------------------------------------------------------------------------------------------------------------------------

export const ROUND_STATES = ['working', 'done', 'stopped'] as const
export type RoundState = (typeof ROUND_STATES)[number]
/** How many got about 1, 2, 3, 4 and 5. */
export type MarksSpread = [number, number, number, number, number]

export interface RoundMaker {
  kind: 'person' | 'access_key'
  id: string
}
export interface RoundRow {
  id: string
  name: string
  maker: RoundMaker
  askedAt: Date
  /** As whoever asked for it wrote it down. */
  chosen: JsonObject
  found: number
  runs: number
  works: number
  leftOut: LeftOutRuns
  agents: Array<AgentOfPackage & { works: number }>
  expectedUsd: Decimal | null
  expectedMs: number | null
  state: RoundState
  /** Somebody pressed Stop. What a judge looks at in this moment is still ended. */
  stoppedAt: Date | null
  stoppedBy: string | null
  problem: string | null
  nextAt: Date | null
  pauses: number
  shortOf: Decimal | null
  judged: number
  noResult: number
  leftOver: number
  low: number
  critical: number
  sum: number
  spread: MarksSpread
  usd: Decimal
  tookMs: number
  endedAt: Date | null
  /** So many wait for a judge. Those that are neither here nor in one of the other numbers were deleted with the record of their run. */
  waits: number
}
type RawRound = Omit<RoundRow, 'maker' | 'chosen' | 'leftOut' | 'agents'> & { maker_kind: RoundMaker['kind']; maker_id: string; chosen: string; left_out: string; agents: string }
const COLUMNS = (tx: AreaTx) => partOf(tx)`
  q.id::text as id, q.name, q.made_by_kind as maker_kind, q.made_by as maker_id, q.asked_at as "askedAt", q.chosen::text as chosen, q.found, q.runs, q.works, q.left_out::text as left_out, q.agents::text as agents,
  q.expected_usd::text as "expectedUsd", q.expected_ms::float8 as "expectedMs", q.state, q.stopped_at as "stoppedAt", q.stopped_by as "stoppedBy", q.problem, q.next_at as "nextAt", q.pauses, q.short_of::text as "shortOf",
  q.judged, q.no_result as "noResult", q.left_over as "leftOver", q.low, q.critical, q.score_sum::float8 as sum, q.spread, q.usd::text as usd, q.took_ms::float8 as "tookMs", q.ended_at as "endedAt",
  case when q.state = 'working' then (select count(*)::int from quality_round_works w where w.area_id = q.area_id and w.round_id = q.id and w.state = 'waits') else 0 end as waits`
const toRound = ({ maker_kind: kind, maker_id: id, chosen, left_out: leftOut, agents, spread, ...row }: RawRound): RoundRow => ({
  ...row, spread: [...spread] as MarksSpread, maker: { kind, id }, chosen: JSON.parse(chosen) as JsonObject, leftOut: JSON.parse(leftOut) as LeftOutRuns, agents: JSON.parse(agents) as RoundRow['agents'],
})

export interface RoundJudgeRow {
  /** `ready:<id>@<version>`, or `judge:<package>/<file>`. */
  judge: string
  /** The judge as a setting has it, and the release whose file it is. */
  asked: JsonObject
  title: string
  least: number
  most: number
  goodFrom: number
  judged: number
  low: number
  critical: number
  noResult: number
  /** So much work at which this judge does not look. */
  notFor: number
  problem: string | null
  sum: number
  spread: MarksSpread
  usd: Decimal
  tookMs: number
}
export type NewRoundJudge = Pick<RoundJudgeRow, 'judge' | 'asked' | 'title' | 'least' | 'most' | 'goodFrom'>
export interface NewRound extends Pick<RoundRow, 'id' | 'name' | 'maker' | 'askedAt' | 'chosen' | 'found' | 'leftOut' | 'expectedUsd' | 'expectedMs'> {
  works: readonly WorkInRun[]
  judges: readonly NewRoundJudge[]
}

/** Begins a round, once: with the same number again nothing happens, and the answer is false. */
export async function addRound(tx: AreaTx, { id, name, maker, askedAt, chosen, found, leftOut, expectedUsd, expectedMs, works, judges }: NewRound): Promise<boolean> {
  const sql = sqlOf(tx)
  const agents = [...Map.groupBy(works, (work) => JSON.stringify([work.package, work.agent])).values()].map((its) => ({ package: its[0]!.package, agent: its[0]!.agent, works: its.length })).toSorted((a, b) => b.works - a.works)
  const added = await sql`
    insert into quality_rounds (area_id, id, name, made_by_kind, made_by, asked_at, chosen, found, runs, works, left_out, agents, expected_usd, expected_ms)
    values (${tx.area}, ${id}::text::uuid, ${name}, ${maker.kind}, ${maker.id}, ${askedAt}, ${JSON.stringify(chosen)}::text::jsonb, ${found}, ${new Set(works.map(({ runId }) => runId)).size}, ${works.length}, ${JSON.stringify(leftOut)}::text::jsonb,
      ${JSON.stringify(agents)}::text::jsonb, ${expectedUsd}::numeric, ${expectedMs === null ? null : Math.round(expectedMs)}::bigint)
    on conflict (area_id, id) do nothing returning 1`
  if (added.length === 0) return false
  await sql`
    insert into quality_round_judges (area_id, round_id, judge, place, asked, title, least, most, good_from)
    select ${tx.area}, ${id}::text::uuid, x.judge, (n.place - 1)::int, x.asked, x.title, x.least, x.most, x."goodFrom"
    from jsonb_array_elements(${JSON.stringify(judges)}::text::jsonb) with ordinality n (one, place) cross join lateral jsonb_to_record(n.one) as x (judge text, asked jsonb, title text, least int, most int, "goodFrom" int)`
  await sql`
    insert into quality_round_works (area_id, round_id, run_id, agent, package, version, kind, place)
    select ${tx.area}, ${id}::text::uuid, x."runId", x.agent, x.package, x.version, x.kind, n.place::int
    from jsonb_array_elements(${JSON.stringify(works.map(({ runId, agent, package: of, version, kind }) => ({ runId, agent, package: of, version, kind })))}::text::jsonb) with ordinality n (one, place)
      cross join lateral jsonb_to_record(n.one) as x ("runId" text, agent text, package text, version text, kind text)`
  return true
}

export async function getRound(tx: AreaTx, id: string): Promise<RoundRow | null> {
  const row = one(await sqlOf(tx)<RawRound>`select ${COLUMNS(tx)} from quality_rounds q where q.area_id = ${tx.area} and q.id = ${id}::text::uuid`)
  return row && toRound(row)
}
/** The newest first. `search`: only those with this in their name. */
export async function listRounds(tx: AreaTx, { search, state, maker, before, limit }: { search?: string | undefined; state?: RoundState | undefined; maker?: string | undefined; before?: { askedAt: Date; id: string } | undefined; limit?: number } = {}): Promise<RoundRow[]> {
  const part = partOf(tx)
  return (await sqlOf(tx)<RawRound>`
    select ${COLUMNS(tx)} from quality_rounds q where q.area_id = ${tx.area} ${search === undefined ? part`` : part`and q.name ~ ${lookedForIn(search)}`} ${state === undefined ? part`` : part`and q.state = ${state}`}
      ${maker === undefined ? part`` : part`and q.made_by = ${maker}`} ${before === undefined ? part`` : part`and (q.asked_at, q.id) < (${before.askedAt}, ${before.id}::text::uuid)`}
    order by q.asked_at desc, q.id desc limit ${pageSize(limit)}`).map(toRound)
}

/** The judges of these rounds, each in the order in which they were chosen. */
export async function listRoundJudges(tx: AreaTx, rounds: readonly string[]): Promise<Map<string, RoundJudgeRow[]>> {
  if (rounds.length === 0) return new Map()
  const rows = await sqlOf(tx)<Omit<RoundJudgeRow, 'asked'> & { round: string; asked: string }>`
    select round_id::text as round, judge, asked::text as asked, title, least, most, good_from as "goodFrom", judged, low, critical, no_result as "noResult", not_for as "notFor", problem, score_sum::float8 as sum, spread, usd::text as usd, took_ms::float8 as "tookMs"
    from quality_round_judges where area_id = ${tx.area} and round_id = any(array(select id::uuid from jsonb_array_elements_text(${listOf(rounds)}::text::jsonb) id)) order by round_id, place`
  return Map.groupBy(rows.map(({ round, asked, spread, ...row }) => ({ round, ...row, spread: [...spread] as MarksSpread, asked: JSON.parse(asked) as JsonObject })), ({ round }) => round) as Map<string, RoundJudgeRow[]>
}

/** Gives a round another name. `changed`: it is not called `was` any more, so somebody else was faster. */
export async function renameRound(tx: AreaTx, id: string, { name, was }: { name: string; was: string }): Promise<'done' | 'changed' | 'gone'> {
  const sql = sqlOf(tx)
  if ((await sql`update quality_rounds set name = ${name} where area_id = ${tx.area} and id = ${id}::text::uuid and name = ${was} returning 1`).length > 0) return 'done'
  return (await sql`select 1 from quality_rounds where area_id = ${tx.area} and id = ${id}::text::uuid`).length > 0 ? 'changed' : 'gone'
}

/**
 * Nothing new begins in this round, and what nobody looks at now is not judged any more. What a judge looks at in this moment is ended, and then the round is over: `closeRound`.
 * False: it is over already, or somebody has stopped it before.
 */
export async function stopRound(tx: AreaTx, id: string, { by, at }: { by: string; at: Date }): Promise<boolean> {
  const sql = sqlOf(tx)
  if ((await sql`update quality_rounds set stopped_at = ${at}, stopped_by = ${by}, problem = null, next_at = null where area_id = ${tx.area} and id = ${id}::text::uuid and state = 'working' and stopped_at is null returning 1`).length === 0) return false
  await leaveWorks(tx, id, at)
  return true
}
/** Of a round that somebody has stopped: what no program looks at. What one takes or gives back in this moment is left the next time: whoever judges locks its work before the round. */
async function leaveWorks(tx: AreaTx, id: string, at: Date): Promise<void> {
  await sqlOf(tx)`
    with left_now as (
      update quality_round_works w set state = 'left', ended_at = ${at}, next_at = null, taken_by = null, taken_until = null, held_usd = 0
      from (select run_id, agent, held_usd from quality_round_works where area_id = ${tx.area} and round_id = ${id}::text::uuid and state = 'waits' and (taken_until is null or taken_until <= ${at}) order by place for update skip locked) o
      where w.area_id = ${tx.area} and w.round_id = ${id}::text::uuid and w.run_id = o.run_id and w.agent = o.agent returning o.held_usd as lost
    ), counted as (select count(*)::int as works, coalesce(sum(lost), 0) as lost from left_now), paid as (
      insert into quality_round_costs as c (area_id, day, usd) select ${tx.area}, (${at}::timestamptz at time zone (select time_zone from areas where id = ${tx.area}))::date, lost from counted where lost > 0
      on conflict (area_id, day) do update set usd = c.usd + excluded.usd returning 1
    )
    update quality_rounds q set left_over = q.left_over + n.works, usd = q.usd + n.lost from counted n where q.area_id = ${tx.area} and q.id = ${id}::text::uuid and n.works > 0 and (select count(*) from paid) >= 0`
}

/** False: it was gone. What a judge looks at in this moment is thrown away. */
export async function deleteRound(tx: AreaTx, id: string): Promise<boolean> {
  const sql = sqlOf(tx)
  // the work before the round, as whoever judges does it
  await sql`select 1 from quality_round_works where area_id = ${tx.area} and round_id = ${id}::text::uuid order by run_id, agent for update`
  return (await sql`delete from quality_rounds where area_id = ${tx.area} and id = ${id}::text::uuid returning 1`).length > 0
}

// --- For the program that judges ----------------------------------------------------------------------------------------------------------------

/** The rounds in which something may be done now, the oldest first. `limit`: what all rounds may cost on a day now; one that waits because less was allowed goes on at once. */
export async function listOpenRounds(tx: AreaTx, { at, limit }: { at: Date; limit: Decimal }): Promise<Array<Pick<RoundRow, 'id' | 'maker' | 'stoppedAt' | 'stoppedBy' | 'agents' | 'pauses' | 'problem'>>> {
  const rows = await sqlOf(tx)<{ id: string; kind: RoundMaker['kind']; maker: string; stoppedAt: Date | null; stoppedBy: string | null; agents: string; pauses: number; problem: string | null }>`
    select id::text as id, made_by_kind as kind, made_by as maker, stopped_at as "stoppedAt", stopped_by as "stoppedBy", agents::text as agents, pauses, problem from quality_rounds
    where area_id = ${tx.area} and state = 'working' and (next_at is null or next_at <= ${at} or short_of < ${limit}::numeric) order by asked_at, id`
  return rows.map(({ kind, maker, agents, ...row }) => ({ ...row, maker: { kind, id: maker }, agents: JSON.parse(agents) as RoundRow['agents'] }))
}

export interface RoundWork extends WorkInRun {
  round: string
  place: number
  /** So often something broke that is no matter of a judge. */
  tries: number
  /** What its judges have said in an earlier try. */
  said: Array<Pick<ScoreRow, 'judge' | 'title' | 'result' | 'least' | 'most' | 'goodFrom' | 'severity' | 'problem'> & { tookMs: number }>
}
type RoundWorkRef = Pick<RoundWork, 'round' | 'runId' | 'agent'>
const isIt = (tx: AreaTx, { round, runId, agent }: RoundWorkRef) => partOf(tx)`area_id = ${tx.area} and round_id = ${round}::text::uuid and run_id = ${runId} and agent = ${agent}`

export interface TakeRoundWork {
  program: string
  at: Date
  until: Date
  today: string
  /** Somebody has stopped these agents, so their work waits. */
  but: readonly AgentOfPackage[]
}
/**
 * The next piece of a round, for this program alone until `until`. What broke before comes last. Of a program that died nobody knows whether a model has answered it, so what it had set aside
 * counts as spent. Null: nothing can be taken now.
 */
export async function takeRoundWork(tx: AreaTx, round: string, { program, at, until, today, but }: TakeRoundWork): Promise<RoundWork | null> {
  const [row] = await sqlOf(tx)<Omit<RoundWork, 'said'> & { said: string }>`
    with next as (
      select w.run_id, w.agent, w.held_usd from quality_round_works w join quality_rounds q on q.area_id = w.area_id and q.id = w.round_id
      where w.area_id = ${tx.area} and w.round_id = ${round}::text::uuid and w.state = 'waits' and q.stopped_at is null and (w.next_at is null or w.next_at <= ${at}) and (w.taken_until is null or w.taken_until <= ${at})
        and not exists (select 1 from jsonb_to_recordset(${JSON.stringify(but)}::text::jsonb) as a (package text, agent text) where a.package = w.package and a.agent = w.agent)
      order by (w.problem is not null), w.place limit 1 for update of w skip locked
    ), lost as (
      insert into quality_round_costs as c (area_id, day, usd) select ${tx.area}, ${today}::text::date, held_usd from next where held_usd > 0 on conflict (area_id, day) do update set usd = c.usd + excluded.usd returning 1
    ), of_round as (
      update quality_rounds q set usd = q.usd + n.held_usd from next n where q.area_id = ${tx.area} and q.id = ${round}::text::uuid and n.held_usd > 0 and (select count(*) from lost) > 0
    )
    update quality_round_works w set taken_by = ${program}, taken_until = ${until}, held_usd = 0
    from next, runs r join releases l on l.area_id = r.area_id and l.id = r.release_id
    where w.area_id = ${tx.area} and w.round_id = ${round}::text::uuid and w.run_id = next.run_id and w.agent = next.agent and r.area_id = w.area_id and r.id = w.run_id
    returning w.round_id::text as round, w.run_id as "runId", w.agent, w.package, w.version, w.kind, w.place, w.tries, r.case_id as "caseId", r.workflow, l.digest as "releaseDigest",
      (select coalesce(jsonb_agg(jsonb_build_object('judge', s.judge, 'title', s.title, 'result', s.result, 'least', s.least, 'most', s.most, 'goodFrom', s.good_from, 'severity', s.severity, 'problem', s.problem, 'tookMs', s.took_ms) order by s.judge), '[]')::text
        from quality_round_scores s where s.area_id = w.area_id and s.round_id = w.round_id and s.run_id = w.run_id and s.agent = w.agent) as said`
  return row ? { ...row, said: JSON.parse(row.said) as RoundWork['said'] } : null
}

/** Whether something of this round still waits, also for a time or for a person who lets an agent go on. */
export async function countRoundWaiting(tx: AreaTx, round: string, at: Date): Promise<{ waits: number; taken: number }> {
  return one(await sqlOf(tx)<{ waits: number; taken: number }>`
    select count(*)::int as waits, (count(*) filter (where taken_until > ${at}))::int as taken from quality_round_works where area_id = ${tx.area} and round_id = ${round}::text::uuid and state = 'waits'`)!
}

/** This program goes on with it. False: it is somebody else's now, or gone. */
export async function keepRoundWork(tx: AreaTx, work: RoundWorkRef, { program, until }: { program: string; until: Date }): Promise<boolean> {
  return (await sqlOf(tx)`update quality_round_works set taken_until = ${until} where ${isIt(tx, work)} and taken_by = ${program} and state = 'waits' returning 1`).length > 0
}

/** Sets this much more of the money of the day aside. `limit`: for all rounds of the area together. False: there is not so much left, or the work is not this program's any more. */
export async function holdRoundMoney(tx: AreaTx, work: RoundWorkRef, { program, today, most, limit }: { program: string; today: string; most: Decimal; limit: Decimal }): Promise<boolean> {
  const sql = sqlOf(tx)
  const [, , rows] = await Promise.all([
    sql`select 1 from quality_round_works where ${isIt(tx, work)} for update`,
    // whoever holds this row counts alone
    sql`insert into quality_round_costs as c (area_id, day) values (${tx.area}, ${today}::text::date) on conflict (area_id, day) do update set usd = c.usd`,
    sql`
    update quality_round_works w set held_usd = w.held_usd + ${most}::numeric
    where ${isIt(tx, work)} and w.taken_by = ${program} and w.state = 'waits'
      and (select c.usd from quality_round_costs c where c.area_id = ${tx.area} and c.day = ${today}::text::date)
        + (select coalesce(sum(o.held_usd), 0) from quality_round_works o where o.area_id = ${tx.area} and o.held_usd > 0) + ${most}::numeric <= ${limit}::numeric
    returning 1`,
  ])
  return rows.length > 0
}

/** What the calls of a judge have really cost, in the place of what was set aside for them. It is written down also when the work is gone meanwhile. */
export async function payForRound(tx: AreaTx, work: RoundWorkRef, { program, today, judge, held, spent }: { program: string; today: string; judge: string; held: Decimal; spent: Decimal }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`update quality_round_works set held_usd = greatest(0, held_usd - ${held}::numeric) where ${isIt(tx, work)} and taken_by = ${program} and state = 'waits'`
  await sql`insert into quality_round_costs as c (area_id, day, usd) values (${tx.area}, ${today}::text::date, ${spent}::numeric) on conflict (area_id, day) do update set usd = c.usd + excluded.usd`
  await sql`update quality_rounds set usd = usd + ${spent}::numeric where area_id = ${tx.area} and id = ${work.round}::text::uuid`
  await sql`update quality_round_judges set usd = usd + ${spent}::numeric where area_id = ${tx.area} and round_id = ${work.round}::text::uuid and judge = ${judge}`
}
/** What the rounds of the area have cost on this day. */
export async function roundMoneySpent(tx: AreaTx, today: string): Promise<Decimal> {
  return one(await sqlOf(tx)<{ usd: Decimal }>`select coalesce(sum(usd), 0)::text as usd from quality_round_costs where area_id = ${tx.area} and day = ${today}::text::date`)!.usd
}

export interface NewRoundScore extends Omit<ScoreRow, 'at' | 'pointsAt'> {
  pointsAt?: JudgedPlace | null
  costUsd: Decimal
  tookMs: number
}
/** Writes down a judgement as soon as it is there, so that nobody asks for it twice, and keeps the work for this program until `until`. False: another program has it, or it is gone. */
export async function putRoundScore(tx: AreaTx, work: RoundWorkRef, score: NewRoundScore, { program, at, until }: { program: string; at: Date; until: Date }): Promise<boolean> {
  if (!(await keepRoundWork(tx, work, { program, until }))) return false
  await sqlOf(tx)`
    insert into quality_round_scores (area_id, round_id, run_id, agent, judge, title, result, least, most, good_from, severity, problem, model, reason, cost_usd, took_ms, points_at, at)
    values (${tx.area}, ${work.round}::text::uuid, ${work.runId}, ${work.agent}, ${score.judge}, ${score.title}, ${score.result}, ${score.least}, ${score.most}, ${score.goodFrom}, ${score.severity}, ${score.problem}, ${score.model}, ${score.reason},
      ${score.costUsd}::numeric, ${Math.round(score.tookMs)}, ${score.pointsAt ? JSON.stringify(score.pointsAt) : null}::text::jsonb, ${at})
    on conflict (area_id, round_id, run_id, agent, judge) do nothing`
  return true
}

/** The work waits on. `isBroken`: something went wrong that is no matter of a judge. */
export async function letRoundWorkWait(tx: AreaTx, work: RoundWorkRef, { program, problem, nextAt, isBroken }: { program: string; problem: string | null; nextAt: Date | null; isBroken: boolean }): Promise<void> {
  await sqlOf(tx)`
    update quality_round_works set taken_by = null, taken_until = null, held_usd = 0, problem = ${problem}, next_at = ${nextAt}, tries = tries + ${isBroken ? 1 : 0}
    where ${isIt(tx, work)} and taken_by = ${program} and state = 'waits'`
}

/** Nobody judges in this round until `nextAt`, and `problem` says why. `shortOf`: a limit of the day above this one goes on at once. Several that find out the same at the same time are one pause. */
export async function pauseRound(tx: AreaTx, round: string, { problem, at, nextAt, shortOf = null }: { problem: string; at: Date; nextAt: Date; shortOf?: Decimal | null }): Promise<void> {
  await sqlOf(tx)`
    update quality_rounds set problem = ${problem}, next_at = ${nextAt}, short_of = ${shortOf}::numeric, pauses = pauses + 1
    where area_id = ${tx.area} and id = ${round}::text::uuid and state = 'working' and stopped_at is null and (next_at is null or next_at <= ${at} or problem is distinct from ${problem})`
}
/** A judge has answered, so nothing is in the way any more. */
export async function goOnWithRound(tx: AreaTx, round: string): Promise<void> {
  await sqlOf(tx)`update quality_rounds set problem = null, next_at = null, short_of = null, pauses = 0 where area_id = ${tx.area} and id = ${round}::text::uuid and state = 'working' and (problem is not null or pauses > 0)`
}

/** What one judge said of this work, on the scale that all share, 1 to 5. `result` null: it gave none. */
export interface SaidInRound {
  judge: string
  score: number | null
  isLow: boolean
  severity: Severity | null
  /** It does not look at such work at all. */
  isNotFor: boolean
  problem: string | null
  tookMs: number
}
export interface EndOfRoundWork {
  program: string
  /** Null: there is no result, and `problem` says why. */
  score: Decimal | null
  severity: Severity | null
  problem: string | null
  said: readonly SaidInRound[]
  at: Date
}
const placeIn = (score: number): number => Math.min(5, Math.max(1, Math.round(score)))
/** All judges are through with it. Its numbers are added to those of the round in the same transaction, once. */
export async function endRoundWork(tx: AreaTx, work: RoundWorkRef, { program, score, severity, problem, said, at }: EndOfRoundWork): Promise<boolean> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const isLow = said.some((one) => one.isLow)
  const ended = await sql`
    update quality_round_works set state = ${score === null ? 'none' : 'judged'}, score = ${score}::numeric, is_low = ${isLow}, severity = ${severity}, problem = ${score === null ? problem : null}, ended_at = ${at}, next_at = null, taken_by = null, taken_until = null, held_usd = 0
    where ${isIt(tx, work)} and taken_by = ${program} and state = 'waits' returning 1`
  if (ended.length === 0) return false
  const tookMs = Math.round(said.reduce((sum, one) => sum + one.tookMs, 0))
  await sql`
    update quality_rounds set judged = judged + ${score === null ? 0 : 1}, no_result = no_result + ${score === null ? 1 : 0}, low = low + ${isLow ? 1 : 0}, critical = critical + ${severity === 'critical' ? 1 : 0}, score_sum = score_sum + coalesce(${score}::numeric, 0),
      took_ms = took_ms + ${tookMs}::bigint ${score === null ? part`` : part`, spread[${placeIn(Number(score))}::int] = spread[${placeIn(Number(score))}::int] + 1`}
    where area_id = ${tx.area} and id = ${work.round}::text::uuid`
  const counted = said.map((one) => ({ ...one, tookMs: Math.round(one.tookMs), place: one.score === null ? 0 : placeIn(one.score) }))
  // in the order of their names, as everywhere, so that two programs never wait for each other
  await sql`
    update quality_round_judges j set judged = j.judged + x.judged, low = j.low + x.low, critical = j.critical + x.critical, no_result = j.no_result + x.none, not_for = j.not_for + x.not_for, problem = coalesce(x.problem, j.problem), score_sum = j.score_sum + x.score,
      took_ms = j.took_ms + x.took, spread = array(select s.count + (s.place = x.place)::int from unnest(j.spread) with ordinality s (count, place) order by s.place)
    from (
      select o.judge, (o.score is not null)::int as judged, o."isLow"::int as low, (o.severity is not distinct from 'critical')::int as critical, (o.score is null and not o."isNotFor")::int as none, o."isNotFor"::int as not_for,
        case when o."isNotFor" then null else o.problem end as problem, coalesce(o.score, 0) as score, o."tookMs" as took, o.place
      from jsonb_to_recordset(${JSON.stringify(counted)}::text::jsonb) as o (judge text, score numeric, "isLow" boolean, severity text, "isNotFor" boolean, problem text, "tookMs" bigint, place int)
        join (select judge from quality_round_judges where area_id = ${tx.area} and round_id = ${work.round}::text::uuid order by judge for update) held on held.judge = o.judge
    ) x where j.area_id = ${tx.area} and j.round_id = ${work.round}::text::uuid and j.judge = x.judge`
  return true
}

/** Ends a round in which nothing waits any more, once. Null: something does, or it is over already. */
export async function closeRound(tx: AreaTx, id: string, at: Date): Promise<RoundRow | null> {
  const sql = sqlOf(tx)
  const [open] = await sql<{ stopped: boolean }>`select stopped_at is not null as stopped from quality_rounds where area_id = ${tx.area} and id = ${id}::text::uuid and state = 'working' for update`
  if (!open) return null
  // of a program that was killed while the round was being stopped
  if (open.stopped) await leaveWorks(tx, id, at)
  const ended = await sql`
    update quality_rounds q set state = ${open.stopped ? 'stopped' : 'done'}, ended_at = ${at}, problem = null, next_at = null, short_of = null
    where q.area_id = ${tx.area} and q.id = ${id}::text::uuid and not exists (select 1 from quality_round_works w where w.area_id = q.area_id and w.round_id = q.id and w.state = 'waits') returning 1`
  return ended.length === 0 ? null : await getRound(tx, id)
}

// --- What came of it -----------------------------------------------------------------------------------------------------------------------------

export interface RoundWorkRow extends WorkInRun {
  place: number
  endedAt: Date
  conversationId: string | null
  turn: number | null
  state: 'waits' | 'judged' | 'none' | 'left'
  problem: string | null
  score: number | null
  isLow: boolean
  severity: Severity | null
  scores: Array<ScoreRow & { tookMs: number; costUsd: Decimal }>
}
export interface RoundWorksAsked {
  low?: boolean | undefined
  /** Only those of which this judge has said this, or that it is not good. */
  judge?: string | undefined
  /** Only these. */
  works?: ReadonlyArray<{ runId: string; agent: string }> | undefined
  /** `lowest`: what is worst comes first, and what has no result last. */
  order?: 'lowest' | 'lot'
  after?: { score: number | null; place: number } | undefined
  limit?: number
}
/** Many at once: the most that a round has are 500 runs, each with a few agents. */
export const MOST_ROUND_WORKS = 5_000
export async function listRoundWorks(tx: AreaTx, round: string, { low, judge, works, order = 'lowest', after, limit = MOST_ROUND_WORKS }: RoundWorksAsked = {}): Promise<RoundWorkRow[]> {
  const part = partOf(tx)
  const [none, isLowest] = [99, order === 'lowest']
  const at = part`coalesce(w.score, ${none}::int)`
  type Score = Omit<RoundWorkRow['scores'][number], 'reason' | 'at'> & { reason: string | null; at: string }
  const rows = await sqlOf(tx)<Omit<RoundWorkRow, 'scores'> & { scores: string }>`
    select w.run_id as "runId", r.case_id as "caseId", r.workflow, w.agent, w.package, w.version, l.digest as "releaseDigest", w.kind, w.place, r.ended_at as "endedAt", t.conversation_id as "conversationId", t.number as turn, w.state, w.problem, w.score::float8 as score, w.is_low as "isLow", w.severity,
      (select coalesce(jsonb_agg(jsonb_build_object('judge', s.judge, 'title', s.title, 'result', s.result, 'least', s.least, 'most', s.most, 'goodFrom', s.good_from, 'severity', s.severity, 'problem', s.problem, 'model', s.model,
          'reason', encode(s.reason, 'base64'), 'pointsAt', s.points_at, 'at', s.at, 'tookMs', s.took_ms, 'costUsd', s.cost_usd::text) order by j.place), '[]')::text
        from quality_round_scores s join quality_round_judges j on j.area_id = s.area_id and j.round_id = s.round_id and j.judge = s.judge where s.area_id = w.area_id and s.round_id = w.round_id and s.run_id = w.run_id and s.agent = w.agent) as scores
    from quality_round_works w join runs r on r.area_id = w.area_id and r.id = w.run_id join releases l on l.area_id = r.area_id and l.id = r.release_id left join conversation_turns t on t.area_id = w.area_id and t.run_id = w.run_id
    where w.area_id = ${tx.area} and w.round_id = ${round}::text::uuid and (not ${low ?? false}::boolean or w.is_low)
      ${judge === undefined ? part`` : part`and exists (select 1 from quality_round_scores s where s.area_id = w.area_id and s.round_id = w.round_id and s.run_id = w.run_id and s.agent = w.agent and s.judge = ${judge} and s.result < s.good_from)`}
      ${works === undefined ? part`` : part`and exists (select 1 from jsonb_to_recordset(${JSON.stringify(works)}::text::jsonb) as o ("runId" text, agent text) where o."runId" = w.run_id and o.agent = w.agent)`}
      ${after === undefined ? part`` : isLowest ? part`and (${at}, w.place) > (${after.score ?? none}::float8::numeric, ${after.place}::int)` : part`and w.place > ${after.place}`}
    order by ${isLowest ? part`${at},` : part``} w.place limit ${pageSize(limit, MOST_ROUND_WORKS)}`
  return rows.map(({ scores, ...row }) => ({ ...row, scores: (JSON.parse(scores) as Score[]).map(({ reason, at, ...one }) => ({ ...one, reason: reason === null ? null : new Uint8Array(Buffer.from(reason, 'base64')), at: new Date(at) })) }))
}

/** What the judges of the daily sample said of these agents in these days, and how many of its runs they looked at. */
export async function sampleOfAgents(tx: AreaTx, agents: readonly AgentOfPackage[], { from, to }: { from: string; to: string }): Promise<{ judged: number; sum: number; judges: Array<{ package: string; judge: string; judged: number; low: number; sum: number }> }> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const its = part`d.area_id = ${tx.area} and d.day between ${from}::text::date and ${to}::text::date and exists (select 1 from jsonb_to_recordset(${JSON.stringify(agents)}::text::jsonb) as a (package text, agent text) where a.package = d.package and a.agent = d.agent)`
  const whole = one(await sql<{ judged: number; sum: number }>`select coalesce(sum(d.judged), 0)::int as judged, coalesce(sum(d.score_sum), 0)::float8 as sum from quality_days d where ${its}`)!
  const judges = all(await sql<{ package: string; judge: string; judged: number; low: number; sum: number }>`
    select d.package, d.judge, sum(d.judged)::int as judged, sum(d.low)::int as low, sum(d.score_sum)::float8 as sum from quality_day_scores d where ${its} group by d.package, d.judge having sum(d.judged) > 0 order by d.package, d.judge`)
  return { ...whole, judges }
}

/** The work that both rounds have judged, with the means of what each gave it. */
export async function inBothRounds(tx: AreaTx, one_: string, other: string): Promise<{ works: number; sum: number; otherSum: number }> {
  return one(await sqlOf(tx)<{ works: number; sum: number; otherSum: number }>`
    select count(*)::int as works, coalesce(sum(a.score), 0)::float8 as sum, coalesce(sum(b.score), 0)::float8 as "otherSum" from quality_round_works a join quality_round_works b on b.area_id = a.area_id and b.round_id = ${other}::text::uuid and b.run_id = a.run_id and b.agent = a.agent
    where a.area_id = ${tx.area} and a.round_id = ${one_}::text::uuid and a.state = 'judged' and b.state = 'judged'`)!
}

/** What a judge has cost the last times, for each piece of work of one agent, and how long it took. */
export interface KnownCost extends AgentOfPackage {
  judge: string
  model: string | null
  times: number
  eachUsd: number
  /** Null: only the daily sample has asked it, which does not note the time. */
  eachMs: number | null
}
/** Of the newest `most` judgements of each since `from`, out of the rounds and out of the daily sample. What was asked for in vain, or needed no model, counts with its cost too. */
export async function listKnownCosts(tx: AreaTx, agents: readonly AgentOfPackage[], { from, most }: { from: Date; most: number }): Promise<KnownCost[]> {
  const part = partOf(tx)
  const its = part`exists (select 1 from jsonb_to_recordset(${JSON.stringify(agents)}::text::jsonb) as a (package text, agent text) where a.package = q.package and a.agent = q.agent)`
  return all(await sqlOf(tx)<KnownCost>`
    with said as (
      select q.package, q.agent, s.judge, s.model, s.cost_usd, s.took_ms, s.at from quality_round_scores s join quality_round_works q on q.area_id = s.area_id and q.round_id = s.round_id and q.run_id = s.run_id and q.agent = s.agent
      where s.area_id = ${tx.area} and s.at >= ${from} and s.result is not null and ${its}
      union all
      select q.package, q.agent, case when s.judge ^@ 'judge:' then 'judge:' || q.package || '/' || substr(s.judge, 7) else s.judge end, s.model, s.cost_usd, null, s.at from quality_scores s join quality_runs q on q.area_id = s.area_id and q.run_id = s.run_id and q.agent = s.agent
      where s.area_id = ${tx.area} and s.at >= ${from} and s.result is not null and ${its}
    ), newest as (select *, row_number() over (partition by package, agent, judge, model order by at desc) as number from said)
    select package, agent, judge, model, count(*)::int as times, avg(cost_usd)::float8 as "eachUsd", avg(took_ms)::float8 as "eachMs" from newest where number <= ${most} group by package, agent, judge, model order by package, agent, judge, model`)
}

/** What was said in rounds about these runs goes with their record, or with the personal data of their case. The numbers of the rounds stay. */
export async function forgetRoundWorks(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from quality_round_works where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${listOf(runIds)}::text::jsonb)))`
}
