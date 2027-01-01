/** Times in the short forms of a list, by the clock of a zone (docs/agents/schedules.md). Without any text of the page, so other pages have them too. */
import type { Texts } from '../i18n/index.ts'
import { clearly } from '../ui/time.ts'

const tagOf = (language: Texts['language']): string => (language === 'en' ? 'en-GB' : 'de-DE')

const dayAt = (at: number, timeZone: string): string => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(at)

/** `Today, 07:00`, `Tomorrow, 07:00`, `1 Jan, 06:00`, and of another year with the year. By the clock of `timeZone`. */
export function dayTime({ language }: Pick<Texts, 'language'>, at: string, now: number, timeZone: string): string {
  const moment = Date.parse(at)
  const ahead = Math.round((Date.parse(dayAt(moment, timeZone)) - Date.parse(dayAt(now, timeZone))) / 86_400_000)
  const clock = clearly(new Intl.DateTimeFormat(tagOf(language), { hour: '2-digit', minute: '2-digit', timeZone }), moment)
  if (Math.abs(ahead) > 1) return `${shortDay({ language }, at, now, timeZone)}, ${clock}`
  const word = new Intl.RelativeTimeFormat(tagOf(language), { numeric: 'auto' }).format(ahead, 'day')
  return `${word.charAt(0).toLocaleUpperCase(tagOf(language))}${word.slice(1)}, ${clock}`
}

/** `31 Dec`, and of another year than now `4 Jan 2027`. */
export function shortDay({ language }: Pick<Texts, 'language'>, at: string, now: number, timeZone: string): string {
  const isOther = dayAt(Date.parse(at), timeZone).slice(0, 4) !== dayAt(now, timeZone).slice(0, 4)
  return new Intl.DateTimeFormat(tagOf(language), { day: 'numeric', month: 'short', ...(isOther && { year: 'numeric' }), timeZone }).format(Date.parse(at))
}

/** `07:00`, or with the seconds `07:00:01`. */
export const clockAt = ({ language }: Pick<Texts, 'language'>, at: string, timeZone: string, hasSeconds = false): string =>
  clearly(new Intl.DateTimeFormat(tagOf(language), { hour: '2-digit', minute: '2-digit', ...(hasSeconds && { second: '2-digit' }), timeZone }), Date.parse(at))

/** `0.4 s`: how long an answer took, and `< 0.1 s` for one that was there at once. */
export const seconds = ({ language }: Pick<Texts, 'language'>, ms: number): string => `${ms < 100 ? '< ' : ''}${new Intl.NumberFormat(tagOf(language), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Math.max(100, ms) / 1000)} s`

/** `41 sec`, `3 min`, `2 hr`: how long a run took. */
export function took({ language }: Pick<Texts, 'language'>, from: string, to: string): string {
  const seconds = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000))
  const [unit, count] = seconds < 90 ? (['second', seconds] as const) : seconds < 90 * 60 ? (['minute', seconds / 60] as const) : seconds < 36 * 3600 ? (['hour', seconds / 3600] as const) : (['day', seconds / 86_400] as const)
  return new Intl.NumberFormat(tagOf(language), { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 0 }).format(count)
}
