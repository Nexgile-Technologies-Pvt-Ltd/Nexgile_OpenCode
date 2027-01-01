/**
 * Bun writes times and lists with the ICU of the system. That of Linux and Windows comes with Bun, and is the one that
 * Node.js, Chromium and our servers have; macOS brings Apple's own, which says some of them in other words:
 *
 * - "24 Dec at 09:00" where the others say "24 Dec, 09:00" (Unit tests, macos-latest, run 53078293332),
 * - "Handschrift und Häkchen" where they say "Handschrift, Häkchen", for two things of a list without a joining word.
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
  return word === undefined || hasLongMonth(options) ? said : said.replace(new RegExp(`${word}(?=\\d)`), ', ')
}

/** The same for two things of a list that needs no joining word. */
export function listAsElsewhere(said: string, [one, two, ...more]: readonly string[], { locale, type }: Intl.ResolvedListFormatOptions): string {
  return locale.startsWith('de') && type === 'unit' && two !== undefined && more.length === 0 && said === `${one} und ${two}` ? `${one}, ${two}` : said
}

/** From here on this run says times and lists as they are said elsewhere. Call it on a Mac. */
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
  const local = Date.prototype.toLocaleString
  Date.prototype.toLocaleString = function (locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return timeAsElsewhere(local.call(this, locales, options), new Intl.DateTimeFormat(locales, options).resolvedOptions())
  }
  const list = Intl.ListFormat.prototype.format
  Intl.ListFormat.prototype.format = function (words) {
    const all = [...words]
    return listAsElsewhere(list.call(this, all), all, this.resolvedOptions())
  }
}
