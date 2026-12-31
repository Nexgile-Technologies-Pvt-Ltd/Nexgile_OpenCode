/**
 * The six numbers of Results (SHL-5), counted in the database over one or many projects at once. docs/specs/measurements.md ("Results")
 * says to people what is written here for developers.
 *
 * Each number has its rows (`…Rows`), which the list behind it reads too, and one query that puts them into the periods: the thirteen or so periods that
 * a page needs (the period, the one before it, and those of the small line) for all projects together, and the period itself for each project.
 *
 * - **agreed**: a spec, on the first day that its requirements (or its bug report) were agreed; the days since that document was made.
 * - **finished** items are the base of `merged` and `cost`: an item that became done in a period and was still done at its end. An item that
 *   was finished three times in a period is finished once.
 * - **merged**: from the last time the requirements of the item's spec were agreed before the merge, to the merge of its last pull
 *   request. An item without the one or the other is `leftOut`: it was finished before the project worked with phases, or without a spec.
 * - **sentBack**: of the items that came to review or were finished in a period, or left one of the two again, those that went back: from
 *   review to an earlier step, or from done to any step but canceled. However often, an item is one.
 * - **tested**: the criteria of the last release that was frozen in a period (release-criteria.ts).
 * - **differences** by the day they were found. One was found too late when a release was frozen after its two sides began to differ and
 *   before it was found. That they differ is known from the merge of its pull request, else from the younger one of its texts; when nothing says it, it was
 *   there before. "Not a difference", a second record of the same one, and one whose pull request was never merged are left out.
 * - **cost**: what agents did in the projects by the day it ended, whatever it was for, over the finished items; only the reading of the past
 *   is left out, as its items are.
 *
 * A move between two statuses of one group is no move. What belongs to a deleted spec is left out, as the lists leave it out.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { RESULT_LIMITS, RESULT_NUMBERS, type ResultCell, type ResultNumber, type ResultNumberName, type ResultState } from '@nexgile/platform-client'
import type { ResultPeriod } from '@nexgile/shared/specs/project-results'
import { notTheReading, ofToday } from '../past-work/today.ts'
import { uuidArray } from '../work-items/rules.ts'

const DAY_SECONDS = 86_400

/** The periods of one page, each once; `n` counts from 1. */
export interface Periods {
  now: ResultPeriod
  before: ResultPeriod
  /** The points of the small line, the last is `now`. */
  points: readonly ResultPeriod[]
}

// ── the rows ────────────────────────────────────────────────────────────────

/** When the requirements of a spec were agreed, once for each time. */
const agreements = (tx: OrgTx, ids: string): SqlFragment => tx.fragment`
  select a.project_id, a.spec_id, a.at from spec_activity a
  where a.org_id = ${tx.orgId} and a.project_id = any(${ids}::uuid[]) and a.verb = 'specs.phase.approved' and a.data ->> 'phase' in ('requirements', 'bugfix') and a.spec_id is not null`

/** project_id, id (the spec), slug, title, at, days. */
export const agreedRows = (tx: OrgTx, ids: string): SqlFragment => tx.fragment`
  select s.project_id, s.id, s.slug, s.title, g.at, greatest(extract(epoch from g.at - d.created_at), 0)::float8 / ${DAY_SECONDS}::float8 as days
  from (select a.spec_id, min(a.at) as at from (${agreements(tx, ids)}) a group by a.spec_id) g
  join specs s on s.org_id = ${tx.orgId} and s.id = g.spec_id and s.deleted_at is null
  join spec_documents d on d.org_id = ${tx.orgId} and d.spec_id = s.id and d.kind = case s.type when 'bugfix' then 'bugfix' else 'requirements' end and d.deleted_at is null`

/** Every move of an item from one group of statuses to another: project_id, item_id, at, "from", "to", and when it moved on (`next_at`). */
const moves = (tx: OrgTx, ids: string): SqlFragment => tx.fragment`
  select e.project_id, e.item_id, e.at, e.old #>> '{}' as "from", e.new #>> '{}' as "to", lead(e.at) over (partition by e.item_id order by e.at, e.id) as next_at,
    row_number() over (partition by e.item_id order by e.at, e.id) = 1 as is_first
  from work_item_events e
  where e.org_id = ${tx.orgId} and e.project_id = any(${ids}::uuid[]) and e.field = 'status' and e.old is distinct from e.new`

