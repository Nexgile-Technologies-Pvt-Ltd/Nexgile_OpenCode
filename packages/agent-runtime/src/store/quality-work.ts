/**
 * What of the real work of an agent is judged, by whom, and what came of it (QUA-2, #2042; EVA-3, #2188): the lots of a day, the piece of work that a program judges now, the money of the
 * day, and the numbers that a judgement adds to its day. A run and an answer stand in `quality_runs`; a whole conversation and a single call of a tool in `quality_pieces`.
 */
import { type JudgedPlace, worstOf } from '@nexgile/agent-spec/judges'
import type { Severity } from '@nexgile/agent-spec/schema'
import type { WorkKind } from '@nexgile/agent-spec/work-kinds'
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import { REFUSALS } from '../contracts/gateway.ts'
import type { Decimal } from '../contracts/json.ts'
import { type AreaTx, partOf, sqlOf } from './internal.ts'
import { roughOf } from './run-facts.ts'
import { addStudioScore } from './studio.ts'
import { noteUseDays } from './use-told.ts'

export interface AgentOfPackage {
  package: string
  agent: string
}
/** `sample`: the lot took it. `mark`: a person was not content. `repair`: a person had to put something right. `again`: a conversation that was judged went on, and is over once more. */
export type JudgedBecause = 'sample' | 'mark' | 'repair' | 'again'

/** What has a sample of its own. Runs and answers can have one together. */
export interface LotOfWork {
  kind: WorkKind
  covers: readonly WorkKind[]
}
export const RUNS_AND_ANSWERS: LotOfWork = { kind: 'run', covers: ['run', 'answer'] }

/** The first and the last moment of a day of the calendar, in the time zone of the area. */
export const startOf = (tx: AreaTx, day: string) => partOf(tx)`((${day}::text::date)::timestamp at time zone (select time_zone from areas where id = ${tx.area}))`
export const endOf = (tx: AreaTx, day: string) => partOf(tx)`((${day}::text::date + 1)::timestamp at time zone (select time_zone from areas where id = ${tx.area}))`

/** Each answer in a conversation is a run of its own. What another agent did for this answer is a piece of work as in every run. */
export const kindOfRun = (tx: AreaTx, agent: SqlFragment) => partOf(tx)`(case when r.workflow = 'chat:' || ${agent} then 'answer' else 'run' end)`
/** The same of a run that is judged. One that a program of before has written down does not say it itself. */
export const kindOfJudged = (tx: AreaTx) => partOf(tx)`coalesce(q.kind, (select ${kindOfRun(tx, partOf(tx)`q.agent`)} from runs r where r.area_id = q.area_id and r.id = q.run_id))`
const itself = (tx: AreaTx, { agent }: AgentOfPackage) => partOf(tx)`${agent}::text`
const covers = (tx: AreaTx, kind: SqlFragment, { covers: kinds }: Pick<LotOfWork, 'covers'>) => partOf(tx)`${kind} in (select jsonb_array_elements_text(${JSON.stringify(kinds)}::text::jsonb))`

/** A run with this agent that nobody has made to try something out, and whose data is there. An agent of another kit has none, because the Runtime does not see what it wrote. */
const realWork = (tx: AreaTx, { package: name, agent }: AgentOfPackage) => partOf(tx)`
  runs r join run_facts f on f.area_id = r.area_id and f.run_id = r.id join releases l on l.area_id = r.area_id and l.id = r.release_id join cases c on c.area_id = r.area_id and c.id = r.case_id
  where r.area_id = ${tx.area} and r.package = ${name} and not r.is_test and not c.is_try and r.door_agent is null and r.record_deleted_by is null
    and c.data_key_destroyed_at is null and f.uses @> array[${`agent:${agent}`}::text]`
/** The runs of an agent that can be judged ended well too. */
const judgeable = (tx: AreaTx, of: AgentOfPackage) => partOf(tx)`${realWork(tx, of)} and r.state = 'done'`

export interface SampleSize {
  percent: number
  atLeast: number
  atMost: number
}
export interface TakenSample {
  /** So many there were. */
  runs: number
  chosen: number
}

/** Up to which day the lot was drawn. For runs, and for runs and answers together, it stands where it always stood. */
const isDrawn = (tx: AreaTx, of: AgentOfPackage, { kind }: LotOfWork, today: string) => {
  const part = partOf(tx)
  return kind === 'run'
    ? part`exists (select 1 from quality_agents a where a.area_id = ${tx.area} and a.package = ${of.package} and a.agent = ${of.agent} and a.chosen_until >= ${today}::text::date - 1)`
    : part`exists (select 1 from quality_lots a where a.area_id = ${tx.area} and a.package = ${of.package} and a.agent = ${of.agent} and a.kind = ${kind} and a.chosen_until >= ${today}::text::date - 1)`
}

