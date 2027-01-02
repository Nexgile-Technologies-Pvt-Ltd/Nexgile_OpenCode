/** USE-6 (#2470): numbers that somebody watches, in the database of the platform (migration 0836_company_map_watched_numbers.sql says what the rows mean). */
import { createHash } from 'node:crypto'
import { type EntryContent, valueText } from '@nexgile/agent-ontology/entry'
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import type { CompanyMapKind, NumberLookState, NumberWatchIs, NumberWatchPause, NumberWatchWhen } from '@nexgile/platform-client'
import { nextCronTime } from '@nexgile/shared/automations/cron-next'
import { isOpenOrg } from '../../authz/halted.ts'
import { textArray } from '../../modules/directory/store.ts'
import { headThatCounts } from '../store.ts'
import { clocksBehind } from '../unsaid-clocks.ts'

export interface WatchRow {
  id: string
  personId: string
  numberId: string
  days: number | null
  is: NumberWatchIs
  limit: string | null
  leastRows: number | null
  twice: boolean
  quietDays: number
  hourly: boolean
  weekDays: number[] | null
  monthDay: number | null
  minute: number
  timeZone: string
  me: boolean
  meaning: string
  inARow: number
  isTold: boolean
  lastValue: string | null
  toldDue: Date | null
  toldAt: Date | null
  answeredAt: Date | null
  blindAt: Date | null
  paused: NumberWatchPause | null
  nextAt: Date | null
  version: number
  createdAt: Date
  /** When somebody changed it last, or let it go on, or it stopped. */
  updatedAt: Date
  /** What a look found before was judged by another rule. Null: it has always had this one. */
  ruleAt: Date | null
}

// ── when ─────────────────────────────────────────────────────────────────────