/** An item that is on the lists: its spec is not deleted, and it is work of today (one from the past can be canceled and set to done again). */
const listed = (tx: OrgTx): SqlFragment => tx.fragment`${ofToday(tx)} and (w.spec_id is null or not exists (select 1 from specs s where s.org_id = w.org_id and s.id = w.spec_id and s.deleted_at is not null))`

/**
 * project_id, id (the item), number, title, at (done), until (it was opened again), merged_at, days (null: not in `merged`).
 * The last agreement before a merge comes from one walk through both in the order of their time: a join that looks for it goes wrong
 * by a factor of a thousand once the planner takes the finished items for few.
 */
export const finishedRows = (tx: OrgTx, ids: string): SqlFragment => tx.fragment`
  select x.project_id, x.id, x.number, x.title, x.at, x.until, x.merged_at, extract(epoch from x.merged_at - x.agreed_at)::float8 / ${DAY_SECONDS}::float8 as days
  from (
    select t.*, max(t.agreement) over (partition by t.spec_id order by t.merged_at, t.is_item) as agreed_at
    from (
      select a.spec_id, a.at as merged_at, a.at as agreement, false as is_item, null::uuid as project_id, null::uuid as id, null::int as number, null::text as title, null::timestamptz as at, null::timestamptz as until
      from (${agreements(tx, ids)}) a
      union all
      select w.spec_id, p.at, null, true, w.project_id, w.id, w.number, w.title, m.at, m.next_at
      from (${moves(tx, ids)}) m
      join work_items w on w.org_id = ${tx.orgId} and w.id = m.item_id and ${listed(tx)}
      left join (
        select l.item_id, max((l.ref ->> 'mergedAt')::timestamptz) as at from work_item_links l
        where l.org_id = ${tx.orgId} and l.project_id = any(${ids}::uuid[]) and l.kind = 'pull_request' and l.unlinked_at is null and l.ref ->> 'state' = 'merged' and l.ref ->> 'mergedAt' is not null and l.ref ->> 'takesBack' is null
        group by l.item_id
      ) p on p.item_id = w.id
      where m."to" = 'done'
    ) t
  ) x where x.is_item`

/**
 * project_id, id (the item), number, title, at, back: a move to review or to done, or one back from there. The first move of an item that was done
 * before the project was planned here (PAS-3) is where its work of today begins: it came back from nothing.
 */
export const reviewedRows = (tx: OrgTx, ids: string): SqlFragment => tx.fragment`
  select w.project_id, w.id, w.number, w.title, m.at, m.back
  from (
    select m.project_id, m.item_id, m.at, m.is_first,
      (m."from" = 'done' and m."to" not in ('done', 'canceled')) or (m."from" = 'in_review' and m."to" in ('in_progress', 'ready', 'backlog')) as back,
      m."to" in ('in_review', 'done') as came
    from (${moves(tx, ids)}) m
  ) m join work_items w on w.org_id = ${tx.orgId} and w.id = m.item_id and ${listed(tx)}
  where (m.back or m.came) and not (m.back and m.is_first and exists (select 1 from past_work_items p where p.org_id = ${tx.orgId} and p.work_item_id = w.id))`

/** project_id, id (the difference), number, question, at (found), early: found before a release had it. */
export const differenceRows = (tx: OrgTx, ids: string): SqlFragment => tx.fragment`
  select d.project_id, d.id, d.number, d.question, d.created_at as at,
    not exists (
      select 1 from spec_releases r where r.org_id = ${tx.orgId} and r.project_id = d.project_id and r.kind = 'release' and r.state = 'frozen' and r.deleted_at is null and r.frozen_at <= d.created_at
        and r.frozen_at >= coalesce(d.pr_merged_at, (select max(p.since) from drift_difference_places p where p.org_id = d.org_id and p.difference_id = d.id), '-infinity'::timestamptz)
    ) as early
  from drift_differences d
  where d.org_id = ${tx.orgId} and d.project_id = any(${ids}::uuid[]) and d.state <> 'not_a_difference' and d.ended_why is distinct from 'same' and d.ended_why is distinct from 'not_merged'`

