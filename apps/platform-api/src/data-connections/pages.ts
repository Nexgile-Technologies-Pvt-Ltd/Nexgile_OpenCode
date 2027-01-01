/** WIS-5 (#2367): kept answers and what is asked by the clock, in the database of the platform (migration 0733_data_pages.sql says what the rows mean). */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import type { DataAnswerCard, DataAnswerLook, DataGoesTo, DataPageOpens, DataSchedule, DataWhen } from '@nexgile/platform-client'
import { nextCronTime } from '@nexgile/shared/automations/cron-next'
import { textArray } from '../modules/directory/store.ts'
import { type Asker, isOpenFor, like } from './store.ts'

const json = (value: unknown): string => JSON.stringify(value)

/** What of a card is kept: its numbers, and no value that another system has. The statements, what was said about the rows and the notes stand beside it, so that they are those of the page. */
export type KeptCard = Omit<DataAnswerCard, 'statement' | 'look' | 'notes' | 'differs'>
export const keptOf = ({ statement: _, look: __, notes: ___, differs: ____, ...card }: DataAnswerCard): KeptCard => ({ ...card, check: { ...card.check, statement: null } })

export interface PageRow {
  id: string
  connection: { id: string; name: string }
  title: string
  statement: string
  checkStatement: string | null
  look: DataAnswerLook
  noteIds: string[]
  opensWith: DataPageOpens
  kept: KeptCard
  keptRules: string
  keptAt: Date
  createdBy: { id: string | null; name: string | null }
  workspaceId: string | null
  sessionId: string | null
  version: number
  createdAt: Date
  updatedAt: Date
  /** The orders by the clock of whoever looks, and of the others. */
  mine: number
  others: number
}
export type PageEntryRow = Omit<PageRow, 'statement' | 'checkStatement' | 'look' | 'noteIds' | 'kept' | 'keptRules' | 'workspaceId' | 'sessionId'>

const entryColumns = (tx: OrgTx, userId: string | null): SqlFragment => tx.fragment`
  p.id, jsonb_build_object('id', c.id, 'name', c.name) as connection, p.title, p.opens_with as "opensWith", p.kept_at as "keptAt", jsonb_build_object('id', p.created_by, 'name', (select u.display_name from users u where u.id = p.created_by)) as "createdBy",
  p.version, p.created_at as "createdAt", p.updated_at as "updatedAt",
  (select count(*)::int from data_schedules s where s.org_id = p.org_id and s.page_id = p.id and s.person_id = ${userId}::uuid and s.paused is null) as mine,
  (select count(*)::int from data_schedules s where s.org_id = p.org_id and s.page_id = p.id and s.person_id is distinct from ${userId}::uuid) as others`
const FROM = (tx: OrgTx): SqlFragment => tx.fragment`data_pages p join data_connections c on c.org_id = p.org_id and c.id = p.connection_id`

/** Null: there is none, or its database is not open for them. */
export async function pageById(tx: OrgTx, id: string, asker: Asker, { lock = false } = {}): Promise<PageRow | null> {
  if (lock) await tx.named('data.page_lock')`select 1 from data_pages where org_id = ${tx.orgId} and id = ${id} for update`
  const [row] = await tx.named('data.page')<PageRow>`
    select ${entryColumns(tx, asker.userId)}, p.statement, p.check_statement as "checkStatement", p.look, p.note_ids::text[] as "noteIds", p.kept, p.kept_rules as "keptRules", p.workspace_id as "workspaceId", p.session_id as "sessionId"
    from ${FROM(tx)} where p.org_id = ${tx.orgId} and p.id = ${id} and ${isOpenFor(tx, asker)}`
  return row ? { ...row } : null
}

export async function pageOfPages(tx: OrgTx, { asker, query, connectionId, before, limit }: { asker: Asker; query?: string; connectionId?: string; before?: string; limit: number }): Promise<PageEntryRow[]> {
  const words = (query ?? '').split(/\s+/).filter(Boolean).slice(0, 10).map(like)
  const rows = await tx.named('data.pages')<PageEntryRow>`
    select ${entryColumns(tx, asker.userId)} from ${FROM(tx)}
    where p.org_id = ${tx.orgId} and ${isOpenFor(tx, asker)} and (${connectionId ?? null}::uuid is null or p.connection_id = ${connectionId ?? null}::uuid) and (p.title || ' ' || c.name) ilike all (${textArray(words)}::text[])
      and (${before ?? null}::uuid is null or p.id < ${before ?? null}::uuid) order by p.id desc limit ${limit}`
  return rows.map((row) => ({ ...row }))
}

