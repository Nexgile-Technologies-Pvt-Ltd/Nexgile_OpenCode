/**
 * WIS-5 (#2367): kept answers and what is asked by the clock, in the database of the platform (migration 0733_data_pages.sql says what the rows mean).
 *
 * USE-3 (#2467): a page over the company map (0839_data_pages_of_the_map.sql) has no connection of its own. It is there for whoever may ask every source that it reached, and sees every entry of the
 * map that it goes by; and while the map is switched off it is there for nobody.
 */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import type { DataAnswerCard, DataAnswerLook, DataGoesTo, DataPageOpens, DataSchedule, DataWhen } from '@nexgile/platform-client'
import { nextCronTime } from '@nexgile/shared/automations/cron-next'
import { isOpenOrg } from '../authz/halted.ts'
import { textArray } from '../modules/directory/store.ts'
import { isUseOpen, type OpenSources } from '../company-map/access.ts'
import { type Asker, isOpenFor, like } from './store.ts'

const json = (value: unknown): string => JSON.stringify(value)

/** What of a card is kept: its numbers, and no value that another system has. The statements, what was said about the rows and the notes stand beside it, so that they are those of the page. */
export type KeptCard = Omit<DataAnswerCard, 'statement' | 'look' | 'notes' | 'differs'>
export const keptOf = ({ statement: _, look: __, notes: ___, differs: ____, ...card }: DataAnswerCard): KeptCard => ({ ...card, check: { ...card.check, statement: null } })

/** `map`: the sources of the company map that this person may ask. Null while it is switched off. */
export interface PageAsker extends Asker { map: OpenSources | null }
type Source = { id: string; name: string }
/** What a source was asked for the kept numbers, by the id of its connection. */
export type KeptAsked = Record<string, string[]>

