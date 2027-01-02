/**
 * Dates, numbers, money and sizes in the web app (WEB-12 step 8). Every `Intl` formatter under `apps/web/src` is made
 * here, so a shell page shows a time or an amount the same way on every page, in the person's language
 * (`i18n.resolvedLanguage`) and the browser's time zone. The shared screens (`packages/app-ui`) keep `getDateLocale`.
 *
 * - `formatDay`: a day without a time (`YYYY-MM-DD`), the same day for everybody.
 * - `formatDate`, `formatDateTime`, `formatDateTimeRange`, `formatRelative`, `formatNumber`, `formatMoney`, `formatBytes`: what a page shows.
 *   Server times arrive as ISO strings or epoch numbers and are formatted here, in the browser.
 * - `formatLanguageName`: the name of a language in the person's language ("German" for `de`).
 * - `dateTimeFormat`, `numberFormat`, `relativeTimeFormat`, `listFormat`, `collator`: the formatters themselves, for a page with
 *   its own rule (the usage meters, an export's size). One per language and options: making an `Intl` formatter costs
 *   far more than using one (500 secrets took over 500 ms to render in WebKit, most of it making formatters). A
 *   language `Intl` does not know falls back to English.
 */
import { i18n } from '@nexgile/shared/i18n'
import { currentZoneName, localTimeZone } from '@nexgile/shared/utils/time-zone'
import { inItsPlace } from '@nexgile/ui/from-right'
import { serverNow } from './server-clock'

/** A zone's current IANA name (`Asia/Kolkata` for the `Asia/Calcutta` Chromium and WebKit answer); one table for the web and the shared app. */
export { currentZoneName }

/** The language and time zone to format in; each defaults to the person's (the active language, the browser's zone). */
export interface FormatOptions {
  locale?: string
  timeZone?: string
  /** For moments that stand beside others of the same minute. */
  withSeconds?: boolean
}

/** The active language: what i18next resolved, else English. */
export function activeLanguage(): string {
  return i18n.resolvedLanguage || i18n.language || 'en'
}

const caches = {
  date: new Map<string, Intl.DateTimeFormat>(),
  number: new Map<string, Intl.NumberFormat>(),
  relative: new Map<string, Intl.RelativeTimeFormat>(),
  list: new Map<string, Intl.ListFormat>(),
  names: new Map<string, Intl.DisplayNames>(),
  order: new Map<string, Intl.Collator>(),
}

/**
 * The formatter for `locale` and `options`, made once. A language `Intl` refuses is read as English; options it refuses
 * (an unknown currency or time zone) throw, as `Intl` does.
 */
function cached<T>(cache: Map<string, T>, locale: string, options: object, make: (locale: string) => T): T {
  const key = `${locale}|${JSON.stringify(options)}`
  let found = cache.get(key)
  if (!found) {
    try {
      found = make(locale)
    } catch {
      found = make('en')
    }
    cache.set(key, found)
  }
  return found
}

/** Puts a long list in the order of a language, or of the browser's: `localeCompare` with a language looks its rules up again for each pair. */
export function collator(locale: string | undefined, options: Intl.CollatorOptions = {}): Intl.Collator {
  return cached(caches.order, locale ?? '', options, l => new Intl.Collator(l || undefined, options))
}

export function dateTimeFormat(locale: string, options: Intl.DateTimeFormatOptions = {}): Intl.DateTimeFormat {
  return cached(caches.date, locale, options, l => new Intl.DateTimeFormat(l, options))
}

export function numberFormat(locale: string, options: Intl.NumberFormatOptions = {}): Intl.NumberFormat {
  return cached(caches.number, locale, options, l => new Intl.NumberFormat(l, options))
}

export function relativeTimeFormat(locale: string, options: Intl.RelativeTimeFormatOptions = { numeric: 'auto' }): Intl.RelativeTimeFormat {
  return cached(caches.relative, locale, options, l => new Intl.RelativeTimeFormat(l, options))
}

export function listFormat(locale: string, options: Intl.ListFormatOptions = { style: 'long', type: 'conjunction' }): Intl.ListFormat {
  return cached(caches.list, locale, options, l => new Intl.ListFormat(l, options))
}

/** The browser's IANA time zone by its current name ("Asia/Kolkata"), or null when it names none. */
export function browserTimeZone(): string | null {
  return localTimeZone()
}

