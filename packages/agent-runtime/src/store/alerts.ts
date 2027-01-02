/**
 * What the alerts of an area found, whom they told, and the numbers that they are made of (OBS-4, #2050). Which alerts there are stands in the
 * settings of the area. docs/agents/alerts.md
 */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import type { Decimal, JsonObject } from '../contracts/json.ts'
import type { Encrypted, TakeOptions } from './encrypted.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { BAD_RUN_STATES } from './run-facts.ts'
import { isTriedAgain } from './series.ts'
import { type Titled, titledRows } from './titled.ts'

// --- When there was a cause -------------------------------------------------------------------------------------------------------------------

/** `fine`: the cause is gone. `off`: somebody switched the alert off. `removed`: the settings have it no more. */
export type AlertOverWhy = 'fine' | 'off' | 'removed'

export interface AlertTimeRow {
  id: string
  /** Its name in the settings. */
  alert: string
  about: Record<string, string>
  asked: JsonObject
  found: JsonObject
  since: Date
  seenAt: Date
  /** Null: it has not lasted long enough yet. */
  openedAt: Date | null
  /** The cause is gone since then, and it is not over yet. */
  fineSince: Date | null
  /** So long the cause has to be gone before it is over. */
  calmMinutes: number
  /** How often it was told. */
  telling: number
  againAt: Date | null
  takenBy: string | null
  takenAt: Date | null
  overAt: Date | null
  overWhy: AlertOverWhy | null
  /** Whoever was told has been told that it is over, or nobody has to be. */
  endTold: boolean
}

type RawTime = Omit<AlertTimeRow, 'about' | 'asked' | 'found'> & Record<'about' | 'asked' | 'found', string>
const timeColumns = (tx: AreaTx) => partOf(tx)`
  t.id, t.alert, t.about::text as about, t.asked::text as asked, t.found::text as found, t.since, t.seen_at as "seenAt", t.opened_at as "openedAt", t.fine_since as "fineSince", t.calm_minutes as "calmMinutes", t.telling,
  t.again_at as "againAt", t.taken_by as "takenBy", t.taken_at as "takenAt", t.over_at as "overAt", t.over_why as "overWhy", t.end_told as "endTold"`
const asTime = <Row extends RawTime>(row: Row) => ({ ...row, about: JSON.parse(row.about) as AlertTimeRow['about'], asked: JSON.parse(row.asked) as JsonObject, found: JSON.parse(row.found) as JsonObject })

/**
 * Whoever looks at the alerts of an area writes down alone what they mean, until the end of the transaction. False: another program has looked
 * later than this one, so what this one has read says nothing any more.
 */
export async function holdAlertRound(tx: AreaTx, at: Date): Promise<boolean> {
  const rows = await sqlOf(tx)`
    insert into alert_rounds (area_id, looked_at) values (${tx.area}, ${at})
    on conflict (area_id) do update set looked_at = excluded.looked_at where alert_rounds.looked_at < excluded.looked_at returning looked_at`
  return rows.length > 0
}

/** Whether something of an alert is still to be done here, also when the settings have none any more. */
export async function hasAlertWork(tx: AreaTx): Promise<boolean> {
  const [row] = await sqlOf(tx)<{ has: boolean }>`
    select exists (select 1 from alert_times where area_id = ${tx.area} and (over_at is null or not end_told)) or exists (select 1 from alert_secrets where area_id = ${tx.area}) as has`
  return row!.has
}

/** Those that are not over, and those whose end was not told yet. */
export async function listAlertTimesNow(tx: AreaTx): Promise<AlertTimeRow[]> {
  return (await sqlOf(tx)<RawTime>`select ${timeColumns(tx)} from alert_times t where t.area_id = ${tx.area} and (t.over_at is null or not t.end_told) order by t.since, t.id`).map(asTime)
}