/** What agents did between two moments: project_id, at, work, usd, unknown (it did its work and nobody knows what that cost). */
export const workRows = (tx: OrgTx, ids: string, from: Date, to: Date): SqlFragment => tx.fragment`
  select c.project_id, m.finished_at as at, 'chats' as work, coalesce(m.cost_usd, 0)::float8 as usd, m.status = 'done' and coalesce(m.cost_usd, 0) = 0 as unknown
  from spec_agent_chat_messages m join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id
  where m.org_id = ${tx.orgId} and c.project_id = any(${ids}::uuid[]) and m.role = 'agent' and m.finished_at >= ${from} and m.finished_at < ${to}
  union all
  select j.project_id, j.finished_at, 'documents', coalesce(j.cost_usd, 0)::float8, j.status = 'succeeded' and coalesce(j.cost_usd, 0) = 0
  from agent_jobs j where j.org_id = ${tx.orgId} and j.project_id = any(${ids}::uuid[]) and j.finished_at >= ${from} and j.finished_at < ${to} and j.started_at is not null and ${notTheReading(tx)}
  union all
  select l.project_id, l.finished_at, 'documents', coalesce(l.cost_usd, 0)::float8, l.status = 'done' and coalesce(l.cost_usd, 0) = 0
  from lost_program_sessions l where l.org_id = ${tx.orgId} and l.project_id = any(${ids}::uuid[]) and l.finished_at >= ${from} and l.finished_at < ${to}
  union all
  select r.project_id, r.finished_at, 'items', coalesce(r.spent_usd, 0)::float8, r.status = 'finished' and coalesce(r.spent_usd, 0) = 0
  from work_item_runs r where r.org_id = ${tx.orgId} and r.project_id = any(${ids}::uuid[]) and r.finished_at >= ${from} and r.finished_at < ${to} and r.started_at is not null
  union all
  select t.project_id, t.finished_at, 'tests', coalesce(t.cost_usd, 0)::float8, t.status = 'finished' and coalesce(t.cost_usd, 0) = 0
  from test_agent_runs t where t.org_id = ${tx.orgId} and t.project_id = any(${ids}::uuid[]) and t.finished_at >= ${from} and t.finished_at < ${to} and t.started_at is not null`

// ── the numbers ─────────────────────────────────────────────────────────────

/** What a query says of one period, of one project or of all together (`projectId` null). */
interface Counted {
  n: number
  projectId: string | null
  from: number
  part?: number
  value?: number | null
  leftOut?: number
  usd?: number
  times?: number
}
const NOTHING: Omit<Counted, 'n' | 'projectId'> = { from: 0 }
type Answers = readonly Counted[] | null

const timestamps = (dates: readonly Date[]) => `{${dates.map((d) => d.toISOString()).join(',')}}`

/** The periods that a query counts for, each once. `now` is the one that single projects are counted for, by its place from 1. */
function periodsOf({ now, before, points }: Periods) {
  const all = [...points, ...(points.some((p) => p.start.getTime() === before.start.getTime()) ? [] : [before])]
  const placeOf = (p: ResultPeriod) => all.findIndex((a) => a.start.getTime() === p.start.getTime()) + 1
  return {
    all,
    now: placeOf(now),
    before: placeOf(before),
    points: points.map(placeOf),
    from: new Date(Math.min(...all.map((p) => p.start.getTime()))),
    to: new Date(Math.max(...all.map((p) => p.end.getTime()))),
  }
}
type Places = ReturnType<typeof periodsOf>

/** For all projects together in each period, and for each project in the period of the page. `r` has the rows, with `at` and `project_id`. */
const grouped = (tx: OrgTx, places: Places, projectId: SqlFragment): SqlFragment => tx.fragment`
  group by grouping sets ((p.n), (p.n, ${projectId})) having grouping(${projectId}) = 1 or p.n = ${places.now}`
const periods = (tx: OrgTx, { all }: Places): SqlFragment => tx.fragment`
  periods as materialized (select u.n::int as n, u.s, u.e from unnest(${timestamps(all.map((p) => p.start))}::timestamptz[], ${timestamps(all.map((p) => p.end))}::timestamptz[]) with ordinality u(s, e, n))`

type Read = (tx: OrgTx, ids: string, places: Places) => Promise<Counted[]>

const readAgreed: Read = (tx, ids, places) => tx.named('specs.results.agreed')<Counted>`
  with ${periods(tx, places)}, r as materialized (${agreedRows(tx, ids)})
  select p.n, r.project_id as "projectId", count(*)::int as "from", (percentile_cont(0.5) within group (order by r.days))::float8 as value
  from periods p join r on r.at >= p.s and r.at < p.e ${grouped(tx, places, tx.fragment`r.project_id`)}`

/** `from`: those with an agreement and a merge; `times`: all finished items. */
const readFinished: Read = (tx, ids, places) => tx.named('specs.results.finished')<Counted>`
  with ${periods(tx, places)}, r as materialized (${finishedRows(tx, ids)})
  select p.n, r.project_id as "projectId", count(r.days)::int as "from", count(*)::int as times, (percentile_cont(0.5) within group (order by r.days))::float8 as value
  from periods p join r on r.at >= p.s and r.at < p.e and (r.until is null or r.until >= p.e) ${grouped(tx, places, tx.fragment`r.project_id`)}`