/** Writes down that the lot of this day is drawn. Null: it was before. `quietMinutes`: what counted at the last lot, or null when there was none. */
async function drawLot(tx: AreaTx, of: AgentOfPackage, { kind }: LotOfWork, day: string, quietMinutes: number | null = null): Promise<{ quietBefore: number | null } | null> {
  const sql = sqlOf(tx)
  if (kind === 'run') {
    const rows = await sql`
      insert into quality_agents (area_id, package, agent, chosen_until) values (${tx.area}, ${of.package}, ${of.agent}, ${day}::text::date)
      on conflict (area_id, package, agent) do update set chosen_until = excluded.chosen_until where quality_agents.chosen_until < excluded.chosen_until returning 1`
    return rows.length === 0 ? null : { quietBefore: null }
  }
  const [before] = await sql<{ quiet: number | null }>`
    select quiet_minutes as quiet from quality_lots where area_id = ${tx.area} and package = ${of.package} and agent = ${of.agent} and kind = ${kind} for update`
  const rows = await sql`
    insert into quality_lots (area_id, package, agent, kind, chosen_until, quiet_minutes) values (${tx.area}, ${of.package}, ${of.agent}, ${kind}, ${day}::text::date, ${quietMinutes})
    on conflict (area_id, package, agent, kind) do update set chosen_until = excluded.chosen_until, quiet_minutes = excluded.quiet_minutes where quality_lots.chosen_until < excluded.chosen_until returning 1`
  return rows.length === 0 ? null : { quietBefore: before?.quiet ?? null }
}

/** How many of them the lot takes. */
const wanted = (tx: AreaTx, { percent, atLeast, atMost }: SampleSize) => partOf(tx)`least(count, greatest(${atLeast}::int, least(${atMost}::int, ceil(count * ${percent}::numeric / 100))))`

/**
 * Takes the sample of a day, once, whichever program is the first. The lot is the digest of the number of the run, so neither the hour nor the way in
 * which it began says anything about it. What still waited from the days before is given up: the newest runs say more. Null: it is taken.
 */
export async function takeSample(tx: AreaTx, of: AgentOfPackage, day: string, size: SampleSize, at: Date, lot: LotOfWork = RUNS_AND_ANSWERS): Promise<TakenSample | null> {
  const sql = sqlOf(tx)
  if ((await drawLot(tx, of, lot, day)) === null) return null
  // until today the answers were in one lot with the runs, and theirs of this day is drawn
  if (lot.kind === 'answer' && (await sql`select 1 from quality_agents where area_id = ${tx.area} and package = ${of.package} and agent = ${of.agent} and chosen_until >= ${day}::text::date`).length > 0) return null
  await leaveWaiting(tx, of, day, at, lot)
  const [counted] = await sql<TakenSample>`
    with lot as (
      select r.id, l.version, ${kindOfRun(tx, itself(tx, of))} as kind, md5(r.id) as place, row_number() over (order by md5(r.id), r.id) as number, count(*) over () as count
      from ${judgeable(tx, of)} and r.ended_at >= ${startOf(tx, day)} and r.ended_at < ${endOf(tx, day)} and ${covers(tx, kindOfRun(tx, itself(tx, of)), lot)}
    ), taken as (
      select *, number <= ${wanted(tx, size)} as is_taken from lot
    ), days as (
      insert into quality_days as d (area_id, day, package, agent, version, runs, chosen)
      select ${tx.area}, ${day}::text::date, ${of.package}, ${of.agent}, version, count(*), count(*) filter (where is_taken) from taken group by version order by version
      on conflict (area_id, day, package, agent, version) do update set runs = d.runs + excluded.runs, chosen = d.chosen + excluded.chosen returning 1
    ), of_kinds as (
      -- after the days, as everywhere: PostgreSQL does these parts in whatever order, unless one reads what the other gives back
      insert into quality_kind_days as d (area_id, day, package, agent, version, kind, there, chosen)
      select ${tx.area}, ${day}::text::date, ${of.package}, ${of.agent}, version, kind, count(*), count(*) filter (where is_taken) from taken where (select count(*) from days) > 0 group by version, kind order by version, kind
      on conflict (area_id, day, package, agent, version, kind, tool) do update set there = excluded.there, chosen = excluded.chosen
    ), rows as (
      insert into quality_runs (area_id, run_id, agent, package, day, version, kind, why, place, chosen_at)
      select ${tx.area}, id, ${of.agent}, ${of.package}, ${day}::text::date, version, kind, 'sample', place, ${at} from taken where is_taken
      on conflict (area_id, run_id, agent) do nothing
    )
    select count(*)::int as runs, (count(*) filter (where is_taken))::int as chosen from taken`
  return counted!
}

/**
 * The conversations that were over on this day: a person ended them, or nobody wrote for `quietMinutes`. One in which an answer is still on its way is not over. The lot takes some of them, and each
 * one that was judged before, went on and is over once more is judged again. When the settings call another time quiet, none is left out and none is there twice.
 */