/** The time zones to choose from, by their current names and in their order; `selected` is always one of them. */
export function timeZones(selected: string): string[] {
  const known = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone').map(currentZoneName) : []
  return [...new Set(['UTC', selected, ...known])].sort()
}

/** A time zone's name as people read it: "America/New York". */
export const zoneName = (timeZone: string): string => timeZone.replaceAll('_', ' ')

/** A time from the server (ISO string or epoch milliseconds) or the browser, or null when it does not parse. */
function toDate(d: Date | number | string): Date | null {
  const at = d instanceof Date ? d.getTime() : typeof d === 'number' ? d : Date.parse(d)
  return Number.isFinite(at) ? new Date(at) : null
}

function zoned(options: Intl.DateTimeFormatOptions, timeZone: string | undefined): Intl.DateTimeFormatOptions {
  return timeZone ? { ...options, timeZone } : options
}

/** "1 Dec 2026" in the person's language and time zone; empty for a time that does not parse. */
export function formatDate(d: Date | number | string, options: FormatOptions = {}): string {
  const at = toDate(d)
  return at ? dateTimeFormat(options.locale ?? activeLanguage(), zoned({ dateStyle: 'medium' }, options.timeZone)).format(at) : ''
}

/**
 * "1 Dec 2026" for a day without a time, `YYYY-MM-DD`: the day itself, whatever the person's time zone. A day given to
 * `formatDate` as a moment (midnight, or noon) is another day somewhere: noon UTC is tomorrow in Auckland.
 */
export function formatDay(day: string, options: Pick<FormatOptions, 'locale'> = {}): string {
  return formatDate(`${day}T00:00:00Z`, { ...options, timeZone: 'UTC' })
}

/**
 * "16 January" for words around it, with its year when that is not the year of `today` (`YYYY-MM-DD`): of a day without a time, or
 * of a moment in the person's time zone.
 */
export function formatLongDay(at: string, today: string, options: FormatOptions = {}): string {
  const isDay = /^\d{4}-\d{2}-\d{2}$/.test(at)
  const day = toDate(isDay ? `${at}T00:00:00Z` : at)
  if (!day) return ''
  const locale = options.locale ?? activeLanguage()
  const zone = isDay ? 'UTC' : options.timeZone
  const isThisYear = dateTimeFormat('en', zoned({ year: 'numeric' }, zone)).format(day) === today.slice(0, 4)
  return dateTimeFormat(locale, zoned({ day: 'numeric', month: 'long', ...(isThisYear ? {} : { year: 'numeric' }) }, zone)).format(day)
}

/** The day of a moment where the person is, `YYYY-MM-DD`. In UTC it can be another one, and on New Year's Eve another year. */
export function dayHere(at: number): string {
  const day = new Date(at)
  return [String(day.getFullYear()).padStart(4, '0'), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-')
}

/** The same time of the day before, where the person is. A day has 23 or 25 hours when the clocks change. */
export function dayBefore(now: number): number {
  const at = new Date(now)
  at.setDate(at.getDate() - 1)
  return at.getTime()
}

/** By how much clocks go back when summer time ends: an hour, and half of one on Lord Howe Island. */
const CLOCKS_GO_BACK = [3_600_000, 1_800_000]

/**
 * "1 Dec 2026, 14:05" in the person's language and time zone; empty for a time that does not parse. In the hour that comes twice when summer
 * time ends, it says which of the two it is: "25 Oct 2026, 02:30 (GMT+1)".
 */
export function formatDateTime(d: Date | number | string, options: FormatOptions = {}): string {
  const at = toDate(d)
  if (!at) return ''
  const locale = options.locale ?? activeLanguage()
  const format = dateTimeFormat(locale, zoned({ dateStyle: 'medium', timeStyle: options.withSeconds ? 'medium' : 'short' }, options.timeZone))
  const shown = format.format(at)
  if (!CLOCKS_GO_BACK.some(ms => format.format(at.getTime() - ms) === shown || format.format(at.getTime() + ms) === shown)) return shown
  const offset = dateTimeFormat(locale, zoned({ timeZoneName: 'shortOffset' }, options.timeZone)).formatToParts(at).find(part => part.type === 'timeZoneName')
  return offset ? `${shown} (${offset.value})` : shown
}

/** "1 Dec 2026, 14:05 – 14:31": what both have in common stands there once. Empty when one of them does not parse. */
export function formatDateTimeRange(from: Date | number | string, to: Date | number | string, options: FormatOptions = {}): string {
  const [start, end] = [toDate(from), toDate(to)]
  const [first, last] = [formatDateTime(from, options), formatDateTime(to, options)]
  if (start && end && (first.endsWith(')') || last.endsWith(')'))) return `${first} – ${last}`
  return start && end ? dateTimeFormat(options.locale ?? activeLanguage(), zoned({ dateStyle: 'medium', timeStyle: 'short' }, options.timeZone)).formatRange(start, end) : ''
}

/**
 * "December 2026" in the person's language, for a month `YYYY-MM` (UTC, EDT-8); empty for one that does not parse. `isShort`: "Dec", where the
 * year is said beside it.
 */
export function formatMonth(month: string, { locale, isShort = false }: Pick<FormatOptions, 'locale'> & { isShort?: boolean } = {}): string {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month)
  if (!m) return ''
  return dateTimeFormat(locale ?? activeLanguage(), { ...(isShort ? { month: 'short' } : { month: 'long', year: 'numeric' }), timeZone: 'UTC' }).format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)))
}

