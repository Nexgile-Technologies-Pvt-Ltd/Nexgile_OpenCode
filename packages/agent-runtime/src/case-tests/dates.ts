/**
 * The dates of a case move together (QUA-3), by whole weeks: so a Friday stays a Friday, every span stays as long as it was, and the date itself is
 * gone. The dates of the package stay where they are, so none of the case may come to the other side of one of them: a rule that held in the real
 * case has to hold in the test.
 */

export interface Day {
  y: number
  /** From 1 on. */
  m: number
  d: number
}
export interface DateFound {
  start: number
  end: number
  day: Day
  /** A month alone, as in `December 2026`. */
  isMonth?: true
  write(day: Day): string
}

const DAY_MS = 86_400_000
const numberOf = ({ y, m, d }: Day): number => Math.round(Date.UTC(y, m - 1, d) / DAY_MS)
const dayFrom = (number: number): Day => {
  const at = new Date(number * DAY_MS)
  return { y: at.getUTCFullYear(), m: at.getUTCMonth() + 1, d: at.getUTCDate() }
}
export const movedBy = (day: Day, days: number): Day => dayFrom(numberOf(day) + days)
export const dayNumber = numberOf

const isDay = ({ y, m, d }: Day): boolean => {
  if (y < 1900 || y > 2199 || m < 1 || m > 12 || d < 1) return false
  const back = dayFrom(numberOf({ y, m, d }))
  return back.m === m && back.d === d
}
const fullYear = (text: string): number => (text.length === 4 ? Number(text) : Number(text) + (Number(text) > 69 ? 1900 : 2000))
const padded = (value: number, like: string): string => String(value).padStart(like.length > 1 || like.startsWith('0') ? 2 : 1, '0')
const yearAs = (year: number, like: string): string => (like.length === 4 ? String(year) : String(year % 100).padStart(2, '0'))

/** Months by their names in the languages of the letters that agents read. */
const LANGUAGES = ['en', 'de', 'fr', 'es', 'it', 'nl', 'pt', 'pl']
interface MonthName {
  month: number
  names: readonly string[]
}
const MONTHS = (() => {
  const all = new Map<string, MonthName>()
  for (const language of LANGUAGES) {
    for (const form of ['long', 'short'] as const) {
      // with a day, because some languages write a month beside one in another way
      for (const withDay of [true, false]) {
        const say = new Intl.DateTimeFormat(language, { month: form, timeZone: 'UTC', ...(withDay && { day: 'numeric' }) })
        const names = Array.from({ length: 12 }, (_, month) => say.formatToParts(Date.UTC(2026, month, 5)).find(({ type }) => type === 'month')!.value.replace(/\.$/, ''))
        if (names.some((name) => /\d/.test(name))) continue
        for (const [index, name] of names.entries()) if (!all.has(name.toLowerCase())) all.set(name.toLowerCase(), { month: index + 1, names })
      }
    }
  }
  return all
})()
const MONTH_WORD = [...MONTHS.keys()].sort((a, b) => b.length - a.length).map((name) => name.replace(/[.\\]/g, '\\$&')).join('|')

const nameAs = (month: number, like: string): string => {
  const made = MONTHS.get(like.toLowerCase())!.names[month - 1]!
  if (like === like.toUpperCase()) return made.toUpperCase()
  return like[0] === like[0]!.toUpperCase() ? made[0]!.toUpperCase() + made.slice(1) : made.toLowerCase()
}
const ORDINAL = ['th', 'st', 'nd', 'rd']
const ordinalOf = (day: number): string => ORDINAL[day % 100 >= 11 && day % 100 <= 13 ? 0 : day % 10] ?? 'th'
/** `28th`; in French only the first day of a month has one. */
const endAs = (day: number, like: string): string => (/^(?:st|nd|rd|th)$/i.test(like) ? ordinalOf(day) : /^er$/i.test(like) && day !== 1 ? '' : like)

