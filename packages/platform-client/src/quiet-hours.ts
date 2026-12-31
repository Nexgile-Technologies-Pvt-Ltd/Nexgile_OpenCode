/**
 * When a person wants no messages on their devices (EVR-1), in the time of the place where they are. Pure. The platform holds its messages
 * by it, and an open page the ones that it shows itself.
 */
import type { PushSettings } from './schemas/push.ts'
import { dateInTimeZone } from './schemas/specs-work-items.ts'

export type QuietHours = Pick<PushSettings, 'quiet' | 'quietFrom' | 'quietTo' | 'quietWeekend' | 'timeZone'>

const DAY_MS = 86_400_000
/** Farther than any time zone is from UTC. */
const FARTHEST_MS = 15 * 3_600_000

const clocks = new Map<string, Intl.DateTimeFormat>()
function minuteIn(at: number, timeZone: string): number {
  let clock = clocks.get(timeZone)
  if (!clock) clocks.set(timeZone, (clock = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })))
  const [h, m] = clock.format(at).split(':')
  return Number(h) * 60 + Number(m)
}

const dayAfter = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10)
const isWeekend = (day: string): boolean => [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())

/** The first moment at which the clock there shows `minute` of `day`, or later where the clocks go forward over it. */
function momentOf(day: string, minute: number, timeZone: string): number {
  const about = Date.parse(`${day}T00:00:00Z`) + minute * 60_000
  let before = about - FARTHEST_MS
  let at = about + FARTHEST_MS
  while (at - before > 1) {
    const middle = Math.floor((before + at) / 2)
    const there = dateInTimeZone(middle, timeZone)
    if (there < day || (there === day && minuteIn(middle, timeZone) < minute)) before = middle
    else at = middle
  }
  return at
}

const inWindow = (minute: number, from: number, to: number): boolean => (from < to ? minute >= from && minute < to : minute >= from || minute < to)

/** When it stops being quiet, or null when it is not quiet at `at`. */
export function quietUntil(q: QuietHours, at: number): number | null {
  if (!q.quiet || q.quietFrom === q.quietTo) return null
  let now = at
  // a window that ends in a weekend, which ends in a window: never more than a few steps
  for (let i = 0; i < 12; i++) {
    const day = dateInTimeZone(now, q.timeZone)
    const minute = minuteIn(now, q.timeZone)
    if (q.quietWeekend && isWeekend(day)) now = momentOf(dayAfter(day), 0, q.timeZone)
    else if (inWindow(minute, q.quietFrom, q.quietTo)) now = momentOf(minute < q.quietTo ? day : dayAfter(day), q.quietTo, q.timeZone)
    else break
  }
  return now === at ? null : now
}