/** Each item once for each month first: a period is made of whole months, and that is far less to go through twelve times. */
const readSentBack: Read = (tx, ids, places) => tx.named('specs.results.sent_back')<Counted>`
  with ${periods(tx, places)}, r as materialized (
    select v.project_id, v.id, date_trunc('month', v.at, 'UTC') as at, bool_or(v.back) as back from (${reviewedRows(tx, ids)}) v group by 1, 2, 3)
  select p.n, r.project_id as "projectId", count(distinct r.id)::int as "from", (count(distinct r.id) filter (where r.back))::int as part
  from periods p join r on r.at >= p.s and r.at < p.e ${grouped(tx, places, tx.fragment`r.project_id`)}`

/** The last release of a project in a period; `leftOut`: releases whose criteria are not counted yet. */
const readTested: Read = (tx, ids, places) => tx.named('specs.results.tested')<Counted>`
  with ${periods(tx, places)}
  select p.n, r.project_id as "projectId", coalesce(sum(r.criteria_count), 0)::int as "from", coalesce(sum(r.criteria_passed), 0)::int as part, (count(*) filter (where r.criteria_count is null))::int as "leftOut", count(*)::int as times
  from periods p cross join lateral (
    select distinct on (x.project_id) x.project_id, x.criteria_count, x.criteria_passed from spec_releases x
    where x.org_id = ${tx.orgId} and x.project_id = any(${ids}::uuid[]) and x.kind = 'release' and x.state = 'frozen' and x.deleted_at is null and x.frozen_at >= p.s and x.frozen_at < p.e
    order by x.project_id, x.frozen_at desc, x.id desc
  ) r ${grouped(tx, places, tx.fragment`r.project_id`)}`

/** Only of projects that had a release by the end of the period: without one nothing can come through. `leftOut`: the differences of the others. */
const readDifferences: Read = (tx, ids, places) => tx.named('specs.results.differences')<Counted>`
  with ${periods(tx, places)}, r as materialized (${differenceRows(tx, ids)}),
    firsts as materialized (select x.project_id, min(x.frozen_at) as at from spec_releases x where x.org_id = ${tx.orgId} and x.project_id = any(${ids}::uuid[]) and x.kind = 'release' and x.state = 'frozen' and x.deleted_at is null group by x.project_id)
  select p.n, r.project_id as "projectId", (count(*) filter (where f.at < p.e))::int as "from", (count(*) filter (where f.at < p.e and r.early))::int as part, (count(*) filter (where f.at is null or f.at >= p.e))::int as "leftOut"
  from periods p join r on r.at >= p.s and r.at < p.e left join firsts f on f.project_id = r.project_id ${grouped(tx, places, tx.fragment`r.project_id`)}`

const readWork: Read = (tx, ids, places) => tx.named('specs.results.work')<Counted>`
  with ${periods(tx, places)}, r as materialized (${workRows(tx, ids, places.from, places.to)})
  select p.n, r.project_id as "projectId", 0 as "from", count(*)::int as times, sum(r.usd)::float8 as usd, (count(*) filter (where r.unknown))::int as "leftOut"
  from periods p join r on r.at >= p.s and r.at < p.e ${grouped(tx, places, tx.fragment`r.project_id`)}`

// ── what the answer says ────────────────────────────────────────────────────

const cell = (state: ResultState, of: Partial<ResultCell> = {}): ResultCell => ({ state, value: null, from: 0, part: null, leftOut: 0, totalUsd: null, ...of })
const enough = (n: number) => n >= RESULT_LIMITS.least
/** Money to a hundredth of a cent, days to a few seconds: what is beyond says nothing. */
const round = (value: number) => Math.round(value * 1e4) / 1e4