const BEGIN = '(?<![\\p{L}\\p{N}.,/:-])'
const END = '(?![\\p{L}\\p{N}]|[.,/:-]\\p{N})'
const ISO = new RegExp(`(?<![\\p{N}-])(\\d{4})([-/.])(\\d{1,2})\\2(\\d{1,2})(?=T\\d|_|${END})`, 'gu')
const NUMBERS = new RegExp(`${BEGIN}(\\d{1,2})(\\. ?|[-/])(\\d{1,2})\\2(\\d{4}|\\d{2})${END}`, 'gu')
const TOGETHER = /(?<![\p{L}\p{N}.,-])(20\d{2}|19\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?![\p{L}\p{N}]|[.,]\d)/gu
const DAY_FIRST = new RegExp(`(?<![\\p{L}\\p{N}])(\\d{1,2})(st|nd|rd|th|er|º|°)?(-|\\.? {0,2}(?:of |de |do )?)(${MONTH_WORD})(?!\\p{L})(-|\\.?,? {0,2}(?:de |del |do )?)(\\d{4}(?!\\p{N})|'?\\d{2}(?![\\p{N}:.]))?`, 'giu')
const MONTH_FIRST = new RegExp(`(?<!\\p{L})(${MONTH_WORD})(\\.? {1,2})(\\d{1,2})(st|nd|rd|th)?(?![\\p{N}:])(,? {1,2})?(\\d{4})?(?!\\p{N})`, 'giu')
const MONTH_ALONE = new RegExp(`(?<!\\p{L})(${MONTH_WORD})(\\.? {1,2}(?:de |del |do )?)(\\d{4})(?!\\p{N})`, 'giu')
/** `am 28.12.`: only behind a word that says so, because `2.1.` can be the number of a chapter. */
const SHORT = /(?<=(?<!\p{L})(?:am|vom|zum|bis|ab|seit|den|dem|der|on|until|from|since|until the) )(\d{1,2})\.( ?)(\d{1,2})\.(?!\d)/giu

export type Order = 'day_first' | 'month_first'

/** Which number of `05/06/2026` is the day. It is asked of all texts of a case together: one `28/06/2026` says it. Null: none says it. */
export function orderIn(texts: Iterable<string>): Order | null {
  const says = { day_first: 0, month_first: 0 }
  for (const text of texts) {
    if (!/\d[-/]\d/.test(text)) continue
    for (const [, first, by, second] of text.matchAll(NUMBERS)) {
      if (by!.startsWith('.')) continue
      if (Number(first) > 12 && Number(second) <= 12) says.day_first++
      if (Number(second) > 12 && Number(first) <= 12) says.month_first++
    }
  }
  return says.day_first === says.month_first ? null : says.day_first > says.month_first ? 'day_first' : 'month_first'
}

/** Every date in a text, in its order. `year`: what somebody means who writes none. */
export function datesIn(text: string, { order, near }: { order: Order; near: Day }): DateFound[] {
  if (!/\d/.test(text)) return []
  const found: DateFound[] = []
  const add = (match: RegExpExecArray | RegExpMatchArray, day: Day, write: DateFound['write'], more: { isMonth?: true; end?: number } = {}) => {
    const start = match.index!
    if (isDay(day)) found.push({ start, end: more.end ?? start + match[0].length, day, write, ...(more.isMonth && { isMonth: true }) })
  }
  /** The year that lies nearest to the case. */
  const yearOf = (m: number, d: number): number => [near.y - 1, near.y, near.y + 1].toSorted((a, b) => Math.abs(numberOf({ y: a, m, d }) - numberOf(near)) - Math.abs(numberOf({ y: b, m, d }) - numberOf(near)))[0]!

  for (const match of text.matchAll(ISO)) {
    const [, y, by, m, d] = match as unknown as string[]
    add(match, { y: Number(y), m: Number(m), d: Number(d) }, (to) => `${to.y}${by}${padded(to.m, m!)}${by}${padded(to.d, d!)}`)
  }
  for (const match of text.matchAll(NUMBERS)) {
    const [, first, by, second, y] = match as unknown as [string, string, string, string, string]
    const isMonthFirst = !by.startsWith('.') && (Number(second) > 12 || (order === 'month_first' && Number(first) <= 12))
    const [d, m] = isMonthFirst ? [second, first] : [first, second]
    add(match, { y: fullYear(y), m: Number(m), d: Number(d) }, (to) => (isMonthFirst ? `${padded(to.m, m)}${by}${padded(to.d, d)}${by}${yearAs(to.y, y)}` : `${padded(to.d, d)}${by}${padded(to.m, m)}${by}${yearAs(to.y, y)}`))
  }
  for (const match of text.matchAll(TOGETHER)) add(match, { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) }, (to) => `${to.y}${String(to.m).padStart(2, '0')}${String(to.d).padStart(2, '0')}`)
  if (/\p{L}{3}/u.test(text)) {
    for (const match of text.matchAll(DAY_FIRST)) {
      const [all, d, end = '', between, name, then, y] = match as unknown as [string, string, string | undefined, string, string, string, string | undefined]
      const m = MONTHS.get(name.toLowerCase())!.month
      const year = y === undefined ? yearOf(m, Number(d)) : fullYear(y.replace("'", ''))
      // without a year, what stands behind the month does not belong to it
      const until = match.index + (y === undefined ? all.length - then.length : all.length)
      add(match, { y: year, m, d: Number(d) }, (to) => `${padded(to.d, d)}${endAs(to.d, end)}${between}${nameAs(to.m, name)}${y === undefined ? '' : `${then}${y.startsWith("'") ? "'" : ''}${yearAs(to.y, y.replace("'", ''))}`}`, { end: until })
    }
    for (const match of text.matchAll(MONTH_FIRST)) {
      const [all, name, between, d, end = '', then = '', y] = match as unknown as [string, string, string, string, string | undefined, string | undefined, string | undefined]
      // `it may 5 times …`
      if (y === undefined && /^\p{Ll}/u.test(name)) continue
      const m = MONTHS.get(name.toLowerCase())!.month
      const until = match.index + (y === undefined ? all.length - then.length : all.length)
      add(match, { y: y === undefined ? yearOf(m, Number(d)) : Number(y), m, d: Number(d) }, (to) => `${nameAs(to.m, name)}${between}${padded(to.d, d)}${endAs(to.d, end)}${y === undefined ? '' : `${then}${to.y}`}`, { end: until })
    }
    for (const match of text.matchAll(MONTH_ALONE)) {
      const [, name, between, y] = match as unknown as [string, string, string, string]
      add(match, { y: Number(y), m: MONTHS.get(name.toLowerCase())!.month, d: 15 }, (to) => `${nameAs(to.m, name)}${between}${to.y}`, { isMonth: true })
    }
    for (const match of text.matchAll(SHORT)) {
      const [, d, by, m] = match as unknown as [string, string, string, string]
      if (Number(m) >= 1 && Number(m) <= 12) add(match, { y: yearOf(Number(m), Number(d)), m: Number(m), d: Number(d) }, (to) => `${padded(to.d, d)}.${by}${padded(to.m, m)}.`)
    }
  }
  // the longest one of those that lie over each other: `28 December 2026` and not `December 2026`
  const out: DateFound[] = []
  for (const one of found.toSorted((a, b) => a.start - b.start || b.end - a.end)) if (!out.some((other) => one.start < other.end && other.start < one.end)) out.push(one)
  return out
}

