/**
 * By which clock a day begins. A database writes its times by one clock (`from`), and the company counts its days by another one (`to`). The two
 * can differ, and the difference is another one in summer. Not every database knows the zones of the world, and those that do have different names for them, so
 * the program says itself at which times the difference changes.
 */
import { clockAt, momentOf, parseDay, writeDay } from '@nexgile/agent-spec/expr'
import type { Columns } from '@nexgile/agent-spec/meanings'
import { EVERY, type DaysLeft } from './days-left.ts'

const SECOND = 1_000_000_000n
const [DAY, MINUTE] = [86_400n * SECOND, 60n * SECOND]
const WEEK = 7n * DAY

export interface Clocks {
  /** Of the database, for a time without a zone. */
  from: string
  /** Of the company. */
  to: string
}

/**
 * What an answer says when it has days or months out of times without a zone, and nobody said by which clock the source writes them: one sentence for each table. `columns`: `t0.placed_at`. `tables`: what
 * people call each of them. An hour or two are another day for what is ordered at night, and the last day of a month is in the next one then.
 */
export function sayWithoutZone(columns: readonly string[], tables: ReadonlyMap<string, { title: string; fields: Columns }>): string[] {
  const named = Map.groupBy(columns, (path) => path.slice(0, path.indexOf('.')))
  return [...named].map(([as, paths]) => {
    const { title, fields } = tables.get(as)!
    const names = [...new Set(paths.map((path) => path.slice(as.length + 1)))].map((field) => `"${fields[field]?.title ?? field}"`)
    return `Times without a zone: ${names.join(' and ')} of "${title}". The connection does not say which one is meant, so they are taken as UTC.`
  })
}

const timeText = (nanoseconds: bigint): string => {
  const seconds = Number(nanoseconds / SECOND)
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((part) => String(part).padStart(2, '0')).join(':')
}
const written = ({ day, time }: { day: number; time: bigint }): string => `${writeDay(day)} ${timeText(time)}`

/**
 * The first day and the last one that every system has. "Without an end" is written as the last one, and what nobody has filled in as the first one. Neither is a moment of a clock, so both are
 * the same day everywhere.
 */
export const FAR = { ...EVERY, second: '0001-01-02' }

/** The first moment of a day of the company, by the clock of the database: `2027-03-30 22:00:00`. */
export function beginOf(day: string, { from, to }: Clocks): string {
  if (day === FAR.first) return `${day} 00:00:00`
  const begin = written(clockAt(momentOf({ day: parseDay(day)!, time: 0n }, to).moment, from))
  const own = `${day} 00:00:00`
  return (day === FAR.last && begin > own) || (day === FAR.second && begin < own) ? own : begin
}
/** `by`: so many days later. */
export const dayAfter = (day: string, by = 1): string => writeDay(parseDay(day)! + by)

/** The day that the database writes, of the number of a day, for a system that does not count all of them as the others do. */
export type DayRead = (day: number) => number
const REFORM = parseDay('1582-10-15')!
/**
 * Oracle has the calendar of Julius Caesar for everything before 15 October 1582, when the other one began. By it 01.01.0001, which many programs write when nobody has entered a day, lies two days
 * before the first day of everybody else. Its years are those of an old rule: every fourth one is longer, and they begin in March, so that the long month stands last.
 */
export const dayOfOldCalendar: DayRead = (day) => {
  if (day >= REFORM) return day
  // since 1 March 4801 before our time
  const since = day + 2_472_670
  const years = Math.floor((4 * since + 3) / 1461), left = since - Math.floor((1461 * years) / 4)
  const months = Math.floor((5 * left + 2) / 153), isNextYear = months > 9
  const year = years - 4800 + Number(isNextYear), month = months + (isNextYear ? -9 : 3), date = left - Math.floor((153 * months + 2) / 5) + 1
  // 29 February 1500 was a day only then
  const of = (...parts: [number, number, number]) => parseDay(parts.map((part, at) => String(part).padStart(at === 0 ? 4 : 2, '0')).join('-'))
  return year < 1 ? parseDay(FAR.first)! : (of(year, month, date) ?? of(year, 3, 1)!)
}