export const lockPages = (tx: OrgTx) => tx.named('data.pages_lock')`select pg_advisory_xact_lock(hashtextextended(${`data-pages:${tx.orgId}`}, 0))`
export const countPages = async (tx: OrgTx): Promise<number> => (await tx.named('data.pages_count')<{ n: number }>`select count(*)::int as n from data_pages where org_id = ${tx.orgId}`)[0]!.n
/** Whoever kept it, whatever they may see. Null: nobody has this id. */
export const keeperOf = async (tx: OrgTx, id: string): Promise<{ createdBy: string | null } | null> => (await tx.named('data.page_keeper')<{ createdBy: string | null }>`select created_by as "createdBy" from data_pages where org_id = ${tx.orgId} and id = ${id}`)[0] ?? null

export interface NewPage extends Pick<PageRow, 'id' | 'title' | 'statement' | 'checkStatement' | 'look' | 'opensWith' | 'kept' | 'keptRules' | 'workspaceId' | 'sessionId'> {
  connectionId: string
  noteIds: readonly string[]
  createdBy: string
  at: Date
}
export async function insertPage(tx: OrgTx, page: NewPage): Promise<void> {
  await tx.named('data.page_in')`
    insert into data_pages (org_id, id, connection_id, title, statement, check_statement, look, note_ids, opens_with, kept, kept_rules, kept_at, created_by, workspace_id, session_id, created_at, updated_at)
    values (${tx.orgId}, ${page.id}, ${page.connectionId}, ${page.title}, ${page.statement}, ${page.checkStatement}, ${json(page.look)}::text::jsonb, ${textArray(page.noteIds)}::uuid[], ${page.opensWith}, ${json(page.kept)}::text::jsonb,
      ${page.keptRules}, ${page.at}, ${page.createdBy}, ${page.workspaceId}, ${page.sessionId}, ${page.at}, ${page.at})`
}
export async function updatePage(tx: OrgTx, id: string, to: { title: string; opensWith: DataPageOpens; at: Date }): Promise<void> {
  await tx.named('data.page_update')`update data_pages set title = ${to.title}, opens_with = ${to.opensWith}, version = version + 1, updated_at = ${to.at} where org_id = ${tx.orgId} and id = ${id}`
}
export async function keepNumbers(tx: OrgTx, id: string, to: { kept: KeptCard; keptRules: string; at: Date }): Promise<void> {
  await tx.named('data.page_numbers')`update data_pages set kept = ${json(to.kept)}::text::jsonb, kept_rules = ${to.keptRules}, kept_at = ${to.at}, version = version + 1, updated_at = ${to.at} where org_id = ${tx.orgId} and id = ${id}`
}
export const deletePage = (tx: OrgTx, id: string) => tx.named('data.page_out')`delete from data_pages where org_id = ${tx.orgId} and id = ${id}`

/** Whether somebody may look into a workspace: its chats and what was asked in them. Into one that is deleted nobody can. */
export async function seesWorkspace(tx: OrgTx, workspaceId: string, userId: string): Promise<boolean> {
  const rows = await tx.named('data.sees_workspace')`
    select 1 from memberships m join workspaces pw on pw.org_id = m.org_id and pw.id = ${workspaceId} left join workspace_access a on a.workspace_id = pw.id and a.user_id = m.user_id
    where m.org_id = ${tx.orgId} and m.user_id = ${userId}::uuid and pw.desired_state <> 'deleted' and (pw.kind <> 'interactive' or a.role is not null)`
  return rows.length > 0
}

// ── by the clock ────────────────────────────────────────────────────────────

export type WhenAway = DataSchedule['whenAway']
export type Pause = NonNullable<DataSchedule['paused']>
export interface ScheduleRow {
  id: string
  pageId: string
  personId: string
  days: number[] | null
  monthDay: number | null
  minute: number
  timeZone: string
  goesTo: 'me' | 'chat' | 'channel'
  programId: string | null
  roomId: string | null
  whenAway: WhenAway
  paused: Pause | null
  nextAt: Date | null
  version: number
  createdAt: Date
}

export const whenOf = ({ days, monthDay }: Pick<ScheduleRow, 'days' | 'monthDay'>): DataWhen => (days !== null ? { days } : { monthDay: monthDay! })
export const minuteOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
export const timeOf = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
/** The next time after `from`, by the clock of the time zone: also over the nights in which the clocks change. */
export function nextTime({ days, monthDay, minute, timeZone }: Pick<ScheduleRow, 'days' | 'monthDay' | 'minute' | 'timeZone'>, from: Date): Date {
  const next = nextCronTime(`${minute % 60} ${Math.floor(minute / 60)} ${monthDay ?? '*'} * ${days ? days.map((day) => day % 7).join(',') : '*'}`, timeZone, from)
  // each month has a 28th and each week a Monday, so there is always a next time
  if (!next) throw new Error('There is no next time for this schedule.')
  return next
}

