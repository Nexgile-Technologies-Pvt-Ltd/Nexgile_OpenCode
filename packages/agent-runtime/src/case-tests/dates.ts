/**
 * The dates of a case move together (QUA-3), by whole weeks: so a Friday stays a Friday, every span stays as long as it was, and the date itself is
 * gone. The dates of the package stay where they are, so none of the case may come to the other side of one of them: a rule that held in the real
 * case has to hold in the test.
 */

import { languageOf } from '@nexgile/agent-spec/judges'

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
  /** A month alone, as in `December 2026` and `2026-12`. */
  isMonth?: true
  /** A year alone, as in `my leave of 2026`. */
  isYear?: true
  write(day: Day): string
}

const DAY_MS = 86_400_000
const numberOf = ({ y, m, d }: Day): number => Math.round(Date.UTC(y, m - 1, d) / DAY_MS)
const dayFrom = (number: number): Day => {
  const at = new Date(number * DAY_MS)
  return { y: at.getUTCFullYear(), m: at.getUTCMonth() + 1, d: at.getUTCDate() }
}
const monthOf = (number: number): number => {
  const { y, m } = dayFrom(number)
  return y * 12 + m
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
  language: string
  month: number
  names: readonly string[]
}
/** Each name with every language that has it: `November` is English and German, and the month behind it is not the same word in both. */
const MONTHS = (() => {
  const all = new Map<string, MonthName[]>()
  for (const language of LANGUAGES) {
    for (const form of ['long', 'short'] as const) {
      // with a day, because some languages write a month beside one in another way
      for (const withDay of [true, false]) {
        const say = new Intl.DateTimeFormat(language, { month: form, timeZone: 'UTC', ...(withDay && { day: 'numeric' }) })
        const names = Array.from({ length: 12 }, (_, month) => say.formatToParts(Date.UTC(2026, month, 5)).find(({ type }) => type === 'month')!.value.replace(/\.$/, ''))
        if (names.some((name) => /\d/.test(name))) continue
        for (const [index, name] of names.entries()) {
          const known = all.get(name.toLowerCase()) ?? []
          if (!known.some((one) => one.language === language)) all.set(name.toLowerCase(), [...known, { language, month: index + 1, names }])
        }
      }
    }
  }
  return all
})()
const MONTH_WORD = [...MONTHS.keys()].sort((a, b) => b.length - a.length).map((name) => name.replace(/[.\\]/g, '\\$&')).join('|')

const monthOfName = (name: string): number => MONTHS.get(name.toLowerCase())![0]!.month
/** `speaks`: the language of the text, if it is known. Without it, a name that several languages have is one of the first of them. */
const nameAs = (month: number, like: string, speaks: string | null): string => {
  const known = MONTHS.get(like.toLowerCase())!
  const made = (known.find(({ language }) => language === speaks) ?? known[0]!).names[month - 1]!
  if (like === like.toUpperCase()) return made.toUpperCase()
  return like[0] === like[0]!.toUpperCase() ? made[0]!.toUpperCase() + made.slice(1) : made.toLowerCase()
}
/** The day beside the name of a month. `23` does not say how the 6th is written, and hardly anybody writes `06. December`. */
const dayAs = (day: number, like: string): string => String(day).padStart(like.startsWith('0') ? 2 : 1, '0')
const ORDINAL = ['th', 'st', 'nd', 'rd']
const ordinalOf = (day: number): string => ORDINAL[day % 100 >= 11 && day % 100 <= 13 ? 0 : day % 10] ?? 'th'
/** `28th`; in French only the first day of a month has one. */
const endAs = (day: number, like: string): string => (/^(?:st|nd|rd|th)$/i.test(like) ? ordinalOf(day) : /^er$/i.test(like) && day !== 1 ? '' : like)

