/**
 * What becomes of the alarms of a call (BTN-4), in the transaction that holds the project's address:
 *
 * - **The same alarm** (same.ts) within seven days of the last time is the same item: its number, last time, title and numbers go
 *   on. Its text stays as it first was, because words of it may be quoted. A message the sender sends again (its own
 *   id) is not counted twice.
 * - **Over** ("resolved") is written on the item. The item is closed only when nobody worked on it: it is still New, without
 *   a theme, a link or a quoted word. What is over and was never heard of stores nothing.
 * - **Back again** within the seven days, the same item opens again, also when a person had closed it as Done; Declined and
 *   Duplicate stay, and count on. Later than that it is a new item that names the old one.
 * - **Later than its own end** (ends.ts): what the sender tells of a moment before an "over" that is already here does not open the
 *   item again. One that nobody had heard of yet is stored as it would have been in time, and is over at once.
 * - **Many at once**: the 51st different alarm within an hour, and every one after it, stands in one item "Many alarms at once" with
 *   its list, for as long as the storm goes on (an hour without one ends it).
 *
 * Counting moves nobody's `updated_at`; opening and closing an item is a change like any other, with its audit row.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { cutTo, FEEDBACK_ALARM_LIMITS, type AlarmTool, type FeedbackStatus } from '@nexgile/platform-client'
import { tellAlarms, type ToldAlarm } from '../../cowork/task-triggers/alarms-queue.ts'
import { alarmsChanged } from '../../incidents/queue.ts'
import { createFeedbackItem, type FeedbackEnv, type Intake } from '../service.ts'
import { writeItemTriage } from '../store.ts'
import { queueVerdictsOfReport } from '../verdict-queue.ts'
import { endsHeard, keepEnds } from './ends.ts'
import { queueAlarmLook } from './look-queue.ts'
import { countOne } from './minutes.ts'
import type { Alarm } from './read.ts'
import { alarmsOfMarks, collectingAlarm, insertAlarm, isWorkedOn, newAlarmsSince, writeAlarm, type AlarmRow, type ListedOther } from './rows.ts'
import { sameAlarm } from './same.ts'
import { MANY, wordsOf } from './words.ts'

const L = FEEDBACK_ALARM_LIMITS
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
/** Digests of the sender's ids that an item remembers, and marks of alarms beyond the list of "Many alarms at once". */
const REMEMBERED = 200
const MARKS_BEYOND = 1000
/** While an alarm goes on, its theme is looked at again at most this often; at once when it came back. */
const THEME_AGAIN_MS = HOUR_MS

/** What became of one alarm, for the counters. */
export const ALARM_OUTCOMES = ['new', 'again', 'back', 'resolved', 'many', 'repeated', 'unknown'] as const
export type AlarmOutcome = (typeof ALARM_OUTCOMES)[number]

export interface ComingAlarm {
  tool: AlarmTool
  alarm: Alarm
}

const intakeOf = (tool: AlarmTool): Intake => ({ source: 'alarm', submitter: { kind: 'monitoring', tool }, eventSource: 'api', actorUserId: null, auditActor: { type: 'webhook', id: null } })
const digest = (id: string): string => createHash('sha256').update(id).digest('hex').slice(0, 16)

/** When it began, as the sender says; never later than now. */
const beginning = (a: Alarm, now: Date): Date => (a.beganAt && a.beganAt < now ? a.beganAt : now)
const ending = (a: Alarm, r: Pick<AlarmRow, 'beganAt'>, now: Date): Date => (a.endedAt && a.endedAt <= now && a.endedAt >= r.beganAt ? a.endedAt : now)

/** A row this call works on. */
interface Working {
  row: AlarmRow
  changed: boolean
  isBack: boolean
}

