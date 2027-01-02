/** The numbers of an area for the customer's own system (CNS-5): what was counted since the receiver is there, and how things stand now. */
import { all, sqlOf, type AreaTx } from './internal.ts'

export interface EventCount {
  name: string
  /** Names of the package and codes. */
  labels: Record<string, string>
  /** For a duration its seconds. */
  value: number
  times: number
  /** For a duration: how many were in each range. */
  buckets: number[] | null
}

/** Adds to what is there. Each name with the same labels comes once in the list. */
export async function addEventCounts(tx: AreaTx, counts: readonly EventCount[]): Promise<void> {
  if (counts.length === 0) return
  // in one order, so that two programs cannot wait for each other
  const rows = counts.map(({ labels, ...count }) => ({ ...count, labels: Object.fromEntries(Object.entries(labels).sort(([a], [b]) => (a < b ? -1 : 1))) })).sort((a, b) => (a.name + JSON.stringify(a.labels) < b.name + JSON.stringify(b.labels) ? -1 : 1))
  await sqlOf(tx)`
    insert into event_counts (area_id, name, labels, value, times, buckets)
    select ${tx.area}, x.name, x.labels, x.value, x.times, x.buckets
    from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as x (name text, labels jsonb, value double precision, times bigint, buckets bigint[])
    on conflict (area_id, name, labels) do update set value = event_counts.value + excluded.value, times = event_counts.times + excluded.times,
      buckets = case when excluded.buckets is null then event_counts.buckets
        else (select array_agg(coalesce(a, 0) + coalesce(b, 0) order by n) from unnest(event_counts.buckets, excluded.buckets) with ordinality as both_of (a, b, n)) end`
}

export async function listEventCounts(tx: AreaTx): Promise<EventCount[]> {
  const rows = await sqlOf(tx)<{ name: string; labels: string; value: number; times: string; buckets: string | null }>`
    select name, labels::text as labels, value, times::text as times, to_json(buckets)::text as buckets from event_counts where area_id = ${tx.area} order by name, labels::text`
  return all(rows).map(({ name, labels, value, times, buckets }) => ({ name, labels: JSON.parse(labels) as Record<string, string>, value: Number(value), times: Number(times), buckets: buckets === null ? null : (JSON.parse(buckets) as number[]) }))
}

/** How things stand in an area. Ages are in seconds, and null when there is nothing. */
export interface AreaStanding {
  runs: Record<string, number>
  approvals: { waiting: number; oldest: number | null }
  questions: { waiting: number; oldest: number | null }
  /** Actions of which nobody can say whether they happened. */
  unknownActions: { open: number; oldest: number | null }
  /** By their codes: what an operator has not taken note of. */
  troubles: Record<string, number>
  /** How late the start of a schedule is that should have begun. */
  scheduleLate: number | null
  /** How long ago the watch looked at the tools of a system that an active package needs: of several, the one that waits longest. Without a look, since the package is active. One on which each person signs in is seen only by calls. */
  sinceWatch: number | null
}

export async function readAreaStanding(tx: AreaTx, now: Date): Promise<AreaStanding> {
  const [row] = await sqlOf(tx)<{ standing: string }>`
    with ages as (select ${now}::timestamptz as now)
    select json_build_object(
      'runs', (select coalesce(json_object_agg(state, n), '{}') from (select state, count(*) as n from runs where area_id = ${tx.area} and ended_at is null group by state) x),
      'approvals', (select json_build_object('waiting', count(*), 'oldest', extract(epoch from now - min(created_at))) from approvals where area_id = ${tx.area} and state = 'open' and goes_at is null and counts_at is null),
      'questions', (select json_build_object('waiting', count(*), 'oldest', extract(epoch from now - min(created_at))) from questions where area_id = ${tx.area} and state = 'open'),
      'unknownActions', (select json_build_object('open', count(*), 'oldest', extract(epoch from now - min(claimed_at))) from action_attempts where area_id = ${tx.area} and state = 'unknown'),
      'troubles', (select coalesce(json_object_agg(code, n), '{}') from (select code, count(*) as n from troubles where area_id = ${tx.area} and noted_at is null group by code) x),
      'scheduleLate', (select extract(epoch from now - min(next_at)) from triggers where area_id = ${tx.area} and next_at < now and paused_at is null),
      'sinceWatch', (select extract(epoch from now - min(coalesce(l.started_at, needed.since))) from (
          select c.name, min(a.activated_at) as since from active_releases a join releases r on r.area_id = a.area_id and r.id = a.release_id
            join connections c on c.area_id = a.area_id and c.name = any (r.needs_connections) and c.kind in ('a2a', 'mcp') and c.settings #> '{sign_in,person}' is null where a.area_id = ${tx.area} group by c.name
        ) needed left join tool_looks l on l.area_id = ${tx.area} and l.connection = needed.name)
    )::text as standing from ages`
  return JSON.parse(row!.standing) as AreaStanding
}