const BEGIN = '(?<![\\p{L}\\p{N}.,/:-])'
const END = '(?![\\p{L}\\p{N}]|[.,/:-]\\p{N})'
/** Behind another number only in its longest form, as in the key `customer-104-2026-11-10` that a package writes. */
const ISO = new RegExp(`(?:(?<![\\p{N}-])(?=\\d{4}[-/.])|(?<=-)(?=\\d{4}-\\d\\d-))(\\d{4})([-/.])(\\d{1,2})\\2(\\d{1,2})(?=T\\d|_|-\\d{4}-\\d\\d-|${END})`, 'gu')
/** `2026-11`, and `11/2026` as people write it. */
const MONTH_LAST = new RegExp(`(?:(?<![\\p{N}.,/:-])|(?<=[\\p{L}\\p{N}]-))((?:19|20)\\d\\d)([-/])(0[1-9]|1[0-2])(?=_|-\\d{4}-\\d\\d(?!\\d)|${END})`, 'gu')
const MONTH_THEN_YEAR = new RegExp(`(?:${BEGIN}|(?<=/\\d{4}-))(0?[1-9]|1[0-2])([-/]|(?<=\\p{L} {1,2}\\d\\d)\\.)((?:19|20)\\d\\d)(?=-\\d{1,2}/\\d{4}|${END})`, 'gu')
const NUMBERS = new RegExp(`${BEGIN}(\\d{1,2})(\\. ?|[-/])(\\d{1,2})\\2(\\d{4}|\\d{2})${END}`, 'gu')
const TOGETHER = /(?<![\p{L}\p{N}.,-])(20\d{2}|19\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?![\p{L}\p{N}]|[.,]\d)/gu
const DAY_FIRST = new RegExp(`(?<![\\p{L}\\p{N}])(\\d{1,2})(st|nd|rd|th|er|º|°)?(-|\\.? {0,2}(?:of |de |do )?)(${MONTH_WORD})(?!\\p{L})(-|\\.?,? {0,2}(?:de |del |do )?)(\\d{4}(?!\\p{N})|'?\\d{2}(?![\\p{N}:.]))?`, 'giu')
const MONTH_FIRST = new RegExp(`(?<!\\p{L})(${MONTH_WORD})(\\.? {1,2})(\\d{1,2})(st|nd|rd|th)?(?![\\p{N}:])(,? {1,2})?(\\d{4})?(?!\\p{N})`, 'giu')
const MONTH_ALONE = new RegExp(`(?<!\\p{L})(${MONTH_WORD})(\\.? {1,2}(?:de |del |do )?)(\\d{4})(?!\\p{N})`, 'giu')
/** Only behind a word that says so, because `Office 2026` and `ISO 9001:2015` are names. */
const YEAR_WORD = 'in|im|for|für|of|from|since|until|till|by|and|year|the year|jahr|jahre|jahres|von|seit|bis|ab|und|quarter|quartal|en|de|del|du|pour|depuis|nel|dal|van|sinds|em|desde|w|od|do'
const YEAR_ALONE = new RegExp(`(?<=(?<!\\p{L})(?:${YEAR_WORD}) |(?<!\\p{L})Q[1-4][ /-]?)(20\\d\\d)(?![\\p{L}\\p{N}]|[.,/:-]\\p{N}| ?(?:%|€|\\$|euros?\\b|eur\\b|pieces\\b|stück\\b|people\\b|units\\b))`, 'giu')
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

export interface DatesOf {
  order: Order
  /** The year that somebody means who writes none is the one that lies nearest to this day. */
  near: Day
  /** The language of the case, for a text that is too short to tell its own. */
  language?: string | null
}

