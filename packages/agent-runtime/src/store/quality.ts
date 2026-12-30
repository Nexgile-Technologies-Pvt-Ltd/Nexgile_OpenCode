/**
 * Scores for real work (QUA-2, #2042): which runs of an agent are judged, what came of it, the numbers of the days, and what people think of a
 * run. What a judge or a person wrote is encrypted with the key of the case before it comes here.
 */
import { type JudgedPlace, rankOf, worstOf } from '@nexgile/agent-spec/judges'
import type { Severity } from '@nexgile/agent-spec/schema'
import type { Decimal } from '../contracts/json.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { WrongAnswer } from './not-right.ts'
import { addStudioScore } from './studio.ts'

export interface AgentOfPackage {
  package: string
  agent: string
}
/** `sample`: the lot took it. `mark`: a person was not content. `repair`: a person had to put something right. */
export type JudgedBecause = 'sample' | 'mark' | 'repair'

/** The first and the last moment of a day of the calendar, in the time zone of the area. */
const startOf = (tx: AreaTx, day: string) => partOf(tx)`((${day}::text::date)::timestamp at time zone (select time_zone from areas where id = ${tx.area}))`
const endOf = (tx: AreaTx, day: string) => partOf(tx)`((${day}::text::date + 1)::timestamp at time zone (select time_zone from areas where id = ${tx.area}))`

/**
 * The runs of an agent that can be judged: they ended well, are no test, and their data is there. An agent of another kit has none, because
 * the Runtime does not see what it wrote.
 */
const judgeable = (tx: AreaTx, { package: name, agent }: AgentOfPackage) => partOf(tx)`
  runs r join run_facts f on f.area_id = r.area_id and f.run_id = r.id join releases l on l.area_id = r.area_id and l.id = r.release_id join cases c on c.area_id = r.area_id and c.id = r.case_id
  where r.area_id = ${tx.area} and r.package = ${name} and r.state = 'done' and not r.is_test and not c.is_try and r.door_agent is null and r.record_deleted_by is null
    and c.data_key_destroyed_at is null and f.uses @> array[${`agent:${agent}`}::text]`

export interface SampleSize {
  percent: number
  atLeast: number
  atMost: number
}

/**
 * Takes the sample of a day, once, whichever program is the first. The lot is the digest of the number of the run, so neither the hour nor the way in
 * which it began says anything about it. What still waited from the days before is given up: the newest runs say more. Null: it is taken.
 */
export async function takeSample(tx: AreaTx, of: AgentOfPackage, day: string, { percent, atLeast, atMost }: SampleSize, at: Date): Promise<{ runs: number; chosen: number } | null> {
  const sql = sqlOf(tx)
  const isFirst = await sql`
    insert into quality_agents (area_id, package, agent, chosen_until) values (${tx.area}, ${of.package}, ${of.agent}, ${day}::text::date)
    on conflict (area_id, package, agent) do update set chosen_until = excluded.chosen_until where quality_agents.chosen_until < excluded.chosen_until returning 1`
  if (isFirst.length === 0) return null
  await leaveWaiting(tx, of, day, at)
  const [counted] = await sql<{ runs: number; chosen: number }>`
    with lot as (
      select r.id, l.version, md5(r.id) as place, row_number() over (order by md5(r.id), r.id) as number, count(*) over () as count
      from ${judgeable(tx, of)} and r.ended_at >= ${startOf(tx, day)} and r.ended_at < ${endOf(tx, day)}
    ), taken as (
      select *, number <= least(count, greatest(${atLeast}::int, least(${atMost}::int, ceil(count * ${percent}::numeric / 100)))) as is_taken from lot
    ), days as (
      insert into quality_days as d (area_id, day, package, agent, version, runs, chosen)
      select ${tx.area}, ${day}::text::date, ${of.package}, ${of.agent}, version, count(*), count(*) filter (where is_taken) from taken group by version
      on conflict (area_id, day, package, agent, version) do update set runs = excluded.runs, chosen = excluded.chosen returning d.runs, d.chosen
    ), rows as (
      insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, chosen_at)
      select ${tx.area}, id, ${of.agent}, ${of.package}, ${day}::text::date, version, 'sample', place, ${at} from taken where is_taken
      on conflict (area_id, run_id, agent) do nothing
    )
    select coalesce(sum(runs), 0)::int as runs, coalesce(sum(chosen), 0)::int as chosen from days`
  return counted!
}

