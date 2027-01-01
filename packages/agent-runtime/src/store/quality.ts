/**
 * Scores for real work (QUA-2, #2042): the numbers of the days, what was judged, and what people think of a run. What is judged and what a judgement adds stands in `quality-work.ts`.
 * What a judge or a person wrote is encrypted with the key of the case before it comes here.
 */
import { type JudgedPlace, rankOf } from '@nexgile/agent-spec/judges'
import type { Severity } from '@nexgile/agent-spec/schema'
import type { WorkKind } from '@nexgile/agent-spec/work-kinds'
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { Decimal } from '../contracts/json.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { WrongAnswer } from './not-right.ts'
import { forgetRoundWorks } from './quality-rounds.ts'
import { type AgentOfPackage, endOf, type JudgedBecause, kindOfJudged, kindOfRun, startOf } from './quality-work.ts'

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

/** A day of one kind of work, and of calls one row for each tool. `runs`: so many of them there were. */
export interface KindDayRow extends QualityDayRow {
  kind: WorkKind
  /** `read:get-invoice`. Empty: it is no call. */
  tool: string
  /** Of all calls of the day, and not only of those that are judged. */
  failed: number
  /** That a rule or a person did not let go. */
  refused: number
  /** How many calls took how long, in rounded milliseconds, the shortest first. */
  times: Array<[ms: number, calls: number]>
}
export interface OfDays {
  from: string
  to: string
}
/** One kind of work, and of calls one tool. Without a kind: runs and answers together. */
export interface OfKind {
  kind?: WorkKind | undefined
  tool?: string | undefined
}

/** The days of each kind, the oldest first. A release that changed on a day has rows of its own. */
export async function listKindDays(tx: AreaTx, { from, to, of, kind, tool }: OfDays & OfKind & { of?: AgentOfPackage }): Promise<KindDayRow[]> {
  const rows = all(
    await sqlOf(tx)<Omit<KindDayRow, 'times'> & { times: string }>`
      select d.day::text as day, d.package, d.agent, d.version, d.kind, d.tool, d.there as runs, d.chosen, d.judged, d.low, d.critical, d.score_sum::float8 as sum, d.score_squares::float8 as squares, d.no_result as "noResult", d.left_out as "leftOut",
        coalesce(w.waits, 0) as waits, coalesce(w.problem, d.problem) as problem, d.marks_good as "marksGood", d.marks_bad as "marksBad", d.warned, d.failed, d.refused, d.times::text as times,
        (select l.installed_at from releases l where l.area_id = d.area_id and l.package = d.package and l.version = d.version) as "installedAt"
      from quality_kind_days d left join (
        select package, agent, day, version, kind, tool, count(*)::int as waits, max(problem) as problem from (
          select q.package, q.agent, q.day, q.version, ${kindOfJudged(tx)} as kind, '' as tool, q.problem from quality_runs q where q.area_id = ${tx.area} and q.state = 'waits' and q.why = 'sample'
          union all
          select package, agent, day, version, kind, coalesce(tool, ''), problem from quality_pieces where area_id = ${tx.area} and state = 'waits' and why = 'sample'
        ) x group by package, agent, day, version, kind, tool
      ) w on w.package = d.package and w.agent = d.agent and w.day = d.day and w.version = d.version and w.kind = d.kind and w.tool = d.tool
      where d.area_id = ${tx.area} and d.day between ${from}::text::date and ${to}::text::date and (${of?.package ?? null}::text is null or (d.package = ${of?.package ?? null} and d.agent = ${of?.agent ?? null}))
        and (${kind ?? null}::text is null or d.kind = ${kind ?? null}) and (${tool ?? null}::text is null or d.tool = ${tool ?? null})
      order by d.day, d.package, d.agent, d.version, d.kind, d.tool`,
  )
  return rows.map(({ times, ...row }) => ({ ...row, times: Object.entries(JSON.parse(times) as Record<string, number>).map(([ms, calls]): [number, number] => [Number(ms), calls]).sort(([a], [b]) => a - b) }))
}

