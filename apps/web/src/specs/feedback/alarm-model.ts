/**
 * The words and the line of an alarm from production (BTN-4), with no React, so the tests read them directly: how often it came and
 * when last, how it stands, after which merge it began, and the points of the small line of the last hour.
 *
 * Titles, services and the names of pull requests come from outside: shown as text, never as markup.
 */
import { FEEDBACK_ALARM_LIMITS, type AlarmMerge, type AlarmTool, type FeedbackAlarm, type FeedbackItem, type FeedbackSummary, type FeedbackAlarmSummary } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatDateTime, formatNumber } from '../../format'

type T = (key: string, values?: Record<string, unknown>) => string
export interface Words {
  key: string
  values?: Record<string, string | number>
}

/** The tools by their own names; null: something of the customer's. */
export const ALARM_TOOL_NAMES: Readonly<Record<AlarmTool, string | null>> = { alertmanager: 'Prometheus Alertmanager', grafana: 'Grafana', sentry: 'Sentry', datadog: 'Datadog', pagerduty: 'PagerDuty', own: null }

/** Counting is no change that a page is told of, so a page that shows an alarm reads it again this often. */
export const ALARMS_REFRESH_MS = 60_000
const JUST_NOW_MS = 45_000

/** "38 times, last 2 minutes ago"; one that came once: "12 minutes ago". */
export function comesWords(item: Pick<FeedbackSummary, 'times' | 'lastAt'>, now: number, locale: string, t: T): string {
  const when = relativeTime(item.lastAt, now, locale) ?? formatDateTime(item.lastAt)
  if (item.times <= 1) return when
  const values = { count: item.times, n: formatNumber(item.times) }
  return now - Date.parse(item.lastAt) < JUST_NOW_MS ? t('specs.feedback.alarm.timesNow', values) : t('specs.feedback.alarm.times', { ...values, when })
}

/** The second line of an alarm in a list: "Alarm from production, 38 times, last 2 minutes ago", and that it is over. */
export function alarmLine(item: Pick<FeedbackSummary, 'times' | 'lastAt'> & { alarm: FeedbackAlarmSummary | null }, now: number, locale: string, t: T): string {
  const values = { comes: comesWords(item, now, locale, t) }
  return t(item.alarm?.state === 'resolved' ? 'specs.feedback.alarm.lineOver' : 'specs.feedback.alarm.line', values)
}

/** "Began 12 minutes after pull request 219 was merged": a time, never a cause. */
export function mergedBefore(merge: Pick<AlarmMerge, 'number' | 'minutesBefore'>): Words {
  const { number, minutesBefore: minutes } = merge
  if (minutes < 1) return { key: 'specs.feedback.alarm.afterMerge.atOnce', values: { number } }
  if (minutes < 120) return { key: 'specs.feedback.alarm.afterMerge.minutes', values: { number, count: minutes } }
  return { key: 'specs.feedback.alarm.afterMerge.hours', values: { number, count: Math.round(minutes / 60) } }
}

/** It becomes Done by itself once it is over: while nobody worked on it (the server's rule, count.ts). */
export const closesItself = (item: Pick<FeedbackItem, 'status' | 'theme' | 'quotes' | 'links'> & { alarm: Pick<FeedbackAlarm, 'state' | 'many'> | null }): boolean =>
  item.alarm?.state === 'firing' && !item.alarm.many && item.status === 'new' && !item.theme && item.quotes.length === 0 && item.links.length === 0

// ── the line of the last hour ──────────────────────────────────────────────

export const PART_MINUTES = 60 / FEEDBACK_ALARM_LIMITS.parts

/** A point for each five minutes, the newest at the end, inside `width` by `height` with room for the line's own thickness. */
export function hourPoints(lastHour: readonly number[], width: number, height: number, room: number): Array<{ x: number; y: number }> {
  const most = Math.max(1, ...lastHour)
  const step = (width - 2 * room) / Math.max(1, lastHour.length - 1)
  const round = (n: number) => Math.round(n * 100) / 100
  return lastHour.map((n, i) => ({ x: round(room + i * step), y: round(height - room - (n / most) * (height - 2 * room)) }))
}

export const inLastHour = (lastHour: readonly number[]): number => lastHour.reduce((all, n) => all + n, 0)