type Times = Pick<WatchRow, 'hourly' | 'weekDays' | 'monthDay' | 'minute' | 'timeZone'>
export const whenOf = ({ hourly, weekDays, monthDay }: Pick<Times, 'hourly' | 'weekDays' | 'monthDay'>): NumberWatchWhen => (hourly ? { each: 'hour' } : weekDays !== null ? { days: weekDays } : { monthDay: monthDay! })
export const timesOf = (when: NumberWatchWhen): Pick<Times, 'hourly' | 'weekDays' | 'monthDay'> => ({
  hourly: 'each' in when, weekDays: 'days' in when ? [...new Set(when.days)].sort((a, b) => a - b) : null, monthDay: 'monthDay' in when ? when.monthDay : null,
})
/** The next time after `from`, by the clock of the time zone: also over the nights in which the clocks change. */
export function nextLook({ hourly, weekDays, monthDay, minute, timeZone }: Times, from: Date): Date {
  const next = nextCronTime(`${minute % 60} ${hourly ? '*' : Math.floor(minute / 60)} ${monthDay ?? '*'} * ${weekDays ? weekDays.map((day) => day % 7).join(',') : '*'}`, timeZone, from)
  // each month has a 28th and each week a Monday, so there is always a next time
  if (!next) throw new Error('There is no next time for this watch.')
  return next
}
const DAY_MS = 86_400_000
const dayIn = (at: number, timeZone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
const moved = (day: string, by: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10)
/** The days that a value is over. They go until yesterday, so that whole days are held against each other; what is asked each hour has today in it. */
export function daysOf({ days, hourly, timeZone }: Pick<WatchRow, 'days' | 'hourly' | 'timeZone'>, at: Date): { from: string; to: string } | null {
  if (days === null) return null
  const to = moved(dayIn(at.getTime(), timeZone), hourly ? 0 : -1)
  return { from: moved(to, 1 - days), to }
}

// ── watches ──────────────────────────────────────────────────────────────────

const columns = (tx: Tx): SqlFragment => tx.fragment`
  w.id, w.person_id as "personId", w.number_id as "numberId", w.days, w.rule as "is", w.rule_limit as "limit", w.least_rows as "leastRows", w.twice, w.quiet_days as "quietDays", w.hourly, to_jsonb(w.week_days) as "weekDays",
  w.month_day as "monthDay", w.minute, w.time_zone as "timeZone", w.tells_me as me, w.meaning, w.in_a_row as "inARow", w.is_told as "isTold", w.last_value as "lastValue", w.told_due as "toldDue", w.told_at as "toldAt",
  w.answered_at as "answeredAt", w.blind_at as "blindAt", w.paused, w.next_at as "nextAt", w.version, w.created_at as "createdAt",
  w.updated_at as "updatedAt", w.rule_at as "ruleAt"`

export async function watchById(tx: OrgTx, id: string, { lock = false } = {}): Promise<WatchRow | null> {
  const [row] = await tx.named('company_map.watched_number')<WatchRow>`
    select ${columns(tx)} from company_map_number_watches w where w.org_id = ${tx.orgId} and w.id = ${id} ${lock ? tx.fragment`for no key update` : tx.fragment``}`
  return row ? { ...row } : null
}
/** Those of a person, the last one first: by when it was made, because its id is made up by the page. `after`: the last one of the page before. */
export async function watchesOf(tx: OrgTx, personId: string, { numberId, after, limit }: { numberId?: string | undefined; after?: string | undefined; limit: number }): Promise<WatchRow[]> {
  const rows = await tx.named('company_map.watched_numbers')<WatchRow>`
    select ${columns(tx)} from company_map_number_watches w where w.org_id = ${tx.orgId} and w.person_id = ${personId} and (${numberId ?? null}::text is null or w.number_id = ${numberId ?? null})
      and (${after ?? null}::uuid is null or (w.created_at, w.id) < (select b.created_at, b.id from company_map_number_watches b where b.org_id = ${tx.orgId} and b.person_id = ${personId} and b.id = ${after ?? null}))
    order by w.created_at desc, w.id desc limit ${limit}`
  return rows.map((row) => ({ ...row }))
}
/** One after the other, so that nobody has more than the limit. */
export async function countWatches(tx: OrgTx, personId: string, { lock = false, numberId }: { lock?: boolean; numberId?: string | undefined } = {}): Promise<number> {
  if (lock) await tx.named('company_map.watched_lock')`select pg_advisory_xact_lock(hashtextextended(${`watched-numbers:${tx.orgId}:${personId}`}, 0))`
  return (await tx.named('company_map.watched_count')<{ n: number }>`
    select count(*)::int as n from company_map_number_watches where org_id = ${tx.orgId} and person_id = ${personId} and (${numberId ?? null}::text is null or number_id = ${numberId ?? null})`)[0]!.n
}

export type WatchSettings = Pick<WatchRow, 'days' | 'is' | 'limit' | 'leastRows' | 'twice' | 'quietDays' | 'hourly' | 'weekDays' | 'monthDay' | 'minute' | 'timeZone' | 'me'>
const daysText = (days: readonly number[] | null): string | null => days && `{${days.join(',')}}`
export async function insertWatch(tx: OrgTx, row: WatchSettings & Pick<WatchRow, 'id' | 'personId' | 'numberId' | 'meaning'> & { nextAt: Date }, at: Date): Promise<void> {
  await tx.named('company_map.watched_in')`
    insert into company_map_number_watches (org_id, id, person_id, number_id, days, rule, rule_limit, least_rows, twice, quiet_days, hourly, week_days, month_day, minute, time_zone, tells_me, meaning, next_at, created_at, updated_at)
    values (${tx.orgId}, ${row.id}, ${row.personId}, ${row.numberId}, ${row.days}, ${row.is}, ${row.limit}, ${row.leastRows}, ${row.twice}, ${row.quietDays}, ${row.hourly}, ${daysText(row.weekDays)}::smallint[], ${row.monthDay},
      ${row.minute}, ${row.timeZone}, ${row.me}, ${row.meaning}, ${row.nextAt}, ${at}, ${at})`
}
/** `isNew`: what was seen before says nothing about the next look any more, such as before a break. `isOther`: it has another rule now. */
export async function updateWatch(tx: OrgTx, row: WatchSettings & Pick<WatchRow, 'id' | 'meaning' | 'paused' | 'nextAt'>, { isNew, isOther, at }: { isNew: boolean; isOther: boolean; at: Date }): Promise<void> {
  await tx.named('company_map.watched_update')`
    update company_map_number_watches set days = ${row.days}, rule = ${row.is}, rule_limit = ${row.limit}, least_rows = ${row.leastRows}, twice = ${row.twice}, quiet_days = ${row.quietDays}, hourly = ${row.hourly},
      week_days = ${daysText(row.weekDays)}::smallint[], month_day = ${row.monthDay}, minute = ${row.minute}, time_zone = ${row.timeZone}, tells_me = ${row.me}, meaning = ${row.meaning}, paused = ${row.paused}, next_at = ${row.nextAt},
      ${isNew ? tx.fragment`in_a_row = 0, is_told = false, last_value = null, told_due = null, told_at = null, blind_at = null,` : tx.fragment``} ${isOther ? tx.fragment`rule_at = ${at},` : tx.fragment``} version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${row.id}`
}
export const setNext = (tx: OrgTx, id: string, next: Date) => tx.named('company_map.watched_next')`update company_map_number_watches set next_at = ${next} where org_id = ${tx.orgId} and id = ${id} and paused is null`
export const pauseWatch = (tx: OrgTx, id: string, paused: NumberWatchPause, at: Date) => tx.named('company_map.watched_pause')`
  update company_map_number_watches set paused = ${paused}, next_at = null, version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${id} and paused is null`
export const deleteWatch = (tx: OrgTx, id: string) => tx.named('company_map.watched_out')`delete from company_map_number_watches where org_id = ${tx.orgId} and id = ${id}`
/** What the next look needs of this one. */
export async function lookedAt(tx: OrgTx, id: string, to: Pick<WatchRow, 'inARow' | 'isTold' | 'lastValue' | 'toldDue' | 'toldAt'>, at: Date): Promise<void> {
  await tx.named('company_map.watched_looked')`
    update company_map_number_watches set in_a_row = ${to.inARow}, is_told = ${to.isTold}, last_value = ${to.lastValue}, told_due = ${to.toldDue}, told_at = ${to.toldAt}, answered_at = ${at}, blind_at = null where org_id = ${tx.orgId} and id = ${id}`
}
export const toldBlind = (tx: OrgTx, id: string, at: Date) => tx.named('company_map.watched_blind')`update company_map_number_watches set blind_at = ${at} where org_id = ${tx.orgId} and id = ${id}`

// ── who hears it ─────────────────────────────────────────────────────────────

export interface Hearers {
  people: string[]
  rooms: string[]
}
export async function hearersOf(tx: OrgTx, watchIds: readonly string[]): Promise<Map<string, Hearers>> {
  const rows = watchIds.length === 0 ? [] : await tx.named('company_map.watched_hears')<{ watchId: string; userId: string | null; roomId: string | null }>`
    select watch_id as "watchId", user_id as "userId", room_id as "roomId" from company_map_number_hears where org_id = ${tx.orgId} and watch_id = any(${textArray(watchIds)}::uuid[]) order by watch_id, id`
  const of = new Map(watchIds.map((id): [string, Hearers] => [id, { people: [], rooms: [] }]))
  for (const { watchId, userId, roomId } of rows) { if (userId !== null) of.get(watchId)!.people.push(userId); else of.get(watchId)!.rooms.push(roomId!) }
  return of
}
export async function setHearers(tx: OrgTx, watchId: string, { people, rooms }: Hearers): Promise<void> {
  await tx.named('company_map.watched_hears_out')`
    delete from company_map_number_hears where org_id = ${tx.orgId} and watch_id = ${watchId}
      and not (coalesce(user_id = any(${textArray(people)}::uuid[]), false) or coalesce(room_id = any(${textArray(rooms)}::uuid[]), false))`
  for (const [column, ids] of [['user_id', people], ['room_id', rooms]] as const) {
    if (ids.length === 0) continue
    const rows = ids.map((id) => ({ id: Bun.randomUUIDv7(), of: id }))
    await tx.named('company_map.watched_hears_in')`
      insert into company_map_number_hears (org_id, id, watch_id, user_id, room_id)
      select ${tx.orgId}, (r->>'id')::uuid, ${watchId}, ${column === 'user_id' ? tx.fragment`(r->>'of')::uuid, null` : tx.fragment`null, (r->>'of')::uuid`} from jsonb_array_elements((${{ rows }}::jsonb)->'rows') r
      on conflict do nothing`
  }
}

/** The tasks that start when it is told (`number_watched`), with their names. */
export interface ListeningTask {
  watchId: string
  triggerId: string
  workspaceId: string
  workspace: string
  taskId: string
  name: string
  isOn: boolean
}
export async function tasksOf(tx: OrgTx, watchIds: readonly string[]): Promise<ListeningTask[]> {
  if (watchIds.length === 0) return []
  return (await tx.named('company_map.watched_tasks')<ListeningTask>`
    select s.source_id as "watchId", s.id as "triggerId", s.workspace_id as "workspaceId", w.name as workspace, s.task_id as "taskId", t.name, s.enabled and t.enabled as "isOn"
    from cowork_task_starts s join cowork_tasks t on t.org_id = s.org_id and t.workspace_id = s.workspace_id and t.task_id = s.task_id and t.gone_at is null
      join workspaces w on w.org_id = s.org_id and w.id = s.workspace_id and w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted'
    where s.org_id = ${tx.orgId} and s.kind = 'trigger' and s.event = 'number_watched' and s.source_id = any(${textArray(watchIds)}::uuid[]) order by s.created_at, s.id limit 1000`).map((row) => ({ ...row }))
}

// ── looks ────────────────────────────────────────────────────────────────────

export interface LookRow {
  id: string
  watchId: string
  dueAt: Date
  state: NumberLookState
  from: string | null
  to: string | null
  value: string | null
  before: string | null
  rows: number | null
  sources: string[]
  message: string | null
  tries: number
  heldBy: string | null
  heldUntil: Date | null
  nextTryAt: Date | null
  endedAt: Date | null
}
const lookColumns = (tx: Tx): SqlFragment => tx.fragment`
  l.id, l.watch_id as "watchId", l.due_at as "dueAt", l.state, l.from_day::text as "from", l.to_day::text as "to", l.value, l.before, l.behind::float8 as "rows", l.sources, l.message, l.tries, l.held_by as "heldBy", l.held_until as "heldUntil",
  l.next_try_at as "nextTryAt", l.ended_at as "endedAt"`

export interface OfOrg {
  orgId: string
  id: string
}
/** Those where something can be due, also of a watch that was paused while it waited. */
export const organisationsThatWatch = async (tx: Tx): Promise<string[]> =>
  (await tx.named('company_map.watched_orgs')<{ id: string }>`
    select id from (select org_id as id from company_map_number_watches where next_at is not null union select org_id from company_map_number_looks where state = 'waiting') o where ${isOpenOrg(tx, tx.fragment`o.id`)}`).map(({ id }) => id)
export async function dueWatches(tx: Tx, orgIds: readonly string[], at: Date, limit: number): Promise<OfOrg[]> {
  return [...(await tx.named('company_map.watched_due')<OfOrg>`select org_id as "orgId", id from company_map_number_watches where next_at <= ${at} and org_id = any(${textArray(orgIds)}::uuid[]) order by next_at limit ${limit}`)]
}
/** Those that wait for their next try, and those whose worker is gone. */
export async function waitingLooks(tx: Tx, orgIds: readonly string[], at: Date, limit: number): Promise<OfOrg[]> {
  return [...(await tx.named('company_map.watched_waiting')<OfOrg>`
    select org_id as "orgId", id from company_map_number_looks where state = 'waiting' and next_try_at <= ${at} and (held_until is null or held_until < ${at}) and org_id = any(${textArray(orgIds)}::uuid[]) order by next_try_at limit ${limit}`)]
}
/** Null: this time stands there already. */
export async function insertLook(tx: OrgTx, { watchId, dueAt, at, isLeftOut = false, message = null }: { watchId: string; dueAt: Date; at: Date; isLeftOut?: boolean; message?: string | null }): Promise<string | null> {
  const [row] = await tx.named('company_map.watched_look_in')<{ id: string }>`
    insert into company_map_number_looks (org_id, id, watch_id, due_at, state, message, next_try_at, ended_at, created_at)
    values (${tx.orgId}, ${Bun.randomUUIDv7()}, ${watchId}, ${dueAt}, ${isLeftOut ? 'left_out' : 'waiting'}, ${message}, ${isLeftOut ? null : at}, ${isLeftOut ? at : null}, ${at})
    on conflict (org_id, watch_id, due_at) do nothing returning id`
  return row?.id ?? null
}
export async function looksOf(tx: OrgTx, watchIds: readonly string[], most: number): Promise<Map<string, LookRow[]>> {
  if (watchIds.length === 0) return new Map()
  const rows = await tx.named('company_map.watched_looks')<LookRow>`
    select l.* from unnest(${textArray(watchIds)}::uuid[]) as s(id) cross join lateral (select ${lookColumns(tx)} from company_map_number_looks l where l.org_id = ${tx.orgId} and l.watch_id = s.id order by l.due_at desc limit ${most}) l`
  return Map.groupBy(rows.map((row) => ({ ...row })), ({ watchId }) => watchId)
}
export async function lookById(tx: OrgTx, id: string, { lock = false } = {}): Promise<LookRow | null> {
  const [row] = await tx.named('company_map.watched_look')<LookRow>`select ${lookColumns(tx)} from company_map_number_looks l where l.org_id = ${tx.orgId} and l.id = ${id} ${lock ? tx.fragment`for update` : tx.fragment``}`
  return row ? { ...row } : null
}
export async function holdLook(tx: OrgTx, id: string, by: string, until: Date, days: { from: string; to: string } | null): Promise<void> {
  await tx.named('company_map.watched_hold')`
    update company_map_number_looks set held_by = ${by}, held_until = ${until}, tries = tries + 1, from_day = ${days?.from ?? null}::date, to_day = ${days?.to ?? null}::date where org_id = ${tx.orgId} and id = ${id}`
}
export async function lookWaits(tx: OrgTx, id: string, { next, message }: { next: Date; message: string | null }): Promise<void> {
  await tx.named('company_map.watched_waits')`
    update company_map_number_looks set held_by = null, held_until = null, next_try_at = ${next}, message = ${message?.slice(0, 2_000) ?? null} where org_id = ${tx.orgId} and id = ${id} and state = 'waiting'`
}
export interface LookEnds extends Partial<Pick<LookRow, 'value' | 'before' | 'rows' | 'sources' | 'message'>> {
  state: Exclude<NumberLookState, 'waiting'>
}
export async function lookEnds(tx: OrgTx, id: string, { state, value = null, before = null, rows = null, sources = [], message = null }: LookEnds, at: Date): Promise<void> {
  await tx.named('company_map.watched_ends')`
    update company_map_number_looks set state = ${state}, value = ${value}, before = ${before}, behind = ${rows}, sources = ${JSON.stringify(sources)}::text::jsonb, message = ${message?.slice(0, 2_000) ?? null}, held_by = null, held_until = null,
      next_try_at = null, ended_at = ${at} where org_id = ${tx.orgId} and id = ${id} and state = 'waiting'`
}
/** What waits of a watch that is paused, or was changed, goes no further. */
export const leaveOutWaiting = (tx: OrgTx, watchId: string, at: Date) => tx.named('company_map.watched_left_out')`
  update company_map_number_looks set state = 'left_out', held_by = null, held_until = null, next_try_at = null, ended_at = ${at} where org_id = ${tx.orgId} and watch_id = ${watchId} and state = 'waiting'`
export async function dropOldLooks(tx: Tx, before: Date, limit: number): Promise<number> {
  return (await tx.named('company_map.watched_drop')`
    delete from company_map_number_looks where (org_id, id) in (select org_id, id from company_map_number_looks where created_at < ${before} and state <> 'waiting' order by created_at limit ${limit}) returning 1 as x`).length
}

// ── what it means ────────────────────────────────────────────────────────────

/**
 * A digest of what this number means today: of its own text, and of each that it rests on, with what decides its value only (`valueText`), and by which clock the sources write its times, when
 * somebody has said it. Another title, a right of a column, or a new column that the number does not name leaves it as it is. Null: the number does not count in the map now.
 */
export async function meaningOf(tx: OrgTx, numberId: string): Promise<string | null> {
  const { version } = await headThatCounts(tx)
  const name = `number/${numberId}`
  const rows = await tx.named('company_map.watched_meaning')<{ kind: CompanyMapKind; name: string; content: string }>`
    with recursive texts as materialized (
      select x.kind, x.kind || '/' || x.entry_id as name, x.names, x.content::text as content from company_map_texts x
      where x.org_id = ${tx.orgId} and x.from_version <= ${version} and (x.to_version is null or x.to_version > ${version}) and x.state = 'approved'),
    rests(name) as (select ${name}::text union select o from rests r join texts t on t.name = r.name cross join unnest(t.names) o)
    select t.kind, t.name, t.content from rests r join texts t on t.name = r.name order by t.name collate "C"`
  if (!rows.some((row) => row.name === name)) return null
  const text = valueText(rows.map(({ kind, content }) => ({ kind, content: JSON.parse(content) as EntryContent })))
  return createHash('sha256').update(text + (await clocksBehind(tx, text))).digest('hex')
}