/** The sample of the days before `day` that nobody has judged by now. What a program judges at this moment is let go on. */
async function leaveWaiting(tx: AreaTx, of: AgentOfPackage, day: string, at: Date): Promise<void> {
  await sqlOf(tx)`
    with gone as (
      update quality_runs set state = 'left', ended_at = ${at}, next_at = null, taken_by = null, taken_until = null
      where area_id = ${tx.area} and package = ${of.package} and agent = ${of.agent} and state = 'waits' and day < ${day}::text::date and (taken_until is null or taken_until <= ${at})
        and (why = 'sample' or day < ${day}::text::date - 7)
      returning day, version, why, problem, held_usd
    ), lost as (
      insert into quality_costs (area_id, day, package, agent, usd) select ${tx.area}, ${day}::text::date, ${of.package}, ${of.agent}, sum(held_usd) from gone having sum(held_usd) > 0
      on conflict (area_id, day, package, agent) do update set usd = quality_costs.usd + excluded.usd
    )
    update quality_days d set left_out = d.left_out + g.count, problem = coalesce(g.problem, d.problem)
    from (select day, version, count(*)::int as count, max(problem) as problem from gone where why = 'sample' group by day, version) g
    where d.area_id = ${tx.area} and d.package = ${of.package} and d.agent = ${of.agent} and d.day = g.day and d.version = g.version`
}

/**
 * Runs that ended up to the day `to`, whose sample is taken, with which a person was not content, or that a person had to repair: they let a step go once more after a failure, or took back what an action did.
 * Of those, what happened since the day `from` counts.
 */
export async function takeWrongRuns(tx: AreaTx, of: AgentOfPackage, { from, to, most, at }: { from: string; to: string; most: number; at: Date }): Promise<number> {
  const rows = await sqlOf(tx)`
    with wrong as (
      select run_id, 'mark' as why from run_marks where area_id = ${tx.area} and not is_good and at >= ${startOf(tx, from)}
      union all
      select run_id, 'repair' from run_events where area_id = ${tx.area} and type = 'step.retried' and at >= ${startOf(tx, from)}
      union all
      select run_id, 'repair' from action_attempts where area_id = ${tx.area} and undoes is not null and state = 'done' and claimed_at >= ${startOf(tx, from)}
    ), first as (select run_id, min(why) as why from wrong group by run_id)
    insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, chosen_at)
    select ${tx.area}, r.id, ${of.agent}, ${of.package}, (r.ended_at at time zone (select time_zone from areas where id = ${tx.area}))::date, r.version, w.why, md5(r.id), ${at}
    from first w cross join lateral (select r.id, r.ended_at, l.version from ${judgeable(tx, of)} and r.id = w.run_id) r
    where not exists (select 1 from quality_runs q where q.area_id = ${tx.area} and q.run_id = r.id and q.agent = ${of.agent})
      and r.ended_at < ${endOf(tx, to)}
    order by md5(r.id) limit ${most}
    on conflict (area_id, run_id, agent) do nothing returning 1`
  return rows.length
}

export interface RunToJudgeRow extends AgentOfPackage {
  runId: string
  caseId: string
  day: string
  version: string
  releaseDigest: string
  workflow: string
  why: JudgedBecause
  /** So often something broke that is no matter of a judge. */
  tries: number
  /** What its judges have said in an earlier try. */
  said: SaidOfRun[]
}
export interface SaidOfRun extends Pick<NewScore, 'judge' | 'title' | 'result' | 'least' | 'most' | 'goodFrom' | 'severity' | 'problem'> {}

/**
 * The next run that waits for its judges, for this program alone until `until`. The sample first, in the order of the lot, and last those that could not be judged before. Of a program that
 * died nobody knows whether a model has answered it, so what it had set aside counts as spent. As long as the sample of the day before `today` is not taken there is none: the older
 * runs would use up the money that is for it.
 */
export async function takeRunToJudge(tx: AreaTx, of: AgentOfPackage, { program, today, at, until }: { program: string; today: string; at: Date; until: Date }): Promise<RunToJudgeRow | null> {
  const [row] = await sqlOf(tx)<Omit<RunToJudgeRow, 'said'> & { said: string }>`
    with next as (
      select run_id, held_usd from quality_runs where area_id = ${tx.area} and package = ${of.package} and agent = ${of.agent} and state = 'waits'
        and (next_at is null or next_at <= ${at}) and (taken_until is null or taken_until <= ${at})
        and exists (select 1 from quality_agents a where a.area_id = ${tx.area} and a.package = ${of.package} and a.agent = ${of.agent} and a.chosen_until >= ${today}::text::date - 1)
      order by (why = 'sample') desc, (problem is not null), place, run_id limit 1 for update skip locked
    ), lost as (
      insert into quality_costs (area_id, day, package, agent, usd) select ${tx.area}, ${today}::text::date, ${of.package}, ${of.agent}, held_usd from next where held_usd > 0
      on conflict (area_id, day, package, agent) do update set usd = quality_costs.usd + excluded.usd
    )
    update quality_runs q set taken_by = ${program}, taken_until = ${until}, held_usd = 0
    from next, runs r join releases l on l.area_id = r.area_id and l.id = r.release_id
    where q.area_id = ${tx.area} and q.run_id = next.run_id and q.agent = ${of.agent} and r.area_id = q.area_id and r.id = q.run_id
    returning q.run_id as "runId", q.agent, q.package, q.day::text as day, q.version, q.why, q.tries, r.case_id as "caseId", r.workflow, l.digest as "releaseDigest",
      (select coalesce(jsonb_agg(jsonb_build_object('judge', s.judge, 'title', s.title, 'result', s.result, 'least', s.least, 'most', s.most, 'goodFrom', s.good_from, 'severity', s.severity, 'problem', s.problem) order by s.judge), '[]')::text
        from quality_scores s where s.area_id = q.area_id and s.run_id = q.run_id and s.agent = q.agent) as said`
  return row ? { ...row, said: JSON.parse(row.said) as SaidOfRun[] } : null
}