const scheduleColumns = (tx: Tx): SqlFragment => tx.fragment`
  s.id, s.page_id as "pageId", s.person_id as "personId", s.days, s.month_day as "monthDay", s.minute, s.time_zone as "timeZone", s.goes_to as "goesTo", s.program_id as "programId", s.room_id as "roomId", s.when_away as "whenAway", s.paused,
  s.next_at as "nextAt", s.version, s.created_at as "createdAt"`

export async function scheduleById(tx: OrgTx, id: string, { lock = false } = {}): Promise<ScheduleRow | null> {
  const [row] = await tx.named('data.schedule')<ScheduleRow>`select ${scheduleColumns(tx)} from data_schedules s where s.org_id = ${tx.orgId} and s.id = ${id} ${lock ? tx.fragment`for update` : tx.fragment``}`
  return row ? { ...row } : null
}
export async function schedulesOf(tx: OrgTx, pageId: string, personId: string): Promise<ScheduleRow[]> {
  const rows = await tx.named('data.schedules')<ScheduleRow>`select ${scheduleColumns(tx)} from data_schedules s where s.org_id = ${tx.orgId} and s.page_id = ${pageId} and s.person_id = ${personId} order by s.created_at, s.id`
  return rows.map((row) => ({ ...row }))
}
export async function countSchedules(tx: OrgTx, pageId: string, personId: string): Promise<{ ofPage: number; ofPerson: number }> {
  await tx.named('data.schedules_lock')`select pg_advisory_xact_lock(hashtextextended(${`data-schedules:${tx.orgId}:${personId}`}, 0))`
  const [row] = await tx.named('data.schedules_count')<{ ofPage: number; ofPerson: number }>`select count(*) filter (where page_id = ${pageId})::int as "ofPage", count(*)::int as "ofPerson" from data_schedules where org_id = ${tx.orgId} and person_id = ${personId}`
  return row!
}
export async function insertSchedule(tx: OrgTx, row: Omit<ScheduleRow, 'version' | 'createdAt' | 'paused'>, at: Date): Promise<void> {
  await tx.named('data.schedule_in')`
    insert into data_schedules (org_id, id, page_id, person_id, days, month_day, minute, time_zone, goes_to, program_id, room_id, when_away, next_at, created_at, updated_at)
    values (${tx.orgId}, ${row.id}, ${row.pageId}, ${row.personId}, ${daysText(row.days)}::smallint[], ${row.monthDay}, ${row.minute}, ${row.timeZone}, ${row.goesTo}, ${row.programId}, ${row.roomId}, ${row.whenAway}, ${row.nextAt}, ${at}, ${at})`
}
export async function updateSchedule(tx: OrgTx, row: Omit<ScheduleRow, 'version' | 'createdAt' | 'pageId' | 'personId'>, at: Date): Promise<void> {
  await tx.named('data.schedule_update')`
    update data_schedules set days = ${daysText(row.days)}::smallint[], month_day = ${row.monthDay}, minute = ${row.minute}, time_zone = ${row.timeZone}, goes_to = ${row.goesTo}, program_id = ${row.programId}, room_id = ${row.roomId}, when_away = ${row.whenAway},
      paused = ${row.paused}, next_at = ${row.nextAt}, version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${row.id}`
}
const daysText = (days: readonly number[] | null): string | null => days && `{${[...new Set(days)].sort((a, b) => a - b).join(',')}}`
export const setNext = (tx: OrgTx, id: string, next: Date) => tx.named('data.schedule_next')`update data_schedules set next_at = ${next} where org_id = ${tx.orgId} and id = ${id}`
export const pauseSchedule = (tx: OrgTx, id: string, paused: Pause, at: Date) => tx.named('data.schedule_pause')`
  update data_schedules set paused = ${paused}, next_at = null, version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${id} and paused is null`
export const deleteSchedule = (tx: OrgTx, id: string) => tx.named('data.schedule_out')`delete from data_schedules where org_id = ${tx.orgId} and id = ${id}`

// ── the times that were due ─────────────────────────────────────────────────

