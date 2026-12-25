/** Times of the page itself, by the clock of the browser. For moments of a run take `src/runs/times.ts`. */
import type { Language } from '../i18n/index.ts'

const tagOf = (language: Language): string => (language === 'en' ? 'en-GB' : 'de-DE')

/** `10:42` */
export const clockIn = (language: Language, at: number, timeZone?: string): string => new Intl.DateTimeFormat(tagOf(language), { hour: '2-digit', minute: '2-digit', timeZone }).format(at)

/** `4 December 2026 at 10:42` */
export const momentIn = (language: Language, at: number, timeZone?: string): string =>
  new Intl.DateTimeFormat(tagOf(language), { dateStyle: 'long', timeStyle: 'short', timeZone }).format(at)

/** `3 minutes ago` */
export function agoIn(language: Language, ms: number): string {
  const seconds = Math.max(Math.round(ms / 1000), 0)
  const format = new Intl.RelativeTimeFormat(tagOf(language), { numeric: 'always' })
  if (seconds < 60) return format.format(-seconds, 'second')
  if (seconds < 3600) return format.format(-Math.floor(seconds / 60), 'minute')
  return seconds < 86_400 ? format.format(-Math.floor(seconds / 3600), 'hour') : format.format(-Math.floor(seconds / 86_400), 'day')
}
