/**
 * Shared automation utilities.
 *
 * Cron helpers used by CronBuilder (visual editor) and AutomationInfoPage (info display).
 * Time formatting shared by AutomationsListPanel and AutomationEventTimeline.
 */

import { Cron } from 'croner'
import { nextCronTimes } from '@nexgile/shared/automations/cron-next'
import { hostNow } from '@nexgile/ui/host-clock'
import i18n from 'i18next'

/**
 * Format a timestamp as a compact relative time string (e.g. "3m", "2h", "5d").
 * Used by both AutomationsListPanel (trailing timestamp) and AutomationEventTimeline.
 */
export function formatShortRelativeTime(timestamp: number): string {
  const diff = hostNow() - timestamp
  const seconds = Math.floor(diff / 1000)
  const minutes = Math.floor(diff / 60000)
  const hours = Math.floor(diff / 3600000)
  const days = Math.floor(diff / 86400000)

  if (seconds < 60) return i18n.t('automations.when.justNow')
  const language = i18n.resolvedLanguage ?? 'en'
  // "3m ago"; the shortest way of other languages can be a bare "-3 min"
  const ago = new Intl.RelativeTimeFormat(language, { style: language === 'en' ? 'narrow' : 'short' })
  if (minutes < 60) return ago.format(-minutes, 'minute')
  if (hours < 24) return ago.format(-hours, 'hour')
  return ago.format(-days, 'day')
}

/** One run of an automation's history, as the workspace's server sends it. */
type HistoryRow = Pick<Awaited<ReturnType<typeof window.electronAPI.getAutomationHistory>>[number], 'ok' | 'prompt' | 'error' | 'skipped'> & {
  webhook?: { method: string; url: string; attempts?: number }
  script?: { script: string; exitCode: number | null }
}

/**
 * What a row of the history says about its run: why it was skipped, the webhook or script it ran, else its prompt. A
 * prompt that failed says why instead: every run has the same prompt, and it stands above the list.
 */
export function historyRowText(e: HistoryRow, t: (key: string, values: Record<string, unknown>) => string): string | undefined {
  if (e.skipped) return t('automations.skippedSummary', { reason: e.skipped })
  if (e.webhook) return `Webhook ${e.webhook.method} ${e.webhook.url}${e.webhook.attempts && e.webhook.attempts > 1 ? ` (${e.webhook.attempts} attempts)` : ''}`
  if (e.script) return `Script ${e.script.script}${e.script.exitCode !== null && e.script.exitCode !== 0 ? ` (exit ${e.script.exitCode})` : ''}`
  return e.ok ? e.prompt : e.error || e.prompt
}

const WEEKDAY_PLURALS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']
const WEEKDAY_ABBREVIATIONS: Record<string, number> = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 }

/**
 * The days of a cron day-of-week field in words, Monday first: `1,3` → "Mondays and Wednesdays",
 * `0` (or 7) → "Sundays", `2-4` → "Tuesdays, Wednesdays and Thursdays". Null for a field it cannot
 * read (steps, `L`, `#`): the description then shows the field as it is. It used to show
 * "At 14:30 (weekday: 1,3)" for every day set other than weekdays and weekends.
 */