/** Sets this much more of the money of the day aside for a call of a judge. False: there is not so much left. */
export async function holdJudgingMoney(tx: AreaTx, run: Pick<RunToJudgeRow, 'package' | 'agent' | 'runId'>, { program, today, most, limit, at }: { program: string; today: string; most: Decimal; limit: Decimal; at: Date }): Promise<boolean> {
  const sql = sqlOf(tx)
  // the run first and the money of the day after it, as everywhere: whoever takes over the run of a program that is late does the same
  const [, , rows] = await Promise.all([
    sql`select 1 from quality_runs where area_id = ${tx.area} and run_id = ${run.runId} and agent = ${run.agent} for update`,
    // whoever holds this row counts alone
    sql`insert into quality_costs (area_id, day, package, agent) values (${tx.area}, ${today}::text::date, ${run.package}, ${run.agent}) on conflict (area_id, day, package, agent) do update set usd = quality_costs.usd`,
    sql`
    update quality_runs q set held_usd = q.held_usd + ${most}::numeric
    where q.area_id = ${tx.area} and q.run_id = ${run.runId} and q.agent = ${run.agent} and q.taken_by = ${program} and q.state = 'waits'
      and (select c.usd from quality_costs c where c.area_id = ${tx.area} and c.day = ${today}::text::date and c.package = ${run.package} and c.agent = ${run.agent})
        + (select coalesce(sum(o.held_usd), 0) from quality_runs o where o.area_id = ${tx.area} and o.package = ${run.package} and o.agent = ${run.agent} and o.state = 'waits' and o.held_usd > 0)
        + ${most}::numeric <= ${limit}::numeric
    returning 1`,
  ])
  return rows.length > 0
}

/** What the calls of a judge have really cost, in the place of what was set aside for them. */
export async function payForJudging(tx: AreaTx, run: Pick<RunToJudgeRow, 'package' | 'agent' | 'runId'>, { program, today, held, spent }: { program: string; today: string; held: Decimal; spent: Decimal }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`update quality_runs set held_usd = greatest(0, held_usd - ${held}::numeric) where area_id = ${tx.area} and run_id = ${run.runId} and agent = ${run.agent} and taken_by = ${program} and state = 'waits'`
  await sql`
    insert into quality_costs (area_id, day, package, agent, usd) values (${tx.area}, ${today}::text::date, ${run.package}, ${run.agent}, ${spent}::numeric)
    on conflict (area_id, day, package, agent) do update set usd = quality_costs.usd + excluded.usd`
}

