/**
 * Which time of a calendar an action takes (docs/agents/appointments.md). Each line belongs to an attempt and ends with it: what failed takes no time. Whose
 * calendar it is stands here only as a print.
 */
import { type AreaTx, sqlOf } from './internal.ts'

/** From and until. */
export type Hours = ReadonlyArray<{ from: string; until: string }>
/** What another action takes in this moment. */
export interface TakenHour {
  attemptId: string
  /** One of those that were asked for. */
  print: string
  from: Date
  until: Date
}

/** Until the transaction ends, nobody else takes a time in one of them. Always in the same order, so that two that invite the same two people never wait for each other. */
export async function lockHours(tx: AreaTx, prints: readonly string[]): Promise<void> {
  await sqlOf(tx)`
    select pg_advisory_xact_lock(key) from (
      select distinct hashtextextended(${`taken_hours/${tx.area}/`} || print, 0) as key from jsonb_array_elements_text(${JSON.stringify(prints)}::text::jsonb) asked (print) order by key
    ) keys`
}

export async function addHours(tx: AreaTx, { attemptId, prints, hours, at }: { attemptId: string; prints: readonly string[]; hours: Hours; at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into taken_hours (area_id, attempt_id, print, hours, at)
    select ${tx.area}, ${attemptId}, asked.print, (select range_agg(tstzrange(h.from, h.until)) from jsonb_to_recordset(${JSON.stringify(hours)}::text::jsonb) h ("from" timestamptz, until timestamptz)), ${at}
    from jsonb_array_elements_text(${JSON.stringify(prints)}::text::jsonb) asked (print)
    on conflict do nothing`
}

/**
 * What others take of these hours, and no calendar shows for certain: it is on its way, or it was done after somebody has looked (`lookedAt`, and `unseen` for
 * another piece of work, which may go by another clock). `since`: what is older the calendar has shown, or it never came there. `own`: this request itself. Nobody is in the
 * way of themselves because the same work has invited them before (`mayRepeat`). `before`: when the appointment itself is until now. `known`: whoever decides here has heard of
 * these attempts.
 */
export async function hoursTaken(
  tx: AreaTx,
  { prints, mayRepeat, hours, before, since, lookedAt, unseen, own, known }: { prints: readonly string[]; mayRepeat: readonly string[]; hours: Hours; before: Hours; since: Date; lookedAt: Date; unseen: Date; own: { runId: string; requestKey: string }; known: readonly string[] },
): Promise<TakenHour[]> {
  const list = (values: readonly string[]): string => JSON.stringify(values)
  const rows = await sqlOf(tx)<Array<{ attempt_id: string; print: string; from: Date; until: Date }>[number]>`
    with asked as (select range_agg(tstzrange(h.from, h.until)) as hours from jsonb_to_recordset(${JSON.stringify(hours)}::text::jsonb) h ("from" timestamptz, until timestamptz))
    select distinct on (t.attempt_id, t.print) t.attempt_id, t.print, lower(one.hour) as "from", upper(one.hour) as until
    from asked, taken_hours t
      join action_attempts a on a.area_id = t.area_id and a.id = t.attempt_id
      cross join lateral unnest(t.hours) one (hour)
    where t.area_id = ${tx.area} and t.print = any (array(select jsonb_array_elements_text(${list(prints)}::text::jsonb))) and t.at > ${since}
      and t.hours && asked.hours and one.hour && asked.hours
      and (a.state in ('claimed', 'sent', 'unknown') or (a.state = 'done' and a.changed_at > case when a.run_id = ${own.runId} then ${lookedAt}::timestamptz else ${unseen}::timestamptz end
        and not exists (select 1 from jsonb_to_recordset(${JSON.stringify(before)}::text::jsonb) b ("from" timestamptz, until timestamptz) where b."from" = lower(one.hour) and b.until = upper(one.hour))))
      and (a.run_id, a.request_key) is distinct from (${own.runId}::text, ${own.requestKey}::text)
      and not (a.run_id = ${own.runId} and t.print = any (array(select jsonb_array_elements_text(${list(mayRepeat)}::text::jsonb))))
      and a.id <> all (array(select jsonb_array_elements_text(${list(known)}::text::jsonb)))
    order by t.attempt_id, t.print, lower(one.hour)
    limit 50`
  return rows.map(({ attempt_id, print, from, until }) => ({ attemptId: attempt_id, print, from, until }))
}

export async function deleteOldHours(tx: AreaTx, before: Date): Promise<void> {
  await sqlOf(tx)`delete from taken_hours where area_id = ${tx.area} and at < ${before}`
}
