/** The reports of the use that go out by themselves (SEE-4, #2197): when each one is due, and to whom one went. docs/agents/usage.md */
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'

/** `left_out`: whoever should have got it may not see it on this day. */
export type UseSendState = 'waits' | 'sent' | 'failed' | 'left_out'

export interface UseSendRow {
  /** The same for each try. */
  id: string
  /** Its name in the settings. */
  report: string
  /** The Monday or the first of the month, with the time of the settings. */
  dueAt: Date
  by: 'email' | 'webhook'
  /** Null: a program, or nobody whom the setting names is here. */
  personId: string | null
  /** The address of a program. */
  target: string
  state: UseSendState
  tries: number
  /** When it is tried the next time. */
  nextAt: Date | null
  /** The days of the report that went out. */
  days: { from: string; to: string } | null
  status: number | null
  code: string | null
  createdAt: Date
  endedAt: Date | null
}

/** `line`: the times by which it was planned. */
export interface UseReportTime {
  report: string
  line: string
  nextAt: Date
}

export async function listUseReportTimes(tx: AreaTx): Promise<UseReportTime[]> {
  return all(await sqlOf(tx)<UseReportTime>`select report, line, next_at as "nextAt" from use_report_times where area_id = ${tx.area} order by report`)
}

/**
 * When a report is due next. `was`: what somebody has read of it before, null when there was nothing. False: another program was faster, and it has
 * done everything already.
 */
export async function planUseReport(tx: AreaTx, { report, line, nextAt }: UseReportTime, was: UseReportTime | null): Promise<boolean> {
  const sql = sqlOf(tx)
  const done = was === null
    ? await sql`insert into use_report_times (area_id, report, line, next_at) values (${tx.area}, ${report}, ${line}, ${nextAt}) on conflict do nothing returning report`
    : await sql`
      update use_report_times set line = ${line}, next_at = ${nextAt}
      where area_id = ${tx.area} and report = ${report} and line = ${was.line} and next_at = ${was.nextAt} returning report`
  return done.length > 0
}

/** Those that no setting has any more, or that somebody has switched off: when they come back, they are planned anew. */
export async function dropUseReportTimes(tx: AreaTx, reports: readonly string[]): Promise<void> {
  if (reports.length > 0) await sqlOf(tx)`delete from use_report_times where area_id = ${tx.area} and report in (select jsonb_array_elements_text(${JSON.stringify(reports)}::text::jsonb))`
}

/** `leftOut`: why it goes to nobody, as a word. */
export type NewUseSend = Pick<UseSendRow, 'id' | 'report' | 'dueAt' | 'by' | 'personId' | 'target'> & { leftOut?: string; at: Date }

/** One for each person and time: what is there already stays as it is. Gives how many are new. */
export async function addUseSends(tx: AreaTx, sends: readonly NewUseSend[]): Promise<number> {
  if (sends.length === 0) return 0
  return (await sqlOf(tx)`
    insert into use_report_sends (area_id, id, report, due_at, by, person_id, target, state, next_at, code, created_at, ended_at)
    select ${tx.area}, id, report, "dueAt", by, "personId", target, case when "leftOut" is null then 'waits' else 'left_out' end, case when "leftOut" is null then at end, "leftOut", at, case when "leftOut" is not null then at end
    from jsonb_to_recordset(${JSON.stringify(sends)}::text::jsonb) as s (id text, report text, "dueAt" timestamptz, by text, "personId" text, target text, "leftOut" text, at timestamptz)
    on conflict do nothing returning id`).length
}

type RawSend = Omit<UseSendRow, 'days'> & { fromDay: string | null; toDay: string | null }
const sendColumns = (tx: AreaTx) => partOf(tx)`
  s.id, s.report, s.due_at as "dueAt", s.by, s.person_id as "personId", s.target, s.state, s.tries, s.next_at as "nextAt", to_char(s.from_day, 'YYYY-MM-DD') as "fromDay", to_char(s.to_day, 'YYYY-MM-DD') as "toDay",
  s.status, s.code, s.created_at as "createdAt", s.ended_at as "endedAt"`