export interface QualityJudgeDays {
  judge: string
  title: string
  judged: number
  low: number
  critical: number
  sum: number
  /** Of so many that are still here it gave no result, and why of the last one. */
  noResult: number
  problem: string | null
}

const isPieceKind = (kind: WorkKind | undefined): boolean => kind === 'talk' || kind === 'call'
/** What is judged of one kind, as `q`, with its scores as `s`. */
const judgedWith = (tx: AreaTx, { kind }: OfKind): SqlFragment => (isPieceKind(kind)
  ? partOf(tx)`quality_pieces q join quality_piece_scores s on s.area_id = q.area_id and s.piece_id = q.id`
  : partOf(tx)`quality_runs q join quality_scores s on s.area_id = q.area_id and s.run_id = q.run_id and s.agent = q.agent`)
const isOfKind = (tx: AreaTx, { kind, tool }: OfKind): SqlFragment => {
  const part = partOf(tx)
  if (kind === undefined) return part`true`
  return isPieceKind(kind) ? part`q.kind = ${kind} and (${tool ?? null}::text is null or q.tool = ${tool ?? null})` : part`${kindOfJudged(tx)} = ${kind}`
}

/** What each judge has said of an agent in these days, all together. One that never gave a result stands here too: others may have given one, so the day itself does not tell it. */
export async function listJudgesOfDays(tx: AreaTx, of: AgentOfPackage, { from, to, ...only }: OfDays & OfKind): Promise<QualityJudgeDays[]> {
  const part = partOf(tx)
  const { kind, tool } = only
  const days = kind === undefined ? part`quality_day_scores where true` : part`quality_kind_day_scores where kind = ${kind} and (${tool ?? null}::text is null or tool = ${tool ?? null})`
  return all(
    await sqlOf(tx)<QualityJudgeDays>`
      with said as (
        select judge, (array_agg(title order by day desc))[1] as title, sum(judged)::int as judged, sum(low)::int as low, sum(critical)::int as critical, sum(score_sum)::float8 as sum
        from ${days} and area_id = ${tx.area} and package = ${of.package} and agent = ${of.agent} and day between ${from}::text::date and ${to}::text::date group by judge
      ), silent as (
        select s.judge, (array_agg(s.title order by q.day desc, s.at desc))[1] as title, count(*)::int as no_result, (array_agg(s.problem order by q.day desc, s.at desc))[1] as problem
        from ${judgedWith(tx, only)}
        where q.area_id = ${tx.area} and q.package = ${of.package} and q.agent = ${of.agent} and q.why = 'sample' and q.state in ('judged', 'none') and q.day between ${from}::text::date and ${to}::text::date and s.result is null and ${isOfKind(tx, only)}
        group by s.judge
      )
      select coalesce(said.judge, silent.judge) as judge, coalesce(said.title, silent.title) as title, coalesce(said.judged, 0) as judged, coalesce(said.low, 0) as low, coalesce(said.critical, 0) as critical, coalesce(said.sum, 0) as sum,
        coalesce(silent.no_result, 0) as "noResult", silent.problem
      from said full join silent on silent.judge = said.judge order by 1`,
  )
}

/** What each judge has said of the calls of each tool in these days. */
export async function listJudgesOfTools(tx: AreaTx, of: AgentOfPackage, { from, to }: OfDays): Promise<Array<Omit<QualityJudgeDays, 'noResult' | 'problem'> & { tool: string }>> {
  return all(
    await sqlOf(tx)<Omit<QualityJudgeDays, 'noResult' | 'problem'> & { tool: string }>`
      select tool, judge, (array_agg(title order by day desc))[1] as title, sum(judged)::int as judged, sum(low)::int as low, sum(critical)::int as critical, sum(score_sum)::float8 as sum
      from quality_kind_day_scores where area_id = ${tx.area} and package = ${of.package} and agent = ${of.agent} and kind = 'call' and day between ${from}::text::date and ${to}::text::date group by tool, judge order by tool, judge`,
  )
}

