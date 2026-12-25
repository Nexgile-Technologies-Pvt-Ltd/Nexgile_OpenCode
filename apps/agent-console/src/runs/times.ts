/**
 * Moments as a person reads them, in their own time zone. An hour that comes twice, when summer time ends, must not look the same twice:
 * when the clock changed while the run was going, each time says how far it is from UTC.
 */
import type { Language } from '../i18n/index.ts'

export interface Times {
  timeZone: string
  /** `10:02` */
  time(at: string): string
  /** `Friday, 4 December 2026` */
  day(at: string): string
  /** `4 Dec 2026, 10:02` */
  moment(at: string): string
}

const DAY_MS = 86_400_000

/** `first` and `last` are the ends of what is shown together. */
export function timesIn(language: Language, timeZone: string, first: string, last: string): Times {
  const tag = language === 'en' ? 'en-GB' : 'de-DE'
  const make = (options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => new Intl.DateTimeFormat(tag, { timeZone, ...options })
  const clock = make({ hour: '2-digit', minute: '2-digit' })
  const day = make({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const moment = make({ day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  const zone = make({ timeZoneName: 'shortOffset' })
  const offsetAt = (at: number): string => zone.formatToParts(at).find((part) => part.type === 'timeZoneName')?.value ?? ''

  const [from, to] = [Date.parse(first), Date.parse(last)]
  const usual = offsetAt(from)
  let changes = offsetAt(to) !== usual
  // a run of more than half a year can begin and end with the same offset
  for (let at = from + 30 * DAY_MS; !changes && at < to; at += 30 * DAY_MS) changes = offsetAt(at) !== usual

  const withOffset = (text: string, at: number): string => {
    const offset = offsetAt(at)
    return changes || offset !== usual ? `${text} (${offset})` : text
  }
  return {
    timeZone,
    time: (at) => withOffset(clock.format(Date.parse(at)), Date.parse(at)),
    day: (at) => day.format(Date.parse(at)),
    moment: (at) => withOffset(moment.format(Date.parse(at)), Date.parse(at)),
  }
}
