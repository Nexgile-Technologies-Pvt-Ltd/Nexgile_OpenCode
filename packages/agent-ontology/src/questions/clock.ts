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
}

/** Years before the first one have its difference: no system that somebody asks today has times of then that matter to the hour. */
const FIRST_YEAR = 1995
const known = new Map<string, Shift[]>()

/** Only those that matter for these days, the first and the last one among them. */
export function shiftsWithin(shifts: readonly Shift[], { first, last }: DaysLeft, clocks: Clocks): Shift[] {
  if (first > last) return [{ since: null, minutes: 0 }]
  const begin = first === EVERY.first ? '' : beginOf(first, clocks)
  const isIn = (since: string): boolean => last === EVERY.last || since < beginOf(dayAfter(last), clocks)
  // the newest one stands first, so the one before it in the list ends it
  const kept = shifts.filter(({ since }, at) => (since === null || isIn(since)) && (at === 0 || shifts[at - 1]!.since! > begin))
  return kept.map((shift, at) => (at === kept.length - 1 ? { ...shift, since: null } : shift))
}

/** The moments at which a clock is put forward or back. */
function turnsOf(zone: string, begin: bigint, end: bigint): bigint[] {
  if (zone === 'UTC') return []
  const aheadAt = (moment: bigint): bigint => { const { day, time } = clockAt(moment, zone); return BigInt(day) * DAY + time - moment }
  const turns: bigint[] = []
  let ahead = aheadAt(begin)
  for (let at = begin; at < end; at += WEEK) {
    // two changes in one week would be missed, and no clock has them. Two clocks together have them: those of New York and Berlin were put back on the same Sunday until 2006
    const after = aheadAt(at + WEEK)
    if (after === ahead) continue
    let [low, high] = [at, at + WEEK]
    while (high - low > MINUTE) {
      const middle = low + ((high - low) / 2n / MINUTE) * MINUTE
      if (aheadAt(middle) === ahead) low = middle
      else high = middle
    }
    turns.push(high)
    ahead = after
  }
  return turns
}

/** How the two clocks differ, the newest time first, because most rows are new. One entry: always the same. */
export function shiftsOf({ from, to }: Clocks, today: string): Shift[] {
  if (from === to) return [{ since: null, minutes: 0 }]
  const lastYear = Number(today.slice(0, 4)) + 3
  const key = `${from} ${to} ${lastYear}`
  const before = known.get(key)
  if (before) return before
  const minutesAt = (moment: bigint): number => {
    const [ours, theirs] = [clockAt(moment, to), clockAt(moment, from)]
    return Number((BigInt(ours.day - theirs.day) * DAY + ours.time - theirs.time) / MINUTE)
  }
  const [begin, end] = [FIRST_YEAR, lastYear].map((year) => BigInt(parseDay(`${year}-01-01`)!) * DAY) as [bigint, bigint]
  const shifts: Shift[] = [{ since: null, minutes: minutesAt(begin) }]
  for (const turn of [...turnsOf(from, begin, end), ...turnsOf(to, begin, end)].sort((one, other) => (one < other ? -1 : one > other ? 1 : 0))) {
    const minutes = minutesAt(turn)
    if (minutes !== shifts[0]!.minutes) shifts.unshift({ since: written(clockAt(turn, from)), minutes })
  }
  if (known.size > 200) known.clear()
  known.set(key, shifts)
  return shifts
}