type Counts = Omit<Counted, 'n' | 'projectId'>
/** The state and value of a number from what was counted. `work` is for the cost only. Pure. */
export function cellOf(name: ResultNumberName, c: Counts, work: Counts | null = null): ResultCell {
  const { from, part = 0, value = null, leftOut = 0, times = 0 } = c
  switch (name) {
    case 'agreed':
      return enough(from) && value !== null ? cell('counted', { value: round(value), from }) : cell('few', { from })
    case 'merged':
      return enough(from) && value !== null ? cell('counted', { value: round(value), from, leftOut: times - from }) : cell('few', { from, leftOut: times - from })
    case 'sentBack':
      return enough(from) ? cell('counted', { value: round(part / from), from, part }) : cell('few', { from, part })
    case 'tested':
      if (times === 0) return cell('no_release')
      if (leftOut > 0) return cell('failed')
      return enough(from) ? cell('counted', { value: round(part / from), from, part }) : cell('few', { from, part })
    case 'differences':
      if (from > 0) return cell('counted', { value: round(part / from), from, part })
      return leftOut > 0 ? cell('no_release', { from: leftOut }) : cell('none_found')
    case 'cost': {
      if (!work) return cell('failed')
      const [totalUsd, unknown] = [round(work.usd ?? 0), work.leftOut ?? 0]
      const of = { from: times, leftOut: unknown, totalUsd }
      if (!enough(times)) return cell('few', of)
      if ((work.times ?? 0) === 0) return cell('no_agent', of)
      return totalUsd === 0 && unknown > 0 ? cell('cost_unknown', of) : cell('counted', { ...of, value: round(totalUsd / times) })
    }
  }
}

export interface CountedNumbers {
  /** Of all the projects together. */
  numbers: Record<ResultNumberName, ResultNumber>
  /** Of one of them, in the period itself. */
  of(projectId: string): Record<ResultNumberName, ResultCell>
}

export interface CountOptions {
  /** A number that takes longer than this is given up, and the page has the others. */
  numberMs: number
  /** After this time no further number is begun. */
  allMs: number
  onFailed(number: ResultNumberName, err: unknown): void
  /** Tests only: throws or waits for the number that should fail. */
  beforeNumber?(number: string, tx: OrgTx): Promise<void>
}

/** Counts the numbers of these projects one after the other in this transaction, each on its own: one that fails is `failed`, and the others are there. */
export async function countResults(tx: OrgTx, projectIds: readonly string[], of: Periods, options: CountOptions): Promise<CountedNumbers> {
  const places = periodsOf(of)
  const ids = uuidArray(projectIds)
  const started = performance.now()
  await tx.named('specs.results.time')`select set_config('statement_timeout', ${String(options.numberMs)}, true)`
  const one = async (name: ResultNumberName, step: string, read: Read): Promise<Answers> => {
    if (performance.now() - started > options.allMs) {
      options.onFailed(name, new Error('the numbers before it took too long'))
      return null
    }
    await tx.named('specs.results.begin')`savepoint result_number`
    try {
      await options.beforeNumber?.(step, tx)
      const rows = await read(tx, ids, places)
      await tx.named('specs.results.end')`release savepoint result_number`
      return rows
    } catch (err) {
      await tx.named('specs.results.undo')`rollback to savepoint result_number`
      options.onFailed(name, err)
      return null
    }
  }
  const finished = await one('merged', 'finished', readFinished)
  const answers: Record<ResultNumberName, Answers> = {
    agreed: await one('agreed', 'agreed', readAgreed),
    merged: finished,
    sentBack: await one('sentBack', 'sentBack', readSentBack),
    tested: await one('tested', 'tested', readTested),
    differences: await one('differences', 'differences', readDifferences),
    cost: finished,
  }
  const work = finished && (await one('cost', 'work', readWork))

  const lookUp = (rows: Answers) => new Map((rows ?? []).map((r) => [`${r.n} ${r.projectId ?? ''}`, r]))
  const found = Object.fromEntries(RESULT_NUMBERS.map((name) => [name, lookUp(answers[name])])) as Record<ResultNumberName, Map<string, Counted>>
  const workOf = lookUp(work)
  const at = (name: ResultNumberName, n: number, projectId = ''): ResultCell => {
    if (answers[name] === null || (name === 'cost' && work === null)) return cell('failed')
    const place = `${n} ${projectId}`
    return cellOf(name, found[name].get(place) ?? NOTHING, name === 'cost' ? (workOf.get(place) ?? NOTHING) : null)
  }
  const numberOf = (name: ResultNumberName): ResultNumber => {
    const before = at(name, places.before)
    return {
      ...at(name, places.now),
      before: before.value === null ? null : { value: before.value, from: before.from, part: before.part },
      trend: places.points.map((n) => at(name, n).value),
    }
  }
  const each = <T>(value: (name: ResultNumberName) => T) => Object.fromEntries(RESULT_NUMBERS.map((name) => [name, value(name)])) as Record<ResultNumberName, T>
  return { numbers: each(numberOf), of: (projectId) => each((name) => at(name, places.now, projectId)) }
}
