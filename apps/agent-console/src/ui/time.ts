/** Times of the page itself, in the time zone of the browser. "Now" is what the clock of the Runtime shows (`@nexgile/ui/server-clock`). For moments of a run take `src/runs/times.ts`. */
import { serverNow } from '@nexgile/ui/server-clock'
import type { Language } from '../i18n/index.ts'

const tagOf = (language: Language): string => (language === 'en' ? 'en-GB' : 'de-DE')

const made = new Map<string, Intl.DateTimeFormat>()

/**
 * Each form once: to make one costs a browser a hundred times what using it costs, and a list asks for some on each of its lines. Without a time zone it is the
 * one of the browser, which changes when somebody travels with the page open.
 */
export function formatOf(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const form = `${locale} ${options.timeZone ?? new Date().getTimezoneOffset()} ${JSON.stringify(options)}`
  let format = made.get(form)
  if (!format) made.set(form, (format = new Intl.DateTimeFormat(locale, options)))
  return format
}

/** `10:42` */
export const clockIn = (language: Language, at: number, timeZone?: string): string => clearly(formatOf(tagOf(language), { hour: '2-digit', minute: '2-digit', timeZone }), at)

/** `4 December 2026 at 10:42`, and `25 October 2026 at 02:30 (GMT+1)` in the hour that comes twice when summer time ends. */
export function momentIn(language: Language, at: number, timeZone?: string): string {
  return clearly(formatOf(tagOf(language), { dateStyle: 'long', timeStyle: 'short', timeZone }), at)
}

/** What a format with hours and minutes shows, and how far it is from UTC where the clocks show the same once more an hour before or after: `02:30 (GMT+1)`. */
export function clearly(format: Intl.DateTimeFormat, at: number): string {
  const shown = format.format(at)
  if (!CLOCKS_GO_BACK.some((ms) => format.format(at - ms) === shown || format.format(at + ms) === shown)) return shown
  const { locale, timeZone } = format.resolvedOptions()
  const offset = formatOf(locale, { timeZone, timeZoneName: 'shortOffset' }).formatToParts(at).find(({ type }) => type === 'timeZoneName')
  return offset ? `${shown} (${offset.value})` : shown
}
/** By an hour, and by half of one on Lord Howe Island. */
const CLOCKS_GO_BACK = [3_600_000, 1_800_000]

/** `4 December 2026`, for such a moment in a sentence. */
export const longDateIn = (language: Language, at: number, timeZone?: string): string => formatOf(tagOf(language), { dateStyle: 'long', timeZone }).format(at)

/** `4 Dec 2026`, for a moment of which only the day matters. */
export const dateIn = (language: Language, at: number, timeZone?: string): string => formatOf(tagOf(language), { dateStyle: 'medium', timeZone }).format(at)

/** `4 Dec 2026`, for a day that has no time and so no time zone: `2026-12-04`. */
export const dayIn = (language: Language, day: string): string => formatOf(tagOf(language), { dateStyle: 'medium', timeZone: 'UTC' }).format(Date.parse(day))

/** `4 December 2026`, `4. Dezember 2026`: with the month as a word, so that nobody can take it for 12 April. */
export const longDayIn = (language: Language, day: string): string => formatOf(tagOf(language), { dateStyle: 'long', timeZone: 'UTC' }).format(Date.parse(day))

/** `Friday, 4 December 2026`, `Freitag, 4. Dezember 2026` */
export const fullDayIn = (language: Language, day: string): string => formatOf(tagOf(language), { dateStyle: 'full', timeZone: 'UTC' }).format(Date.parse(day))

/** `Friday, 4 December 2026 at 15:00`, or without the weekday: what the clock shows by which `2026-12-04T15:00:00+01:00` is written, wherever the reader is. */
export const asWrittenIn = (language: Language, moment: string, dateStyle: 'full' | 'long' = 'full'): string => formatOf(tagOf(language), { dateStyle, timeStyle: 'short', timeZone: 'UTC' }).format(Date.parse(`${moment.slice(0, 19)}Z`))

/** The same from one time until another one: `Friday, 4 December 2026, 15:00–16:00`. */
export const spanAsWrittenIn = (language: Language, from: string, until: string): string => formatOf(tagOf(language), { dateStyle: 'full', timeStyle: 'short', timeZone: 'UTC' }).formatRange(Date.parse(`${from.slice(0, 19)}Z`), Date.parse(`${until.slice(0, 19)}Z`))

/** `4 Dec 2026`, when a system says that something was changed there: many keep only the day and give it as midnight in UTC, and others give the moment. */
export const changedDayIn = (language: Language, moment: string, timeZone?: string): string => (isOnlyDay(moment) ? dayIn(language, moment.slice(0, 10)) : dateIn(language, Date.parse(moment), timeZone))
export const isOnlyDay = (moment: string): boolean => /^\d{4}-\d{2}-\d{2}(T00:00:00(\.0+)?Z)?$/.test(moment)