export interface PageRow {
  id: string
  /** Null: it is one over the company map. */
  connection: Source | null
  /** Of a page over the map: those that it reached when it was asked last, and that are still there. */
  sources: Source[]
  title: string
  statement: string
  checkStatement: string | null
  look: DataAnswerLook
  noteIds: string[]
  opensWith: DataPageOpens
  kept: KeptCard
  keptRules: string
  keptAt: Date
  keptAsked: KeptAsked | null
  /** Of a page over the map: the moment of the version with which it was made. */
  mapVersionAt: Date | null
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
export type PageEntryRow = Omit<PageRow, 'statement' | 'checkStatement' | 'look' | 'noteIds' | 'kept' | 'keptRules' | 'keptAsked' | 'mapVersionAt' | 'workspaceId' | 'sessionId'>

const entryColumns = (tx: OrgTx, userId: string | null): SqlFragment => tx.fragment`
  p.id, case when c.id is null then null else jsonb_build_object('id', c.id, 'name', c.name) end as connection,
  coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) order by lower(o.name), o.id) from data_connections o where o.org_id = p.org_id and o.id = any(p.source_ids)), '[]'::jsonb) as sources, p.title, p.opens_with as "opensWith", p.kept_at as "keptAt", jsonb_build_object('id', p.created_by, 'name', (select u.display_name from users u where u.id = p.created_by)) as "createdBy",
  p.version, p.created_at as "createdAt", p.updated_at as "updatedAt",
  (select count(*)::int from data_schedules s where s.org_id = p.org_id and s.page_id = p.id and s.person_id = ${userId}::uuid and s.paused is null) as mine,
  (select count(*)::int from data_schedules s where s.org_id = p.org_id and s.page_id = p.id and s.person_id is distinct from ${userId}::uuid) as others`
const FROM = (tx: OrgTx): SqlFragment => tx.fragment`data_pages p left join data_connections c on c.org_id = p.org_id and c.id = p.connection_id`
/**
 * The condition that a page `p` is there for somebody. One over the map is there when each of its sources is open for them, and each entry that it goes by. Of a source that was taken away nobody
 * can say any more who might ask it, so the page is left to whoever made it and whoever looks after the connections.
 */
export const isPageOpen = (tx: OrgTx, { map, ...asker }: PageAsker): SqlFragment => {
  const ofOne = tx.fragment`(p.connection_id is not null and exists (select 1 from data_connections c where c.org_id = p.org_id and c.id = p.connection_id and ${isOpenFor(tx, asker)}))`
  if (map === null) return ofOne
  const isLeft = asker.readers ? tx.fragment`false` : asker.manages ? tx.fragment`true` : tx.fragment`(p.created_by is not null and p.created_by = ${asker.userId}::uuid)`
  return tx.fragment`(${ofOne} or (p.connection_id is null
    and not exists (select 1 from unnest(p.source_ids) source(id) left join data_connections c on c.org_id = p.org_id and c.id = source.id where not case when c.id is null then ${isLeft} else ${isOpenFor(tx, asker)} end)
    and ${isUseOpen(tx, map, 'answer', tx.fragment`p.id::text`)}))`
}

/** Null: there is none, or its database is not open for them. */
export async function pageById(tx: OrgTx, id: string, asker: PageAsker, { lock = false } = {}): Promise<PageRow | null> {
  if (lock) await tx.named('data.page_lock')`select 1 from data_pages where org_id = ${tx.orgId} and id = ${id} for update`
  const [row] = await tx.named('data.page')<PageRow>`
    select ${entryColumns(tx, asker.userId)}, p.statement, p.check_statement as "checkStatement", p.look, p.note_ids::text[] as "noteIds", p.kept, p.kept_rules as "keptRules", p.kept_asked as "keptAsked", p.map_version_at as "mapVersionAt", p.workspace_id as "workspaceId", p.session_id as "sessionId"
    from ${FROM(tx)} where p.org_id = ${tx.orgId} and p.id = ${id} and ${isPageOpen(tx, asker)}`
  return row ? { ...row } : null
}

export async function pageOfPages(tx: OrgTx, { asker, query, connectionId, isOfDatabase = false, before, limit }: { asker: PageAsker; query?: string; connectionId?: string; isOfDatabase?: boolean; before?: string; limit: number }): Promise<PageEntryRow[]> {
  const words = (query ?? '').split(/\s+/).filter(Boolean).slice(0, 10).map(like)
  const rows = await tx.named('data.pages')<PageEntryRow>`
    select ${entryColumns(tx, asker.userId)} from ${FROM(tx)}
    where p.org_id = ${tx.orgId} and ${isPageOpen(tx, asker)} and (${connectionId ?? null}::uuid is null or p.connection_id = ${connectionId ?? null}::uuid or ${connectionId ?? null}::uuid = any(p.source_ids)) and (${!isOfDatabase} or p.connection_id is not null)
      and (p.title || ' ' || coalesce(c.name, (select string_agg(o.name, ' ') from data_connections o where o.org_id = p.org_id and o.id = any(p.source_ids)), '')) ilike all (${textArray(words)}::text[])
      and (${before ?? null}::uuid is null or p.id < ${before ?? null}::uuid) order by p.id desc limit ${limit}`
  return rows.map((row) => ({ ...row }))
}

export const lockPages = (tx: OrgTx) => tx.named('data.pages_lock')`select pg_advisory_xact_lock(hashtextextended(${`data-pages:${tx.orgId}`}, 0))`
export const countPages = async (tx: OrgTx): Promise<number> => (await tx.named('data.pages_count')<{ n: number }>`select count(*)::int as n from data_pages where org_id = ${tx.orgId}`)[0]!.n
/** Whoever kept it, whatever they may see. Null: nobody has this id. */
export const keeperOf = async (tx: OrgTx, id: string): Promise<{ createdBy: string | null } | null> => (await tx.named('data.page_keeper')<{ createdBy: string | null }>`select created_by as "createdBy" from data_pages where org_id = ${tx.orgId} and id = ${id}`)[0] ?? null

/** What a page over the map keeps of the question that it was made with. */
export interface OfMap {
  /** The connections that it reached. */
  sources: readonly string[]
  asked: KeptAsked
  versionAt: string | null
}
export interface NewPage extends Pick<PageRow, 'id' | 'title' | 'statement' | 'checkStatement' | 'look' | 'opensWith' | 'kept' | 'keptRules' | 'workspaceId' | 'sessionId'> {
  /** Null: it is one over the company map. */
  connectionId: string | null
  ofMap: OfMap | null
  noteIds: readonly string[]
  createdBy: string
  at: Date
}
export async function insertPage(tx: OrgTx, page: NewPage): Promise<void> {
  await tx.named('data.page_in')`
    insert into data_pages (org_id, id, connection_id, title, statement, check_statement, look, note_ids, opens_with, kept, kept_rules, kept_at, created_by, workspace_id, session_id, created_at, updated_at, source_ids, kept_asked, map_version_at)
    values (${tx.orgId}, ${page.id}, ${page.connectionId}, ${page.title}, ${page.statement}, ${page.checkStatement}, ${json(page.look)}::text::jsonb, ${textArray(page.noteIds)}::uuid[], ${page.opensWith}, ${json(page.kept)}::text::jsonb,
      ${page.keptRules}, ${page.at}, ${page.createdBy}, ${page.workspaceId}, ${page.sessionId}, ${page.at}, ${page.at},
      ${textArray(page.ofMap?.sources ?? [])}::uuid[], ${page.ofMap && json(page.ofMap.asked)}::text::jsonb, ${page.ofMap?.versionAt ?? null}::timestamptz)`
}
export async function updatePage(tx: OrgTx, id: string, to: { title: string; opensWith: DataPageOpens; at: Date }): Promise<void> {
  await tx.named('data.page_update')`update data_pages set title = ${to.title}, opens_with = ${to.opensWith}, version = version + 1, updated_at = ${to.at} where org_id = ${tx.orgId} and id = ${id}`
}
export async function keepNumbers(tx: OrgTx, id: string, to: { kept: KeptCard; keptRules: string; asked: KeptAsked | null; at: Date }): Promise<void> {
  await tx.named('data.page_numbers')`update data_pages set kept = ${json(to.kept)}::text::jsonb, kept_rules = ${to.keptRules}, kept_asked = ${to.asked && json(to.asked)}::text::jsonb, kept_at = ${to.at}, version = version + 1, updated_at = ${to.at} where org_id = ${tx.orgId} and id = ${id}`
}
/** From now on it asks over the map, with the question and the numbers that come with it. Its id, its title and its orders by the clock stay; what was written beside tables of its one database does not. */
export async function asksTheMap(tx: OrgTx, id: string, to: { statement: string; look: DataAnswerLook; kept: KeptCard; keptRules: string; ofMap: OfMap; at: Date }): Promise<void> {
  await tx.named('data.page_asks_map')`
    update data_pages set connection_id = null, statement = ${to.statement}, check_statement = null, look = ${json(to.look)}::text::jsonb, note_ids = '{}', kept = ${json(to.kept)}::text::jsonb, kept_rules = ${to.keptRules}, kept_at = ${to.at},
      source_ids = ${textArray(to.ofMap.sources)}::uuid[], kept_asked = ${json(to.ofMap.asked)}::text::jsonb, map_version_at = ${to.ofMap.versionAt}::timestamptz, version = version + 1, updated_at = ${to.at} where org_id = ${tx.orgId} and id = ${id}`
}
/** A page over the map was asked, and reached these now: another number of sources than before, because the map says something else. */
export const setSources = async (tx: OrgTx, id: string, sources: readonly string[]): Promise<void> => void await tx.named('data.page_sources')`
  update data_pages set source_ids = ${textArray(sources)}::uuid[] where org_id = ${tx.orgId} and id = ${id} and connection_id is null and source_ids <> ${textArray(sources)}::uuid[]`
/** Up to which version of the map this person has read what changed. */
export const changesRead = async (tx: OrgTx, pageId: string, personId: string): Promise<Date | null> =>
  (await tx.named('data.page_changes_read')<{ upTo: Date }>`select map_version_at as "upTo" from data_page_changes_read where org_id = ${tx.orgId} and page_id = ${pageId} and person_id = ${personId}`)[0]?.upTo ?? null
/** Two tabs can say it one after the other, and the later version stays. */
export const readChanges = (tx: OrgTx, pageId: string, personId: string, upTo: Date, at: Date) => tx.named('data.page_read_changes')`
  insert into data_page_changes_read as r (org_id, page_id, person_id, map_version_at, read_at) values (${tx.orgId}, ${pageId}, ${personId}, ${upTo}, ${at})
  on conflict (org_id, page_id, person_id) do update set map_version_at = excluded.map_version_at, read_at = excluded.read_at where r.map_version_at < excluded.map_version_at`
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
  /** Up to which version of the company map whoever gets it was told what changed. */
  mapToldAt: Date | null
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
  s.next_at as "nextAt", s.version, s.created_at as "createdAt", s.map_told_at as "mapToldAt"`

export async function scheduleById(tx: OrgTx, id: string, { lock = false } = {}): Promise<ScheduleRow | null> {
  const [row] = await tx.named('data.schedule')<ScheduleRow>`select ${scheduleColumns(tx)} from data_schedules s where s.org_id = ${tx.orgId} and s.id = ${id} ${lock ? tx.fragment`for update` : tx.fragment``}`
  return row ? { ...row } : null
}
/** Whether the page asks over the company map. For nobody in particular: a worker has to know it before it knows who may see it. */
export const isOfMap = async (tx: OrgTx, pageId: string): Promise<boolean> => (await tx.named('data.page_of_map')`select 1 from data_pages where org_id = ${tx.orgId} and id = ${pageId} and connection_id is null`).length > 0
export async function schedulesOf(tx: OrgTx, pageId: string, personId: string): Promise<ScheduleRow[]> {
  const rows = await tx.named('data.schedules')<ScheduleRow>`select ${scheduleColumns(tx)} from data_schedules s where s.org_id = ${tx.orgId} and s.page_id = ${pageId} and s.person_id = ${personId} order by s.created_at, s.id`
  return rows.map((row) => ({ ...row }))
}
export async function countSchedules(tx: OrgTx, pageId: string, personId: string): Promise<{ ofPage: number; ofPerson: number }> {
  await tx.named('data.schedules_lock')`select pg_advisory_xact_lock(hashtextextended(${`data-schedules:${tx.orgId}:${personId}`}, 0))`
  const [row] = await tx.named('data.schedules_count')<{ ofPage: number; ofPerson: number }>`select count(*) filter (where page_id = ${pageId})::int as "ofPage", count(*)::int as "ofPerson" from data_schedules where org_id = ${tx.orgId} and person_id = ${personId}`
  return row!
}
export async function insertSchedule(tx: OrgTx, row: Omit<ScheduleRow, 'version' | 'createdAt' | 'paused' | 'mapToldAt'>, at: Date): Promise<void> {
  await tx.named('data.schedule_in')`
    insert into data_schedules (org_id, id, page_id, person_id, days, month_day, minute, time_zone, goes_to, program_id, room_id, when_away, next_at, created_at, updated_at)
    values (${tx.orgId}, ${row.id}, ${row.pageId}, ${row.personId}, ${daysText(row.days)}::smallint[], ${row.monthDay}, ${row.minute}, ${row.timeZone}, ${row.goesTo}, ${row.programId}, ${row.roomId}, ${row.whenAway}, ${row.nextAt}, ${at}, ${at})`
}
export async function updateSchedule(tx: OrgTx, row: Omit<ScheduleRow, 'version' | 'createdAt' | 'pageId' | 'personId' | 'mapToldAt'>, at: Date): Promise<void> {
  await tx.named('data.schedule_update')`
    update data_schedules set days = ${daysText(row.days)}::smallint[], month_day = ${row.monthDay}, minute = ${row.minute}, time_zone = ${row.timeZone}, goes_to = ${row.goesTo}, program_id = ${row.programId}, room_id = ${row.roomId}, when_away = ${row.whenAway},
      paused = ${row.paused}, next_at = ${row.nextAt}, version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${row.id}`
}
const daysText = (days: readonly number[] | null): string | null => days && `{${[...new Set(days)].sort((a, b) => a - b).join(',')}}`
export const setNext = (tx: OrgTx, id: string, next: Date) => tx.named('data.schedule_next')`update data_schedules set next_at = ${next} where org_id = ${tx.orgId} and id = ${id}`
export const toldOfMap = (tx: OrgTx, id: string, upTo: string) => tx.named('data.schedule_told')`update data_schedules set map_told_at = ${upTo}::timestamptz where org_id = ${tx.orgId} and id = ${id}`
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
  /** The source that did not answer at first. */
  awaySource: string | null
}
const runColumns = (tx: Tx): SqlFragment => tx.fragment`
  r.id, r.schedule_id as "scheduleId", r.due_at as "dueAt", r.state, r.reason, r.message, r.tries, r.held_by as "heldBy", r.held_until as "heldUntil", r.next_try_at as "nextTryAt", r.told_away_at as "toldAwayAt", r.ended_at as "endedAt", r.map_version_at as "mapVersionAt", r.away_source as "awaySource"`

export interface DueSchedule {
  orgId: string
  id: string
}
/** Those where something can be due, also of an order that was paused while it waited. */
export const organisationsWithOrders = async (tx: Tx): Promise<string[]> =>
  (await tx.named('data.schedule_orgs')<{ id: string }>`
    select id from (select org_id as id from data_schedules where next_at is not null union select org_id from data_schedule_runs where state = 'waiting') o where ${isOpenOrg(tx, tx.fragment`o.id`)}`).map(({ id }) => id)
/** `map`: those of `all` that have the company map. The orders of a page over it wait while it is switched off, and go on when it is there again. */
export interface OrgsOn { all: readonly string[]; map: readonly string[] }
const isAskedNow = (tx: Tx, { all, map }: OrgsOn): SqlFragment => tx.fragment`s.org_id = any(${textArray(all)}::uuid[])
  and (s.org_id = any(${textArray(map)}::uuid[]) or exists (select 1 from data_pages p where p.org_id = s.org_id and p.id = s.page_id and p.connection_id is not null))`
export async function dueSchedules(tx: Tx, orgs: OrgsOn, at: Date, limit: number): Promise<DueSchedule[]> {
  return [...(await tx.named('data.schedules_due')<DueSchedule>`select s.org_id as "orgId", s.id from data_schedules s where s.next_at <= ${at} and ${isAskedNow(tx, orgs)} order by s.next_at limit ${limit}`)]
}
/** Those that wait for their next try, and those whose worker is gone. */
export async function waitingRuns(tx: Tx, orgs: OrgsOn, at: Date, limit: number): Promise<DueSchedule[]> {
  return [...(await tx.named('data.runs_waiting')<DueSchedule>`
    select r.org_id as "orgId", r.id from data_schedule_runs r join data_schedules s on s.org_id = r.org_id and s.id = r.schedule_id
    where r.state = 'waiting' and r.next_try_at <= ${at} and (r.held_until is null or r.held_until < ${at}) and ${isAskedNow(tx, orgs)} order by r.next_try_at limit ${limit}`)]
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
export async function runWaits(tx: OrgTx, id: string, to: { next: Date; reason: string; message: string | null; told: Date | null; source?: string | undefined }): Promise<void> {
  await tx.named('data.run_waits')`
    update data_schedule_runs set away_source = coalesce(${to.source?.slice(0, 200) ?? null}, away_source), held_by = null, held_until = null, next_try_at = ${to.next}, reason = ${to.reason}, message = ${to.message?.slice(0, 2_000) ?? null}, told_away_at = coalesce(told_away_at, ${to.told}::timestamptz) where org_id = ${tx.orgId} and id = ${id}`
}
export async function runEnds(tx: OrgTx, id: string, to: { state: Exclude<RunState, 'waiting'>; reason: string | null; message: string | null; at: Date; mapVersion?: string | null; source?: string | undefined }): Promise<void> {
  await tx.named('data.run_ends')`
    update data_schedule_runs set map_version_at = coalesce(${to.mapVersion ?? null}::timestamptz, map_version_at), away_source = coalesce(${to.source?.slice(0, 200) ?? null}, away_source), state = ${to.state}, reason = ${to.reason}, message = ${to.message?.slice(0, 2_000) ?? null}, held_by = null, held_until = null, next_try_at = null, ended_at = ${to.at} where org_id = ${tx.orgId} and id = ${id}`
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