/** So often a judge gave the same bad result in these days, with the scale on which it counts. No word of a case is in it. */
export interface ReasonGroup extends Pick<QualityJudgeDays, 'judge' | 'title'> {
  /** Null: the judge counts in percent, and these are all of its results that are not good. */
  result: number | null
  least: number
  most: number
  goodFrom: number
  severity: Severity | null
  times: number
}
/** A scale with more steps than this is one of percent: each of its results says nearly the same as the next. */
const MOST_STEPS = 10
/** Why what was judged is not good, in groups: the most first. Only of what is still here. */
export async function listReasons(tx: AreaTx, of: AgentOfPackage, { from, to, ...only }: OfDays & OfKind, limit = 20): Promise<ReasonGroup[]> {
  const result = partOf(tx)`case when s.most - s.least > ${MOST_STEPS} then null else s.result end`
  return all(
    await sqlOf(tx)<ReasonGroup>`
      select s.judge, (array_agg(s.title order by s.at desc))[1] as title, (${result})::float8 as result, s.least, s.most, s.good_from as "goodFrom", s.severity, count(*)::int as times
      from ${judgedWith(tx, only)}
      where q.area_id = ${tx.area} and q.package = ${of.package} and q.agent = ${of.agent} and q.state = 'judged' and q.day between ${from}::text::date and ${to}::text::date and s.result < s.good_from and ${isOfKind(tx, only)}
      group by s.judge, 3, s.least, s.most, s.good_from, s.severity order by count(*) desc, min(${RANK_OF_SCORE(tx)}), s.judge, 3 limit ${pageSize(limit)}`,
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
export async function listVersionsOfDays(tx: AreaTx, of: AgentOfPackage, { from, to, kind, tool = null }: OfDays & { kind?: WorkKind | undefined; tool?: string | null | undefined }): Promise<QualityVersion[]> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const [days, there, scores] = kind === undefined
    ? [part`quality_days d where true`, part`d.runs`, part`quality_day_scores s where true`]
    : [part`quality_kind_days d where d.kind = ${kind} and (${tool}::text is null or d.tool = ${tool})`, part`d.there`, part`quality_kind_day_scores s where s.kind = ${kind} and (${tool}::text is null or s.tool = ${tool})`]
  const rows = all(
    await sql<Omit<QualityVersion, 'judges'> & { judges: string }>`
      select d.version, sum(${there})::int as runs, sum(d.judged)::int as judged, sum(d.critical)::int as critical, sum(d.score_sum)::float8 as sum,
        (select l.installed_at from releases l where l.area_id = ${tx.area} and l.package = ${of.package} and l.version = d.version) as "installedAt",
        (select coalesce(jsonb_agg(jsonb_build_object('judge', j.judge, 'title', j.title, 'critical', j.critical) order by j.critical desc, j.judge), '[]')::text from (
          select s.judge, (array_agg(s.title order by s.day desc))[1] as title, sum(s.critical)::int as critical from ${scores}
          and s.area_id = ${tx.area} and s.package = ${of.package} and s.agent = ${of.agent} and s.version = d.version and s.judged > 0 and s.day between ${from}::text::date and ${to}::text::date group by s.judge
        ) j) as judges
      from ${days} and d.area_id = ${tx.area} and d.package = ${of.package} and d.agent = ${of.agent} and d.day between ${from}::text::date and ${to}::text::date
      group by d.version order by "installedAt" desc nulls last, max(d.day) desc, d.version desc`,
  )
  return rows.map(({ judges, ...row }) => ({ ...row, judges: JSON.parse(judges) as QualityVersion['judges'] }))
}

/**
 * Notes after which day somebody was warned. Nobody is warned twice of the same day. With a kind, it is of this kind alone, and of calls of one tool. Without one, it is of runs and answers together, and
 * then the day of each of the two has the mark as well.
 */
export async function noteWarned(tx: AreaTx, { day, package: name, agent, version, kind, tool = '' }: AgentOfPackage & OfKind & { day: string; version: string }, warned: 'under' | 'fell'): Promise<boolean> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const its = part`area_id = ${tx.area} and day = ${day}::text::date and package = ${name} and agent = ${agent} and version = ${version} and warned is null`
  if (kind !== undefined) return (await sql`update quality_kind_days set warned = ${warned} where ${its} and kind = ${kind} and tool = ${tool} returning 1`).length > 0
  const isNoted = (await sql`update quality_days set warned = ${warned} where ${its} returning 1`).length > 0
  if (isNoted) await sql`update quality_kind_days set warned = ${warned} where ${its} and kind in ('run', 'answer')`
  return isNoted
}

