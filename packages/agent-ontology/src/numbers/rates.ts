/**
 * Amounts in several currencies become amounts in one (#2462), each with the rate that holds on its day: the newest one that began on this day or before.
 * An amount without a rate gives no number. A sum without it would look right, and be too small.
 */
import { exactOf, type Exact } from '../questions/exact.ts'
import { NoNumber, type RateLine } from './ask.ts'

/** So many currencies stand in a sentence. */
const NAMED = 5
const listed = (names: readonly string[]): string => {
  const shown = names.slice(0, NAMED)
  return names.length > NAMED ? `${shown.join(', ')} and ${names.length - NAMED} more` : shown.length < 2 ? (shown[0] ?? '') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`
}

export class Rates {
  /** The rates of each currency, the oldest first. */
  private readonly of = new Map<string, Array<{ since: string; rate: Exact }>>()
  /** Every rate holds from the first day of a month on, so that the amounts of a month have one rate. */
  readonly areOfMonths: boolean
  readonly into: string

  constructor(lines: readonly RateLine[], into: string) {
    this.into = into
    for (const { currency: written, since, rate } of lines) {
      const currency = written.trim()
      const exact = exactOf(rate)
      if (exact === null || exact.over <= 0n) throw new NoNumber(`The table of rates says "${rate.slice(0, 40)}" for ${currency} from ${since} on, and that is no rate. So nobody can add up these amounts.`)
      const all = this.of.get(currency) ?? []
      this.of.set(currency, all)
      const same = all.find((one) => one.since === since)
      if (same === undefined) all.push({ since, rate: exact })
      else if (same.rate.over * exact.under !== exact.over * same.rate.under) throw new NoNumber(`The table of rates has two different rates for ${currency} from ${since} on, and nobody has said which one counts. Write it into "where" of its "rates", such as kind == "M".`)
    }
    for (const all of this.of.values()) all.sort((a, b) => (a.since < b.since ? -1 : 1))
    this.areOfMonths = lines.every(({ since }) => since.slice(8, 10) === '01')
  }

  /** How much one of this currency is worth on a day. Null: nobody has written down a rate for it. */
  on(currency: string, day: string): Exact | null {
    const all = this.of.get(currency) ?? []
    let [from, to] = [0, all.length]
    while (from < to) {
      const middle = (from + to) >> 1
      if (all[middle]!.since <= day) from = middle + 1
      else to = middle
    }
    return from === 0 ? null : all[from - 1]!.rate
  }
}

/** What an amount has that cannot be changed: its currency and its day, as they stand there. */
export interface Unchanged { currency: string | null; day: string | null }

export function noRateFor(all: readonly Unchanged[], title: string, into: string): NoNumber {
  const nameless = all.some(({ currency }) => currency === null)
  if (nameless) return new NoNumber(`Some amounts of "${title}" have no currency, so nobody can add them to the others. Somebody has to write it into the source, or take these rows out with "where".`)
  const dayless = [...new Set(all.flatMap(({ currency, day }) => (day === null ? [currency!] : [])))].sort()
  if (dayless.length > 0) return new NoNumber(`Some amounts of "${title}" in ${listed(dayless)} have no day, so nobody knows which rate holds for them.`)
  const first = new Map<string, string>()
  for (const { currency, day } of all) if (!first.has(currency!) || day! < first.get(currency!)!) first.set(currency!, day!)
  const said = [...first].sort(([a], [b]) => (a < b ? -1 : 1)).map(([currency, day]) => `${currency} on ${day}`)
  return new NoNumber(`There is no rate from ${listed(said)} into ${into}, so "${title}" cannot be added up. A sum without these amounts would be too small. Somebody has to write the rate into the table of rates.`)
}