/** The largest unit a time difference reaches, from years down to minutes. */
export const RELATIVE_UNITS: ReadonlyArray<readonly [Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 365 * 86_400_000],
  ['month', 30 * 86_400_000],
  ['week', 7 * 86_400_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
]

const DAY_MS = 86_400_000
/** Which day of the calendar a time is where the person is; two of them differ by the days between. */
const dayNumber = (at: number): number => {
  const day = new Date(at)
  return Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) / DAY_MS
}

/**
 * How far a time is from `now`: "5 minutes ago", "in 2 hours", "yesterday"; "now" under a minute. From 24 hours on the days
 * are those of the calendar where the person is: "yesterday" is the day before today and no other. Weeks, months and years
 * are counted ("1 month ago"), because "last month" would be the name of one, and 30 days ago can be this month.
 */
export function relativeTimeTo(at: number, now: number, locale: string): string {
  const diffMs = at - now
  for (const [unit, ms] of RELATIVE_UNITS) {
    if (Math.abs(diffMs) < ms) continue
    if (unit === 'day') return relativeTimeFormat(locale).format(dayNumber(at) - dayNumber(now), unit)
    return relativeTimeFormat(locale, { numeric: 'always' }).format(Math.round(diffMs / ms), unit)
  }
  return relativeTimeFormat(locale).format(0, 'second')
}

/** "5 minutes ago", "yesterday", "now" (under a minute), from `now` (the server's); empty for a time that does not parse. */
export function formatRelative(d: Date | number | string, now: number = serverNow(), options: Pick<FormatOptions, 'locale'> = {}): string {
  const at = toDate(d)
  return at ? relativeTimeTo(at.getTime(), now, options.locale ?? activeLanguage()) : ''
}

/** "1,234.5" in the person's language. */
export function formatNumber(n: number, options: Pick<FormatOptions, 'locale'> = {}): string {
  return numberFormat(options.locale ?? activeLanguage()).format(n)
}

/**
 * What a person typed as a number, without the spaces around it and in the characters a number is written with here: a
 * Chinese or Japanese keyboard writes "１５" and "２．５" as easily as "15" and "2.5".
 */
export const typedNumber = (typed: string): string => typed.normalize('NFKC').trim()

/** "35%" in the person's language, for a whole percentage (35 gives "35%", "35 %" in French). */
export function formatPercent(percent: number, options: Pick<FormatOptions, 'locale'> = {}): string {
  return numberFormat(options.locale ?? activeLanguage(), { style: 'percent', maximumFractionDigits: 0 }).format(percent / 100)
}

/** The digits after the decimal point of a currency's minor unit (USD 2, JPY 0, KWD 3); 2 for a currency `Intl` refuses. */
export function currencyDigits(currency: string): number {
  try {
    return numberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  } catch {
    return 2
  }
}

/**
 * An amount in a currency's minor unit (cents for USD, yen for JPY) in the person's language: "$20.00", "¥2,000",
 * "KWD 1.500". A currency `Intl` refuses shows as the amount and the code ("20.00 XYZ").
 */
export function formatMoney(amountMinor: number, currency: string, options: Pick<FormatOptions, 'locale'> = {}): string {
  const digits = currencyDigits(currency)
  const amount = amountMinor / 10 ** digits
  const locale = options.locale ?? activeLanguage()
  try {
    return numberFormat(locale, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount)
  } catch {
    return `${numberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount)} ${currency}`
  }
}