/** What the judging of an agent has cost by now on this day. */
export async function judgingMoneySpent(tx: AreaTx, of: AgentOfPackage, today: string): Promise<Decimal> {
  const [row] = await sqlOf(tx)<{ usd: Decimal }>`select coalesce(sum(usd), 0)::text as usd from quality_costs where area_id = ${tx.area} and day = ${today}::text::date and package = ${of.package} and agent = ${of.agent}`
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

/** Writes down a judgement as soon as it is there, so that nobody asks for it twice, and keeps the run for this program until `until`. False: another program has it. */
export async function putScore(tx: AreaTx, run: Pick<RunToJudgeRow, 'package' | 'agent' | 'runId'>, score: NewScore, { program, at, until }: { program: string; at: Date; until: Date }): Promise<boolean> {
  const sql = sqlOf(tx)
  const isMine = await sql`update quality_runs set taken_until = ${until} where area_id = ${tx.area} and run_id = ${run.runId} and agent = ${run.agent} and taken_by = ${program} and state = 'waits' returning 1`
  if (isMine.length === 0) return false
  await sql`
    insert into quality_scores (area_id, run_id, agent, judge, title, result, least, most, good_from, severity, problem, model, reason, cost_usd, points_at, at)
    values (${tx.area}, ${run.runId}, ${run.agent}, ${score.judge}, ${score.title}, ${score.result}, ${score.least}, ${score.most}, ${score.goodFrom}, ${score.severity}, ${score.problem}, ${score.model}, ${score.reason}, ${score.costUsd}::numeric, ${score.pointsAt ? JSON.stringify(score.pointsAt) : null}::text::jsonb, ${at})
    on conflict (area_id, run_id, agent, judge) do update set title = excluded.title, result = excluded.result, least = excluded.least, most = excluded.most, good_from = excluded.good_from,
      severity = excluded.severity, problem = excluded.problem, model = excluded.model, reason = excluded.reason, cost_usd = quality_scores.cost_usd + excluded.cost_usd, points_at = excluded.points_at, at = excluded.at`
  return true
}

/** The run waits on, because no judge could work now. `isBroken`: something went wrong that is no matter of a judge. */
export async function letJudgingWait(tx: AreaTx, run: Pick<RunToJudgeRow, 'agent' | 'runId'>, { program, problem, nextAt, isBroken }: { program: string; problem: string | null; nextAt: Date; isBroken: boolean }): Promise<void> {
  await sqlOf(tx)`
    update quality_runs set taken_by = null, taken_until = null, held_usd = 0, problem = ${problem}, next_at = ${nextAt}, tries = tries + ${isBroken ? 1 : 0}
    where area_id = ${tx.area} and run_id = ${run.runId} and agent = ${run.agent} and taken_by = ${program} and state = 'waits'`
}

/** What one judge says on the scale that all share, 1 to 5. */
export interface JudgeScore {
  judge: string
  title: string
  score: Decimal
  isLow: boolean
  severity: Severity | null
}

/** All judges are through with a run. Its numbers are added to those of its day in the same transaction, once. Without a result there is nothing to add but that. */
export async function endJudging(tx: AreaTx, run: RunToJudgeRow, { program, score, scores, problem, at }: { program: string; score: Decimal | null; scores: readonly JudgeScore[]; problem: string | null; at: Date }): Promise<boolean> {
  const sql = sqlOf(tx)
  const isLow = scores.some((one) => one.isLow)
  const severity = worstOf(scores.map((one) => one.severity))
  const [ended] = await sql<{ why: JudgedBecause }>`
    update quality_runs set state = ${score === null ? 'none' : 'judged'}, score = ${score}::numeric, is_low = ${isLow}, severity = ${severity}, problem = ${score === null ? problem : null}, ended_at = ${at}, next_at = null, taken_by = null, taken_until = null, held_usd = 0
    where area_id = ${tx.area} and run_id = ${run.runId} and agent = ${run.agent} and taken_by = ${program} and state = 'waits' returning why`
  if (!ended) return false
  if (ended.why === 'sample') await countJudged(tx, run, { score, scores, isLow, isCritical: severity === 'critical', problem })
  return true
}

async function countJudged(tx: AreaTx, { day, package: name, agent, version }: RunToJudgeRow, { score, scores, isLow, isCritical, problem }: { score: Decimal | null; scores: readonly JudgeScore[]; isLow: boolean; isCritical: boolean; problem: string | null }): Promise<void> {
  const sql = sqlOf(tx)
  if (score === null) {
    await sql`update quality_days set no_result = no_result + 1, problem = ${problem} where area_id = ${tx.area} and day = ${day}::text::date and package = ${name} and agent = ${agent} and version = ${version}`
    return
  }
  await sql`
    insert into quality_days as d (area_id, day, package, agent, version, judged, low, critical, score_sum, score_squares)
    values (${tx.area}, ${day}::text::date, ${name}, ${agent}, ${version}, 1, ${isLow ? 1 : 0}, ${isCritical ? 1 : 0}, ${score}::numeric, ${score}::numeric * ${score}::numeric)
    on conflict (area_id, day, package, agent, version) do update set judged = d.judged + 1, low = d.low + excluded.low, critical = d.critical + excluded.critical, score_sum = d.score_sum + excluded.score_sum, score_squares = d.score_squares + excluded.score_squares`
  await addStudioScore(tx, { day, package: name, score })
  await sql`
    insert into quality_day_scores as d (area_id, day, package, agent, version, judge, title, judged, low, critical, score_sum)
    select ${tx.area}, ${day}::text::date, ${name}, ${agent}, ${version}, x.judge, x.title, 1, case when x."isLow" then 1 else 0 end, case when x.severity = 'critical' then 1 else 0 end, x.score
    from jsonb_to_recordset(${JSON.stringify(scores)}::text::jsonb) as x (judge text, title text, score numeric, "isLow" boolean, severity text) order by x.judge
    on conflict (area_id, day, package, agent, version, judge) do update set title = excluded.title, judged = d.judged + 1, low = d.low + excluded.low, critical = d.critical + excluded.critical, score_sum = d.score_sum + excluded.score_sum`
}

// --- What the days say -------------------------------------------------------------------------------------------------------------------------

export interface QualityDayRow extends AgentOfPackage {
  day: string
  version: string
  runs: number
  chosen: number
  judged: number
  low: number
  /** In so many of them a judge found something critical. */
  critical: number
  /** The sum of the scores, and of their squares. */
  sum: number
  squares: number
  noResult: number
  leftOut: number
  /** Runs of the sample that still wait for a judge. */
  waits: number
  /** Why something of the sample waits, or has no result. */
  problem: string | null
  marksGood: number
  marksBad: number
  warned: 'under' | 'fell' | null
  /** Since when the release is here. Null: it is not here any more. */
  installedAt: Date | null
}

/** The days from `from` to `to`, the oldest first. A release that changed on a day has a row of its own. */
export async function listQualityDays(tx: AreaTx, { from, to, of }: { from: string; to: string; of?: AgentOfPackage }): Promise<QualityDayRow[]> {
  const sql = sqlOf(tx)
  return all(
    await sql<QualityDayRow>`
      select d.day::text as day, d.package, d.agent, d.version, d.runs, d.chosen, d.judged, d.low, d.critical, d.score_sum::float8 as sum, d.score_squares::float8 as squares, d.no_result as "noResult", d.left_out as "leftOut",
        w.waits, coalesce(w.problem, d.problem) as problem, d.marks_good as "marksGood", d.marks_bad as "marksBad", d.warned,
        (select l.installed_at from releases l where l.area_id = d.area_id and l.package = d.package and l.version = d.version) as "installedAt"
      from quality_days d cross join lateral (
        select count(*)::int as waits, max(q.problem) as problem from quality_runs q where q.area_id = d.area_id and q.package = d.package and q.agent = d.agent and q.state = 'waits' and q.why = 'sample' and q.day = d.day and q.version = d.version
      ) w
      where d.area_id = ${tx.area} and d.day between ${from}::text::date and ${to}::text::date and (${of?.package ?? null}::text is null or (d.package = ${of?.package ?? null} and d.agent = ${of?.agent ?? null}))
      order by d.day, d.package, d.agent, d.version`,
  )
}

export interface QualityJudgeDays {
  judge: string
  title: string
  judged: number
  low: number
  critical: number
  sum: number
  /** In so many runs that are still here it gave no result, and why in the last one. */
  noResult: number
  problem: string | null
}

/** What each judge has said of an agent in these days, all together. One that never gave a result stands here too: others may have given one, so the day itself does not tell it. */
export async function listJudgesOfDays(tx: AreaTx, of: AgentOfPackage, { from, to }: { from: string; to: string }): Promise<QualityJudgeDays[]> {
  return all(
    await sqlOf(tx)<QualityJudgeDays>`
      with said as (
        select judge, (array_agg(title order by day desc))[1] as title, sum(judged)::int as judged, sum(low)::int as low, sum(critical)::int as critical, sum(score_sum)::float8 as sum
        from quality_day_scores where area_id = ${tx.area} and package = ${of.package} and agent = ${of.agent} and day between ${from}::text::date and ${to}::text::date group by judge
      ), silent as (
        select s.judge, (array_agg(s.title order by q.day desc, s.at desc))[1] as title, count(*)::int as no_result, (array_agg(s.problem order by q.day desc, s.at desc))[1] as problem
        from quality_runs q join quality_scores s on s.area_id = q.area_id and s.run_id = q.run_id and s.agent = q.agent
        where q.area_id = ${tx.area} and q.package = ${of.package} and q.agent = ${of.agent} and q.why = 'sample' and q.state in ('judged', 'none') and q.day between ${from}::text::date and ${to}::text::date and s.result is null
        group by s.judge
      )
      select coalesce(said.judge, silent.judge) as judge, coalesce(said.title, silent.title) as title, coalesce(said.judged, 0) as judged, coalesce(said.low, 0) as low, coalesce(said.critical, 0) as critical, coalesce(said.sum, 0) as sum,
        coalesce(silent.no_result, 0) as "noResult", silent.problem
      from said full join silent on silent.judge = said.judge order by 1`,
  )
}

export interface QualityVersion {
  version: string
  runs: number
  judged: number
  critical: number
  sum: number
  /** What said something about it, and in how many runs each found something critical. The most first. */
  judges: Array<{ judge: string; title: string; critical: number }>
  /** Since when it is here. Null: it is not here any more. */
  installedAt: Date | null
}
/** The releases of an agent that worked in these days, the newest first: what is critical stands before every average (EVA-2). */
export async function listVersionsOfDays(tx: AreaTx, of: AgentOfPackage, { from, to }: { from: string; to: string }): Promise<QualityVersion[]> {
  const sql = sqlOf(tx)
  const rows = all(
    await sql<Omit<QualityVersion, 'judges'> & { judges: string }>`
      select d.version, sum(d.runs)::int as runs, sum(d.judged)::int as judged, sum(d.critical)::int as critical, sum(d.score_sum)::float8 as sum,
        (select l.installed_at from releases l where l.area_id = ${tx.area} and l.package = ${of.package} and l.version = d.version) as "installedAt",
        (select coalesce(jsonb_agg(jsonb_build_object('judge', j.judge, 'title', j.title, 'critical', j.critical) order by j.critical desc, j.judge), '[]')::text from (
          select s.judge, (array_agg(s.title order by s.day desc))[1] as title, sum(s.critical)::int as critical from quality_day_scores s
          where s.area_id = ${tx.area} and s.package = ${of.package} and s.agent = ${of.agent} and s.version = d.version and s.judged > 0 and s.day between ${from}::text::date and ${to}::text::date group by s.judge
        ) j) as judges
      from quality_days d where d.area_id = ${tx.area} and d.package = ${of.package} and d.agent = ${of.agent} and d.day between ${from}::text::date and ${to}::text::date
      group by d.version order by "installedAt" desc nulls last, max(d.day) desc, d.version desc`,
  )
  return rows.map(({ judges, ...row }) => ({ ...row, judges: JSON.parse(judges) as QualityVersion['judges'] }))
}

/** Notes after which day somebody was warned. Nobody is warned twice of the same day. */
export async function noteWarned(tx: AreaTx, { day, package: name, agent, version }: AgentOfPackage & { day: string; version: string }, warned: 'under' | 'fell'): Promise<boolean> {
  return (await sqlOf(tx)`update quality_days set warned = ${warned} where area_id = ${tx.area} and day = ${day}::text::date and package = ${name} and agent = ${agent} and version = ${version} and warned is null returning 1`).length > 0
}

/** What the judging of an agent has cost on this day of the calendar. */
export async function listJudgingCosts(tx: AreaTx, { from, to }: { from: string; to: string }): Promise<Array<AgentOfPackage & { day: string; usd: Decimal }>> {
  return all(await sqlOf(tx)<AgentOfPackage & { day: string; usd: Decimal }>`
    select package, agent, day::text as day, trim_scale(usd)::text as usd from quality_costs where area_id = ${tx.area} and day between ${from}::text::date and ${to}::text::date and usd > 0 order by day, package, agent`)
}

/** Which releases of a package became the active one between these days, the first one first. One that came back stands here twice. */
export async function listActivations(tx: AreaTx, name: string, { from, to }: { from: string; to: string }): Promise<Array<{ version: string; at: Date }>> {
  return all(await sqlOf(tx)<{ version: string; at: Date }>`
    select details ->> 'version' as version, at from area_events
    where area_id = ${tx.area} and type = 'release.activated' and details ->> 'package' = ${name} and at >= ${startOf(tx, from)} and at < ${endOf(tx, to)} order by number`)
}

/** How many runs ended well with each agent since `from`: what a sample would be taken of. */
export async function countRunsOfAgents(tx: AreaTx, from: string): Promise<Array<AgentOfPackage & { runs: number }>> {
  return all(await sqlOf(tx)<AgentOfPackage & { runs: number }>`
    select f.package, substring(u from 7) as agent, count(*)::int as runs from run_facts f cross join unnest(f.uses) u
    where f.area_id = ${tx.area} and f.at >= ${startOf(tx, from)} and f.state = 'done' and starts_with(u, 'agent:') group by 1, 2 order by 1, 2`)
}

// --- Runs with a low score ---------------------------------------------------------------------------------------------------------------------

export interface ScoreRow {
  judge: string
  title: string
  result: number | null
  least: number
  most: number
  goodFrom: number
  severity: Severity | null
  problem: string | null
  pointsAt: JudgedPlace | null
  model: string | null
  reason: Uint8Array | null
  at: Date
}
export interface JudgedRunRow extends AgentOfPackage {
  runId: string
  caseId: string
  day: string
  version: string
  why: JudgedBecause
  state: 'waits' | 'judged' | 'none' | 'left'
  problem: string | null
  score: number | null
  isLow: boolean
  /** The worst that a judge found. */
  severity: Severity | null
  scores: ScoreRow[]
}

/** As `rankOf` counts: 0 for critical, and 4 for a run in which nobody said how bad it is. */
const RANK = (tx: AreaTx) => partOf(tx)`(case q.severity when 'critical' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end)`
export interface ListedRuns {
  of?: AgentOfPackage
  runId?: string
  low?: boolean
  worstFirst?: boolean
  /** The last one of the page before. `severity` counts where the worst stand first. */
  before?: { day: string; runId: string; agent?: string | undefined; severity?: Severity | null } | undefined
  limit?: number
  forPerson?: string
}
/** `forPerson`: only those in the name of this person. `runId`: what is known of one run. The newest day first, or with `worstFirst` those with the worst finding, and of the same kind the newest day. A run in which two agents were judged stands there twice, and a page may end between them. */
export async function listJudgedRuns(tx: AreaTx, { of, runId, low, worstFirst = false, before, limit, forPerson }: ListedRuns): Promise<JudgedRunRow[]> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const isRanked = worstFirst && before !== undefined
  const rows = all(
    await sql<Omit<JudgedRunRow, 'scores'> & { scores: string }>`
      select q.run_id as "runId", r.case_id as "caseId", q.agent, q.package, q.day::text as day, q.version, q.why, q.state, q.problem, q.score::float8 as score, q.is_low as "isLow", q.severity,
        (select coalesce(jsonb_agg(jsonb_build_object('judge', s.judge, 'title', s.title, 'result', s.result, 'least', s.least, 'most', s.most, 'goodFrom', s.good_from, 'severity', s.severity, 'problem', s.problem, 'model', s.model, 'reason', encode(s.reason, 'base64'), 'pointsAt', s.points_at, 'at', s.at) order by s.judge), '[]')::text from quality_scores s where s.area_id = q.area_id and s.run_id = q.run_id and s.agent = q.agent) as scores
      from quality_runs q join runs r on r.area_id = q.area_id and r.id = q.run_id
      where q.area_id = ${tx.area} and (${runId ?? null}::text is null or q.run_id = ${runId ?? null}) and (not ${low ?? false}::boolean or q.is_low)
        and (${of?.package ?? null}::text is null or (q.package = ${of?.package ?? null} and q.agent = ${of?.agent ?? null}))
        ${isRanked ? part`and ${RANK(tx)} >= ${rankOf(before?.severity)}` : part``}
        and (${before?.day ?? null}::text is null ${isRanked ? part`or ${RANK(tx)} > ${rankOf(before?.severity)}` : part``} or ((q.day, q.run_id) <= (${before?.day ?? null}::text::date, ${before?.runId ?? null})
          and ((q.day, q.run_id) <> (${before?.day ?? null}::text::date, ${before?.runId ?? null}) or q.agent > ${before?.agent ?? null}::text)))
        and (${forPerson ?? null}::text is null or exists (select 1 from starts s where s.area_id = r.area_id and s.run_id = r.id and s.for_person = ${forPerson ?? null}))
      order by ${worstFirst ? part`${RANK(tx)},` : part``} q.day desc, q.run_id desc, q.agent limit ${pageSize(limit)}`,
  )
  return rows.map(({ scores, ...row }) => ({ ...row, scores: (JSON.parse(scores) as Array<Omit<ScoreRow, 'reason' | 'at'> & { reason: string | null; at: string }>).map(({ reason, at, ...one }) => ({ ...one, reason: reason === null ? null : new Uint8Array(Buffer.from(reason, 'base64')), at: new Date(at) })) }))
}

