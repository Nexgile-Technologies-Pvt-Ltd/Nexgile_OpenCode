/** At which times nobody is told (OBS-4): by the clock on the wall of the area, also on the two days on which the clocks change. */
import type { QuietTimes } from './rule.ts'

const clocks = new Map<string, Intl.DateTimeFormat>()
function wallOf(at: Date, timeZone: string): { time: string; isWeekend: boolean } {
  const clock = clocks.get(timeZone) ?? new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  clocks.set(timeZone, clock)
  const parts = Object.fromEntries(clock.formatToParts(at).map(({ type, value }) => [type, value]))
  return { time: `${parts.hour}:${parts.minute}`, isWeekend: parts.weekday === 'Sat' || parts.weekday === 'Sun' }
}

export function isQuiet(quiet: QuietTimes | undefined, at: Date, timeZone: string): boolean {
  if (!quiet) return false
  const { time, isWeekend } = wallOf(at, timeZone)
  if (quiet.weekends && isWeekend) return true
  const { from, to } = quiet
  if (from === undefined || to === undefined) return false
  return from < to ? time >= from && time < to : time >= from || time < to
}