/** What the judging of an agent has cost on this day of the calendar. */
export async function listJudgingCosts(tx: AreaTx, { from, to }: { from: string; to: string }): Promise<Array<AgentOfPackage & { day: string; usd: Decimal }>> {
  return all(await sqlOf(tx)<AgentOfPackage & { day: string; usd: Decimal }>`
    select package, agent, day::text as day, trim_scale(usd)::text as usd from quality_costs where area_id = ${tx.area} and day between ${from}::text::date and ${to}::text::date and usd > 0 order by day, package, agent`)
}

/** The same for each kind of work. */
export async function listJudgingCostsOfKinds(tx: AreaTx, { from, to }: OfDays): Promise<Array<AgentOfPackage & { day: string; kind: WorkKind; usd: Decimal }>> {
  return all(await sqlOf(tx)<AgentOfPackage & { day: string; kind: WorkKind; usd: Decimal }>`
    select package, agent, day::text as day, kind, trim_scale(usd)::text as usd from quality_kind_costs where area_id = ${tx.area} and day between ${from}::text::date and ${to}::text::date and usd > 0 order by day, package, agent, kind`)
}

/** Which releases of a package became the active one between these days, the first one first. One that came back stands here twice. */
export async function listActivations(tx: AreaTx, name: string, { from, to }: { from: string; to: string }): Promise<Array<{ version: string; at: Date }>> {
  return all(await sqlOf(tx)<{ version: string; at: Date }>`
    select details ->> 'version' as version, at from area_events
    where area_id = ${tx.area} and type = 'release.activated' and details ->> 'package' = ${name} and at >= ${startOf(tx, from)} and at < ${endOf(tx, to)} order by number`)
}