export async function takeTalks(tx: AreaTx, of: AgentOfPackage, day: string, size: SampleSize & { quietMinutes: number }, at: Date): Promise<(TakenSample & { again: number }) | null> {
  const sql = sqlOf(tx)
  const lot: LotOfWork = { kind: 'talk', covers: ['talk'] }
  const { quietMinutes } = size
  const drawn = await drawLot(tx, of, lot, day, quietMinutes)
  if (drawn === null) return null
  await leaveWaiting(tx, of, day, at, lot)
  const quietBefore = drawn.quietBefore ?? quietMinutes
  const quiet = (minutes: number) => partOf(tx)`greatest(r.ended_at, least(coalesce(k.ended_at, 'infinity'), k.last_at + ${minutes}::int * interval '1 minute'))`
  const [counted] = await sql<TakenSample & { again: number }>`
    with maybe as materialized (
      -- few of all conversations, by the two things that can have been the last ones in them
      select id from conversations where area_id = ${tx.area} and state <> 'deleting' and last_at >= ${startOf(tx, day)} - ${quietBefore}::int * interval '1 minute' and last_at < ${endOf(tx, day)} and package = ${of.package} and agent = ${of.agent}
      union
      select t.conversation_id from runs r join conversation_turns t on t.area_id = r.area_id and t.run_id = r.id
      where r.area_id = ${tx.area} and r.ended_at >= ${startOf(tx, day)} and r.ended_at < ${endOf(tx, day)} and r.record_deleted_by is null and r.package = ${of.package} and r.workflow = 'chat:' || ${of.agent}
    ), parts as materialized (
      select t.conversation_id as id, count(*) as turns, (array_agg(t.run_id order by t.number desc))[1] as run_id, bool_or(r.ended_at is null) as is_open
      from maybe join conversation_turns t on t.area_id = ${tx.area} and t.conversation_id = maybe.id left join runs r on r.area_id = t.area_id and r.id = t.run_id group by t.conversation_id
    ), over as (
      select k.id, k.turns, r.id as run_id, l.version, 't/' || k.id || '/' || k.turns as piece,
        exists (select 1 from quality_pieces p where p.area_id = k.area_id and p.conversation_id = k.id and p.turns < k.turns and p.state = 'judged') as is_again
      from parts join conversations k on k.area_id = ${tx.area} and k.id = parts.id
        join runs r on r.area_id = k.area_id and r.id = parts.run_id join releases l on l.area_id = r.area_id and l.id = r.release_id join cases c on c.area_id = k.area_id and c.id = k.case_id
      where k.package = ${of.package} and k.agent = ${of.agent} and k.state <> 'deleting' and not r.is_test and not c.is_try and r.door_agent is null and c.data_key_destroyed_at is null
        and not parts.is_open and ${quiet(quietMinutes)} < ${endOf(tx, day)} and ${quiet(quietBefore)} >= ${startOf(tx, day)}
        -- a part of it was deleted, and nobody can say what the rest is worth
        and k.turns = parts.turns
    ), lot as (
      select *, md5(piece) as place, row_number() over (order by md5(piece), piece) as number, count(*) over () as count from over
      where not exists (select 1 from quality_pieces p where p.area_id = ${tx.area} and p.id = over.piece)
    ), taken as (
      select *, number <= ${wanted(tx, size)} as is_taken from lot
    ), held as materialized (
      -- a piece names its run and then its conversation, and whoever deletes the data of the case holds the conversation first
      select id from conversations where area_id = ${tx.area} and id in (select id from taken where is_taken or is_again) order by id for key share
    ), days as (
      insert into quality_kind_days as d (area_id, day, package, agent, version, kind, there, chosen)
      select ${tx.area}, ${day}::text::date, ${of.package}, ${of.agent}, version, 'talk', count(*), count(*) filter (where is_taken) from taken group by version order by version
      on conflict (area_id, day, package, agent, version, kind, tool) do update set there = excluded.there, chosen = excluded.chosen
    ), rows as (
      insert into quality_pieces (area_id, id, kind, package, agent, day, version, run_id, conversation_id, turns, why, place, chosen_at)
      select ${tx.area}, piece, 'talk', ${of.package}, ${of.agent}, ${day}::text::date, version, run_id, id, turns, case when is_taken then 'sample' else 'again' end, place, ${at} from taken where id in (select id from held)
      on conflict (area_id, id) do nothing
    )
    select count(*)::int as runs, (count(*) filter (where is_taken))::int as chosen, (count(*) filter (where is_again and not is_taken))::int as again from taken`
  return counted!
}

/** Which calls are looked at: all, those that change something, or those that failed. */
export type CallsLookedAt = 'all' | 'changes' | 'failed'
/** The events of the record that end a call. */
const ENDS = (tx: AreaTx) => partOf(tx)`('action.done', 'action.refused', 'action.failed', 'action.unknown')`

/**
 * The calls of tools that this agent asked for in the runs that ended on this day, however these ended. Each tool has a lot of its own: at least `atLeast` of its calls are taken, so one that is
 * used rarely is seen too, and `percent` of all of them; in all, no more than `atMost`. The first calls of every tool come before the others, so a night that is cut off has seen each tool.
 * How many failed, how many a rule or a person did not let go, and how long they took is counted of all calls of the day.
 */