export type RunState = 'waiting' | 'sent' | 'left_out' | 'failed'
export interface RunRow {
  id: string
  scheduleId: string
  dueAt: Date
  state: RunState
  reason: string | null
  message: string | null
  tries: number
  heldBy: string | null
  heldUntil: Date | null
  nextTryAt: Date | null
  toldAwayAt: Date | null
  endedAt: Date | null
  /** CMP-7: the moment of the version of the company map with which it was worked out. */
  mapVersionAt: Date | null
}
const runColumns = (tx: Tx): SqlFragment => tx.fragment`
  r.id, r.schedule_id as "scheduleId", r.due_at as "dueAt", r.state, r.reason, r.message, r.tries, r.held_by as "heldBy", r.held_until as "heldUntil", r.next_try_at as "nextTryAt", r.told_away_at as "toldAwayAt", r.ended_at as "endedAt", r.map_version_at as "mapVersionAt"`

export interface DueSchedule {
  orgId: string
  id: string
}
/** Those where something can be due, also of an order that was paused while it waited. */
export const organisationsWithOrders = async (tx: Tx): Promise<string[]> =>
  (await tx.named('data.schedule_orgs')<{ id: string }>`select org_id as id from data_schedules where next_at is not null union select org_id from data_schedule_runs where state = 'waiting'`).map(({ id }) => id)
export async function dueSchedules(tx: Tx, orgIds: readonly string[], at: Date, limit: number): Promise<DueSchedule[]> {
  return [...(await tx.named('data.schedules_due')<DueSchedule>`select org_id as "orgId", id from data_schedules where next_at <= ${at} and org_id = any(${textArray(orgIds)}::uuid[]) order by next_at limit ${limit}`)]
}
/** Those that wait for their next try, and those whose worker is gone. */
export async function waitingRuns(tx: Tx, orgIds: readonly string[], at: Date, limit: number): Promise<DueSchedule[]> {
  return [...(await tx.named('data.runs_waiting')<DueSchedule>`
    select org_id as "orgId", id from data_schedule_runs where state = 'waiting' and next_try_at <= ${at} and (held_until is null or held_until < ${at}) and org_id = any(${textArray(orgIds)}::uuid[]) order by next_try_at limit ${limit}`)]
}
/** Null: this time stands there already. */
export async function insertRun(tx: OrgTx, run: { scheduleId: string; dueAt: Date; at: Date; leftOut?: string }): Promise<string | null> {
  const { leftOut = null } = run
  const [row] = await tx.named('data.run_in')<{ id: string }>`
    insert into data_schedule_runs (org_id, id, schedule_id, due_at, state, reason, next_try_at, ended_at, created_at)
    values (${tx.orgId}, ${Bun.randomUUIDv7()}, ${run.scheduleId}, ${run.dueAt}, ${leftOut === null ? 'waiting' : 'left_out'}, ${leftOut}, ${leftOut === null ? run.at : null}, ${leftOut === null ? null : run.at}, ${run.at})
    on conflict (org_id, schedule_id, due_at) do nothing returning id`
  return row?.id ?? null
}
export async function runsOf(tx: OrgTx, scheduleIds: readonly string[], most: number): Promise<Map<string, RunRow[]>> {
  if (scheduleIds.length === 0) return new Map()
  const rows = await tx.named('data.runs')<RunRow>`
    select r.* from unnest(${textArray(scheduleIds)}::uuid[]) as s(id) cross join lateral (select ${runColumns(tx)} from data_schedule_runs r where r.org_id = ${tx.orgId} and r.schedule_id = s.id order by r.due_at desc limit ${most}) r order by r."dueAt" desc`
  return Map.groupBy(rows.map((row) => ({ ...row })), ({ scheduleId }) => scheduleId)
}
export async function runById(tx: OrgTx, id: string, { lock = false } = {}): Promise<RunRow | null> {
  const [row] = await tx.named('data.run')<RunRow>`select ${runColumns(tx)} from data_schedule_runs r where r.org_id = ${tx.orgId} and r.id = ${id} ${lock ? tx.fragment`for update` : tx.fragment``}`
  return row ? { ...row } : null
}
export async function holdRun(tx: OrgTx, id: string, by: string, until: Date, { asked, checked, mapVersion }: { asked: string; checked: string; mapVersion: string | null }): Promise<void> {
  await tx.named('data.run_hold')`
    update data_schedule_runs set held_by = ${by}, held_until = ${until}, tries = tries + 1, question_id = ${asked}, check_question_id = ${checked}, map_version_at = ${mapVersion}::timestamptz where org_id = ${tx.orgId} and id = ${id}`
}
/** Until its next try. `told`: the person knows by now that it comes later. */
export async function runWaits(tx: OrgTx, id: string, to: { next: Date; reason: string; message: string | null; told: Date | null }): Promise<void> {
  await tx.named('data.run_waits')`
    update data_schedule_runs set held_by = null, held_until = null, next_try_at = ${to.next}, reason = ${to.reason}, message = ${to.message?.slice(0, 2_000) ?? null}, told_away_at = coalesce(told_away_at, ${to.told}::timestamptz) where org_id = ${tx.orgId} and id = ${id}`
}
export async function runEnds(tx: OrgTx, id: string, to: { state: Exclude<RunState, 'waiting'>; reason: string | null; message: string | null; at: Date }): Promise<void> {
  await tx.named('data.run_ends')`
    update data_schedule_runs set state = ${to.state}, reason = ${to.reason}, message = ${to.message?.slice(0, 2_000) ?? null}, held_by = null, held_until = null, next_try_at = null, ended_at = ${to.at} where org_id = ${tx.orgId} and id = ${id}`
}
/** What waits of an order that is paused goes no further. */
export const leaveOutWaiting = (tx: OrgTx, scheduleId: string, at: Date) => tx.named('data.runs_left_out')`
  update data_schedule_runs set state = 'left_out', reason = 'paused', held_by = null, held_until = null, next_try_at = null, ended_at = ${at} where org_id = ${tx.orgId} and schedule_id = ${scheduleId} and state = 'waiting'`