export interface Shift {
  /** From this time of the database on. Null: before all others. */
  since: string | null
  /** So many minutes later is it by the clock of the company. */
  minutes: number
  /** In place of `minutes`, for the years that nobody has counted one by one: the largest difference of each month, January first. */
  months?: readonly number[]
}

/**
 * Many programs keep a day as the moment of its midnight, by the clock of UTC: a birthday, or the last day of a contract. In summer the wrong difference makes the day before of it. So every change
 * since clocks are changed at all is known, and those of the next ten years. What comes later goes by its month. In the two months in which the clock changes it has the larger difference: then
 * such a midnight is still on its day.
 */
const [FIRST_YEAR, YEARS_AHEAD, YEARS_BY_MONTH] = [1916, 10, 40]
interface Between {
  all: Shift[]
  /** The same minutes as the first list less the second one: how far the clock of the company is ahead of UTC, and how far that of the database is. Both by the time of the database. */
  apart: [company: Shift[], database: Shift[]]
}
const known = new Map<string, Between>()

/** Only those that matter for these days, the first and the last one among them. */
export function shiftsWithin(shifts: readonly Shift[], { first, last }: DaysLeft, clocks: Clocks): Shift[] {
  if (first > last) return [{ since: null, minutes: 0 }]
  const begin = first === EVERY.first ? '' : beginOf(first, clocks)
  const isIn = (since: string): boolean => last === EVERY.last || since < beginOf(dayAfter(last), clocks)
  // the newest one stands first, so the one before it in the list ends it
  const kept = shifts.filter(({ since }, at) => (since === null || isIn(since)) && (at === 0 || shifts[at - 1]!.since! > begin))
  return kept.map((shift, at) => (at === kept.length - 1 ? { ...shift, since: null } : shift))
}

/** So far is this clock ahead of UTC. */
const aheadAt = (moment: bigint, zone: string): bigint => { const { day, time } = clockAt(moment, zone); return BigInt(day) * DAY + time - moment }
/** The moments at which a clock is put forward or back. */
function turnsOf(zone: string, begin: bigint, end: bigint): bigint[] {
  if (zone === 'UTC') return []
  const turns: bigint[] = []
  let ahead = aheadAt(begin, zone)
  for (let at = begin; at < end; at += WEEK) {
    // two changes in one week would be missed, and no clock has them. Two clocks together have them: those of New York and Berlin were put back on the same Sunday until 2006
    const after = aheadAt(at + WEEK, zone)
    if (after === ahead) continue
    let [low, high] = [at, at + WEEK]
    const narrow = (to: bigint): void => {
      while (high - low > to) {
        const middle = low + ((high - low) / 2n / to) * to
        if (aheadAt(middle, zone) === ahead) low = middle
        else high = middle
      }
    }
    narrow(MINUTE)
    // some clocks of a hundred years ago were changed between two minutes of UTC
    if (aheadAt(high - SECOND, zone) !== ahead) narrow(SECOND)
    turns.push(high)
    ahead = after
  }
  return turns
}

/** How the two clocks differ, the newest time first, because most rows are new. One entry: always the same. */
export const shiftsOf = (clocks: Clocks, today: string): Shift[] => between(clocks, today).all
/**
 * The same for each of the two clocks alone. Together they change four times a year, on days that fall in with each other in another way every few years, and that fills a statement: a list with four
 * times was refused as too long, for a database in New York and a company in Berlin. Each clock alone has few rules.
 */
export const shiftsApart = (clocks: Clocks, today: string): readonly [company: Shift[], database: Shift[]] => between(clocks, today).apart