export async function countAlarms(tx: OrgTx, env: FeedbackEnv, projectId: string, coming: readonly ComingAlarm[], at: number): Promise<AlarmOutcome[]> {
  const now = new Date(Math.floor(at))
  const marked = coming.map((c) => ({ ...c, mark: sameAlarm(c.tool, c.alarm) }))
  if (marked.length === 0) return []
  const known = new Map<string, Working>()
  for (const [mark, row] of await alarmsOfMarks(tx, projectId, marked.map((m) => m.mark))) known.set(mark, { row, changed: false, isBack: false })
  const quietSince = now.getTime() - L.sameWithinDays * DAY_MS
  const isFresh = (w: Working): boolean => w.row.lastAt.getTime() > quietSince
  const ends = await endsHeard(tx, projectId, coming)
  let isNew = 0
  /** What tasks of Cowork may wait for (AUT-2). */
  const told: ToldAlarm[] = []
  // both are read when the first alarm needs them
  let different: number | null = null
  let many: Working | null | undefined
  const manyNow = async (): Promise<Working | null> => {
    if (many === undefined) {
      const row = await collectingAlarm(tx, projectId, new Date(now.getTime() - HOUR_MS))
      many = row && { row, changed: false, isBack: false }
    }
    return many
  }

  const status = async (w: Working, next: FeedbackStatus): Promise<void> => {
    const { row } = w
    if (row.status === next) return
    row.status = next
    await writeItemTriage(tx, row.itemId, { status: next, themeId: row.themeId, duplicateOf: row.duplicateOf }, now)
    await env.audit.record(
      {
        action: 'feedback.item_updated',
        orgId: tx.orgId,
        actor: { type: 'webhook', id: null },
        target: { type: 'feedback_item', id: row.itemId },
        outcome: 'success',
        details: { project_id: projectId, number: row.number, fields: ['status'], status: next },
        ip: null,
        userAgent: null,
        requestId: env.requestId ?? null,
      },
      tx,
    )
  }
  const over = async (w: Working, endedAt: Date): Promise<void> => {
    w.row.state = 'resolved'
    w.row.resolvedAt = endedAt
    w.changed = true
    if (w.row.status !== 'new' || (await isWorkedOn(tx, w.row))) return
    w.row.closedByAlarm = true
    await status(w, 'done')
  }
  /** It fires: counted, and opened again when it was over or somebody had closed it. */
  const again = async (w: Working, a: Alarm, isPast = false): Promise<boolean> => {
    const { row } = w
    const wasOver = !isPast && (row.state === 'resolved' || row.status === 'done')
    row.times += 1
    row.lastAt = now
    row.minutes = countOne(row.minutes, now.getTime())
    if (wasOver) {
      row.beganAt = row.resolvedAt && a.beganAt && a.beganAt < row.resolvedAt ? now : beginning(a, now)
      row.state = 'firing'
      row.resolvedAt = null
      row.backAt = now
      row.closedByAlarm = false
      w.isBack = true
      if (row.status === 'done') await status(w, row.themeId ? 'triaged' : 'new')
    }
    w.changed = true
    return wasOver
  }

  /** Whether it goes on, as far as is known here. */
  const fires = async (mark: string): Promise<boolean> => {
    const own = known.get(mark)
    if (own && isFresh(own)) return own.row.state === 'firing'
    return (await manyNow())?.row.others!.alarms.find((o) => o.f === mark)?.s === 'firing'
  }

  const one = async ({ tool, alarm, mark }: (typeof marked)[number], endedAt: Date | null = null): Promise<AlarmOutcome> => {
    const own = known.get(mark)
    const messageId = alarm.messageId && digest(alarm.messageId)
    if (alarm.state === 'resolved') {
      if (own && isFresh(own)) {
        if (own.row.state === 'firing') await over(own, ending(alarm, own.row, now))
        return 'resolved'
      }
      const all = await manyNow()
      const listed = all?.row.others!.alarms.find((o) => o.f === mark)
      if (!all || !listed) return 'unknown'
      listed.s = 'resolved'
      all.changed = true
      if (all.row.state === 'firing' && all.row.others!.more.length === 0 && all.row.others!.alarms.every((o) => o.s === 'resolved')) await over(all, now)
      return 'resolved'
    }
    if (messageId && own?.row.messageIds.includes(messageId)) return 'repeated'
    const words = wordsOf(alarm)
    const remember = (row: AlarmRow) => {
      if (messageId) row.messageIds = [...row.messageIds, messageId].slice(-REMEMBERED)
    }
    if (own && isFresh(own)) {
      const { row } = own
      remember(row)
      // it is from before the end that the item has: one more of a time that is over
      if (endedAt && row.state === 'resolved' && row.resolvedAt && alarm.saidAt! < row.resolvedAt) {
        await again(own, alarm, true)
        return 'again'
      }
      Object.assign(row, { title: words.title, severity: words.severity ?? row.severity, latestText: words.text ?? row.latestText, link: words.link ?? row.link })
      const isBack = await again(own, alarm)
      if (isBack) told.push({ itemId: row.itemId, mark: null, isBack })
      return isBack ? 'back' : 'again'
    }

    // of the storm that goes on, or one too many for an item of its own
    const all = await manyNow()
    const listed = all?.row.others!.alarms.find((o) => o.f === mark)
    if (messageId && all?.row.messageIds.includes(messageId)) return 'repeated'
    different ??= await newAlarmsSince(tx, projectId, new Date(now.getTime() - HOUR_MS))
    if (listed || all?.row.others!.more.includes(mark) || different >= L.differentAnHour) {
      const { severity, service, environment } = words
      const about = { ...(severity ? { v: severity } : {}), ...(service ? { w: service } : {}), ...(environment ? { e: environment } : {}) }
      const entry: ListedOther = { f: mark, t: cutTo(words.title, 200), s: 'firing', n: 1, a: now.getTime(), ...about }
      if (!all) {
        const item = await createFeedbackItem(tx, env, intakeOf(tool), projectId, { title: MANY, body: `More than ${L.differentAnHour} different alarms came within an hour. The ones beyond stand together here.\n\nThe first of them: ${words.title}` })
        const row = await insertAlarm(tx, { itemId: item.id, projectId, tool, fingerprint: null, service: null, environment: null, severity: null, latestText: null, link: null, beganAt: now, follows: null, others: { alarms: [entry], more: [] }, messageIds: messageId ? [messageId] : [] }, now)
        row.minutes = countOne(row.minutes, now.getTime())
        many = { row, changed: true, isBack: false }
        isNew++
        told.push({ itemId: item.id, mark, isBack: false })
        return 'many'
      }
      const { others } = all.row
      // its end is here already: counted, and not open again
      const isPast = endedAt !== null && listed?.s === 'resolved'
      if (isPast) listed!.n += 1
      else if (listed) {
        if (listed.s === 'resolved') told.push({ itemId: all.row.itemId, mark, isBack: true })
        Object.assign(listed, { t: entry.t, s: 'firing', n: listed.n + 1, a: entry.a, ...about })
      } else if (others!.alarms.length < L.listed) {
        others!.alarms.push(entry)
        told.push({ itemId: all.row.itemId, mark, isBack: false })
      } else if (!others!.more.includes(mark) && others!.more.length < MARKS_BEYOND) others!.more.push(mark)
      remember(all.row)
      await again(all, alarm, isPast)
      return 'many'
    }

    const item = await createFeedbackItem(tx, env, intakeOf(tool), projectId, { title: words.title, body: words.body })
    const row = await insertAlarm(
      tx,
      {
        itemId: item.id, projectId, tool, fingerprint: mark, service: words.service, environment: words.environment, severity: words.severity, latestText: words.text, link: words.link,
        beganAt: beginning(alarm, now), follows: own?.row.itemId ?? null, others: null, messageIds: messageId ? [messageId] : [],
      },
      now,
    )
    row.minutes = countOne(row.minutes, now.getTime())
    known.set(mark, { row, changed: true, isBack: false })
    different++
    isNew++
    told.push({ itemId: item.id, mark: null, isBack: false })
    return 'new'
  }

  const outcomes: AlarmOutcome[] = []
  for (const m of marked) {
    if (m.alarm.state === 'resolved') ends.add(m.tool, m.alarm)
    const endedAt = m.alarm.state === 'firing' ? ends.after(m.tool, m.alarm) : null
    const fired = endedAt !== null && (await fires(m.mark))
    outcomes.push(await one(m, endedAt))
    // what it opened is over: its end came first
    if (endedAt && !fired && (await fires(m.mark))) await one({ ...m, alarm: { ...m.alarm, state: 'resolved', endedAt } })
  }
  await keepEnds(tx, projectId, ends, now.getTime())

  const touched = [...known.values(), ...(many ? [many] : [])].filter((w) => w.changed)
  for (const w of touched) {
    const { row } = w
    const asked = row.themeAskedAt ? new Date(row.themeAskedAt).getTime() : 0
    const asksTheme = row.times > 1 && row.state === 'firing' && row.status !== 'declined' && (w.isBack || now.getTime() - asked >= THEME_AGAIN_MS)
    if (asksTheme) row.themeAskedAt = now
    await writeAlarm(tx, row, { looksAgain: w.isBack })
    // FDB-1: the same alarm after its theme was finished is "back again"
    if (asksTheme) await queueVerdictsOfReport(tx, row.itemId, [row.themeId], now.getTime())
  }
  if (isNew > 0 || touched.some((w) => w.isBack)) await queueAlarmLook(tx, projectId, now.getTime())
  // AUT-6: an agent that looks into alarms hears of them
  if (touched.length > 0) await alarmsChanged(tx, projectId, now.getTime())
  await tellAlarms(tx, projectId, told, now.getTime())
  return outcomes
}