export async function takeCalls(tx: AreaTx, of: AgentOfPackage, day: string, { percent, atLeast, atMost, only }: SampleSize & { only: CallsLookedAt }, at: Date): Promise<TakenSample | null> {
  const sql = sqlOf(tx)
  const part = partOf(tx)
  const lot: LotOfWork = { kind: 'call', covers: ['call'] }
  if ((await drawLot(tx, of, lot, day)) === null) return null
  await leaveWaiting(tx, of, day, at, lot)
  const fits = only === 'all' ? part`true` : only === 'changes' ? part`starts_with(tool, 'action:')` : part`state = 'failed'`
  const rounds = Math.max(1, atLeast)
  const [counted] = await sql<TakenSample>`
    with told as (
      select e.run_id, l.version, e.number, e.type, e.at, coalesce(e.details ->> 'requestKey', regexp_replace(e.key, '/[^/]*/[^/]*$', '')) as request,
        case when e.type = 'action.asked' and e.details ->> 'agentId' = ${of.agent} then (e.details #>> '{tool,kind}') || ':' || (e.details #>> '{tool,id}') end as tool,
        case when e.type = 'action.refused' then e.details #>> '{problem,code}' end as code,
        -- what a system has refused was sent to it, so the call failed. All others never left
        e.type = 'action.refused' and coalesce(e.details #>> '{problem,by}' = 'system', not coalesce(e.details #>> '{problem,code}', '') in (select jsonb_array_elements_text(${JSON.stringify(Object.keys(REFUSALS))}::text::jsonb))) as by_system
      from run_events e join (select r.id, l.version from ${realWork(tx, of)} and r.ended_at >= ${startOf(tx, day)} and r.ended_at < ${endOf(tx, day)}) l on l.id = e.run_id
      where e.area_id = ${tx.area} and (e.type in ${ENDS(tx)} or e.details ? 'requestKey')
    ), timed as (
      -- a call begins with the last thing before it, so the wait for a person is not in it. When somebody found out later what had become of it, that took no time
      select *, lag(at) over calls as since, count(*) filter (where type = 'action.unknown') over (partition by run_id, request order by number rows between unbounded preceding and 1 preceding) as unknown
      from told window calls as (partition by run_id, request order by number)
    ), calls as (
      select run_id, version, request, max(tool) as tool, min(number) filter (where tool is not null) as event,
        coalesce(sum(case when type in ${ENDS(tx)} and unknown = 0 then ms_since(coalesce(since, at), at) else 0 end), 0)::bigint as ms,
        case (array_agg(case when type = 'action.done' then 'done' when type = 'action.refused' and not by_system then 'refused' else 'failed' end order by number desc) filter (where type in ${ENDS(tx)}))[1]
          when 'done' then 'done' when 'refused' then 'refused' else 'failed' end as state,
        coalesce(bool_or(code = 'not_named'), false) as is_unnamed
      from timed group by run_id, version, request
    ), its as (
      -- a tool that is not there is no tool: its name is made up
      select *, ${fits} as fits, md5(run_id || '/' || event) as place from calls where tool is not null and not is_unnamed
    ), lot as (
      select *, row_number() over (partition by tool, fits order by place, run_id, event) as number, count(*) over (partition by tool, fits) as count from its
    ), first as (
      select *, fits and number <= least(count, greatest(${atLeast}::int, ceil(count * ${percent}::numeric / 100))) as is_wanted, least(number, ${rounds + 1}::int) as round from lot
    ), taken as (
      select *, is_wanted and row_number() over (partition by is_wanted order by round, place, run_id, event) <= ${atMost}::int as is_taken from first
    ), times as (
      select version, tool, jsonb_object_agg(rough, times) as times from (select version, tool, ${roughOf(tx, part`ms`)}::text as rough, count(*) as times from its where state <> 'refused' group by 1, 2, 3) t group by version, tool
    ), days as (
      insert into quality_kind_days as d (area_id, day, package, agent, version, kind, tool, there, chosen, failed, refused, times)
      select ${tx.area}, ${day}::text::date, ${of.package}, ${of.agent}, t.version, 'call', t.tool, count(*), count(*) filter (where is_taken), count(*) filter (where state = 'failed'), count(*) filter (where state = 'refused'), coalesce(max(m.times::text)::jsonb, '{}')
      from taken t left join times m on m.version = t.version and m.tool = t.tool group by t.version, t.tool order by t.version, t.tool
      on conflict (area_id, day, package, agent, version, kind, tool) do update set there = excluded.there, chosen = excluded.chosen, failed = excluded.failed, refused = excluded.refused, times = excluded.times
    ), rows as (
      insert into quality_pieces (area_id, id, kind, package, agent, day, version, run_id, event, tool, came, why, place, chosen_at)
      select ${tx.area}, 'c/' || run_id || '/' || event, 'call', ${of.package}, ${of.agent}, ${day}::text::date, version, run_id, event, tool, state, 'sample', lpad(round::text, 5, '0') || place, ${at} from taken where is_taken
      on conflict (area_id, id) do nothing
    )
    select count(*)::int as runs, (count(*) filter (where is_taken))::int as chosen from taken`
  return counted!
}