export async function dropOldRuns(tx: Tx, before: Date, limit: number): Promise<number> {
  return (await tx.named('data.runs_drop')`delete from data_schedule_runs where (org_id, id) in (select org_id, id from data_schedule_runs where created_at < ${before} and state <> 'waiting' order by created_at limit ${limit}) returning 1`).length
}

// ── where it goes ───────────────────────────────────────────────────────────

export interface Room {
  id: string
  name: string | null
  program: string
  programId: string
  outsideId: string
  isPrivate: boolean
}
/** Channels that the bot is in now, without those that another company reads too. */
export async function roomsFor(tx: OrgTx, { seesPrivate, id, limit }: { seesPrivate: boolean; id?: string; limit: number }): Promise<Room[]> {
  const rows = await tx.named('data.rooms')<Room>`
    select r.id, r.name, p.name as program, r.program_id as "programId", r.outside_id as "outsideId", r.is_private as "isPrivate" from cowork_chat_rooms r join cowork_chat_programs p on p.org_id = r.org_id and p.id = r.program_id
    where r.org_id = ${tx.orgId} and r.is_there and not r.is_archived and not r.is_shared and (${seesPrivate} or not r.is_private) and (${id ?? null}::uuid is null or r.id = ${id ?? null}::uuid) order by lower(coalesce(r.name, '')), r.id limit ${limit}`
  return rows.map((row) => ({ ...row }))
}
export interface OwnChat {
  accountId: string
  programId: string
  name: string
}
export async function chatsOf(tx: OrgTx, userId: string): Promise<{ chats: OwnChat[]; canLink: boolean }> {
  const rows = await tx.named('data.chats')<{ programId: string; name: string; accountId: string | null }>`
    select p.id as "programId", p.name, a.id as "accountId" from cowork_chat_programs p left join cowork_chat_accounts a on a.org_id = p.org_id and a.program_id = p.id and a.user_id = ${userId}::uuid and a.stranger is null
    where p.org_id = ${tx.orgId} order by lower(p.name), p.id limit 50`
  return { chats: rows.flatMap(({ accountId, programId, name }) => (accountId === null ? [] : [{ accountId, programId, name }])), canLink: rows.some(({ accountId }) => accountId === null) }
}
export async function goesToOf(tx: OrgTx, rows: readonly ScheduleRow[]): Promise<Map<string, DataGoesTo>> {
  const names = await tx.named('data.goes_to')<{ id: string; name: string | null; program: string | null }>`
    select id, name, null as program from cowork_chat_programs where org_id = ${tx.orgId} and id = any(${textArray(rows.flatMap(({ programId }) => programId ?? []))}::uuid[])
    union all select r.id, r.name, p.name from cowork_chat_rooms r join cowork_chat_programs p on p.org_id = r.org_id and p.id = r.program_id where r.org_id = ${tx.orgId} and r.id = any(${textArray(rows.flatMap(({ roomId }) => roomId ?? []))}::uuid[])`
  const byId = new Map(names.map((one) => [one.id, one]))
  return new Map(rows.map((row): [string, DataGoesTo] => {
    if (row.goesTo === 'me') return [row.id, { to: 'me' }]
    const found = byId.get(row.programId ?? row.roomId ?? '')
    if (row.goesTo === 'chat') return [row.id, { to: 'chat', program: found ? { id: found.id, name: found.name ?? '' } : null }]
    return [row.id, { to: 'channel', room: found ? { id: found.id, name: found.name, program: found.program ?? '' } : null }]
  }))
}
