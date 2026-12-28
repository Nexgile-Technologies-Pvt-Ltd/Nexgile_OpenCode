/** Times of the page itself, by the clock of the browser. For moments of a run take `src/runs/times.ts`. */
import type { Language } from '../i18n/index.ts'

const tagOf = (language: Language): string => (language === 'en' ? 'en-GB' : 'de-DE')

/** `10:42` */
export const clockIn = (language: Language, at: number, timeZone?: string): string => new Intl.DateTimeFormat(tagOf(language), { hour: '2-digit', minute: '2-digit', timeZone }).format(at)

/** `4 December 2026 at 10:42` */
export const momentIn = (language: Language, at: number, timeZone?: string): string =>
  new Intl.DateTimeFormat(tagOf(language), { dateStyle: 'long', timeStyle: 'short', timeZone }).format(at)

/** `4 Dec 2026`, for a moment of which only the day matters. */
export const dateIn = (language: Language, at: number, timeZone?: string): string => new Intl.DateTimeFormat(tagOf(language), { dateStyle: 'medium', timeZone }).format(at)

/** `4 Dec 2026`, for a day that has no time and so no time zone: `2026-12-04`. */
export const dayIn = (language: Language, day: string): string => new Intl.DateTimeFormat(tagOf(language), { dateStyle: 'medium', timeZone: 'UTC' }).format(Date.parse(day))

/** `4 Dec`, for such a day too. */
export const shortDayIn = (language: Language, day: string): string => new Intl.DateTimeFormat(tagOf(language), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(Date.parse(day))

/** `Monday` */
export const weekdayIn = (language: Language, day: string): string => new Intl.DateTimeFormat(tagOf(language), { weekday: 'long', timeZone: 'UTC' }).format(Date.parse(day))

/** `Today, 08:12`, `Yesterday`, `19 Dec` and, of another year, `19 Dec 2025`: when something was changed the last time, in a list. The days are those of the area. */
export function sinceIn(language: Language, at: number, now: number, timeZone?: string): string {
  const day = (moment: number): string => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(moment)
  const ago = Math.round((Date.parse(day(now)) - Date.parse(day(at))) / 86_400_000)
  if (ago !== 0 && ago !== 1) return day(at).slice(0, 4) === day(now).slice(0, 4) ? shortDayIn(language, day(at)) : dayIn(language, day(at))
  const word = new Intl.RelativeTimeFormat(tagOf(language), { numeric: 'auto' }).format(-ago, 'day')
  return `${word.charAt(0).toLocaleUpperCase(tagOf(language))}${word.slice(1)}${ago === 0 ? `, ${clockIn(language, at, timeZone)}` : ''}`
}

/** `3 minutes ago` */
export const agoIn = (language: Language, ms: number): string => relativeIn(language, ms, -1)

/** `in 3 minutes` */
export const aheadIn = (language: Language, ms: number): string => relativeIn(language, ms, 1)

function relativeIn(language: Language, ms: number, sign: 1 | -1): string {
  const seconds = Math.max(Math.round(ms / 1000), 0)
  const format = new Intl.RelativeTimeFormat(tagOf(language), { numeric: 'always' })
  if (seconds < 60) return format.format(sign * seconds, 'second')
  if (seconds < 3600) return format.format(sign * Math.floor(seconds / 60), 'minute')
  return seconds < 86_400 ? format.format(sign * Math.floor(seconds / 3600), 'hour') : format.format(sign * Math.floor(seconds / 86_400), 'day')
}