function between({ from, to }: Clocks, today: string): Between {
  if (from === to) { const none = [{ since: null, minutes: 0 }]; return { all: none, apart: [none, none] } }
  const lastYear = Number(today.slice(0, 4)) + YEARS_AHEAD
  const key = `${from} ${to} ${lastYear}`
  const before = known.get(key)
  if (before) return before
  const [begin, end] = [FIRST_YEAR, lastYear + YEARS_BY_MONTH].map((year) => BigInt(parseDay(`${year}-01-01`)!) * DAY) as [bigint, bigint]
  const listed = (turns: readonly bigint[], minutesAt: (moment: bigint) => number): Shift[] => {
    const shifts: Shift[] = [{ since: null, minutes: minutesAt(begin) }]
    for (const turn of turns) {
      const minutes = minutesAt(turn)
      if (minutes !== shifts[0]!.minutes) shifts.unshift({ since: written(clockAt(turn, from)), minutes })
    }
    return shifts
  }
  // the clock of Amsterdam was 19 minutes and 32 seconds ahead until 1937. With a part of a minute less, its midnight would lie on the day before
  const minutesOf = (ahead: bigint, round: (minutes: number) => number): number => round(Number(ahead) / Number(MINUTE)) + 0
  const [theirs, ours] = [turnsOf(from, begin, end), turnsOf(to, begin, end)]
  const all = byMonths(listed([...theirs, ...ours].sort((one, other) => (one < other ? -1 : one > other ? 1 : 0)), (moment) => minutesOf(aheadAt(moment, to) - aheadAt(moment, from), Math.ceil)), lastYear)
  // what goes by its month is the difference of both, so there the clock of the database has none
  const since = `${lastYear}-01-01 00:00:00`
  const apartUntil = (shifts: Shift[], later: Shift): Shift[] => [later, ...shifts.filter((one) => one.since === null || one.since < since)]
  const apart: Between['apart'] = [
    apartUntil(listed(ours, (moment) => minutesOf(aheadAt(moment, to), Math.ceil)), { ...all[0]!, since }),
    apartUntil(listed(theirs, (moment) => minutesOf(aheadAt(moment, from), Math.floor)), { since, minutes: 0 }),
  ]
  if (known.size > 200) known.clear()
  known.set(key, { all, apart })
  return { all, apart }
}
/** From this year on one entry with the largest difference that each month has in the years that are known. */
function byMonths(shifts: readonly Shift[], year: number): Shift[] {
  const since = `${year}-01-01 00:00:00`
  const counted = shifts.filter((one) => one.since === null || one.since < since)
  const later = shifts.slice(0, shifts.length - counted.length).reverse()
  if (later.length === 0) return counted
  const months = Array.from({ length: 12 }, () => -Infinity)
  let [minutes, at] = [counted[0]!.minutes, 0]
  for (let month = 0; month < 12 * (YEARS_BY_MONTH - 1); month++) {
    const end = `${year + Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, '0')}-32`
    months[month % 12] = Math.max(months[month % 12]!, minutes)
    for (; at < later.length && later[at]!.since! < end; at++) { minutes = later[at]!.minutes; months[month % 12] = Math.max(months[month % 12]!, minutes) }
  }
  return [{ since, minutes: months[0]!, months }, ...counted]
}

/**
 * The same difference, for a time that came back as its source writes it, in minutes since the first moment of `first`. It has no seconds any more: in the minute in which a clock was changed between
 * two minutes, as some were before 1940, it already goes by the new one. `dayRead`: of a system that does not count all days as the others do.
 */
export function shiftAt(shifts: readonly Shift[], first: string, dayRead: DayRead = (day) => day): (minutes: number) => number {
  const begin = parseDay(first)!
  const starts = shifts.map(({ since }) => (since === null ? -Infinity : (parseDay(since.slice(0, 10))! - begin) * 1440 + Number(since.slice(11, 13)) * 60 + Number(since.slice(14, 16))))
  const [second, last] = [parseDay(FAR.second)!, parseDay(FAR.last)!]
  return (minutes) => {
    const day = dayRead(begin + Math.floor(minutes / 1440))
    if (day < second || day >= last) return 0
    const shift = shifts[starts.findIndex((start) => minutes >= start)]!
    return shift.months?.[Number(writeDay(day).slice(5, 7)) - 1] ?? shift.minutes
  }
}

/** Years in which a clock is put forward and back again, all of them with the same difference on the first day of January and on the last one of December. */
export interface Summers {
  since: string | null
  /** In each of them on the first day of January. */
  minutes: number
  /**
   * Each other difference, with the years that have it, the newest one first: of one clock in the north the one in summer, and in the south the one in winter. Two clocks that are not changed on
   * the same days have two or three of them in a year. `spans`: from the first minute of the other difference to its last one, as `minuteInYear` writes them.
   */
  others: Array<{ minutes: number; years: Array<{ year: number; spans: Array<readonly [from: number, to: number]> }> }>
}
/** 25 October, 01:30 is 10250130. */
export const minuteInYear = (month: number, day: number, hour: number, minute: number): number => ((month * 100 + day) * 100 + hour) * 100 + minute
const partsOf = (time: string): number[] => time.split(/\D/).map(Number)
const inYear = (time: string): number => { const [, month, day, hour, minute] = partsOf(time); return minuteInYear(month!, day!, hour!, minute!) }
const minuteBefore = (time: string): string => new Date(Date.parse(`${time.replace(' ', 'T')}Z`) - 60_000).toISOString().slice(0, 19).replace('T', ' ')