/** Every date in a text, in its order. */
export function datesIn(text: string, { order, near, language = null }: DatesOf): DateFound[] {
  if (!/\d/.test(text)) return []
  const found: DateFound[] = []
  const add = (match: RegExpExecArray | RegExpMatchArray, day: Day, write: DateFound['write'], more: { isMonth?: true; isYear?: true; end?: number } = {}) => {
    const start = match.index!
    if (isDay(day)) found.push({ start, end: more.end ?? start + match[0].length, day, write, ...(more.isMonth && { isMonth: true }), ...(more.isYear && { isYear: true }) })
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
  // the middle of a month stands for it, and the middle of a year for that
  for (const match of text.matchAll(MONTH_LAST)) {
    const [, y, by, m] = match as unknown as [string, string, string, string]
    add(match, { y: Number(y), m: Number(m), d: 15 }, (to) => `${to.y}${by}${padded(to.m, m)}`, { isMonth: true })
  }
  for (const match of text.matchAll(MONTH_THEN_YEAR)) {
    const [, m, by, y] = match as unknown as [string, string, string, string]
    add(match, { y: Number(y), m: Number(m), d: 15 }, (to) => `${padded(to.m, m)}${by}${to.y}`, { isMonth: true })
  }
  for (const match of text.matchAll(YEAR_ALONE)) add(match, { y: Number(match[1]), m: 7, d: 15 }, (to) => String(to.y), { isYear: true })
  if (/\p{L}{3}/u.test(text)) {
    let own: string | null | undefined
    const speaks = (): string | null => (own === undefined ? (own = languageOf(text) ?? language) : own)
    // `23. November`: with this dot and a capital letter only German writes it, also in the middle of an English text
    const nameLike = (month: number, like: string, between = ''): string =>
      nameAs(month, like, between.startsWith('.') && /^\p{Lu}/u.test(like) ? 'de' : MONTHS.get(like.toLowerCase())!.length === 1 ? null : speaks())
    for (const match of text.matchAll(DAY_FIRST)) {
      const [all, d, end = '', between, name, then, y] = match as unknown as [string, string, string | undefined, string, string, string, string | undefined]
      const m = monthOfName(name)
      const year = y === undefined ? yearOf(m, Number(d)) : fullYear(y.replace("'", ''))
      // without a year, what stands behind the month does not belong to it
      const until = match.index + (y === undefined ? all.length - then.length : all.length)
      add(match, { y: year, m, d: Number(d) }, (to) => `${dayAs(to.d, d)}${endAs(to.d, end)}${between}${nameLike(to.m, name, between)}${y === undefined ? '' : `${then}${y.startsWith("'") ? "'" : ''}${yearAs(to.y, y.replace("'", ''))}`}`, { end: until })
    }
    for (const match of text.matchAll(MONTH_FIRST)) {
      const [all, name, between, d, end = '', then = '', y] = match as unknown as [string, string, string, string, string | undefined, string | undefined, string | undefined]
      // `it may 5 times …`
      if (y === undefined && /^\p{Ll}/u.test(name)) continue
      const m = monthOfName(name)
      const until = match.index + (y === undefined ? all.length - then.length : all.length)
      add(match, { y: y === undefined ? yearOf(m, Number(d)) : Number(y), m, d: Number(d) }, (to) => `${nameLike(to.m, name)}${between}${dayAs(to.d, d)}${endAs(to.d, end)}${y === undefined ? '' : `${then}${to.y}`}`, { end: until })
    }
    for (const match of text.matchAll(MONTH_ALONE)) {
      const [, name, between, y] = match as unknown as [string, string, string, string]
      add(match, { y: Number(y), m: monthOfName(name), d: 15 }, (to) => `${nameLike(to.m, name)}${between}${to.y}`, { isMonth: true })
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

export interface DatesOfCase {
  /** Every day that the case names, also those of its own steps. Birthdays do not count: they are on no side of anything. */
  days: Iterable<number>
  /** The months and years that it names alone, by their middle. */
  months?: Iterable<number>
  /** The package adds months to a date, or looks for the last day of one. */
  countsInMonths?: boolean
  /** The moments at which something happened in the runs, and the time zone in which the package counts. */
  moments: readonly Date[]
  timeZone: string
  /** Every day that the package names. */
  fixed: Iterable<number>
}
export interface DatesToMove extends DatesOfCase {
  /** From 0 to below 1. */
  random(): number
}

const MOST_WEEKS = 160
/** Asks the slow clock only once a day, but for the days on which it changes. */
const offsetAt = (zone: string) => {
  const say = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' })
  const exactly = (at: number): string => say.formatToParts(at).find(({ type }) => type === 'timeZoneName')!.value
  const begins = new Map<number, string>()
  const atBegin = (day: number): string => begins.get(day) ?? begins.set(day, exactly(day * DAY_MS)).get(day)!
  return (at: number): string => {
    const day = Math.floor(at / DAY_MS)
    return atBegin(day) === atBegin(day + 1) ? atBegin(day) : exactly(at)
  }
}
/** The day on which it is, where the package counts. */
const dayIn = (zone: string) => {
  const say = new Intl.DateTimeFormat('en', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric' })
  return (at: Date): number => {
    const [y, m, d] = (['year', 'month', 'day'] as const).map((part) => Number(say.formatToParts(at).find(({ type }) => type === part)!.value)) as [number, number, number]
    return numberOf({ y, m, d })
  }
}

/** The same day some months later, or the last one of a shorter month: as a package adds them. */
const plusMonths = (day: number, months: number): number => {
  const { y, m, d } = dayFrom(day)
  return Math.min(Date.UTC(y, m - 1 + months, d), Date.UTC(y, m + months, 0)) / DAY_MS
}
/** Some months are three days longer than others, so a day that is nearer to a sum than this can come to its other side. */
const NEAR_A_SUM = 3
/**
 * Whether each day stays on its side of every other one and some months: a letter that came a day after "three months before the end" may not come on the last day that was in time, although every
 * span has as many days as before. The first answer is for all of them, and the second for a day that is such a sum itself: 30 September is three months before 31 December, but three months behind
 * it is 30 December, and hardly another pair of days is like that.
 */
function keepsSums(days: readonly number[]): Array<(shift: number) => boolean> {
  const all = new Set(days)
  const [first, last] = [Math.min(...days), Math.max(...days)]
  const most = Math.max(1, monthOf(last) - monthOf(first) + 1)
  const near: Array<{ day: number; months: number; other: number; side: number }> = []
  for (const day of all) {
    for (let months = -most; months <= most; months++) {
      const sum = plusMonths(day, months)
      if (months === 0 || sum < first - NEAR_A_SUM || sum > last + NEAR_A_SUM) continue
      for (let other = sum - NEAR_A_SUM; other <= sum + NEAR_A_SUM; other++) if (all.has(other)) near.push({ day, months, other, side: Math.sign(sum - other) })
    }
  }
  return [near, near.filter(({ side }) => side === 0)].map((sums) => (shift) => sums.every(({ day, months, other, side }) => Math.sign(plusMonths(day + shift, months) - other - shift) === side))
}

/** With fewer ways than these, somebody could try them all. */
const ENOUGH = 4
/**
 * The shifts after which months are still right. A package that writes `2026-11` for the 10th, or adds a month to it, comes to the made-up date again when every date of the case moves by as many
 * months, and by as many days in its month. Where no shift does that, what was before a sum of months stays before it, and what was behind it behind. Null: there are none.
 */
function inMonths(ways: readonly number[][], months: readonly number[], days: readonly number[], isExact: boolean): number[] | null {
  const all = [...months, ...days]
  const named = new Set(months.map(monthOf))
  const by = (day: number, shift: number): number => monthOf(day + shift) - monthOf(day)
  const byDay = (day: number, shift: number): number => dayFrom(day + shift).d - dayFrom(day).d
  const together = (of: readonly number[], shift: number, how = by): boolean => of.every((day) => how(day, shift) === how(of[0]!, shift))
  const isTogether = (shift: number): boolean => together(all, shift)
  // too far apart for that: at least those in a month that stands there alone
  const inNamed = [...months, ...days.filter((day) => named.has(monthOf(day)))]
  const ofMonths: Array<(shift: number) => boolean> = named.size > 0 ? [isTogether, (shift) => together(inNamed, shift)] : [isTogether]
  const ofSums = isExact ? keepsSums(days).flatMap((isKept) => [...ofMonths.map((isRight) => (shift: number) => isRight(shift) && isKept(shift)), isKept]) : []
  const right = [...(isExact ? [(shift: number) => isTogether(shift) && together(all, shift, byDay)] : []), ...ofSums, ...ofMonths]
  // `for November` stays right too when it is the same month of another year
  const isSameMonth = (shift: number): boolean => by(all[0]!, shift) % 12 === 0
  for (const isRight of right) {
    const found = ways.map((way) => way.filter(isRight)).flatMap((way) => [way.filter(isSameMonth), way])
    const most = found.reduce((a, b) => (b.length > a.length ? b : a), [])
    if (most.length > 0) return found.find((way) => way.length >= ENOUGH) ?? most
  }
  return null
}

/** The shifts that are right for one case. None: there is no room at all, and its dates stay. */
function waysToMove({ days, months: named = [], countsInMonths = false, moments, timeZone, fixed }: DatesOfCase, offsetsOf: (zone: string) => (at: number) => string): number[] {
  const bounds = [...new Set(fixed)].sort((a, b) => a - b)
  const [months, own] = [[...new Set(named)], [...new Set(days)]]
  let [least, most] = [-MOST_WEEKS * 7, MOST_WEEKS * 7]
  for (const day of new Set([...own, ...months, ...moments.map((at) => Math.floor(at.getTime() / DAY_MS))])) {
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
  if (room.length === 0) return []
  // where the clocks have not changed in between, nine in the morning stays nine in the morning
  const at = offsetsOf(timeZone)
  const same = room.filter((shift) => moments.every((moment) => at(moment.getTime()) === at(moment.getTime() + shift * DAY_MS)))
  // and "on 15 March at five in the evening" is written with the same `+01:00`, also when nothing has happened on that day yet
  const noon = (day: number): string => at((day + 0.5) * DAY_MS)
  const whole = same.filter((shift) => own.every((day) => noon(day) === noon(day + shift)))
  const good = whole.length >= ENOUGH ? whole : same.length > 0 ? same : room
  const away = (shift: number): number => Math.min(...[1, 2, 3].map((years) => Math.abs(Math.abs(shift) - years * 364)))
  const nearest = good.filter((shift) => away(shift) <= 28)
  return (countsInMonths || months.length > 0 ? inMonths([nearest, good], months, [...own, ...moments.map(dayIn(timeZone))], countsInMonths) : null) ?? (nearest.length > 0 ? nearest : good)
}

/**
 * By how many days all dates move: whole weeks, and no date comes to the other side of one that the package names. About a year, so that the time
 * of the year stays, when there is room for it. Null: there is no room at all, and the dates stay.
 */
export const daysToMove = ({ random, ...dates }: DatesToMove): number | null => moveTogether([dates], random)[0]!

/** A shift that fits nearly as many cases as the best one is as good, or somebody could tell from the cases which one was taken. */
const NEARLY = 0.95
/** The same for all cases of a set. As many as can move together do, and the others by a shift that is right for them. */
export function moveTogether(cases: readonly DatesOfCase[], random: () => number): Array<number | null> {
  const zones = new Map<string, (at: number) => string>()
  const ways = cases.map((dates) => new Set(waysToMove(dates, (zone) => zones.get(zone) ?? zones.set(zone, offsetAt(zone)).get(zone)!)))
  const out: Array<number | null> = cases.map(() => null)
  for (let open = [...ways.keys()].filter((at) => ways[at]!.size > 0); open.length > 0; ) {
    const fits = new Map<number, number>()
    for (const at of open) for (const shift of ways[at]!) fits.set(shift, (fits.get(shift) ?? 0) + 1)
    const most = Math.max(...fits.values())
    const good = [...fits].filter(([, count]) => count >= most * NEARLY).map(([shift]) => shift).sort((a, b) => a - b)
    const chosen = good[Math.floor(random() * good.length)]!
    for (const at of open) if (ways[at]!.has(chosen)) out[at] = chosen
    open = open.filter((at) => out[at] === null)
  }
  return out
}
