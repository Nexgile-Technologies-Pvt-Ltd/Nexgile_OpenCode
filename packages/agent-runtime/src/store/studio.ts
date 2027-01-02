/** What an area counts for Studio and tells of itself (STU-12). What is of the whole Runtime, such as its key, is in `admin.ts`. */
import { SIGN_IN } from '@nexgile/agent-spec/content-rules'
import { partOf, sqlOf, type AreaTx } from './internal.ts'

/** What one event adds to the numbers of its day. */
export interface StudioCount {
  at: Date
  package: string
  started: 0 | 1
  /** How the run ended, when the event is its end. */
  ended: 'done' | 'failed' | 'canceled' | 'overdue' | null
  costUsd: string
}

export interface StudioDay {
  area: string
  /** `2027-01-31` in the time zone of the area. */
  day: string
  package: string
  started: number
  done: number
  failed: number
  canceled: number
  overdue: number
  /** With at most six digits after the point. */
  costUsd: string
  /** Runs of the sample of this day that judges have scored, and the sum of their scores from 1 to 5. */
  judged: number
  scoreSum: string
  /** Of this row: which one was told. */
  version: number
}

/** Adds events to the numbers of their days. Call it in the transaction that deletes their notes, so each counts once. */
export async function addStudioCounts(tx: AreaTx, counts: readonly StudioCount[]): Promise<void> {
  if (counts.length === 0) return
  await sqlOf(tx)`
    insert into studio_days (area_id, day, package, started, done, failed, canceled, overdue, cost_usd)
    select a.id, (x.at at time zone a.time_zone)::date, x.package, sum(x.started), count(*) filter (where x.ended = 'done'), count(*) filter (where x.ended = 'failed'),
      count(*) filter (where x.ended = 'canceled'), count(*) filter (where x.ended = 'overdue'), sum(x."costUsd")
    from jsonb_to_recordset(${JSON.stringify(counts)}::text::jsonb) as x (at timestamptz, package text, started int, ended text, "costUsd" numeric) join areas a on a.id = ${tx.area}
    group by 1, 2, 3 order by 2, 3
    on conflict (area_id, day, package) do update set started = studio_days.started + excluded.started, done = studio_days.done + excluded.done, failed = studio_days.failed + excluded.failed,
      canceled = studio_days.canceled + excluded.canceled, overdue = studio_days.overdue + excluded.overdue, cost_usd = studio_days.cost_usd + excluded.cost_usd, version = studio_days.version + 1`
}

/** Adds what the judges say of one run to its day and to the day of its agent, in the transaction that counts it for the area. An area that tells Studio nothing has no such days. */
export async function addStudioScore(tx: AreaTx, of: { day: string; package: string; agent: string; score: string }): Promise<void> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const isTold = part`exists (select 1 from receivers where name = 'studio')`
  await sql`
    insert into studio_agent_days (area_id, day, package, agent, judged, score_sum) select ${tx.area}, ${of.day}::text::date, ${of.package}, ${of.agent}, 1, ${of.score}::numeric where ${isTold}
    on conflict (area_id, day, package, agent) do update set judged = studio_agent_days.judged + 1, score_sum = studio_agent_days.score_sum + excluded.score_sum, version = studio_agent_days.version + 1`
  await sql`
    insert into studio_days (area_id, day, package, judged, score_sum) select ${tx.area}, ${of.day}::text::date, ${of.package}, 1, ${of.score}::numeric where ${isTold}
    on conflict (area_id, day, package) do update set judged = studio_days.judged + 1, score_sum = studio_days.score_sum + excluded.score_sum, version = studio_days.version + 1`
}

