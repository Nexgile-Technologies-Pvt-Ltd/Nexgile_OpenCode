/**
 * Moments as a person reads them, in their own time zone. An hour that comes twice, when summer time ends, must not look the same twice:
 * when the clock changed while the run was going, each time says how far it is from UTC, and so does a moment in that hour.
 */
import type { Language } from '../i18n/index.ts'
import { clearly, dayIn, formatOf, isOnlyDay } from '../ui/time.ts'
import { tagOf } from './lengths.ts'

export interface Times {
  timeZone: string
  /** `10:02` */
  time(at: string): string
  /** `Friday, 4 December 2026` */
  day(at: string): string
  /** `4 Dec 2026` */
  date(at: string): string
  /** `4 Dec 2026, 10:02` */
  moment(at: string): string
  /** The same, for when something was changed in a system. Of one that keeps only days: `4 Dec 2026` */
  asOf(at: string): string
}

const DAY_MS = 86_400_000

export const isDay = (text: string): boolean => text.length === 10

/** `25–31 Dec 2026`, or `24 Dec 2026, 09:00 – 10:00` for a part of a day, in the time zone of the area. */
export function spanIn(language: Language, timeZone: string, from: string, to: string): string {
  if (isDay(from) && isDay(to)) return formatOf(tagOf(language), { dateStyle: 'medium', timeZone: 'UTC' }).formatRange(Date.parse(from), Date.parse(to))
  const format = formatOf(tagOf(language), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone })
  const [first, last] = [clearly(format, Date.parse(from)), clearly(format, Date.parse(to))]
  return first.endsWith(')') || last.endsWith(')') ? `${first} – ${last}` : format.formatRange(Date.parse(from), Date.parse(to))
}

/** `first` and `last` are the ends of what is shown together. */
export function timesIn(language: Language, timeZone: string, first: string, last: string): Times {
  const tag = language === 'en' ? 'en-GB' : 'de-DE'
  const make = (options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => formatOf(tag, { timeZone, ...options })
  const clock = make({ hour: '2-digit', minute: '2-digit' })
  const day = make({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const date = make({ day: 'numeric', month: 'short', year: 'numeric' })
  const moment = make({ day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  const zone = make({ timeZoneName: 'shortOffset' })
  const offsetAt = (at: number): string => zone.formatToParts(at).find((part) => part.type === 'timeZoneName')?.value ?? ''

  const [from, to] = [Date.parse(first), Date.parse(last)]
  const usual = offsetAt(from)
  let changes = offsetAt(to) !== usual
  // a run of more than half a year can begin and end with the same offset
  for (let at = from + 30 * DAY_MS; !changes && at < to; at += 30 * DAY_MS) changes = offsetAt(at) !== usual

  const shown = (format: Intl.DateTimeFormat, at: number): string => {
    const offset = offsetAt(at)
    return changes || offset !== usual ? `${format.format(at)} (${offset})` : clearly(format, at)
  }
  const atMoment = (at: string): string => shown(moment, Date.parse(at))
  return {
    timeZone,
    time: (at) => shown(clock, Date.parse(at)),
    day: (at) => day.format(Date.parse(at)),
    date: (at) => date.format(Date.parse(at)),
    moment: atMoment,
    asOf: (at) => (isOnlyDay(at) ? dayIn(language, at.slice(0, 10)) : atMoment(at)),
  }
}