const asSend = <Row extends RawSend>({ fromDay, toDay, ...row }: Row) => ({ ...row, days: fromDay === null ? null : { from: fromDay, to: toDay! } })

/**
 * Takes what is due of one report and time for the caller alone, until `until`: it is made once for all of them. Nothing leaves while the area waits for
 * its operators after a restore, because all of it may have been sent since the backup.
 */
export async function takeUseSends(tx: AreaTx, { now, until, limit }: { now: Date; until: Date; limit: number }): Promise<UseSendRow[]> {
  return all(await sqlOf(tx)<RawSend>`
    with ready as (
      select id, report, due_at from use_report_sends where area_id = ${tx.area} and state = 'waits' and next_at <= ${now} and (taken_until is null or taken_until <= ${now})),
    first as (
      -- the first row of a report stands for all of them: whoever holds it makes the report, and another program goes on with another report
      select report, due_at from use_report_sends where area_id = ${tx.area} and id in (select min(id) from ready group by report, due_at)
        and state = 'waits' and next_at <= ${now} and (taken_until is null or taken_until <= ${now})
        and not exists (select 1 from recoveries r where r.area_id = ${tx.area} and r.opened_at is null)
      order by next_at, id limit 1 for update skip locked)
    update use_report_sends s set taken_until = ${until}, tries = s.tries + 1
    where s.area_id = ${tx.area} and s.id = any(array(
      select o.id from use_report_sends o join first f on f.report = o.report and f.due_at = o.due_at
      where o.area_id = ${tx.area} and o.state = 'waits' and o.next_at <= ${now} and (o.taken_until is null or o.taken_until <= ${now})
      order by o.id limit ${limit} for update of o skip locked))
    returning ${sendColumns(tx)}`).map(asSend)
}

type SendOutcome = Pick<UseSendRow, 'status' | 'code'>

/** False: that is known already. */
export async function endUseSend(tx: AreaTx, id: string, state: Exclude<UseSendState, 'waits'>, { status, code, days = null }: SendOutcome & { days?: UseSendRow['days'] }, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`
    update use_report_sends set state = ${state}, status = ${status}, code = ${code}, from_day = ${days?.from ?? null}::text::date, to_day = ${days?.to ?? null}::text::date, next_at = null, taken_until = null, ended_at = ${at}
    where area_id = ${tx.area} and id = ${id} and state = 'waits' returning id`).length > 0
}

/** `isNoTry`: nobody has tried to send it, so it does not count as a try. */
export async function delayUseSend(tx: AreaTx, id: string, { status, code }: SendOutcome, nextAt: Date, { isNoTry = false } = {}): Promise<void> {
  await sqlOf(tx)`update use_report_sends set status = ${status}, code = ${code}, next_at = ${nextAt}, taken_until = null, tries = tries - ${isNoTry ? 1 : 0}::int where area_id = ${tx.area} and id = ${id} and state = 'waits'`
}

/** Whether something of this report and time went out, or still waits. */
export async function isUseSendLeft(tx: AreaTx, { report, dueAt }: Pick<UseSendRow, 'report' | 'dueAt'>): Promise<boolean> {
  return one(await sqlOf(tx)<{ there: boolean }>`
    select exists (select 1 from use_report_sends where area_id = ${tx.area} and report = ${report} and due_at = ${dueAt} and state in ('waits', 'sent')) as there`)!.there
}

/** To whom each report went the last time. */
export async function listLastUseSends(tx: AreaTx): Promise<Array<UseSendRow & { personName: string | null }>> {
  return all(await sqlOf(tx)<RawSend & { personName: string | null }>`
    select ${sendColumns(tx)}, shown_name(p) as "personName"
    from (select report, max(due_at) as due_at from use_report_sends where area_id = ${tx.area} group by report) l
      join use_report_sends s on s.area_id = ${tx.area} and s.report = l.report and s.due_at = l.due_at
      left join people p on p.id = s.person_id
    order by s.report, p.name, s.id`).map(asSend)
}

export async function deleteOldUseSends(tx: AreaTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`delete from use_report_sends where area_id = ${tx.area} and ended_at < ${before} returning id`).length
}