/** The sample of the days before `day` that nobody has judged by now. What a program judges at this moment is let go on. */
async function leaveWaiting(tx: AreaTx, of: AgentOfPackage, day: string, at: Date, lot: LotOfWork): Promise<void> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const isPiece = lot.kind === 'talk' || lot.kind === 'call'
  await sql`
    with gone as (
      update ${isPiece ? part`quality_pieces` : part`quality_runs`} q set state = 'left', ended_at = ${at}, next_at = null, taken_by = null, taken_until = null
      where area_id = ${tx.area} and package = ${of.package} and agent = ${of.agent} and state = 'waits' and day < ${day}::text::date and (taken_until is null or taken_until <= ${at})
        and (why = 'sample' or day < ${day}::text::date - 7) and ${covers(tx, isPiece ? part`q.kind` : kindOfJudged(tx), lot)}
      returning day, version, why, problem, held_usd, ${isPiece ? part`kind, coalesce(tool, '')` : part`${kindOfJudged(tx)} as kind, ''`} as tool
    ), lost as (
      insert into quality_costs (area_id, day, package, agent, usd) select ${tx.area}, ${day}::text::date, ${of.package}, ${of.agent}, sum(held_usd) from gone having sum(held_usd) > 0
      on conflict (area_id, day, package, agent) do update set usd = quality_costs.usd + excluded.usd returning 1
    -- PostgreSQL does these parts in whatever order, unless one reads what the one before it gives back. So the rows are held in the same order as everywhere
    ), lost_of_kinds as (
      insert into quality_kind_costs (area_id, day, package, agent, kind, usd) select ${tx.area}, ${day}::text::date, ${of.package}, ${of.agent}, kind, sum(held_usd) from gone where (select count(*) from lost) > 0 group by kind having sum(held_usd) > 0 order by kind
      on conflict (area_id, day, package, agent, kind) do update set usd = quality_kind_costs.usd + excluded.usd returning 1
    ), of_days as (
      update quality_days d set left_out = d.left_out + g.count, problem = coalesce(g.problem, d.problem)
      from (select day, version, count(*)::int as count, max(problem) as problem from gone where why = 'sample' and kind in ('run', 'answer') group by day, version) g
      where d.area_id = ${tx.area} and d.package = ${of.package} and d.agent = ${of.agent} and d.day = g.day and d.version = g.version and (select count(*) from lost_of_kinds) >= 0 returning 1
    )
    update quality_kind_days d set left_out = d.left_out + g.count, problem = coalesce(g.problem, d.problem)
    from (select day, version, kind, tool, count(*)::int as count, max(problem) as problem from gone where why = 'sample' group by day, version, kind, tool) g
    where d.area_id = ${tx.area} and d.package = ${of.package} and d.agent = ${of.agent} and d.day = g.day and d.version = g.version and d.kind = g.kind and d.tool = g.tool and (select count(*) from of_days) >= 0`
}

/**
 * Runs that ended up to the day `to`, whose sample is taken, with which a person was not content, or that a person had to repair: they let a step go once more after a failure, or took back what an action did.
 * Of those, what happened since the day `from` counts.
 */
export async function takeWrongRuns(tx: AreaTx, of: AgentOfPackage, { from, to, most, at, lot = RUNS_AND_ANSWERS }: { from: string; to: string; most: number; at: Date; lot?: LotOfWork }): Promise<number> {
  const rows = await sqlOf(tx)`
    with wrong as (
      select run_id, 'mark' as why from run_marks where area_id = ${tx.area} and not is_good and at >= ${startOf(tx, from)}
      union all
      select run_id, 'repair' from run_events where area_id = ${tx.area} and type = 'step.retried' and at >= ${startOf(tx, from)}
      union all
      select run_id, 'repair' from action_attempts where area_id = ${tx.area} and undoes is not null and state = 'done' and claimed_at >= ${startOf(tx, from)}
    ), first as (select run_id, min(why) as why from wrong group by run_id)
    insert into quality_runs (area_id, run_id, agent, package, day, version, kind, why, place, chosen_at)
    select ${tx.area}, r.id, ${of.agent}, ${of.package}, (r.ended_at at time zone (select time_zone from areas where id = ${tx.area}))::date, r.version, r.kind, w.why, md5(r.id), ${at}
    from first w cross join lateral (select r.id, r.ended_at, l.version, ${kindOfRun(tx, itself(tx, of))} as kind from ${judgeable(tx, of)} and r.id = w.run_id) r
    where not exists (select 1 from quality_runs q where q.area_id = ${tx.area} and q.run_id = r.id and q.agent = ${of.agent})
      and r.ended_at < ${endOf(tx, to)} and ${covers(tx, partOf(tx)`r.kind`, lot)}
    order by md5(r.id) limit ${most}
    on conflict (area_id, run_id, agent) do nothing returning 1`
  return rows.length
}

/** A run, an answer, a whole conversation or a call that a program judges now. */
export interface WorkToJudge extends AgentOfPackage {
  kind: WorkKind
  /** The number of a conversation or of a call among those that are judged. Null: it is a run or an answer, and `runId` with the agent says which. */
  piece: string | null
  /** Of a conversation, the run that answered last. */
  runId: string
  caseId: string
  day: string
  version: string
  releaseDigest: string
  workflow: string
  why: JudgedBecause
  conversationId: string | null
  /** So many messages of the person are judged. */
  turns: number | null
  /** The line in the record of the run at which the call was asked for. */
  event: number | null
  /** `read:get-invoice`. Empty: it is no call. */
  tool: string
  /** So often something broke that is no matter of a judge. */
  tries: number
  /** What its judges have said in an earlier try. */
  said: SaidOfWorkBefore[]
}
export interface SaidOfWorkBefore extends Pick<NewScore, 'judge' | 'title' | 'result' | 'least' | 'most' | 'goodFrom' | 'severity' | 'problem'> {}
type WorkRef = Pick<WorkToJudge, 'package' | 'agent' | 'runId' | 'piece' | 'kind'>

const tableOf = (tx: AreaTx, { piece }: Pick<WorkRef, 'piece'>) => (piece === null ? partOf(tx)`quality_runs` : partOf(tx)`quality_pieces`)
const isIt = (tx: AreaTx, { piece, runId, agent }: Pick<WorkRef, 'piece' | 'runId' | 'agent'>) => (piece === null ? partOf(tx)`area_id = ${tx.area} and run_id = ${runId} and agent = ${agent}` : partOf(tx)`area_id = ${tx.area} and id = ${piece}`)
const SAID = (tx: AreaTx) => partOf(tx)`coalesce(jsonb_agg(jsonb_build_object('judge', s.judge, 'title', s.title, 'result', s.result, 'least', s.least, 'most', s.most, 'goodFrom', s.good_from, 'severity', s.severity, 'problem', s.problem) order by s.judge), '[]')::text`