/**
 * US dollars that an agent spent or may spend, the same on every page: "$1.20", "$1,234.50"; below a cent as many digits as say something
 * ("$0.0042"), so that work that cost something never reads as if it cost nothing. `short`: a whole amount without its cents ("$5").
 */
export function formatDollars(amount: number, { locale, short = false }: Pick<FormatOptions, 'locale'> & { short?: boolean } = {}): string {
  const digits = amount > 0 && amount < 0.01 ? 4 : 2
  const options: Intl.NumberFormatOptions = { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: short && Number.isInteger(amount) ? 0 : digits, maximumFractionDigits: digits }
  return numberFormat(locale ?? activeLanguage(), options).format(amount > 0 ? Math.max(amount, 0.0001) : amount)
}

const BYTE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const

/**
 * A size in the person's language: "512 bytes", "1.5 kB", "3.0 MB", "1.2 GB". The same 1,024 steps and digits as the
 * desktop's `formatBytes` (`packages/shared/src/utils/binary-detection.ts`, which the web app cannot import: it reads
 * `fs`), so a size reads the same in both; only the unit's name comes from `Intl`.
 */
export function formatBytes(bytes: number, options: Pick<FormatOptions, 'locale'> = {}): string {
  const i = bytes > 0 ? Math.min(BYTE_UNITS.length - 1, Math.max(0, Math.floor(Math.log(bytes) / Math.log(1024)))) : 0
  const digits = i > 0 ? 1 : 0
  return numberFormat(options.locale ?? activeLanguage(), { style: 'unit', unit: BYTE_UNITS[i], unitDisplay: i > 0 ? 'short' : 'long', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(bytes / 1024 ** i)
}

/** Names joined as the person's language joins a list: "Acme, Globex and Initech" (`disjunction`: "… or Initech"). Names in Arabic or Hebrew keep the order of the list. For the eyes only. */
export function formatList(items: readonly string[], options: Pick<FormatOptions, 'locale'> & { style?: Intl.ListFormatStyle; type?: 'conjunction' | 'disjunction' } = {}): string {
  return listFormat(options.locale ?? activeLanguage(), { style: options.style ?? 'long', type: options.type ?? 'conjunction' }).format(items.length > 1 ? items.map(inItsPlace) : items)
}

/** The name of the language `code` in the person's language ("German" for `de`); the code where `Intl` has no name. */
export const formatLanguageName = (code: string, options: Pick<FormatOptions, 'locale'> = {}): string => nameOfCode(code, { type: 'language' }, options)

/** The name of the country `code` in the person's language ("Portugal" for `PT`); the code where `Intl` has no name. */
export const formatCountryName = (code: string, options: Pick<FormatOptions, 'locale'> = {}): string => nameOfCode(code, { type: 'region' }, options)

function nameOfCode(code: string, type: Intl.DisplayNamesOptions, options: Pick<FormatOptions, 'locale'>): string {
  try {
    return cached(caches.names, options.locale ?? activeLanguage(), type, l => new Intl.DisplayNames(l, type)).of(code) ?? code
  } catch {
    return code
  }
}

/**
 * Text in lower case as the person's language writes it ("İ" is "i" in Turkish), for filters that compare without
 * case. A language the browser refuses lowers as the browser's default does, as the formatters fall back to English.
 */
export function lowerCase(text: string, locale?: string): string {
  try {
    return text.toLocaleLowerCase(locale)
  } catch {
    return text.toLocaleLowerCase()
  }
}

let graphemes: Intl.Segmenter | null | undefined
/** The letters of a text as a person counts them: one with its accents is one, so is a flag. A browser without that has the signs. */
export function lettersOf(text: string): string[] {
  graphemes ??= typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
  return graphemes ? [...graphemes.segment(text)].map(({ segment }) => segment) : [...text]
}

/** A sentence made of parts, with its first letter in upper case as the person's language writes it ("i" is "İ" in Turkish). */
export function startSentence(text: string, locale?: string): string {
  const [first = ''] = text
  try {
    return first.toLocaleUpperCase(locale) + text.slice(first.length)
  } catch {
    return first.toLocaleUpperCase() + text.slice(first.length)
  }
}

/** A sentence with its full stop, where it has no end yet: that of Japanese and Chinese behind their letters. */
export const withItsEnd = (words: string): string => words.trimEnd().replace(/[\p{L}\p{M}\p{N})]$/u, (last) => `${last}${/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(last) ? '。' : '.'}`)