/** `4 Dec`, for such a day too. */
export const shortDayIn = (language: Language, day: string): string => formatOf(tagOf(language), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(Date.parse(day))

/** `4 Dec`, and of another year than now `4 Dec 2025`: in a sentence or a list, where nothing else says the year. */
export const nearDayIn = (language: Language, day: string, today = dayOf(serverNow())): string => (day.slice(0, 4) === today.slice(0, 4) ? shortDayIn : dayIn)(language, day)

/** `Monday` */
export const weekdayIn = (language: Language, day: string): string => formatOf(tagOf(language), { weekday: 'long', timeZone: 'UTC' }).format(Date.parse(day))

/** `Today, 08:12`, `Yesterday`, `19 Dec` and, of another year, `19 Dec 2025`: when something was changed the last time, in a list. The days are those of the area. */
export function sinceIn(language: Language, at: number, now: number, timeZone?: string): string {
  const day = (moment: number): string => formatOf('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(moment)
  const ago = Math.round((Date.parse(day(now)) - Date.parse(day(at))) / 86_400_000)
  if (ago !== 0 && ago !== 1) return nearDayIn(language, day(at), day(now))
  const word = new Intl.RelativeTimeFormat(tagOf(language), { numeric: 'auto' }).format(-ago, 'day')
  return `${word.charAt(0).toLocaleUpperCase(tagOf(language))}${word.slice(1)}${ago === 0 ? `, ${clockIn(language, at, timeZone)}` : ''}`
}

/** `3 minutes ago` */
export const agoIn = (language: Language, ms: number): string => relativeIn(language, ms, -1)

/** `in 3 minutes` */
export const aheadIn = (language: Language, ms: number): string => relativeIn(language, ms, 1)

/** `5 seconds`, `1 minute`, `90 seconds`: how long something takes, in words. */
export function lengthIn(language: Language, ms: number): string {
  const seconds = Math.round(ms / 1000)
  const isMinutes = seconds >= 60 && seconds % 60 === 0
  return new Intl.NumberFormat(tagOf(language), { style: 'unit', unit: isMinutes ? 'minute' : 'second', unitDisplay: 'long' }).format(isMinutes ? seconds / 60 : seconds)
}

function relativeIn(language: Language, ms: number, sign: 1 | -1): string {
  // never "0 seconds ago": what happened this moment was a second ago
  const seconds = Math.max(Math.round(ms / 1000), 1)
  const format = new Intl.RelativeTimeFormat(tagOf(language), { numeric: 'always' })
  if (seconds < 60) return format.format(sign * seconds, 'second')
  if (seconds < 3600) return format.format(sign * Math.floor(seconds / 60), 'minute')
  return seconds < 86_400 ? format.format(sign * Math.floor(seconds / 3600), 'hour') : format.format(sign * Math.floor(seconds / 86_400), 'day')
}

/** `2026-12-28`, the day of this moment in the time zone: what a field for a day takes. */
export const dayOf = (at: number, timeZone?: string): string => formatOf('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(at)

/** The last minute of a day in this time zone, the one before the next day begins: in Chile the last hour of a day in April is there twice. Null: that is no day. */
export const endOfDay = (day: string, timeZone?: string): number | null => (/^\d{4}-\d{2}-\d{2}$/.test(day) && momentOfWall(`${day}T12:00`, timeZone) !== null ? atWall(Date.parse(day) + DAY_MS, timeZone) - 60_000 : null)

/** `2026-12-28T18:00`, what the clocks of this time zone show at a moment: what a field for a day with its time takes. */
export function wallOf(at: number, timeZone?: string): string {
  const part = Object.fromEntries(formatOf('en-GB', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).formatToParts(at).map(({ type, value }) => [type, value]))
  return `${part.year!.padStart(4, '0')}-${part.month}-${part.day}T${part.hour}:${part.minute}`
}

/** The moment at which the clocks of this time zone show this. Null: that is no such day or time. */
export function momentOfWall(wall: string, timeZone?: string): number | null {
  const wanted = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(wall) ? Date.parse(`${wall}:00Z`) : NaN
  // the 30th of February is the 2nd of March for a computer
  return Number.isNaN(wanted) || new Date(wanted).toISOString().slice(0, 16) !== wall ? null : atWall(wanted, timeZone)
}

const DAY_MS = 86_400_000
/**
 * The same, for what the clocks show as if it were UTC. As the schedules of the Runtime have it (`triggers/schedule.ts`): of a time that is there twice the
 * first one, and for one that the clocks leave out as much later, so that 02:30 is 03:30 in that night.
 */
function atWall(wanted: number, timeZone?: string): number {
  const ahead = (at: number): number => Date.parse(`${wallOf(at, timeZone)}:00Z`) - at
  // the day after 31 December 9999 has no such text
  const offsets = [ahead(wanted - DAY_MS), ahead(wanted + DAY_MS)].filter(Number.isFinite)
  // the clocks that are further ahead show it first
  return wanted - (offsets.toSorted((a, b) => b - a).find((offset) => ahead(wanted - offset) === offset) ?? offsets[0]!)
}

/** `Berlin` of `Europe/Berlin`: what people call the zone. */
export const cityOf = (timeZone: string): string => timeZone.split('/').at(-1)!.replaceAll('_', ' ')
