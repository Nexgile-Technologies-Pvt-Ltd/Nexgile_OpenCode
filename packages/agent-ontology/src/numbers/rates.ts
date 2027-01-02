/**
 * Amounts in several currencies become amounts in one (#2462), each with the rate that holds on its day: the newest one that began on this day or before.
 * An amount without a rate gives no number. A sum without it would look right, and be too small.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { parseDay } from '@nexgile/agent-spec/expr'
import { exactOf, type Exact } from '../questions/exact.ts'
import { NoNumber, type RateLine } from './ask.ts'

/** So many currencies stand in a sentence. */
const NAMED = 5
const listed = (names: readonly string[]): string => {
  const shown = names.slice(0, NAMED)
  return names.length > NAMED ? `${shown.join(', ')} and ${names.length - NAMED} more` : shown.length < 2 ? (shown[0] ?? '') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`
}

/** From so many steps on a table has a habit, when three of four of them are the same. */
const STEPS_OF_A_HABIT = 3
const MOST = 0.75
/** A table with a rate for each day has none on weekends and on holidays, and never leaves out more days than this. */
const DAYS_LEFT_OUT = 10
const monthOf = (day: string): number => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7))
const daysFrom = (from: string, to: string): number => parseDay(to)! - parseDay(from)!

/**
 * Whether a rate still holds on a day. It does until the next one, and somebody forgets to write the next one: a table that has one for each month has none for November when November is missing,
 * and the one of October would give a number that is nearly right. A table without such a habit is believed: a rate that the company has fixed holds for years.
 */
function holding(all: ReadonlyArray<{ since: string }>, areOfMonths: boolean): (since: string, day: string) => boolean {
  const steps = all.slice(1).map(({ since }, at) => (areOfMonths ? monthOf(since) - monthOf(all[at]!.since) : daysFrom(all[at]!.since, since)))
  const usual = (fits: (step: number) => boolean): boolean => steps.length >= STEPS_OF_A_HABIT && steps.filter(fits).length >= steps.length * MOST
  if (!areOfMonths) return usual((step) => step <= 4) ? (since, day) => daysFrom(since, day) <= DAYS_LEFT_OUT : () => true
  const step = [...new Set(steps)].find((one) => usual((other) => other === one))
  return step === undefined ? () => true : (since, day) => monthOf(day) - monthOf(since) < step
}

export class Rates {
  /** The rates of each currency, the oldest first. */
  private readonly of = new Map<string, Array<{ since: string; rate: Exact }>>()
  private readonly holds = new Map<string, (since: string, day: string) => boolean>()
  /** Every rate holds from the first day of a month on, so that the amounts of a month have one rate. */
  readonly areOfMonths: boolean
  readonly into: string

  constructor(lines: readonly RateLine[], into: string) {
    this.into = into
    for (const { currency: written, since, rate } of lines) {
      const currency = written.trim()
      const exact = exactOf(rate)
      if (exact === null || exact.over <= 0n) throw new NoNumber(`The table of rates says "${startOf(rate, 40)}" for ${currency} from ${since} on, and that is no rate. So nobody can add up these amounts.`, 'not_possible', true)
      const all = this.of.get(currency) ?? []
      this.of.set(currency, all)
      const same = all.find((one) => one.since === since)
      if (same === undefined) all.push({ since, rate: exact })
      else if (same.rate.over * exact.under !== exact.over * same.rate.under) throw new NoNumber(`The table of rates has two different rates for ${currency} from ${since} on, and nobody has said which one counts. Write it into "where" of its "rates", such as kind == "M".`, 'not_possible', true)
    }
    for (const all of this.of.values()) all.sort((a, b) => (a.since < b.since ? -1 : 1))
    this.areOfMonths = lines.every(({ since }) => since.slice(8, 10) === '01')
    for (const [currency, all] of this.of) this.holds.set(currency, holding(all, this.areOfMonths))
  }

  /** How much one of this currency is worth on a day. Null: nobody has written down a rate for it, or the last one is too old. */
  on(currency: string, day: string): Exact | null {
    const all = this.of.get(currency) ?? []
    let [from, to] = [0, all.length]
    while (from < to) {
      const middle = (from + to) >> 1
      if (all[middle]!.since <= day) from = middle + 1
      else to = middle
    }
    const last = all[from - 1]
    return last !== undefined && this.holds.get(currency)!(last.since, day) ? last.rate : null
  }
}

/** What an amount has that cannot be changed: its currency and its day, as they stand there. */
export interface Unchanged { currency: string | null; day: string | null }

/** `isPlace`: only the value at a place was asked for, and nothing is added up. */
export function noRateFor(all: readonly Unchanged[], title: string, into: string, isPlace = false): NoNumber {
  const nameless = all.some(({ currency }) => currency === null)
  if (nameless) return new NoNumber(`Some amounts of "${title}" have no currency, so nobody can add them to the others. Somebody has to write it into the source, or take these rows out with "where".`)
  const dayless = [...new Set(all.flatMap(({ currency, day }) => (day === null ? [currency!] : [])))].sort()
  if (dayless.length > 0) return new NoNumber(`Some amounts of "${title}" in ${listed(dayless)} have no day, so nobody knows which rate holds for them.`, 'not_possible', true)
  const first = new Map<string, string>()
  for (const { currency, day } of all) if (!first.has(currency!) || day! < first.get(currency!)!) first.set(currency!, day!)
  const said = [...first].sort(([a], [b]) => (a < b ? -1 : 1)).map(([currency, day]) => `${currency} on ${day}`)
  return new NoNumber(`There is no rate from ${listed(said)} into ${into}, so "${title}" cannot be ${isPlace ? 'worked out. Without these amounts another one would be in this place' : 'added up. A sum without these amounts would be too small'}. Somebody has to write the rate into the table of rates.`, 'not_possible', true)
}