/**
 * The next piece of work that waits for its judges, for this program alone until `until`. The sample first, in the order of the lot, and last those that could not be judged before. Of a program that
 * died nobody knows whether a model has answered it, so what it had set aside counts as spent. As long as the sample of the day before `today` is not taken there is none: what is
 * older would use up the money that is for it.
 */
export async function takeWorkToJudge(tx: AreaTx, of: AgentOfPackage, { program, today, at, until, lot = RUNS_AND_ANSWERS }: { program: string; today: string; at: Date; until: Date; lot?: LotOfWork }): Promise<WorkToJudge | null> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const isPiece = lot.kind === 'talk' || lot.kind === 'call'
  const id = isPiece ? part`q.id` : part`q.run_id`
  const waiting = part`
    select ${id} as id, ${isPiece ? part`q.kind` : kindOfJudged(tx)} as kind, held_usd from ${isPiece ? part`quality_pieces` : part`quality_runs`} q where q.area_id = ${tx.area} and q.package = ${of.package} and q.agent = ${of.agent} and q.state = 'waits'
      and (next_at is null or next_at <= ${at}) and (taken_until is null or taken_until <= ${at}) and ${covers(tx, isPiece ? part`q.kind` : kindOfJudged(tx), lot)} and ${isDrawn(tx, of, lot, today)}
    order by (why = 'sample') desc, (problem is not null), place, ${id} limit 1 for update of q skip locked`
  const lost = part`
    lost as (
      insert into quality_costs (area_id, day, package, agent, usd) select ${tx.area}, ${today}::text::date, ${of.package}, ${of.agent}, held_usd from next where held_usd > 0
      on conflict (area_id, day, package, agent) do update set usd = quality_costs.usd + excluded.usd returning day
    ), lost_of_kind as (
      -- it reads what the first one gives back, so the row for all kinds is held first here too, as everywhere
      insert into quality_kind_costs (area_id, day, package, agent, kind, usd) select ${tx.area}, ${today}::text::date, ${of.package}, ${of.agent}, kind, held_usd from next, lost where held_usd > 0
      on conflict (area_id, day, package, agent, kind) do update set usd = quality_kind_costs.usd + excluded.usd
    )`
  type Row = Omit<WorkToJudge, 'said'> & { said: string }
  const [row] = isPiece
    ? await sql<Row>`
      with next as (${waiting}), ${lost}
      update quality_pieces q set taken_by = ${program}, taken_until = ${until}, held_usd = 0
      from next, runs r join releases l on l.area_id = r.area_id and l.id = r.release_id
      where q.area_id = ${tx.area} and q.id = next.id and r.area_id = q.area_id and r.id = q.run_id
      returning q.kind, q.id as piece, q.run_id as "runId", q.agent, q.package, q.day::text as day, q.version, q.why, q.tries, r.case_id as "caseId", r.workflow, l.digest as "releaseDigest",
        q.conversation_id as "conversationId", q.turns, q.event, coalesce(q.tool, '') as tool, (select ${SAID(tx)} from quality_piece_scores s where s.area_id = q.area_id and s.piece_id = q.id) as said`
    : await sql<Row>`
      with next as (${waiting}), ${lost}
      update quality_runs q set taken_by = ${program}, taken_until = ${until}, held_usd = 0
      from next, runs r join releases l on l.area_id = r.area_id and l.id = r.release_id
      where q.area_id = ${tx.area} and q.run_id = next.id and q.agent = ${of.agent} and r.area_id = q.area_id and r.id = q.run_id
      returning next.kind, null as piece, q.run_id as "runId", q.agent, q.package, q.day::text as day, q.version, q.why, q.tries, r.case_id as "caseId", r.workflow, l.digest as "releaseDigest",
        null as "conversationId", null::int as turns, null::int as event, '' as tool, (select ${SAID(tx)} from quality_scores s where s.area_id = q.area_id and s.run_id = q.run_id and s.agent = q.agent) as said`
  return row ? { ...row, said: JSON.parse(row.said) as SaidOfWorkBefore[] } : null
}

/**
 * Sets this much more of the money of the day aside for a call of a judge. `limit` is for all kinds of work of this agent together, and `limitOfKind` for this one, when the settings have one.
 * False: there is not so much left.
 */
export async function holdJudgingMoney(tx: AreaTx, work: WorkRef, { program, today, most, limit, limitOfKind = null }: { program: string; today: string; most: Decimal; limit: Decimal; limitOfKind?: Decimal | null }): Promise<boolean> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const { package: name, agent, kind } = work
  const held = (table: SqlFragment, more = part``) => part`(select coalesce(sum(o.held_usd), 0) from ${table} o where o.area_id = ${tx.area} and o.package = ${name} and o.agent = ${agent} and o.state = 'waits' and o.held_usd > 0 ${more})`
  // what waits for the first and what waits for the second is never the other: the work first and the money of the day after it, as everywhere
  const [, , rows] = await Promise.all([
    sql`select 1 from ${tableOf(tx, work)} where ${isIt(tx, work)} for update`,
    // whoever holds this row counts alone
    sql`insert into quality_costs (area_id, day, package, agent) values (${tx.area}, ${today}::text::date, ${name}, ${agent}) on conflict (area_id, day, package, agent) do update set usd = quality_costs.usd`,
    sql`
    update ${tableOf(tx, work)} q set held_usd = q.held_usd + ${most}::numeric
    where ${isIt(tx, work)} and q.taken_by = ${program} and q.state = 'waits'
      and (select c.usd from quality_costs c where c.area_id = ${tx.area} and c.day = ${today}::text::date and c.package = ${name} and c.agent = ${agent}) + ${held(part`quality_runs`)} + ${held(part`quality_pieces`)} + ${most}::numeric <= ${limit}::numeric
      ${limitOfKind === null
        ? part``
        : part`and coalesce((select c.usd from quality_kind_costs c where c.area_id = ${tx.area} and c.day = ${today}::text::date and c.package = ${name} and c.agent = ${agent} and c.kind = ${kind}), 0)
            + ${held(tableOf(tx, work), part`and o.kind = ${kind}`)} + ${most}::numeric <= ${limitOfKind}::numeric`}
    returning 1`,
  ])
  return rows.length > 0
}