export function weekdayNames(dow: string): string | null {
  const day = (value: string): number | null => {
    const upper = value.toUpperCase()
    if (upper in WEEKDAY_ABBREVIATIONS) return WEEKDAY_ABBREVIATIONS[upper]!
    if (!/^\d$/.test(value)) return null
    const n = Number(value)
    return n <= 7 ? n % 7 : null
  }
  const days = new Set<number>()
  for (const part of dow.split(',')) {
    const [from, to, extra] = part.split('-')
    if (extra !== undefined || !from) return null
    const start = day(from)
    const end = to === undefined ? start : day(to)
    if (start === null || end === null) return null
    // A range ending on 7 (Sunday) runs to the end of the week
    const last = to !== undefined && (to === '7' || end < start) ? (end === 0 ? 7 : end) : end
    if (last < start) return null
    for (let d = start; d <= last; d++) days.add(d % 7)
  }
  if (days.size === 0) return null
  const names = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(d => WEEKDAY_PLURALS[d]!)
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/**
 * Describe a cron expression in human-readable form. A schedule it has no words for is shown as it is: "Every 5 minutes"
 * for every fifth minute of the hours 9 to 17 on weekdays left out that nights and weekends are free.
 */
export function describeCron(cron: string): string {
  const parts = cron.trim().split(/\s+/)
  if (parts.length !== 5) return i18n.t('automations.when.invalidSchedule')

  const [minute, hour, dom, month, dow] = parts as [string, string, string, string, string]
  const whole = parts.join(' ')
  const plain = (value: string, max: number) => /^\d{1,2}$/.test(value) && Number(value) <= max
  const days = dow === '1-5' ? 'Weekdays' : dow === '0,6' || dow === '6,0' ? 'Weekends' : weekdayNames(dow)

  if (hour === '*') {
    const often = minute === '*' || minute === '*/1' ? i18n.t('automations.when.everyMinute')
      : /^\*\/\d+$/.test(minute) ? i18n.t('automations.when.everyMinutes', { slice: minute.slice(2) })
      : plain(minute, 59) ? i18n.t('automations.when.everyHourAt', { padStart: minute.padStart(2, '0') })
      : null
    if (!often || dom !== '*' || month !== '*') return whole
    if (dow === '*') return often
    return days ? `${often} on ${days === 'Weekdays' || days === 'Weekends' ? days.toLowerCase() : days}` : whole
  }
  if (!plain(minute, 59) || !plain(hour, 23) || month !== '*') return whole
  const time = `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`
  if (dom === '*') {
    if (dow === '*') return i18n.t('automations.when.dailyAt', { time })
    return days ? `${days} at ${time}` : i18n.t('automations.when.atWeekday', { time, dow })
  }
  return plain(dom, 31) && dow === '*' ? i18n.t('automations.when.monthlyOnDayAt', { dom, time }) : whole
}

/**
 * Compute the next N run times for a cron expression, as the scheduler does.
 * Pass the automation's IANA timezone: the scheduler evaluates the cron in that zone
 * (`matchesCron` in @nexgile/shared/automations), so a 9:00 New York job must not be
 * computed as 9:00 in the viewer's zone. Omitted = the system zone, like the scheduler.
 */
export function computeNextRuns(cron: string, count: number = 3, timezone?: string): Date[] {
  try {
    return nextCronTimes(cron, timezone, new Date(hostNow()), count)
  } catch {
    return []
  }
}

/** Why a schedule cannot be used: not five parts, a part (0 = minute … 4 = weekday) the scheduler cannot read, or no day that matches. */
export type CronProblem = { kind: 'parts' } | { kind: 'field'; field: number; value: string } | { kind: 'never' }

/**
 * What is wrong with a schedule, asked of the same parser that runs it, so the form neither refuses what runs (`MON`)
 * nor takes what does not (`99 9 * * *`, February 31). Null: it runs.
 */
export function cronProblem(cron: string): CronProblem | null {
  const parts = cron.trim().split(/\s+/)
  if (parts.length !== 5) return { kind: 'parts' }
  for (const [field, value] of parts.entries()) {
    try {
      new Cron(parts.map((_, i) => (i === field ? value : '*')).join(' '))
    } catch {
      return { kind: 'field', field, value }
    }
  }
  try {
    return new Cron(parts.join(' ')).nextRun() ? null : { kind: 'never' }
  } catch {
    return { kind: 'never' }
  }
}

/**
 * The next times an automation runs, for its page: none while it is turned off, and a Once task's own
 * time only, while it is still to come (its cron names the minute without the year).
 */
export function upcomingRuns(
  automation: { enabled: boolean; cron?: string; runAt?: string; timezone?: string },
  count: number = 3,
  now: number = hostNow(),
): Date[] {
  if (!automation.enabled) return []
  const once = automation.runAt ? Date.parse(automation.runAt) : NaN
  if (!Number.isNaN(once)) return once > now ? [new Date(once)] : []
  return automation.cron ? computeNextRuns(automation.cron, count, automation.timezone) : []
}

/**
 * What **Edit** on an automation's page adds for the agent: which entry of automations.json the person looks at.
 * Two automations often have the same schedule, and the agent asked which of them was meant.
 */
export function editedAutomationNote(automation: { id: string; name: string; event: string; matcherIndex: number }): string {
  return `The person opened Edit on the page of the automation ${JSON.stringify(automation.name)} (id ${JSON.stringify(automation.id)}, ` +
    `entry ${automation.matcherIndex + 1} under "${automation.event}"). They mean this one: change no other, unless they name it.`
}