// --- What people think of a run ----------------------------------------------------------------------------------------------------------------

export interface MarkRow {
  personId: string
  isGood: boolean
  /** What was wrong about an answer out of tables. Null: the person did not say. */
  wrong: WrongAnswer | null
  why: Uint8Array | null
  at: Date
}

/** `mark` null: the person takes it back. The numbers of the day of the run follow, for each agent that worked in it. False: there is no such run, or it goes on. */
export async function putMark(tx: AreaTx, { runId, personId, mark, at }: { runId: string; personId: string; mark: { isGood: boolean; wrong?: WrongAnswer | null; why: Uint8Array | null } | null; at: Date }): Promise<boolean> {
  const sql = sqlOf(tx)
  // whoever holds the run counts alone
  const run = one(await sql<{ day: string; package: string; version: string; agents: string }>`
    select (r.ended_at at time zone a.time_zone)::date::text as day, r.package, l.version, coalesce((select jsonb_agg(substring(u from 7)) from run_facts f cross join unnest(f.uses) u where f.area_id = r.area_id and f.run_id = r.id and starts_with(u, 'agent:')), '[]')::text as agents
    from runs r join areas a on a.id = r.area_id join releases l on l.area_id = r.area_id and l.id = r.release_id
    where r.area_id = ${tx.area} and r.id = ${runId} and r.ended_at is not null and r.record_deleted_by is null for no key update of r`)
  if (!run) return false
  const before = one(await sql<{ isGood: boolean }>`select is_good as "isGood" from run_marks where area_id = ${tx.area} and run_id = ${runId} and person_id = ${personId}`)
  if (mark === null) await sql`delete from run_marks where area_id = ${tx.area} and run_id = ${runId} and person_id = ${personId}`
  else {
    await sql`
      insert into run_marks (area_id, run_id, person_id, is_good, wrong, why, at) values (${tx.area}, ${runId}, ${personId}, ${mark.isGood}, ${mark.wrong ?? null}, ${mark.why}, ${at})
      on conflict (area_id, run_id, person_id) do update set is_good = excluded.is_good, wrong = excluded.wrong, why = excluded.why, at = excluded.at`
  }
  const good = Number(mark?.isGood === true) - Number(before?.isGood === true)
  const bad = Number(mark?.isGood === false) - Number(before?.isGood === false)
  if (good !== 0 || bad !== 0) {
    await sql`
      insert into quality_days as d (area_id, day, package, agent, version, marks_good, marks_bad)
      select ${tx.area}, ${run.day}::text::date, ${run.package}, x.agent, ${run.version}, greatest(0, ${good}::int), greatest(0, ${bad}::int) from jsonb_array_elements_text(${run.agents}::text::jsonb) as x (agent) order by x.agent
      on conflict (area_id, day, package, agent, version) do update set marks_good = greatest(0, d.marks_good + ${good}::int), marks_bad = greatest(0, d.marks_bad + ${bad}::int)`
  }
  return true
}

