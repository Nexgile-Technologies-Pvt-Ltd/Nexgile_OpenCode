/** Days where somebody is: a day is over when it is over there, not when it is in UTC. */
import { ApiError } from '../../http/errors.ts'

export const isTimeZone = (name: string): boolean => {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions().timeZone !== ''
  } catch {
    return false
  }
}
export const wrongZone = (path: string): ApiError => new ApiError('validation_failed', undefined, { details: [{ path, message: 'is a time zone, such as "Europe/Berlin"' }] })

/** `2027-01-14` */
export const dayIn = (at: Date, timeZone: string): string => new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }).format(at)
/** The day of whoever asks. `path`: where the request names the time zone. */
export function todayOf({ now }: { now(): number }, timeZone: string, path = 'query.timeZone'): string {
  if (!isTimeZone(timeZone)) throw wrongZone(path)
  return dayIn(new Date(now()), timeZone)
}
/** 0 to 23, and the day of the week, 1 for Monday. */
export function clockIn(at: Date, timeZone: string): { day: string; hour: number; weekday: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).formatToParts(at).map(({ type, value }) => [type, value]))
  const day = dayIn(at, timeZone)
  return { day, hour: Number(parts.hour), weekday: new Date(`${day}T00:00:00Z`).getUTCDay() || 7 }
}