/** As it is now: a new one, or one that has changed. Who has taken it stays as it is. */
export async function putAlertTime(tx: AreaTx, t: Omit<AlertTimeRow, 'takenBy' | 'takenAt'>): Promise<void> {
  await sqlOf(tx)`
    insert into alert_times (area_id, id, alert, about, asked, found, since, seen_at, opened_at, fine_since, calm_minutes, telling, again_at, over_at, over_why, end_told)
    values (${tx.area}, ${t.id}, ${t.alert}, ${JSON.stringify(t.about)}::text::jsonb, ${JSON.stringify(t.asked)}::text::jsonb, ${JSON.stringify(t.found)}::text::jsonb, ${t.since}, ${t.seenAt}, ${t.openedAt},
      ${t.fineSince}, ${t.calmMinutes}, ${t.telling}, ${t.againAt}, ${t.overAt}, ${t.overWhy}, ${t.endTold})
    on conflict (area_id, id) do update set asked = excluded.asked, found = excluded.found, since = excluded.since, seen_at = excluded.seen_at, opened_at = excluded.opened_at, fine_since = excluded.fine_since, calm_minutes = excluded.calm_minutes,
      telling = excluded.telling, again_at = excluded.again_at, over_at = excluded.over_at, over_why = excluded.over_why, end_told = excluded.end_told`
}