export async function listMarks(tx: AreaTx, runIds: readonly string[]): Promise<Array<MarkRow & { runId: string }>> {
  const rows = all(await sqlOf(tx)<MarkRow & { runId: string }>`
    select run_id as "runId", person_id as "personId", is_good as "isGood", wrong, why, at from run_marks where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)) order by run_id, at, person_id`)
  return rows.map((row) => ({ ...row, why: row.why && new Uint8Array(row.why) }))
}

/** What one person has said about these runs, without their line. A run without a mark is not there. */
export async function listOwnMarks(tx: AreaTx, personId: string, runIds: readonly string[]): Promise<Map<string, 'good' | 'bad'>> {
  if (runIds.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<{ runId: string; isGood: boolean }>`
    select run_id as "runId", is_good as "isGood" from run_marks where area_id = ${tx.area} and person_id = ${personId} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`)
  return new Map(rows.map(({ runId, isGood }) => [runId, isGood ? 'good' : 'bad']))
}

/** Runs of these days that both a person has marked and a judge has judged, and in how many of them they say the same. A run that several people marked counts by most of them, and not when they are even. */
export async function compareMarks(tx: AreaTx, of: AgentOfPackage, { from, to }: { from: string; to: string }): Promise<{ both: number; same: number }> {
  const [row] = await sqlOf(tx)<{ both: number; same: number }>`
    select count(*)::int as both, (count(*) filter (where m.good <> q.is_low))::int as same
    from quality_runs q cross join lateral (select count(*) filter (where is_good) > count(*) filter (where not is_good) as good, count(*) filter (where is_good) = count(*) filter (where not is_good) as even from run_marks where area_id = q.area_id and run_id = q.run_id) m
    where q.area_id = ${tx.area} and q.package = ${of.package} and q.agent = ${of.agent} and q.state = 'judged' and q.day between ${from}::text::date and ${to}::text::date and not m.even`
  return row!
}