/** What the calls of a judge have really cost, in the place of what was set aside for them. */
export async function payForJudging(tx: AreaTx, work: WorkRef, { program, today, held, spent }: { program: string; today: string; held: Decimal; spent: Decimal }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`update ${tableOf(tx, work)} set held_usd = greatest(0, held_usd - ${held}::numeric) where ${isIt(tx, work)} and taken_by = ${program} and state = 'waits'`
  await sql`
    insert into quality_costs (area_id, day, package, agent, usd) values (${tx.area}, ${today}::text::date, ${work.package}, ${work.agent}, ${spent}::numeric)
    on conflict (area_id, day, package, agent) do update set usd = quality_costs.usd + excluded.usd`
  await sql`
    insert into quality_kind_costs (area_id, day, package, agent, kind, usd) values (${tx.area}, ${today}::text::date, ${work.package}, ${work.agent}, ${work.kind}, ${spent}::numeric)
    on conflict (area_id, day, package, agent, kind) do update set usd = quality_kind_costs.usd + excluded.usd`
}

/** What the judging of an agent has cost by now on this day: of all kinds of work, and of one of them. */
export async function judgingMoneySpent(tx: AreaTx, of: AgentOfPackage, today: string, kind?: WorkKind): Promise<Decimal> {
  const [row] = kind === undefined
    ? await sqlOf(tx)<{ usd: Decimal }>`select coalesce(sum(usd), 0)::text as usd from quality_costs where area_id = ${tx.area} and day = ${today}::text::date and package = ${of.package} and agent = ${of.agent}`
    : await sqlOf(tx)<{ usd: Decimal }>`select coalesce(sum(usd), 0)::text as usd from quality_kind_costs where area_id = ${tx.area} and day = ${today}::text::date and package = ${of.package} and agent = ${of.agent} and kind = ${kind}`
  return row!.usd
}

export interface NewScore {
  judge: string
  title: string
  /** Null: there is none, and `problem` says why. */
  result: number | null
  least: number
  most: number
  goodFrom: number
  /** How bad it is. Null: it is good, or nobody has said how bad a result of this judge is. */
  severity: Severity | null
  problem: string | null
  model: string | null
  reason: Uint8Array | null
  costUsd: Decimal
  /** The call, the message or the sentence that decided it. */
  pointsAt?: JudgedPlace | null
}

/** Writes down a judgement as soon as it is there, so that nobody asks for it twice, and keeps the work for this program until `until`. False: another program has it. */
export async function putScore(tx: AreaTx, work: WorkRef, score: NewScore, { program, at, until }: { program: string; at: Date; until: Date }): Promise<boolean> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const isMine = await sql`update ${tableOf(tx, work)} set taken_until = ${until} where ${isIt(tx, work)} and taken_by = ${program} and state = 'waits' returning 1`
  if (isMine.length === 0) return false
  const values = part`${score.judge}, ${score.title}, ${score.result}, ${score.least}, ${score.most}, ${score.goodFrom}, ${score.severity}, ${score.problem}, ${score.model}, ${score.reason}, ${score.costUsd}::numeric, ${score.pointsAt ? JSON.stringify(score.pointsAt) : null}::text::jsonb, ${at}`
  const anew = (table: SqlFragment) => part`
    title = excluded.title, result = excluded.result, least = excluded.least, most = excluded.most, good_from = excluded.good_from, severity = excluded.severity, problem = excluded.problem, model = excluded.model,
    reason = excluded.reason, cost_usd = ${table}.cost_usd + excluded.cost_usd, points_at = excluded.points_at, at = excluded.at`
  if (work.piece === null) {
    await sql`
      insert into quality_scores (area_id, run_id, agent, judge, title, result, least, most, good_from, severity, problem, model, reason, cost_usd, points_at, at) values (${tx.area}, ${work.runId}, ${work.agent}, ${values})
      on conflict (area_id, run_id, agent, judge) do update set ${anew(part`quality_scores`)}`
  } else {
    await sql`
      insert into quality_piece_scores (area_id, piece_id, judge, title, result, least, most, good_from, severity, problem, model, reason, cost_usd, points_at, at) values (${tx.area}, ${work.piece}, ${values})
      on conflict (area_id, piece_id, judge) do update set ${anew(part`quality_piece_scores`)}`
  }
  return true
}