/** The same changes with the years of one rule put together, the newest first. Since 1916 a clock was changed 250 times, and no statement has room for each of them as a condition of its own. */
export function summersOf(shifts: readonly Shift[]): Array<Shift | Summers> {
  const all: Array<Shift | Summers> = []
  const byYear = Map.groupBy(shifts.filter(({ since, months }) => since !== null && !months).reverse(), ({ since }) => Number(since!.slice(0, 4)))
  const oldest = shifts.at(-1)!
  const changesOf = new Map<Shift | Summers, Shift[]>()
  all.push(oldest)
  let minutes = oldest.minutes
  for (const [year, changes] of byYear) {
    if (changes.at(-1)!.minutes !== minutes) { all.push(...changes); minutes = changes.at(-1)!.minutes; continue }
    let last = all.at(-1)!
    if (!('others' in last) || last.minutes !== minutes) {
      all.push((last = { since: `${year}-01-01 00:00:00`, minutes, others: [] }))
      changesOf.set(last, [])
    }
    changesOf.get(last)!.unshift(...[...changes].reverse())
    const spans = changes.slice(0, -1).map((change, at) => ({ minutes: change.minutes, span: [inYear(change.since!), inYear(minuteBefore(changes[at + 1]!.since!))] as const }))
    for (const [other, those] of Map.groupBy(spans.filter((one) => one.minutes !== minutes), (one) => one.minutes)) {
      const all = last.others.find((one) => one.minutes === other) ?? { minutes: other, years: [] }
      if (all.years.length === 0) last.others.push(all)
      all.years.unshift({ year, spans: those.map(({ span }) => span) })
    }
  }
  // a few years are shorter as they are
  const short = all.reverse().flatMap((one) => ('others' in one && changesOf.get(one)!.length < WORTH * conditionsOf(one) ? changesOf.get(one)! : [one]))
  return [...shifts.filter(({ months }) => months), ...short]
}
const WORTH = 8
const conditionsOf = ({ others }: Summers): number => others.reduce((all, { years }) => all + Math.max(...years.map(({ spans }) => spans.length)), 0)

/** In each year from `first` to `last` the same day of the week in the same week of a month, at the same time. */
export interface YearsOfRule { first: number; last: number; latest: number; offset: number }
/** Fewer years than these are shorter as a list. */
const YEARS_OF_A_RULE = 8
/**
 * The same day comes one day of the week later in the next year, and two behind a 29 February. So "the last Sunday of March" is 31 March less 0 to 6 days, and this says how many. It holds from 1901
 * to 2099.
 */
const daysEarlier = (year: number, offset: number): number => (Math.floor(year * 1.25) + offset) % 7

/** `each`: one time for each year, the newest first. `day`: so much larger is its number a day later. `rest`: the years that stand in no rule. */
export function rulesOf<Each extends { year: number; at: number }>(each: readonly Each[], day: number): { rules: YearsOfRule[]; rest: Each[] } {
  const [rules, rest]: [YearsOfRule[], Each[]] = [[], []]
  for (let begin = 0; begin < each.length;) {
    const { year, at } = each[begin]!
    const [longest] = [0, 1, 2, 3, 4, 5, 6].map((offset) => {
      const latest = at + day * daysEarlier(year, offset)
      const end = each.findIndex((one, index) => index > begin && (one.year !== year - (index - begin) || one.at !== latest - day * daysEarlier(one.year, offset)))
      return { latest, offset, count: (end === -1 ? each.length : end) - begin }
    }).sort((one, other) => other.count - one.count) as [{ latest: number; offset: number; count: number }]
    const { latest, offset, count } = longest
    if (count < YEARS_OF_A_RULE) { rest.push(each[begin++]!); continue }
    rules.push({ first: year - count + 1, last: year, latest, offset })
    begin += count
  }
  return { rules, rest }
}