/** Whether the same alert about the same thing was over after `since`: then it comes and goes. */
export async function wasAlertOver(tx: AreaTx, { alert, about }: Pick<AlertTimeRow, 'alert' | 'about'>, since: Date): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from alert_times where area_id = ${tx.area} and alert = ${alert} and about = ${JSON.stringify(about)}::text::jsonb and opened_at is not null and over_at > ${since} limit 1`).length > 0
}

/** The last day before this one of which this alert has told what was found on it, `2026-12-30`. Null: of none. */
export async function lastDayTold(tx: AreaTx, alert: string, before: string): Promise<string | null> {
  const [row] = await sqlOf(tx)<{ day: string | null }>`select max(about ->> 'day') as day from alert_times where area_id = ${tx.area} and alert = ${alert} and telling > 0 and about ->> 'day' < ${before}`
  return row!.day
}

/** Those whose cause was gone before anybody had to be told. */
export async function dropAlertTimes(tx: AreaTx, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  await sqlOf(tx)`delete from alert_times where area_id = ${tx.area} and opened_at is null and id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))`
}

/** A person looks after it: nobody hears of it again before its end. Null: there is none, or it is over. Else who has it now, which can be somebody who was faster. */
export async function takeAlert(tx: AreaTx, id: string, { by, at }: { by: string; at: Date }): Promise<{ by: string; isNew: boolean } | null> {
  const sql = sqlOf(tx)
  const row = one(await sql<{ by: string | null }>`select taken_by as by from alert_times where area_id = ${tx.area} and id = ${id} and opened_at is not null and over_at is null for update`)
  if (!row) return null
  if (row.by !== null) return { by: row.by, isNew: false }
  await sql`update alert_times set taken_by = ${by}, taken_at = ${at} where area_id = ${tx.area} and id = ${id}`
  return { by, isNew: true }
}

/** Whoever has taken it gives it back: from `againAt` on it is told again. Null: nobody has it, or it is over. Else who had it. */
export async function giveAlertBack(tx: AreaTx, id: string, againAt: Date | null): Promise<string | null> {
  const sql = sqlOf(tx)
  const row = one(await sql<{ by: string }>`select taken_by as by from alert_times where area_id = ${tx.area} and id = ${id} and taken_by is not null and over_at is null for update`)
  if (!row) return null
  await sql`update alert_times set taken_by = null, taken_at = null, again_at = ${againAt} where area_id = ${tx.area} and id = ${id}`
  return row.by
}

/** Of those that somebody has taken: whose taker is not here any more, because they have no role in the area or their account is closed. */
export async function listTakenByNobody(tx: AreaTx): Promise<Set<string>> {
  const rows = await sqlOf(tx)<{ id: string }>`
    select t.id from alert_times t where t.area_id = ${tx.area} and t.taken_by is not null and t.over_at is null
      and not exists (select 1 from people p join area_roles r on r.person_id = p.id and r.area_id = t.area_id where p.id = t.taken_by and p.deactivated_at is null)`
  return new Set(rows.map(({ id }) => id))
}

// --- What was told ----------------------------------------------------------------------------------------------------------------------------

export type AlertMessageKind = 'open' | 'again' | 'over'
export type AlertBy = 'email' | 'teams' | 'slack' | 'webhook'
/** `not_needed`: it was over before the message went out. */
export type AlertMessageState = 'waits' | 'sent' | 'failed' | 'not_needed'
/** The way of the administrators, when no way of the alert worked. */
export const LAST_WAY = 'last'

export interface NewAlertMessage {
  id: string
  timeId: string
  kind: AlertMessageKind
  telling: number
  way: string
  place: number
  by: AlertBy
  target: string
  personId: string | null
  says: JsonObject
  at: Date
  /** Nothing can be sent this way: it is over at once. */
  failed?: string
}

export interface AlertMessageRow extends Omit<NewAlertMessage, 'at' | 'failed'> {
  state: AlertMessageState
  tries: number
  nextAt: Date | null
  /** A program sends it until then. */
  takenUntil: Date | null
  status: number | null
  code: string | null
  createdAt: Date
  endedAt: Date | null
}

type RawMessage = Omit<AlertMessageRow, 'says'> & { says: string }
const messageColumns = (tx: AreaTx) => partOf(tx)`
  m.id, m.time_id as "timeId", m.kind, m.telling, m.way, m.place, m.by, m.target, m.person_id as "personId", m.says::text as says, m.state, m.tries, m.next_at as "nextAt", m.taken_until as "takenUntil",
  m.status, m.code, m.created_at as "createdAt", m.ended_at as "endedAt"`
const asMessage = <Row extends RawMessage>(row: Row) => ({ ...row, says: JSON.parse(row.says) as JsonObject })

/** One of each telling for each way and person: what is there already stays as it is. Gives how many are new. */
export async function addAlertMessages(tx: AreaTx, messages: readonly NewAlertMessage[]): Promise<number> {
  if (messages.length === 0) return 0
  return (await sqlOf(tx)`
    insert into alert_messages (area_id, id, time_id, kind, telling, way, place, by, target, person_id, says, state, next_at, code, created_at, ended_at)
    select ${tx.area}, id, "timeId", kind, telling, way, place, by, target, "personId", says, case when failed is null then 'waits' else 'failed' end, case when failed is null then at end, failed, at, case when failed is not null then at end
    from jsonb_to_recordset(${JSON.stringify(messages)}::text::jsonb)
      as m (id text, "timeId" text, kind text, telling int, way text, place int, by text, target text, "personId" text, says jsonb, failed text, at timestamptz)
    on conflict do nothing returning id`).length
}

export async function listAlertMessages(tx: AreaTx, timeIds: readonly string[]): Promise<AlertMessageRow[]> {
  if (timeIds.length === 0) return []
  return (await sqlOf(tx)<RawMessage>`
    select ${messageColumns(tx)} from alert_messages m where m.area_id = ${tx.area} and m.time_id in (select jsonb_array_elements_text(${JSON.stringify(timeIds)}::text::jsonb))
    order by m.telling, m.place, m.created_at, m.id`).map(asMessage)
}

/**
 * Takes messages that are due for the caller alone, until `until`. Nothing leaves while the area waits for its operators after a restore, because all of
 * it may have been sent since the backup.
 */
export async function takeAlertMessages(tx: AreaTx, { now, until, mailUntil, limit }: { now: Date; until: Date; /** A mail server may take longer. */ mailUntil: Date; limit: number }): Promise<Array<AlertMessageRow & { alert: string }>> {
  return (await sqlOf(tx)<RawMessage & { alert: string }>`
    update alert_messages m set taken_until = case when m.by = 'email' then ${mailUntil}::timestamptz else ${until}::timestamptz end, tries = m.tries + 1 from alert_times t
    where m.area_id = ${tx.area} and t.area_id = m.area_id and t.id = m.time_id and m.id = any(array(
      select id from alert_messages where area_id = ${tx.area} and state = 'waits' and next_at <= ${now} and (taken_until is null or taken_until <= ${now})
        and not exists (select 1 from recoveries r where r.area_id = ${tx.area} and r.opened_at is null)
      order by next_at, id limit ${limit} for update skip locked))
    returning ${messageColumns(tx)}, t.alert`).map(asMessage)
}

interface AlertTried {
  status: number | null
  code: string | null
}

/** It is sent, or was given up. False: that is known already. */
export async function endAlertMessage(tx: AreaTx, id: string, state: 'sent' | 'failed', { status, code }: AlertTried, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`
    update alert_messages set state = ${state}, status = ${status}, code = ${code}, next_at = null, taken_until = null, ended_at = ${at} where area_id = ${tx.area} and id = ${id} and state = 'waits' returning id`).length > 0
}

export async function delayAlertMessage(tx: AreaTx, id: string, { status, code }: AlertTried, nextAt: Date): Promise<void> {
  await sqlOf(tx)`update alert_messages set status = ${status}, code = ${code}, next_at = ${nextAt}, taken_until = null where area_id = ${tx.area} and id = ${id} and state = 'waits'`
}

/**
 * Nobody needs to hear any more what waits, because it is over. What is on its way at this moment stays: gives how many those are. One that a program had
 * taken and never spoke of again may have arrived: it counts as sent, so that its reader hears of the end.
 */
export async function endAlertMessages(tx: AreaTx, timeId: string, at: Date): Promise<number> {
  const sql = sqlOf(tx)
  await sql`
    update alert_messages set state = case when taken_until is null then 'not_needed' else 'sent' end, next_at = null, taken_until = null, ended_at = ${at}
    where area_id = ${tx.area} and time_id = ${timeId} and state = 'waits' and kind <> 'over' and (taken_until is null or taken_until <= ${at})`
  return (await sql`select 1 from alert_messages where area_id = ${tx.area} and time_id = ${timeId} and state = 'waits' and kind <> 'over'`).length
}

// --- For a page -------------------------------------------------------------------------------------------------------------------------------

export interface ToldAlertRow extends AlertTimeRow {
  takenByName: string | null
  messages: Array<Pick<AlertMessageRow, 'kind' | 'telling' | 'way' | 'place' | 'by' | 'target' | 'personId' | 'state' | 'tries' | 'status' | 'code'> & { personName: string | null; at: Date; endedAt: Date | null }>
}

export interface ToldQuestion {
  id?: string
  alert?: string | undefined
  /** Opened at this time or later, or not over. */
  since?: Date
  /** `now`: what is not over. */
  state?: 'now' | 'over' | undefined
  before?: { at: Date; id: string } | undefined
  /** A part of the name of the alert, or of what it was about. */
  search?: string | undefined
  /** With `search`: what has a title in which this stands. */
  titled?: readonly Titled[]
  /** Only those of which this person was told. */
  forPerson?: string
  limit?: number
}

/** What was found, the newest first. */
export async function listToldAlerts(tx: AreaTx, { id, alert, since, state, before, search, titled = [], forPerson, limit }: ToldQuestion): Promise<ToldAlertRow[]> {
  const part = partOf(tx)
  const nothing = part``
  const looked = lookedForIn(search ?? '')
  const rows = await sqlOf(tx)<RawTime & { takenByName: string | null; messages: string }>`
    select ${timeColumns(tx)}, shown_name(p) as "takenByName", coalesce((
      select json_agg(json_build_object('kind', m.kind, 'telling', m.telling, 'way', m.way, 'place', m.place, 'by', m.by, 'target', m.target, 'personId', m.person_id, 'personName', shown_name(w), 'state', m.state,
        'tries', m.tries, 'status', m.status, 'code', m.code, 'at', m.created_at, 'endedAt', m.ended_at) order by m.telling, m.place, m.created_at, m.id)
      from alert_messages m left join people w on w.id = m.person_id where m.area_id = t.area_id and m.time_id = t.id), '[]')::text as messages
    from alert_times t left join people p on p.id = t.taken_by
    where t.area_id = ${tx.area} and t.opened_at is not null
      ${id === undefined ? nothing : part`and t.id = ${id}`}
      ${alert === undefined ? nothing : part`and t.alert = ${alert}`}
      ${since === undefined ? nothing : part`and (t.opened_at >= ${since} or t.over_at is null)`}
      ${state === undefined ? nothing : state === 'now' ? part`and t.over_at is null` : part`and t.over_at is not null`}
      ${before === undefined ? nothing : part`and (t.opened_at, t.id) < (${before.at}::timestamptz, ${before.id})`}
      ${search === undefined ? nothing : part`and (t.alert ~ ${looked} or exists (select 1 from jsonb_each_text(t.about) one where one.value ~ ${looked})
        or exists (select 1 from ${titledRows(tx, titled)}
          where t.about ->> 'package' = n.package and regexp_replace(t.about ->> n."of", case when n."of" = 'tool' then '^[^:]*:' else '^$' end, '') = n.id))`}
      ${forPerson === undefined ? nothing : part`and exists (select 1 from alert_messages m where m.area_id = t.area_id and m.time_id = t.id and m.person_id = ${forPerson})`}
    order by t.opened_at desc, t.id desc limit ${pageSize(limit)}`
  type Message = Omit<ToldAlertRow['messages'][number], 'at' | 'endedAt'> & { at: string; endedAt: string | null }
  return rows.map((row) => ({
    ...asTime(row), messages: (JSON.parse(row.messages) as Message[]).map(({ at, endedAt, ...message }) => ({ ...message, at: new Date(at), endedAt: endedAt === null ? null : new Date(endedAt) })),
  }))
}

/** When each alert was told the last time, and what of it is not over now. */
export async function listLastAlerts(tx: AreaTx): Promise<Map<string, { last: AlertTimeRow; now: AlertTimeRow[] }>> {
  const sql = sqlOf(tx)
  const last = (await sql<RawTime>`select distinct on (t.alert) ${timeColumns(tx)} from alert_times t where t.area_id = ${tx.area} and t.opened_at is not null order by t.alert, t.opened_at desc, t.id desc`).map(asTime)
  const now = (await sql<RawTime>`select ${timeColumns(tx)} from alert_times t where t.area_id = ${tx.area} and t.opened_at is not null and t.over_at is null order by t.opened_at, t.id`).map(asTime)
  return new Map(last.map((row) => [row.alert, { last: row, now: now.filter(({ alert }) => alert === row.alert) }]))
}

/** What is over since a while, with what was told of it, and the secrets of before whose day is over. */
export async function deleteOldAlerts(tx: AreaTx, { before, now }: { before: Date; now: Date }): Promise<number> {
  const sql = sqlOf(tx)
  await sql`delete from alert_secrets where area_id = ${tx.area} and good_until <= ${now}`
  return (await sql`delete from alert_times where area_id = ${tx.area} and over_at < ${before} and end_told returning id`).length
}

// --- The secrets of its ways ------------------------------------------------------------------------------------------------------------------

export interface AlertSecretRow {
  alert: string
  way: string
  changedBy: string
  changedByName: string
  changedAt: Date
  /** The one of before signs too until then. */
  oldUntil: Date | null
}

/** The next number of a secret: a sealed one opens only under its own. */
export async function nextAlertSecret(tx: AreaTx, alert: string, way: string): Promise<number> {
  return one(await sqlOf(tx)<{ next: number }>`select coalesce(max(number), 0) + 1 as next from alert_secrets where area_id = ${tx.area} and alert = ${alert} and way = ${way}`)!.next
}

/** From now on this one holds. `oldUntil`: the one before holds too until then; null: it goes at once. */
export async function putAlertSecret(tx: AreaTx, secret: { alert: string; way: string; number: number; sealed: Encrypted; by: string; at: Date; oldUntil: Date | null }): Promise<void> {
  const sql = sqlOf(tx)
  const { alert, way, number, sealed, by, at, oldUntil } = secret
  await sql`delete from alert_secrets where area_id = ${tx.area} and alert = ${alert} and way = ${way} and (good_until is not null or ${oldUntil}::timestamptz is null)`
  await sql`update alert_secrets set good_until = ${oldUntil} where area_id = ${tx.area} and alert = ${alert} and way = ${way}`
  await sql`
    insert into alert_secrets (area_id, alert, way, number, ciphertext, key_id, changed_by, changed_at)
    values (${tx.area}, ${alert}, ${way}, ${number}, ${sealed.ciphertext}, ${sealed.keyId}, ${by}, ${at})`
}

/** Those that hold now for one way, the newest first. */
export async function getAlertSecrets(tx: AreaTx, alert: string, way: string, now: Date): Promise<Array<Encrypted & { number: number }>> {
  const rows = await sqlOf(tx)<Encrypted & { number: number }>`
    select number, ciphertext, key_id as "keyId" from alert_secrets where area_id = ${tx.area} and alert = ${alert} and way = ${way} and (good_until is null or good_until > ${now}) order by number desc`
  return rows.map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}

/** Which ways have one, and who gave it. Never the secret. */
export async function listAlertSecrets(tx: AreaTx, now: Date): Promise<AlertSecretRow[]> {
  return all(await sqlOf(tx)<AlertSecretRow>`
    select s.alert, s.way, s.changed_by as "changedBy", shown_name(p) as "changedByName", s.changed_at as "changedAt",
      (select max(o.good_until) from alert_secrets o where o.area_id = s.area_id and o.alert = s.alert and o.way = s.way and o.good_until > ${now}) as "oldUntil"
    from alert_secrets s join people p on p.id = s.changed_by where s.area_id = ${tx.area} and s.good_until is null order by s.alert, s.way`)
}

/** An alert does not go this way any more: its secrets go with it. Gives how many ways lost theirs. */
export async function dropAlertSecrets(tx: AreaTx, alert: string, stay: readonly string[]): Promise<number> {
  const rows = await sqlOf(tx)<{ way: string }>`
    delete from alert_secrets where area_id = ${tx.area} and alert = ${alert} and way not in (select jsonb_array_elements_text(${JSON.stringify(stay)}::text::jsonb)) returning way`
  return new Set(rows.map(({ way }) => way)).size
}

export interface EncryptedAlertSecret extends Encrypted {
  alert: string
  way: string
  number: number
}

export async function takeAlertSecrets(tx: AreaTx, { keys, after, limit }: TakeOptions & { after: Pick<EncryptedAlertSecret, 'alert' | 'way' | 'number'> | null }): Promise<EncryptedAlertSecret[]> {
  const rows = await sqlOf(tx)<EncryptedAlertSecret>`
    select alert, way, number, ciphertext, key_id as "keyId" from alert_secrets
    where area_id = ${tx.area} and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb)) and (alert, way, number) > (${after?.alert ?? ''}, ${after?.way ?? ''}, ${after?.number ?? 0})
    order by alert, way, number limit ${limit} for no key update skip locked`
  return rows.map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}

export async function putAlertSecretKey(tx: AreaTx, { alert, way, number, ciphertext, keyId }: EncryptedAlertSecret): Promise<void> {
  await sqlOf(tx)`update alert_secrets set ciphertext = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and alert = ${alert} and way = ${way} and number = ${number}`
}

// --- The numbers ------------------------------------------------------------------------------------------------------------------------------

/** Whose runs: of the area, of a package, or those in which an agent of it has worked. */
export interface AlertRuns {
  package?: string | undefined
  agent?: string | undefined
}

/**
 * The runs `r` with their facts `f` that count: no test, and none whose record was deleted. Of an area, those by which a schedule calls a web address are left out:
 * hundreds of good ones in a day would hide that every tenth run of an agent fails, and they have an alert of their own (`listCallsWrong`).
 */
const ofReal = (tx: AreaTx, { package: name, agent }: AlertRuns) => {
  const part = partOf(tx)
  return part`r.area_id = ${tx.area} and r.record_deleted_by is null and not r.is_test ${name === undefined ? part`and r.package <> 'call._'` : part`and r.package = ${name}`} ${agent === undefined ? part`` : part`and f.uses @> array['agent:' || ${agent}::text]`}`
}

/** Of the runs that ended after `from`, how many failed. One that a person canceled is neither, and so is one that failed and is tried again. `most`: the workflow with the most of them. */
export async function countFailedRuns(tx: AreaTx, whose: AlertRuns, { from, to }: { from: Date; to: Date }): Promise<{ ended: number; failed: number; most: { package: string; workflow: string } | null }> {
  const rows = await sqlOf(tx)<{ package: string; workflow: string; ended: number; failed: number }>`
    select r.package, r.workflow, count(*)::int as ended, (count(*) filter (where r.state in (select jsonb_array_elements_text(${JSON.stringify(BAD_RUN_STATES)}::text::jsonb))))::int as failed
    from runs r join run_facts f on f.area_id = r.area_id and f.run_id = r.id
    where ${ofReal(tx, whose)} and r.ended_at > ${from} and r.ended_at <= ${to} and r.state <> 'canceled' and not ${isTriedAgain(tx)}
    group by r.package, r.workflow order by failed desc, r.package, r.workflow`
  const [first] = rows
  return { ended: rows.reduce((sum, row) => sum + row.ended, 0), failed: rows.reduce((sum, row) => sum + row.failed, 0), most: first && first.failed > 0 ? { package: first.package, workflow: first.workflow } : null }
}

export interface SlowRuns {
  package: string
  workflow: string
  runs: number
  /** How long the slowest has worked, without the times at which it waited. */
  slowestMs: number
}

/** The runs that work for longer than `limitMs` now, or did so and ended after `from`. */
export async function listSlowRuns(tx: AreaTx, whose: AlertRuns, { from, now, limitMs }: { from: Date; now: Date; limitMs: number }): Promise<SlowRuns[]> {
  const worked = partOf(tx)`(case when f.working_since is null then f.worked_ms else f.worked_ms + ms_since(f.working_since, ${now}) end)`
  return (await sqlOf(tx)<Omit<SlowRuns, 'slowestMs'> & { slowestMs: string }>`
    select r.package, r.workflow, count(*)::int as runs, max(${worked})::text as "slowestMs"
    from runs r join run_facts f on f.area_id = r.area_id and f.run_id = r.id
    where ${ofReal(tx, whose)} and (r.ended_at is null or r.ended_at > ${from}) and r.created_at <= ${now} and ${worked} > ${limitMs}::bigint
    group by r.package, r.workflow order by r.package, r.workflow`).map((row) => ({ ...row, slowestMs: Number(row.slowestMs) }))
}

/** What the models cost from this day on, in US dollars, as the page Cost adds it up. */
export async function sumCostSince(tx: AreaTx, { package: name, agent }: AlertRuns, from: string): Promise<Decimal> {
  const part = partOf(tx)
  return one(await sqlOf(tx)<{ usd: Decimal }>`
    select trim_scale(coalesce(sum(d.usd), 0))::text as usd from usage_days d join usage_lines l on l.area_id = d.area_id and l.id = d.line
    where d.area_id = ${tx.area} and d.day >= ${from}::text::date ${name === undefined ? part`` : part`and l.package = ${name}`} ${agent === undefined ? part`` : part`and l.agent = ${agent}`}`)!.usd
}

export interface WaitingApprovals {
  /** Whose turn it is. */
  role: string
  waiting: number
  /** Since when the first one waits. */
  since: Date
}

/** The approvals that nobody has decided, for each role that was asked. One whose stand-in was asked waits for that role too. */
export async function listWaitingApprovals(tx: AreaTx): Promise<WaitingApprovals[]> {
  return all(await sqlOf(tx)<WaitingApprovals>`
    select asked.role, count(*)::int as waiting, min(a.created_at) as since
    from approvals a cross join lateral (select a.role union select a.stand_in_role where a.stand_in_role is not null and a.stand_in_asked_at is not null) asked (role)
    where a.area_id = ${tx.area} and a.state = 'open' and a.goes_at is null and a.counts_at is null group by asked.role order by asked.role`)
}

/** The schedules that should have started a run and did not. `title`: what the area calls it. Null: it has the name of its package. */
export async function listLateSchedules(tx: AreaTx, now: Date): Promise<Array<{ id: string; title: string | null; package: string; workflow: string; since: Date }>> {
  return all(await sqlOf(tx)<{ id: string; title: string | null; package: string; workflow: string; since: Date }>`
    select id, by_area ->> 'title' as title, package, workflow, next_at as since from triggers where area_id = ${tx.area} and next_at < ${now} and paused_at is null order by id`)
}

/** The runs that wait for their turn. */
export async function countQueuedRuns(tx: AreaTx): Promise<number> {
  return one(await sqlOf(tx)<{ n: number }>`select count(*)::int as n from runs where area_id = ${tx.area} and ended_at is null and state = 'queued' and not is_test`)!.n
}

/** Actions of which nobody can say whether they happened. Null: there are none. */
export async function getUnknownActions(tx: AreaTx): Promise<{ open: number; since: Date } | null> {
  const row = one(await sqlOf(tx)<{ open: number; since: Date | null }>`select count(*)::int as open, min(claimed_at) as since from action_attempts where area_id = ${tx.area} and state = 'unknown'`)
  return row?.since ? { open: row.open, since: row.since } : null
}

export interface EndingThing {
  /** The code of the entry on the page Problems. */
  code: string
  about: Record<string, string>
  /** Null: the entry does not say it. */
  until: Date | null
}

/**
 * Certificates, secrets, keys and models whose end is near or over, as the page Problems has them, and the agents and workflows whose last day comes before `before`:
 * their entry there stays until somebody takes note of it, also when they have a new last day.
 */
export async function listEndingThings(tx: AreaTx, before: Date): Promise<EndingThing[]> {
  const rows = await sqlOf(tx)<Omit<EndingThing, 'about'> & { about: string }>`
    select t.code, (case when t.code = 'key.ends_soon' then jsonb_build_object('key', coalesce(k.name, t.about ->> 'key')) else t.about - 'state' - 'until' end)::text as about,
      coalesce((t.about ->> 'until')::timestamptz, k.ends_at) as until
    from troubles t left join access_keys k on t.code = 'key.ends_soon' and k.area_id = t.area_id and k.id = t.about ->> 'key'
    where t.area_id = ${tx.area} and t.code in ('connection.secret_ends', 'connection.certificate_ends', 'key.ends_soon', 'release.key_ends_soon', 'model.ends_soon', 'secret.renew_soon', 'channel.certificate_ends', 'model.certificate_ends', 'event_address.certificate_ends', 'settings.ends_soon')
    union all
    select 'identity.ends_soon', jsonb_build_object('package', i.package, i.kind, i.id)::text, (i.until + 1)::timestamp at time zone a.time_zone
    from identities i join areas a on a.id = i.area_id where i.area_id = ${tx.area} and i.until is not null and (i.until + 1)::timestamp at time zone a.time_zone < ${before}
    order by 1, 2`
  return rows.map((row) => ({ ...row, about: JSON.parse(row.about) as EndingThing['about'] }))
}

/** Of several programs, one asks a connection whether it answers. False: another one does, or did a moment ago, or the connection is gone. */
export async function takeAlertLook(tx: AreaTx, connection: string, { now, next }: { now: Date; next: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    insert into alert_looks (area_id, connection, look_at) select area_id, name, ${next} from connections where area_id = ${tx.area} and name = ${connection}
    on conflict (area_id, connection) do update set look_at = excluded.look_at where alert_looks.look_at <= ${now} returning connection`).length > 0
}
