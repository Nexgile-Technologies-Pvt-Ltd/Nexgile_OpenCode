/**
 * The rows of alarms (BTN-4, `feedback_alarms`), each with the item it belongs to: which item an alarm is, and writing back what
 * a call changed. All of it under the lock of the project's address (address.ts), so the counts of a project are changed
 * by one transaction at a time; an item's own row is locked too, because a person may triage it at the same moment.
 */
import type { OrgTx } from '@nexgile/db'
import type { AlarmMerge, AlarmState, AlarmTool, FeedbackStatus } from '@nexgile/platform-client'
import { textArray } from '../../specs/requirement-sources.ts'
import { uuidArray } from '../store.ts'
import { noMinutes, type Minutes } from './minutes.ts'

/** One alarm of "Many alarms at once": which, its title, state, count and last time (ms); its severity (`v`), service (`w`) and environment (`e`), for what waits for an alarm (AUT-2). */
export interface ListedOther {
  f: string
  t: string
  s: AlarmState
  n: number
  a: number
  v?: string
  w?: string
  e?: string
}
/** `more`: the ones beyond the list, by their marks only. */
export interface Others {
  alarms: ListedOther[]
  more: string[]
}

/** What a call may change of an alarm. */
export interface AlarmNow {
  state: AlarmState
  severity: string | null
  latestText: string | null
  link: string | null
  beganAt: Date
  resolvedAt: Date | null
  backAt: Date | null
  minutes: Minutes
  messageIds: string[]
  closedByAlarm: boolean
  others: Others | null
}

export interface AlarmRow extends AlarmNow {
  itemId: string
  projectId: string
  tool: AlarmTool
  fingerprint: string | null
  service: string | null
  environment: string | null
  follows: string | null
  merges: AlarmMerge[] | null
  lookedAt: Date | null
  themeAskedAt: Date | null
  createdAt: Date
  // of the item
  number: number
  title: string
  status: FeedbackStatus
  themeId: string | null
  duplicateOf: string | null
  times: number
  lastAt: Date
}

type Raw = Omit<AlarmRow, 'minutes'> & { counts: number[]; minutesTo: Date }

const COLUMNS = (tx: OrgTx) => tx.fragment`
  a.item_id as "itemId", a.project_id as "projectId", a.tool, a.fingerprint, a.state, a.service, a.environment, a.severity, a.latest_text as "latestText", a.link,
  a.began_at as "beganAt", a.resolved_at as "resolvedAt", a.back_at as "backAt", to_jsonb(a.minutes) as counts, a.minutes_to as "minutesTo",
  to_jsonb(a.message_ids) as "messageIds", a.follows, a.closed_by_alarm as "closedByAlarm", a.others, a.merges, a.looked_at as "lookedAt",
  a.theme_asked_at as "themeAskedAt", a.created_at as "createdAt",
  i.number, i.title, i.status, i.theme_id as "themeId", i.duplicate_of as "duplicateOf", i.times, coalesce(i.last_at, i.created_at) as "lastAt"`

const rowOf = ({ counts, minutesTo, ...r }: Raw): AlarmRow => ({ ...r, minutes: { counts, to: new Date(minutesTo).getTime() }, beganAt: new Date(r.beganAt), lastAt: new Date(r.lastAt), createdAt: new Date(r.createdAt) })

/** The alarms of these items, their rows and their items' rows locked. */
async function lockAlarms(tx: OrgTx, itemIds: readonly string[]): Promise<AlarmRow[]> {
  if (itemIds.length === 0) return []
  const rows = await tx.named('feedback.alarms_lock')<Raw>`
    select ${COLUMNS(tx)} from feedback_alarms a join feedback_items i on i.org_id = a.org_id and i.id = a.item_id
    where a.org_id = ${tx.orgId} and a.item_id = any(${uuidArray(itemIds)}::uuid[]) order by a.item_id for no key update of i, a`
  return rows.map(rowOf)
}

/** The newest item of each of these alarms in the project, whatever its age, by the alarm's mark. */
export async function alarmsOfMarks(tx: OrgTx, projectId: string, marks: readonly string[]): Promise<Map<string, AlarmRow>> {
  const found = await tx.named('feedback.alarms_of_marks')<{ id: string }>`
    select distinct on (a.fingerprint) a.item_id as id from feedback_alarms a
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.fingerprint = any(${textArray([...new Set(marks)])}::text[])
    order by a.fingerprint, a.created_at desc, a.item_id desc`
  return new Map((await lockAlarms(tx, found.map((r) => r.id))).map((r) => [r.fingerprint!, r]))
}

