/**
 * Bun writes times and lists with the ICU of the system. That of Linux and Windows comes with Bun, and is the one that
 * Node.js, Chromium and our servers have; macOS brings Apple's own, which says some of them in other words:
 *
 * - "24 Dec at 09:00" where the others say "24 Dec, 09:00" (Unit tests, macos-latest, run 53078293332),
 * - "Handschrift und Häkchen" where they say "Handschrift, Häkchen", for two things of a list without a joining word,
 * - "3 min" where they say "3 mins" in British English,
 * - a name from right to left in a list with two signs around it that nobody sees, which hold it together.
 *
 * Tests say what a person reads, so on a Mac they get the words of the others. Nothing else of a time is touched: a
 * wrong day, hour, zone or order stays wrong.
 */

/** What stands between a day and its time on a Mac, in the languages whose texts the tests say. */
const BETWEEN: Record<string, string> = { en: ' at ', de: ' um ' }

/** A day with the whole name of its month has the word everywhere: "24 December at 09:00". */
const hasLongMonth = ({ dateStyle, month }: Intl.ResolvedDateTimeFormatOptions): boolean => dateStyle === 'long' || dateStyle === 'full' || month === 'long'

/** The words of a time as ICU has them elsewhere, from those of a Mac. */
export function timeAsElsewhere(said: string, options: Intl.ResolvedDateTimeFormatOptions): string {
  const word = BETWEEN[options.locale.split('-')[0]!]
  return word === undefined || hasLongMonth(options) ? said : said.replace(new RegExp(`${word}(?=\\d)`, 'g'), ', ')
}

/** The same for the things of a list: none has more signs around it than it had, and two that need no joining word get none. */
export function listAsElsewhere(list: string, words: readonly string[], { locale, type }: Intl.ResolvedListFormatOptions): string {
  const said = words.reduce((all, word) => all.replace(`\u2068${word}\u2069`, () => word), list)
  const [one, two, ...more] = words
  return locale.startsWith('de') && type === 'unit' && two !== undefined && more.length === 0 && said === `${one} und ${two}` ? `${one}, ${two}` : said
}

/** The same for minutes, in short. One minute is "1 min" everywhere. */
export function unitAsElsewhere(said: string, { locale, style, unit, unitDisplay }: Intl.ResolvedNumberFormatOptions): string {
  return locale === 'en-GB' && style === 'unit' && unit === 'minute' && unitDisplay === 'short' ? said.replace(/^(?!1\s)(.*\d\s)min$/u, '$1mins') : said
}

/** From here on this run says times, lists and minutes as they are said elsewhere. Call it on a Mac. */
export function sayTimesAsElsewhere(): void {
  const times = Intl.DateTimeFormat.prototype
  const format = Object.getOwnPropertyDescriptor(times, 'format')!.get!
  const formats = new WeakMap<Intl.DateTimeFormat, Intl.DateTimeFormat['format']>()
  Object.defineProperty(times, 'format', {
    configurable: true,
    get(this: Intl.DateTimeFormat) {
      const before = format.call(this) as Intl.DateTimeFormat['format']
      const ours = formats.get(this) ?? ((date) => timeAsElsewhere(before(date), this.resolvedOptions()))
      formats.set(this, ours)
      return ours
    },
  })
  const parts = times.formatToParts
  times.formatToParts = function (date) {
    const options = this.resolvedOptions()
    return parts.call(this, date).map((part, n, all) => (part.type === 'literal' && all[n + 1] ? { ...part, value: timeAsElsewhere(`${part.value}0`, options).slice(0, -1) } : part))
  }
  const range = times.formatRange
  times.formatRange = function (from, to) {
    return timeAsElsewhere(range.call(this, from, to), this.resolvedOptions())
  }
  const local = Date.prototype.toLocaleString
  Date.prototype.toLocaleString = function (locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return timeAsElsewhere(local.call(this, locales, options), new Intl.DateTimeFormat(locales, options).resolvedOptions())
  }
  const numbers = Intl.NumberFormat.prototype
  const number = Object.getOwnPropertyDescriptor(numbers, 'format')!.get!
  const numberFormats = new WeakMap<Intl.NumberFormat, Intl.NumberFormat['format']>()
  Object.defineProperty(numbers, 'format', {
    configurable: true,
    get(this: Intl.NumberFormat) {
      const before = number.call(this) as Intl.NumberFormat['format']
      const ours = numberFormats.get(this) ?? ((value: number | bigint) => unitAsElsewhere(before(value), this.resolvedOptions()))
      numberFormats.set(this, ours)
      return ours
    },
  })
  const list = Intl.ListFormat.prototype.format
  Intl.ListFormat.prototype.format = function (words) {
    const all = [...words]
    return listAsElsewhere(list.call(this, all), all, this.resolvedOptions())
  }
}