/** The work waits on, because no judge could work now. `isBroken`: something went wrong that is no matter of a judge. */
export async function letJudgingWait(tx: AreaTx, work: Pick<WorkRef, 'agent' | 'runId' | 'piece'>, { program, problem, nextAt, isBroken }: { program: string; problem: string | null; nextAt: Date; isBroken: boolean }): Promise<void> {
  await sqlOf(tx)`
    update ${tableOf(tx, work)} set taken_by = null, taken_until = null, held_usd = 0, problem = ${problem}, next_at = ${nextAt}, tries = tries + ${isBroken ? 1 : 0}
    where ${isIt(tx, work)} and taken_by = ${program} and state = 'waits'`
}

/** What one judge says on the scale that all share, 1 to 5. */
export interface JudgeScore {
  judge: string
  title: string
  score: Decimal
  isLow: boolean
  severity: Severity | null
}

/** All judges are through with it. Its numbers are added to those of its day in the same transaction, once. Without a result there is nothing to add but that. */
export async function endJudging(tx: AreaTx, work: WorkToJudge, { program, score, scores, problem, at }: { program: string; score: Decimal | null; scores: readonly JudgeScore[]; problem: string | null; at: Date }): Promise<boolean> {
  const sql = sqlOf(tx)
  const isLow = scores.some((one) => one.isLow)
  const severity = worstOf(scores.map((one) => one.severity))
  const [ended] = await sql<{ why: JudgedBecause }>`
    update ${tableOf(tx, work)} set state = ${score === null ? 'none' : 'judged'}, score = ${score}::numeric, is_low = ${isLow}, severity = ${severity}, problem = ${score === null ? problem : null}, ended_at = ${at}, next_at = null, taken_by = null, taken_until = null, held_usd = 0
    where ${isIt(tx, work)} and taken_by = ${program} and state = 'waits' returning why`
  if (!ended) return false
  // only a sample says how good the agent is: the others are there because something was wrong, or because they went on
  if (ended.why === 'sample') {
    await countJudged(tx, work, { score, scores, isLow, isCritical: severity === 'critical', problem })
    if (score !== null) await noteUseDays(tx, { runs: [work.runId] })
  }
  return true
}

async function countJudged(tx: AreaTx, { day, package: name, agent, version, kind, tool }: WorkToJudge, { score, scores, isLow, isCritical, problem }: { score: Decimal | null; scores: readonly JudgeScore[]; isLow: boolean; isCritical: boolean; problem: string | null }): Promise<void> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const itsDay = part`area_id = ${tx.area} and day = ${day}::text::date and package = ${name} and agent = ${agent} and version = ${version}`
  const isRun = kind === 'run' || kind === 'answer'
  // a program of before has drawn the lot of this day, and knows nothing of kinds
  if (isRun) {
    await sql`
      insert into quality_kind_days (area_id, day, package, agent, version, kind, there, chosen) select area_id, day, package, agent, version, ${kind}, runs, chosen from quality_days where ${itsDay}
      on conflict (area_id, day, package, agent, version, kind, tool) do nothing`
  }
  if (score === null) {
    if (isRun) await sql`update quality_days set no_result = no_result + 1, problem = ${problem} where ${itsDay}`
    await sql`update quality_kind_days set no_result = no_result + 1, problem = ${problem} where ${itsDay} and kind = ${kind} and tool = ${tool}`
    return
  }
  const counts = part`1, ${isLow ? 1 : 0}, ${isCritical ? 1 : 0}, ${score}::numeric, ${score}::numeric * ${score}::numeric`
  const more = part`judged = d.judged + 1, low = d.low + excluded.low, critical = d.critical + excluded.critical, score_sum = d.score_sum + excluded.score_sum`
  const each = part`
    x.judge, x.title, 1, case when x."isLow" then 1 else 0 end, case when x.severity = 'critical' then 1 else 0 end, x.score
    from jsonb_to_recordset(${JSON.stringify(scores)}::text::jsonb) as x (judge text, title text, score numeric, "isLow" boolean, severity text) order by x.judge`
  if (isRun) {
    await sql`
      insert into quality_days as d (area_id, day, package, agent, version, judged, low, critical, score_sum, score_squares) values (${tx.area}, ${day}::text::date, ${name}, ${agent}, ${version}, ${counts})
      on conflict (area_id, day, package, agent, version) do update set ${more}, score_squares = d.score_squares + excluded.score_squares`
    await addStudioScore(tx, { day, package: name, agent, score })
    await sql`
      insert into quality_day_scores as d (area_id, day, package, agent, version, judge, title, judged, low, critical, score_sum) select ${tx.area}, ${day}::text::date, ${name}, ${agent}, ${version}, ${each}
      on conflict (area_id, day, package, agent, version, judge) do update set title = excluded.title, ${more}`
  }
  await sql`
    insert into quality_kind_days as d (area_id, day, package, agent, version, kind, tool, judged, low, critical, score_sum, score_squares) values (${tx.area}, ${day}::text::date, ${name}, ${agent}, ${version}, ${kind}, ${tool}, ${counts})
    on conflict (area_id, day, package, agent, version, kind, tool) do update set ${more}, score_squares = d.score_squares + excluded.score_squares`
  await sql`
    insert into quality_kind_day_scores as d (area_id, day, package, agent, version, kind, tool, judge, title, judged, low, critical, score_sum) select ${tx.area}, ${day}::text::date, ${name}, ${agent}, ${version}, ${kind}, ${tool}, ${each}
    on conflict (area_id, day, package, agent, version, kind, tool, judge) do update set title = excluded.title, ${more}`
}
