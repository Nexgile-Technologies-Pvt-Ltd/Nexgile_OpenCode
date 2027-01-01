/**
 * EVR-5: the locale for a date, a number, or the order of a list where the code names no language: `date.toLocaleString(shownLocale())`, `a.localeCompare(b, shownLocale())`.
 *
 * In English it is what the code asked for before there were other languages (`inEnglish`; undefined: the locale of the browser or the system), so that nothing changes
 * there. In another language it is that language, because "31.12.2026" in the middle of a Japanese sentence is read as a mistake.
 */
import i18n from 'i18next'

export function shownLocale(): string | undefined
export function shownLocale(inEnglish: string): string
export function shownLocale(inEnglish?: string): string | undefined {
  const language = i18n.resolvedLanguage
  return language && language !== 'en' ? language : inEnglish
}

/** A day as it is written in the language of the page. `inEnglish` is the text that stands there in English. */
export function shownDay(date: Date, inEnglish: string, options: Intl.DateTimeFormatOptions): string {
  const locale = shownLocale()
  return locale ? date.toLocaleDateString(locale, options) : inEnglish
}

const collators = new Map<string, Intl.Collator>()
/** The order of names in the language of the page. Made once for each language and options. */
export function shownCollator(options: Intl.CollatorOptions): Intl.Collator {
  const locale = shownLocale()
  const key = `${locale ?? ''} ${JSON.stringify(options)}`
  const there = collators.get(key) ?? new Intl.Collator(locale, options)
  collators.set(key, there)
  return there
}
