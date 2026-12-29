/** The clock of a place: which day and time it is there at a moment, and which moment a day and a time there are. */
import { MAX_DAY, MIN_DAY, writeDay } from './dates.ts'

const SECOND = 1_000_000_000n
const DAY_S = 86_400

/** A day and the billionths of a second since its midnight, as a clock on the wall shows them. */
export interface Clock {
  day: number
  time: bigint
}

const floor = (a: bigint, b: bigint): bigint => a / b - (a % b < 0n ? 1n : 0n)

const formats = new Map<string, Intl.DateTimeFormat | null>()

function formatOf(zone: string): Intl.DateTimeFormat | null {
  let format = formats.get(zone)
  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat('en-US-u-ca-iso8601-nu-latn', { timeZone: zone, era: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' })
    } catch {
      format = null
    }
    if (formats.size > 500) formats.clear()
    formats.set(zone, format)
  }
  return format
}

export const isZone = (zone: string): boolean => formatOf(zone) !== null

/** The offset on whole days of UTC. Null: the clock is changed on this day. A table has 200,000 times on some hundred days, and asking for one costs 30 µs. */
const days = new Map<string, Map<number, number | null>>()
const MOST_DAYS = 20_000

/** How many seconds the clock of the place is ahead of UTC at this second. */
function offsetAt(second: number, zone: string): number {
  if (zone === 'UTC') return 0
  let known = days.get(zone)
  if (!known) {
    if (days.size > 50) days.clear()
    days.set(zone, (known = new Map()))
  }
  const day = Math.floor(second / DAY_S)
  let offset = known.get(day)
  if (offset === undefined) {
    const [first, next] = [askedAt(day * DAY_S, zone), askedAt((day + 1) * DAY_S, zone)]
    offset = first === next ? first : null
    if (known.size >= MOST_DAYS) known.clear()
    known.set(day, offset)
  }
  return offset ?? askedAt(second, zone)
}

function askedAt(second: number, zone: string): number {
  const parts: Record<string, string> = {}
  for (const { type, value } of formatOf(zone)!.formatToParts(second * 1000)) parts[type] = value
  const date = new Date(0)
  const year = Number(parts.year)
  date.setUTCFullYear(/^b/i.test(parts.era ?? '') ? 1 - year : year, Number(parts.month) - 1, Number(parts.day))
  date.setUTCHours(Number(parts.hour), Number(parts.minute), Number(parts.second))
  return date.getTime() / 1000 - second
}

/** The clock at this moment. */
export function clockAt(moment: bigint, zone: string): Clock {
  const second = floor(moment, SECOND)
  const there = Number(second) + offsetAt(Number(second), zone)
  const day = Math.floor(there / DAY_S)
  return { day, time: BigInt(there - day * DAY_S) * SECOND + (moment - second * SECOND) }
}

/**
 * The moment at which the clock of the place shows this. In autumn an hour is there twice: then it is the first one. In spring an hour is not
 * there: `isThere` is false, and the moment is as much later as the clock went forward.
 */
export function momentOf({ day, time }: Clock, zone: string): { moment: bigint; isThere: boolean } {
  const local = day * DAY_S + Number(floor(time, SECOND))
  const rest = time - floor(time, SECOND) * SECOND
  const at = (offset: number) => BigInt(local - offset) * SECOND + rest
  // a clock is changed at most once in two days
  const [before, after] = [offsetAt(local - DAY_S, zone), offsetAt(local + DAY_S, zone)]
  for (const offset of [Math.max(before, after), Math.min(before, after)]) if (offsetAt(local - offset, zone) === offset) return { moment: at(offset), isThere: true }
  return { moment: at(before), isThere: false }
}

const two = (value: number): string => String(value).padStart(2, '0')

/** `+02:00`, or `Z` where the clock shows UTC. Null for a place and a year in which the clock was some seconds off. */
export function offsetText(moment: bigint, zone: string): string | null {
  const offset = offsetAt(Number(floor(moment, SECOND)), zone)
  if (offset === 0) return 'Z'
  const minutes = Math.abs(offset) / 60
  return Number.isInteger(minutes) ? `${offset < 0 ? '-' : '+'}${two(Math.floor(minutes / 60))}:${two(minutes % 60)}` : null
}

/** The moment as text, with the clock of the place. Null outside the years 1 to 9999. */
export function writeMoment(moment: bigint, zone: string): string | null {
  const offset = offsetText(moment, zone)
  const { day, time } = clockAt(moment, offset === null ? 'UTC' : zone)
  if (day < MIN_DAY || day > MAX_DAY) return null
  const seconds = Number(time / SECOND)
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(two)
  const fraction = (time % SECOND).toString().padStart(9, '0').replace(/0+$/, '')
  return `${writeDay(day)}T${parts.join(':')}${fraction && `.${fraction}`}${offset ?? 'Z'}`
}
