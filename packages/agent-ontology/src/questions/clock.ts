/**
 * By which clock a day begins. A database writes its times by one clock (`from`), and the company counts its days by another one (`to`). The two
 * can differ, and the difference is another one in summer. Not every database knows the zones of the world, and those that do have different names for them, so
 * the program says itself at which times the difference changes.
 */
import { clockAt, momentOf, parseDay, writeDay } from '@nexgile/agent-spec/expr'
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

const timeText = (nanoseconds: bigint): string => {
  const seconds = Number(nanoseconds / SECOND)
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((part) => String(part).padStart(2, '0')).join(':')
}
const written = ({ day, time }: { day: number; time: bigint }): string => `${writeDay(day)} ${timeText(time)}`

/** The first moment of a day of the company, by the clock of the database: `2027-03-30 22:00:00`. */
export function beginOf(day: string, { from, to }: Clocks): string {
  return written(clockAt(momentOf({ day: parseDay(day)!, time: 0n }, to).moment, from))
}
/** `by`: so many days later. */
export const dayAfter = (day: string, by = 1): string => writeDay(parseDay(day)! + by)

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
  let at = BigInt(parseDay(`${FIRST_YEAR}-01-01`)!) * DAY
  const end = BigInt(parseDay(`${lastYear}-01-01`)!) * DAY
  const shifts: Shift[] = [{ since: null, minutes: minutesAt(at) }]
  while (at < end) {
    const next = at + WEEK
    // two changes in one week would be missed, and no clock has them
    if (minutesAt(next) !== shifts[0]!.minutes) {
      let [low, high] = [at, next]
      while (high - low > MINUTE) {
        const middle = low + ((high - low) / 2n / MINUTE) * MINUTE
        if (middle === low) break
        if (minutesAt(middle) === shifts[0]!.minutes) low = middle
        else high = middle
      }
      shifts.unshift({ since: written(clockAt(high, from)), minutes: minutesAt(high) })
    }
    at = next
  }
  if (known.size > 200) known.clear()
  known.set(key, shifts)
  return shifts
}