/** What a judge or a person has said of these runs goes with their record, or with the personal data of their case. The numbers of the days stay. */
export async function forgetScores(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  const sql = sqlOf(tx)
  await sql`delete from quality_runs where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`
  await sql`delete from run_marks where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`
}

// --- What judges found, for whoever is told of it ----------------------------------------------------------------------------------------------

export interface FoundByJudge extends AgentOfPackage {
  judge: string
  title: string
  severity: Severity
  findings: number
  first: Date
  last: Date
}
/** What judges found between two moments, for each agent, judge and severity: the worst first, and of the same kind the most. No word of a case is in it. */
export async function listFoundByJudges(tx: AreaTx, { from, to, package: name, agent }: { from: Date; to: Date; package?: string | undefined; agent?: string | undefined }): Promise<FoundByJudge[]> {
  return all(
    await sqlOf(tx)<FoundByJudge>`
      select q.package, q.agent, s.judge, (array_agg(s.title order by s.at desc))[1] as title, s.severity, count(*)::int as findings, min(s.at) as first, max(s.at) as last
      from quality_scores s join quality_runs q on q.area_id = s.area_id and q.run_id = s.run_id and q.agent = s.agent
      where s.area_id = ${tx.area} and s.severity is not null and s.at > ${from} and s.at <= ${to} and (${name ?? null}::text is null or q.package = ${name ?? null}) and (${agent ?? null}::text is null or q.agent = ${agent ?? null})
      group by q.package, q.agent, s.judge, s.severity order by min(${RANK_OF_SCORE(tx)}), count(*) desc, q.package, q.agent, s.judge`,
  )
}
const RANK_OF_SCORE = (tx: AreaTx) => partOf(tx)`(case s.severity when 'critical' then 0 when 'high' then 1 when 'medium' then 2 else 3 end)`