export interface WorkOfAgents extends AgentOfPackage {
  /** Answers are runs too, and in this number. */
  runs: number
  answers: number
  /** In which it answered. */
  talks: number
  /** Of all tools in these runs: of a run with several agents nobody has counted whose they are. */
  calls: number
}
/** How much work ended well with each agent since `from`: about what a sample would be taken of. */
export async function countRunsOfAgents(tx: AreaTx, from: string): Promise<WorkOfAgents[]> {
  return all(await sqlOf(tx)<WorkOfAgents>`
    select f.package, substring(u from 7) as agent, count(*)::int as runs, (count(*) filter (where f.workflow = 'chat:' || substring(u from 7)))::int as answers, count(distinct t.conversation_id)::int as talks, coalesce(sum(f.tool_calls), 0)::int as calls
    from run_facts f cross join unnest(f.uses) u left join conversation_turns t on t.area_id = f.area_id and t.run_id = f.run_id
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
  /** `answer`: in a conversation. */
  kind: 'run' | 'answer'
  /** Of an answer: where it stands. */
  conversationId: string | null
  turn: number | null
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
const SCORES = (tx: AreaTx) => partOf(tx)`coalesce(jsonb_agg(jsonb_build_object('judge', s.judge, 'title', s.title, 'result', s.result, 'least', s.least, 'most', s.most, 'goodFrom', s.good_from, 'severity', s.severity, 'problem', s.problem, 'model', s.model,
  'reason', encode(s.reason, 'base64'), 'pointsAt', s.points_at, 'at', s.at) order by s.judge), '[]')::text`
const scoresFrom = (text: string): ScoreRow[] =>
  (JSON.parse(text) as Array<Omit<ScoreRow, 'reason' | 'at'> & { reason: string | null; at: string }>).map(({ reason, at, ...one }) => ({ ...one, reason: reason === null ? null : new Uint8Array(Buffer.from(reason, 'base64')), at: new Date(at) }))
const saidThis = (tx: AreaTx, result: number | undefined) => (result === undefined ? partOf(tx)`s.result < s.good_from` : partOf(tx)`s.result = ${result}`)

export interface ListedRuns {
  of?: AgentOfPackage
  /** Left out: runs and answers. */
  kind?: 'run' | 'answer' | undefined
  /** Only those of which this judge has said this, or that it is not good. */
  judge?: string | undefined
  result?: number | undefined
  runId?: string
  /** The answers in this conversation. */
  conversationId?: string
  low?: boolean
  worstFirst?: boolean
  /** The last one of the page before. `severity` counts where the worst stand first. */
  before?: { day: string; runId: string; agent?: string | undefined; severity?: Severity | null } | undefined
  limit?: number
  forPerson?: string
}
/** `forPerson`: only those in the name of this person. `runId`: what is known of one run. The newest day first, or with `worstFirst` those with the worst finding, and of the same kind the newest day. A run in which two agents were judged stands there twice, and a page may end between them. */
export async function listJudgedRuns(tx: AreaTx, { of, kind, judge, result, runId, conversationId, low, worstFirst = false, before, limit, forPerson }: ListedRuns): Promise<JudgedRunRow[]> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const isRanked = worstFirst && before !== undefined
  const rows = all(
    await sql<Omit<JudgedRunRow, 'scores'> & { scores: string }>`
      select q.run_id as "runId", r.case_id as "caseId", q.agent, q.package, ${kindOfJudged(tx)} as kind, t.conversation_id as "conversationId", t.number as turn, q.day::text as day, q.version, q.why, q.state, q.problem, q.score::float8 as score, q.is_low as "isLow", q.severity,
        (select ${SCORES(tx)} from quality_scores s where s.area_id = q.area_id and s.run_id = q.run_id and s.agent = q.agent) as scores
      from quality_runs q join runs r on r.area_id = q.area_id and r.id = q.run_id left join conversation_turns t on t.area_id = q.area_id and t.run_id = q.run_id
      where q.area_id = ${tx.area} and (${runId ?? null}::text is null or q.run_id = ${runId ?? null}) ${conversationId === undefined ? part`` : part`and t.conversation_id = ${conversationId}`} and (not ${low ?? false}::boolean or q.is_low)
        and (${of?.package ?? null}::text is null or (q.package = ${of?.package ?? null} and q.agent = ${of?.agent ?? null}))
        ${kind === undefined ? part`` : part`and ${kindOfJudged(tx)} = ${kind}`}
        ${judge === undefined ? part`` : part`and exists (select 1 from quality_scores s where s.area_id = q.area_id and s.run_id = q.run_id and s.agent = q.agent and s.judge = ${judge} and ${saidThis(tx, result)})`}
        ${isRanked ? part`and ${RANK(tx)} >= ${rankOf(before?.severity)}` : part``}
        and (${before?.day ?? null}::text is null ${isRanked ? part`or ${RANK(tx)} > ${rankOf(before?.severity)}` : part``} or ((q.day, q.run_id) <= (${before?.day ?? null}::text::date, ${before?.runId ?? null})
          and ((q.day, q.run_id) <> (${before?.day ?? null}::text::date, ${before?.runId ?? null}) or q.agent > ${before?.agent ?? null}::text)))
        and (${forPerson ?? null}::text is null or exists (select 1 from starts s where s.area_id = r.area_id and s.run_id = r.id and s.for_person = ${forPerson ?? null}))
      order by ${worstFirst ? part`${RANK(tx)},` : part``} q.day desc, q.run_id desc, q.agent limit ${pageSize(limit)}`,
  )
  return rows.map(({ scores, ...row }) => ({ ...row, scores: scoresFrom(scores) }))
}

// --- Conversations and calls that were judged ----------------------------------------------------------------------------------------------------

export interface JudgedPieceRow extends AgentOfPackage {
  id: string
  kind: 'talk' | 'call'
  /** Of a conversation, the run that answered last. */
  runId: string
  caseId: string
  conversationId: string | null
  /** So many messages of the person were judged, and so many are there now. Of a call, `turns` is the message whose answer has made it. Null: it was made in a workflow. */
  turns: number | null
  turnsNow: number | null
  /** The line in the record of the run at which the call was asked for. */
  event: number | null
  /** `read:get-invoice`. Empty: it is no call. */
  tool: string
  /** What became of the call. Null: it is none. */
  came: 'done' | 'failed' | 'refused' | null
  day: string
  version: string
  why: JudgedBecause
  state: 'waits' | 'judged' | 'none' | 'left'
  problem: string | null
  score: number | null
  isLow: boolean
  severity: Severity | null
  scores: ScoreRow[]
}
export interface ListedPieces extends OfKind {
  of?: AgentOfPackage
  /** Only calls that change something, or that failed. */
  only?: 'changes' | 'failed' | undefined
  low?: boolean
  judge?: string | undefined
  result?: number | undefined
  worstFirst?: boolean
  before?: { day: string; id: string; severity?: Severity | null } | undefined
  /** Those of one conversation, or of one run. */
  conversationId?: string
  runId?: string
  limit?: number
  forPerson?: string
}
/** The newest day first, or with `worstFirst` those with the worst finding. `forPerson`: only those in the name of this person. */
export async function listJudgedPieces(tx: AreaTx, { of, kind, tool, only, judge, result, low = false, worstFirst = false, before, conversationId, runId, limit, forPerson }: ListedPieces): Promise<JudgedPieceRow[]> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const isRanked = worstFirst && before !== undefined
  const after = part`(q.day, q.id) < (${before?.day ?? null}::text::date, ${before?.id ?? null}::text)`
  const rows = all(
    await sql<Omit<JudgedPieceRow, 'scores'> & { scores: string }>`
      select q.id, q.kind, q.run_id as "runId", r.case_id as "caseId", q.conversation_id as "conversationId", coalesce(q.turns, (select t.number from conversation_turns t where t.area_id = q.area_id and t.run_id = q.run_id)) as turns, k.turns as "turnsNow", q.event, coalesce(q.tool, '') as tool, q.came, q.agent, q.package, q.day::text as day, q.version, q.why, q.state, q.problem,
        q.score::float8 as score, q.is_low as "isLow", q.severity, (select ${SCORES(tx)} from quality_piece_scores s where s.area_id = q.area_id and s.piece_id = q.id) as scores
      from quality_pieces q join runs r on r.area_id = q.area_id and r.id = q.run_id left join conversations k on k.area_id = q.area_id and k.id = q.conversation_id
      where q.area_id = ${tx.area} and (${kind ?? null}::text is null or q.kind = ${kind ?? null}) and (${tool ?? null}::text is null or q.tool = ${tool ?? null}) and (not ${low}::boolean or q.is_low)
        and (${of?.package ?? null}::text is null or (q.package = ${of?.package ?? null} and q.agent = ${of?.agent ?? null}))
        and (${only ?? null}::text is null or (${only ?? null} = 'changes' and starts_with(q.tool, 'action:')) or (${only ?? null} = 'failed' and q.came = 'failed'))
        and (${conversationId ?? null}::text is null or q.conversation_id = ${conversationId ?? null}) and (${runId ?? null}::text is null or q.run_id = ${runId ?? null})
        ${judge === undefined ? part`` : part`and exists (select 1 from quality_piece_scores s where s.area_id = q.area_id and s.piece_id = q.id and s.judge = ${judge} and ${saidThis(tx, result)})`}
        ${before === undefined ? part`` : isRanked ? part`and (${RANK(tx)} > ${rankOf(before.severity)} or (${RANK(tx)} = ${rankOf(before.severity)} and ${after}))` : part`and ${after}`}
        and (${forPerson ?? null}::text is null or k.person_id = ${forPerson ?? null} or exists (select 1 from starts s where s.area_id = r.area_id and s.run_id = r.id and s.for_person = ${forPerson ?? null}))
      order by ${worstFirst ? part`${RANK(tx)},` : part``} q.day desc, q.id desc limit ${pageSize(limit)}`,
  )
  return rows.map(({ scores, ...row }) => ({ ...row, scores: scoresFrom(scores) }))
}

/** What a judge said beside the scores of a run: about one call in it, about the conversation that it answered last (`piece`), or in a round that somebody asked for (`round`). */
export interface SaidBesideRow {
  piece: string | null
  about: 'talk' | 'call' | null
  round: string | null
  agent: string
  judge: string
  title: string
  /** Null: there was no result, and so no reason. */
  result: number | null
  most: number
  goodFrom: number
  reason: Uint8Array | null
  at: Date
}
export async function listSaidBeside(tx: AreaTx, runId: string): Promise<SaidBesideRow[]> {
  return all(await sqlOf(tx)<SaidBesideRow>`
    select q.id as piece, q.kind as about, null as round, q.agent, s.judge, s.title, s.result, s.most, s.good_from as "goodFrom", s.reason, s.at from quality_pieces q join quality_piece_scores s on s.area_id = q.area_id and s.piece_id = q.id where q.area_id = ${tx.area} and q.run_id = ${runId}
    union all select null, null, s.round_id::text, s.agent, s.judge, s.title, s.result, s.most, s.good_from, s.reason, s.at from quality_round_scores s where s.area_id = ${tx.area} and s.run_id = ${runId}
    order by at, piece, round, agent, judge`)
}

/** Which judges of this package look at the work of which of its agents: those of the daily sample since this day, and those of the rounds with this run. */
export async function listJudgedAgents(tx: AreaTx, { package: name, runId, since }: { package: string; runId: string; since: Date }): Promise<Array<{ judge: string; agent: string }>> {
  return all(await sqlOf(tx)<{ judge: string; agent: string }>`
    select substr(judge, 7) as judge, agent from quality_day_scores where area_id = ${tx.area} and package = ${name} and day >= ${since.toISOString().slice(0, 10)}::text::date and judge ^@ 'judge:' and judged > 0
    union select substr(judge, length(${name}::text) + 8), agent from quality_round_scores where area_id = ${tx.area} and run_id = ${runId} and judge ^@ ('judge:' || ${name}::text || '/') and result is not null
    order by judge, agent`)
}

/** The runs of whole conversations up to the message to which each was judged: whoever may read what was said of one may read all of them. */
export async function listRunsOfTalks(tx: AreaTx, talks: ReadonlyArray<{ id: string; turns: number }>): Promise<Map<string, string[]>> {
  if (talks.length === 0) return new Map()
  const rows = await sqlOf(tx)<{ id: string; runs: string }>`
    select x.id, jsonb_agg(distinct t.run_id)::text as runs from jsonb_to_recordset(${JSON.stringify(talks)}::text::jsonb) as x (id text, turns int)
    join conversation_turns t on t.area_id = ${tx.area} and t.conversation_id = x.id and t.number <= x.turns group by x.id`
  return new Map(rows.map(({ id, runs }) => [id, JSON.parse(runs) as string[]]))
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
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  // whoever holds the run counts alone
  const run = one(await sql<{ day: string; package: string; version: string; agents: string }>`
    select (r.ended_at at time zone a.time_zone)::date::text as day, r.package, l.version, coalesce((select jsonb_agg(jsonb_build_object('agent', substring(u from 7), 'kind', ${kindOfRun(tx, part`substring(u from 7)`)})) from run_facts f cross join unnest(f.uses) u where f.area_id = r.area_id and f.run_id = r.id and starts_with(u, 'agent:')), '[]')::text as agents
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
      select ${tx.area}, ${run.day}::text::date, ${run.package}, x.agent, ${run.version}, greatest(0, ${good}::int), greatest(0, ${bad}::int) from jsonb_to_recordset(${run.agents}::text::jsonb) as x (agent text) order by x.agent
      on conflict (area_id, day, package, agent, version) do update set marks_good = greatest(0, d.marks_good + ${good}::int), marks_bad = greatest(0, d.marks_bad + ${bad}::int)`
    await sql`
      insert into quality_kind_days as d (area_id, day, package, agent, version, kind, marks_good, marks_bad)
      select ${tx.area}, ${run.day}::text::date, ${run.package}, x.agent, ${run.version}, x.kind, greatest(0, ${good}::int), greatest(0, ${bad}::int) from jsonb_to_recordset(${run.agents}::text::jsonb) as x (agent text, kind text) order by x.agent
      on conflict (area_id, day, package, agent, version, kind, tool) do update set marks_good = greatest(0, d.marks_good + ${good}::int), marks_bad = greatest(0, d.marks_bad + ${bad}::int)`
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
export async function compareMarks(tx: AreaTx, of: AgentOfPackage, { from, to, kind }: OfDays & { kind?: 'run' | 'answer' | undefined }): Promise<{ both: number; same: number }> {
  const [row] = await sqlOf(tx)<{ both: number; same: number }>`
    select count(*)::int as both, (count(*) filter (where m.good <> q.is_low))::int as same
    from quality_runs q cross join lateral (select count(*) filter (where is_good) > count(*) filter (where not is_good) as good, count(*) filter (where is_good) = count(*) filter (where not is_good) as even from run_marks where area_id = q.area_id and run_id = q.run_id) m
    where q.area_id = ${tx.area} and q.package = ${of.package} and q.agent = ${of.agent} and q.state = 'judged' and q.day between ${from}::text::date and ${to}::text::date and not m.even and ${isOfKind(tx, { kind })}`
  return row!
}

/**
 * What a judge or a person has said of these runs goes with their record, or with the personal data of their case. The numbers of the days stay. A judgement about a whole conversation goes when one
 * of its messages does: its words can speak of every one of them.
 */
export async function forgetScores(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const those = part`(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`
  await sql`
    delete from quality_pieces where area_id = ${tx.area} and (run_id in ${those}
      or conversation_id in (select k.id from conversations k join runs r on r.area_id = k.area_id and r.case_id = k.case_id where k.area_id = ${tx.area} and r.id in ${those}))`
  await sql`delete from quality_runs where area_id = ${tx.area} and run_id in ${those}`
  await sql`delete from run_marks where area_id = ${tx.area} and run_id in ${those}`
  await forgetRoundWorks(tx, runIds)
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
/** What judges found between two moments, for each agent, judge and severity: the worst first, and of the same kind the most. No word of a case is in it. `kind`: only about this kind of work. */
export async function listFoundByJudges(tx: AreaTx, { from, to, package: name, agent, kind }: { from: Date; to: Date; package?: string | undefined; agent?: string | undefined; kind?: WorkKind | undefined }): Promise<FoundByJudge[]> {
  const part = partOf(tx)
  const found = (its: SqlFragment) => part`where s.area_id = ${tx.area} and s.severity is not null and s.at > ${from} and s.at <= ${to} and (${name ?? null}::text is null or q.package = ${name ?? null}) and (${agent ?? null}::text is null or q.agent = ${agent ?? null}) and ${its}`
  return all(
    await sqlOf(tx)<FoundByJudge>`
      select s.package, s.agent, s.judge, (array_agg(s.title order by s.at desc))[1] as title, s.severity, count(*)::int as findings, min(s.at) as first, max(s.at) as last
      from (
        select q.package, q.agent, s.judge, s.title, s.severity, s.at from quality_scores s join quality_runs q on q.area_id = s.area_id and q.run_id = s.run_id and q.agent = s.agent ${found(isPieceKind(kind) ? part`false` : isOfKind(tx, { kind }))}
        union all
        select q.package, q.agent, s.judge, s.title, s.severity, s.at from quality_piece_scores s join quality_pieces q on q.area_id = s.area_id and q.id = s.piece_id ${found(part`(${kind ?? null}::text is null or q.kind = ${kind ?? null})`)}
      ) s
      group by s.package, s.agent, s.judge, s.severity order by min(${RANK_OF_SCORE(tx)}), count(*) desc, s.package, s.agent, s.judge`,
  )
}
const RANK_OF_SCORE = (tx: AreaTx) => partOf(tx)`(case s.severity when 'critical' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end)`
