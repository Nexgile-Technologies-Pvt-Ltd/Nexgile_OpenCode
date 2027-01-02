/** How an area is, in numbers and in words of this repository, for the report that a customer gives to whoever helps them (docs/agents/report.md). */
import { one, sqlOf, type AreaTx } from './internal.ts'

/** What is in an area and what goes wrong there, in numbers. */
export interface AreaReport {
  has: { people: number; accessKeys: number; activeReleases: number; releases: number; connections: Record<string, number>; connectionsPaused: number; documents: number; schedules: number }
  /** The runs that began in the last 24 hours, by their state. */
  runsOfLastDay: Record<string, number>
  /** Why steps of the runs of the last 24 hours have failed: the kind of the step and the code. A code that is not one of the Runtime's is the word of a package or of a function of the customer. */
  failedSteps: Array<{ kind: string; code: string; times: number }>
  actionsOfLastDay: Record<string, number>
  emails: { waiting: number; oldestSeconds: number | null; notSentInLastWeek: Record<string, number> }
  troubles: Array<{ code: string; about: number; times: number; lastAt: string; noted: boolean }>
  stops: Array<{ covers: string; form: string; since: string }>
  /** The actions wait, because the database came back from a backup. */
  waitsAfterRestore: boolean
  /** How many settings of each kind somebody has changed in the Console. The name of what a setting is about is the customer's. */
  changedInTheConsole: Record<string, number>
}

export async function readAreaReport(tx: AreaTx, now: Date): Promise<AreaReport> {
  const row = one(
    await sqlOf(tx)<{ report: string }>`
      with t as (select ${now}::timestamptz as now, ${now}::timestamptz - interval '1 day' as day, ${now}::timestamptz - interval '7 days' as week),
        ran as (select r.id, r.state from runs r, t where r.area_id = ${tx.area} and r.created_at > t.day)
      select json_build_object(
        'has', json_build_object(
          'people', (select count(distinct person_id) from area_roles where area_id = ${tx.area}),
          'accessKeys', (select count(*) from access_keys where area_id = ${tx.area} and revoked_at is null),
          'activeReleases', (select count(*) from active_releases where area_id = ${tx.area}),
          'releases', (select count(*) from releases where area_id = ${tx.area}),
          'connections', (select coalesce(json_object_agg(kind, n), '{}') from (select kind, count(*) as n from connections where area_id = ${tx.area} group by kind) x),
          'connectionsPaused', (select count(*) from connections where area_id = ${tx.area} and paused_at is not null),
          'documents', (select count(*) from search_documents where area_id = ${tx.area}),
          'schedules', (select count(*) from triggers where area_id = ${tx.area} and next_at is not null)),
        'runsOfLastDay', (select coalesce(json_object_agg(state, n), '{}') from (select state, count(*) as n from ran group by state) x),
        'failedSteps', (select coalesce(json_agg(x), '[]') from (
          select s.kind, coalesce(s.error ->> 'code', 'none') as code, count(*) as times from ran join run_steps s on s.area_id = ${tx.area} and s.run_id = ran.id and s.state = 'failed' group by 1, 2 order by 3 desc, 1, 2 limit 200) x),
        'actionsOfLastDay', (select coalesce(json_object_agg(state, n), '{}') from (select a.state, count(*) as n from action_attempts a, t where a.area_id = ${tx.area} and a.claimed_at > t.day group by a.state) x),
        'emails', (select json_build_object(
          'waiting', count(*) filter (where ended_at is null), 'oldestSeconds', round(extract(epoch from (select now from t) - min(created_at) filter (where ended_at is null))),
          'notSentInLastWeek', (select coalesce(json_object_agg(result, n), '{}') from (select result, count(*) as n from notices, t where area_id = ${tx.area} and ended_at > t.week and result in ('no_address', 'refused', 'given_up') group by result) x))
          from notices where area_id = ${tx.area}),
        'troubles', (select coalesce(json_agg(x), '[]') from (
          select code, count(*) as about, sum(times) as times, max(last_at) as "lastAt", bool_and(noted_at is not null) as noted from troubles where area_id = ${tx.area} group by code order by max(last_at) desc, code limit 100) x),
        'stops', (select coalesce(json_agg(x), '[]') from (
          select covers, form, set_at as since from stops where (area_id = ${tx.area} or area_id is null) and ended_at is null order by set_at, id limit 100) x),
        'waitsAfterRestore', exists (select 1 from recoveries where area_id = ${tx.area} and opened_at is null),
        'changedInTheConsole', (select coalesce(json_object_agg(kind, n), '{}') from (
          select split_part(name, '.', 1) as kind, count(distinct name) as n from area_settings where area_id = ${tx.area} group by 1) x)
      )::text as report`,
  )
  return JSON.parse(row!.report) as AreaReport
}
