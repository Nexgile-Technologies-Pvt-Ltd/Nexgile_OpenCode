/** The days of a week, for everything that comes again. */
import type { Language } from '../i18n/index.ts'

export const WEEK = [1, 2, 3, 4, 5, 6, 7] as const

/** `Monday`, or `Mo` with `short`. */
export const dayName = (language: Language, day: number, width: 'long' | 'short' = 'long'): string => {
  // the 5th of January 1970 was a Monday
  const name = new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'de-DE', { weekday: width, timeZone: 'UTC' }).format((3 + day) * 86_400_000)
  return width === 'short' ? name.replace('.', '').slice(0, 2) : name
}