export interface DatesToMove {
  /** Every day that the case names, also those of its own steps. Birthdays do not count: they are on no side of anything. */
  days: Iterable<number>
  /** The moments at which something happened in the runs, and the time zone in which the package counts. */
  moments: readonly Date[]
  timeZone: string
  /** Every day that the package names. */
  fixed: Iterable<number>
  /** From 0 to below 1. */
  random(): number
}

const MOST_WEEKS = 160
const offsetAt = (zone: string) => {
  const say = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' })
  return (at: number): string => say.formatToParts(at).find(({ type }) => type === 'timeZoneName')!.value
}

/**
 * By how many days all dates move: whole weeks, and no date comes to the other side of one that the package names. About a year, so that the time
 * of the year stays, when there is room for it. Null: there is no room at all, and the dates stay.
 */
export function daysToMove({ days, moments, timeZone, fixed, random }: DatesToMove): number | null {
  const bounds = [...new Set(fixed)].sort((a, b) => a - b)
  let [least, most] = [-MOST_WEEKS * 7, MOST_WEEKS * 7]
  for (const day of new Set([...days, ...moments.map((at) => Math.floor(at.getTime() / DAY_MS))])) {
    let [low, high] = [0, bounds.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (bounds[middle]! <= day) low = middle + 1
      else high = middle
    }
    // on the day itself or behind it, and before the next one
    if (low > 0) least = Math.max(least, bounds[low - 1]! - day)
    if (low < bounds.length) most = Math.min(most, bounds[low]! - 1 - day)
    // a last day that still holds has to hold
    if (low > 0 && bounds[low - 1] === day) most = Math.min(most, 0)
  }
  const room = Array.from({ length: 2 * MOST_WEEKS + 1 }, (_, index) => (index - MOST_WEEKS) * 7).filter((shift) => shift !== 0 && shift >= least && shift <= most)
  if (room.length === 0) return null
  // where the clocks have not changed in between, nine in the morning stays nine in the morning
  const at = offsetAt(timeZone)
  const same = room.filter((shift) => moments.every((moment) => at(moment.getTime()) === at(moment.getTime() + shift * DAY_MS)))
  const good = same.length > 0 ? same : room
  const away = (shift: number): number => Math.min(...[1, 2, 3].map((years) => Math.abs(Math.abs(shift) - years * 364)))
  const nearest = good.filter((shift) => away(shift) <= 28)
  const chosen = nearest.length > 0 ? nearest : good
  return chosen[Math.floor(random() * chosen.length)]!
}