/** The project's newest item "Many alarms at once" that last heard something after `since`. */
export async function collectingAlarm(tx: OrgTx, projectId: string, since: Date): Promise<AlarmRow | null> {
  const found = await tx.named('feedback.alarms_collecting')<{ id: string }>`
    select a.item_id as id from feedback_alarms a join feedback_items i on i.org_id = a.org_id and i.id = a.item_id
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.fingerprint is null and coalesce(i.last_at, i.created_at) > ${since}
    order by a.created_at desc, a.item_id desc limit 1`
  return (await lockAlarms(tx, found.map((r) => r.id)))[0] ?? null
}

/** How many different alarms got an item of their own in the project since `since`. */
export async function newAlarmsSince(tx: OrgTx, projectId: string, since: Date): Promise<number> {
  const rows = await tx.named('feedback.alarms_new')<{ n: number }>`
    select count(*)::int as n from feedback_alarms where org_id = ${tx.orgId} and project_id = ${projectId} and fingerprint is not null and created_at > ${since}`
  return rows[0]?.n ?? 0
}

/** Whether somebody already works with the item: it has a theme, a link, or words quoted in a theme. */
export async function isWorkedOn(tx: OrgTx, r: Pick<AlarmRow, 'itemId' | 'themeId'>): Promise<boolean> {
  if (r.themeId) return true
  const rows = await tx.named('feedback.alarm_worked_on')<{ yes: boolean }>`
    select exists (select 1 from feedback_links l where l.org_id = ${tx.orgId} and l.from_kind = 'item' and l.from_id = ${r.itemId})
      or exists (select 1 from feedback_quotes q where q.org_id = ${tx.orgId} and q.item_id = ${r.itemId}) as yes`
  return rows[0]?.yes === true
}

const intArray = (counts: readonly number[]): string => `{${counts.map((n) => Math.trunc(n)).join(',')}}`

export type NewAlarm = Pick<AlarmRow, 'itemId' | 'projectId' | 'tool' | 'fingerprint' | 'service' | 'environment' | 'severity' | 'latestText' | 'link' | 'beganAt' | 'follows' | 'others' | 'messageIds'>

export async function insertAlarm(tx: OrgTx, a: NewAlarm, now: Date): Promise<AlarmRow> {
  const minutes = noMinutes(now.getTime())
  await tx.named('feedback.alarm_insert')`
    insert into feedback_alarms (item_id, org_id, project_id, tool, fingerprint, service, environment, severity, latest_text, link, began_at, minutes, minutes_to, message_ids, follows, others, created_at)
    values (${a.itemId}, ${tx.orgId}, ${a.projectId}, ${a.tool}, ${a.fingerprint}, ${a.service}, ${a.environment}, ${a.severity}, ${a.latestText}, ${a.link}, ${a.beganAt},
      ${intArray(minutes.counts)}::int[], ${new Date(minutes.to)}, ${textArray(a.messageIds)}::text[], ${a.follows}, ${a.others as never}::jsonb, ${now})`
  return (await lockAlarms(tx, [a.itemId]))[0]!
}

/**
 * Writes what a call changed. The item's count, last time and title go on without its `updated_at`: whoever triages it has seen
 * the item, not each of its alarms. A new beginning (`looksAgain`) is looked at again for what was merged before it; until then the
 * old merges stand there unseen, so that a theme is not taken for a changed one each time an alarm comes and goes.
 */
export async function writeAlarm(tx: OrgTx, r: AlarmRow, opts: { looksAgain: boolean }): Promise<void> {
  await tx.named('feedback.alarm_write')`
    update feedback_alarms set state = ${r.state}, severity = ${r.severity}, latest_text = ${r.latestText}, link = ${r.link}, began_at = ${r.beganAt}, resolved_at = ${r.resolvedAt},
      back_at = ${r.backAt}, minutes = ${intArray(r.minutes.counts)}::int[], minutes_to = ${new Date(r.minutes.to)}, message_ids = ${textArray(r.messageIds)}::text[],
      closed_by_alarm = ${r.closedByAlarm}, others = ${r.others as never}::jsonb, theme_asked_at = ${r.themeAskedAt},
      looked_at = case when ${opts.looksAgain} then null else looked_at end
    where org_id = ${tx.orgId} and item_id = ${r.itemId}`
  await tx.named('feedback.alarm_item_write')`
    update feedback_items set times = ${r.times}, last_at = ${r.lastAt}, title = ${r.title} where org_id = ${tx.orgId} and id = ${r.itemId}`
}