/** Runs for real work that wait for an answer or a yes of a person, each once, and since when the first of them does. It looks at what is open, and never at all runs. */
export async function readWaitingForPeople(tx: AreaTx): Promise<{ runs: number; since: Date | null }> {
  const [row] = await sqlOf(tx)<{ runs: number; since: Date | null }>`
    select count(distinct w.run_id)::int as runs, min(w.created_at) as since from (
      select run_id, created_at from approvals where area_id = ${tx.area} and state = 'open' and goes_at is null and counts_at is null union all select run_id, created_at from questions where area_id = ${tx.area} and state = 'open') w
    where not (select r.is_test from runs r where r.area_id = ${tx.area} and r.id = w.run_id)`
  return row!
}

export interface AreaProofs {
  events: Array<{ type: string; count: number; first: Date; last: Date }>
  deletedRuns: number
  keepsDays: number | null
  list: { number: number; digest: string; at: Date } | null
}

/**
 * How many events of these types the record of the area holds, in its runs and in its own part, and when the first and the last one was. A count ends at
 * `most`, so that it takes no longer in a record of many years; the two times come out of the index. Sign-ins stand in a table of their own (`SIGN_IN`).
 */
export async function readProofs(tx: AreaTx, types: readonly string[], most: number): Promise<AreaProofs> {
  const [row] = await sqlOf(tx)<{ found: string }>`
    select json_build_object(
      'events', (select coalesce(json_agg(json_build_object('type', t.type, 'count', least(${most}, r.count + a.count), 'first', least(r.first, a.first), 'last', greatest(r.last, a.last)) order by t.type), '[]')
        from (select distinct type from jsonb_array_elements_text(${JSON.stringify(types)}::text::jsonb) type) t
        cross join lateral (
          select (select count(*) from (select from run_events where area_id = ${tx.area} and type = t.type limit ${most}) x) as count,
            (select at from run_events where area_id = ${tx.area} and type = t.type order by at limit 1) as first, (select at from run_events where area_id = ${tx.area} and type = t.type order by at desc limit 1) as last
        ) r cross join lateral (
          select count(*) as count, min(at) as first, max(at) as last from (
            select at from area_events where area_id = ${tx.area} and type = t.type
            union all select s.started_at from sign_ins s where t.type = ${SIGN_IN} and exists (select from area_roles r where r.area_id = ${tx.area} and r.person_id = s.person_id)
          ) x
        ) a
        where r.count + a.count > 0),
      'deletedRuns', (select coalesce(sum((details ->> 'runs')::bigint), 0) from area_events where area_id = ${tx.area} and type = 'records.deleted'),
      'keepsDays', record_days(${tx.area}),
      'list', (select json_build_object('number', number, 'digest', digest, 'at', at) from record_lists where area_id = ${tx.area} order by number desc limit 1)
    )::text as found`
  const { events, list, ...others } = JSON.parse(row!.found) as Omit<AreaProofs, 'events' | 'list'> & { events: Array<{ type: string; count: number; first: string; last: string }>; list: { number: number; digest: string; at: string } | null }
  return { ...others, events: events.map((one) => ({ ...one, first: new Date(one.first), last: new Date(one.last) })), list: list && { ...list, at: new Date(list.at) } }
}

export interface StudioAreaState {
  /** Runs that did not end yet. */
  open: number
  active: Array<{ package: string; version: string; digest: string }>
  /** What an operator has to look at, by its code. */
  troubles: Record<string, number>
}

/** What an area tells Studio: ids, versions, codes and counts. */
export async function readStudioArea(tx: AreaTx): Promise<StudioAreaState> {
  const [row] = await sqlOf(tx)<{ state: string }>`
    select json_build_object(
      'open', (select count(*) from runs where area_id = ${tx.area} and ended_at is null),
      'active', (select coalesce(json_agg(json_build_object('package', r.package, 'version', r.version, 'digest', r.digest) order by r.package), '[]')
        from active_releases a join releases r on r.area_id = a.area_id and r.id = a.release_id where a.area_id = ${tx.area}),
      'troubles', (select coalesce(json_object_agg(code, n), '{}') from (select code, count(*) as n from troubles where area_id = ${tx.area} and noted_at is null group by code) x)
    )::text as state`
  return JSON.parse(row!.state) as StudioAreaState
}
