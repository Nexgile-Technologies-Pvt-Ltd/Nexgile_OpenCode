/**
 * What a model call costs: tokens times the price, tokens from the vendor's cache counted apart. The customer sets the
 * prices, in US dollars; where they set none, the list that comes with Pi gives a start (`price-list.ts`).
 */
import type { Decimal, ModelUsage } from '../contracts/index.ts'
import { fromNumber, highest, less, perMillion, sum } from './decimal.ts'

/** US dollars for one million tokens. */
export interface TokenRates {
  input: Decimal
  output: Decimal
  /** Input that the vendor read from its cache. */
  cacheRead: Decimal
  /** Input that the vendor wrote into its cache. */
  cacheWrite: Decimal
}

/** Some makers take less for a call in the hours in which few people work. */
export interface OffPeak extends TokenRates {
  /** The dear hours, in UTC: on these days of the week (0 is Sunday), from the first hour until the second one begins. */
  peak: { days: readonly number[]; hours: ReadonlyArray<readonly [from: number, until: number]> }
}

export interface ModelPrices extends TokenRates {
  /** Other prices for the whole call when its input is longer than `inputTokens`. */
  above: ReadonlyArray<TokenRates & { inputTokens: number }>
  /** Outside of the dear hours. Whoever does not know when a call goes out counts with the dear ones. */
  offPeak?: OffPeak
  /** Who said so: the customer's settings, or the list that comes with this program. */
  from: 'settings' | 'list'
}

/** All input of a call, from the cache or not. */
export const inputOf = (usage: ModelUsage): number => usage.input + usage.cacheRead + usage.cacheWrite

const isPeak = ({ peak }: OffPeak, at: Date): boolean => peak.days.includes(at.getUTCDay()) && peak.hours.some(([from, until]) => at.getUTCHours() >= from && at.getUTCHours() < until)

/** The prices of a call: longer inputs can have others, for all of it, and so can the hour in which it went out. */
function ratesOf(prices: ModelPrices, usage: ModelUsage, at: Date | undefined): TokenRates {
  if (at !== undefined && prices.offPeak && !isPeak(prices.offPeak, at)) return prices.offPeak
  const input = inputOf(usage)
  let rates: TokenRates = prices
  let from = -1
  for (const tier of prices.above) {
    if (input > tier.inputTokens && tier.inputTokens > from) {
      rates = tier
      from = tier.inputTokens
    }
  }
  return rates
}

/** `at`: when the call went out. Without it, the dear hours count. */
export function costOf(prices: ModelPrices, usage: ModelUsage, at?: Date): Decimal {
  const rates = ratesOf(prices, usage, at)
  return sum([
    perMillion(rates.input, usage.input),
    perMillion(rates.output, usage.output),
    perMillion(rates.cacheRead, usage.cacheRead),
    perMillion(rates.cacheWrite, usage.cacheWrite),
  ])
}

/** The part of `costOf` that was thinking. Every vendor takes for it what it takes for the words of the answer. */
export const thinkingCostOf = (prices: ModelPrices, usage: ModelUsage, thinking: number, at?: Date): Decimal => perMillion(ratesOf(prices, usage, at).output, Math.min(thinking, usage.output))

/**
 * What the cache of the vendor has saved: what the call would have cost with nothing read from a cache and nothing written into it, less what it
 * has cost. Below 0 for a call that only wrote into the cache, where the vendor takes more for that.
 */
export function savedOf(prices: ModelPrices, usage: ModelUsage, at?: Date): Decimal {
  const rates = ratesOf(prices, usage, at)
  const { cacheRead, cacheWrite } = usage
  return less(perMillion(rates.input, cacheRead + cacheWrite), sum([perMillion(rates.cacheRead, cacheRead), perMillion(rates.cacheWrite, cacheWrite)]))
}

/** What so many more tokens of input would have cost, each as much as one of this call in the middle: some of them came out of the cache of the vendor. */
export function costOfMore(prices: ModelPrices, usage: ModelUsage, tokens: number, at?: Date): Decimal {
  const read = inputOf(usage)
  return read === 0 ? '0' : fromNumber(Number(((Number(costOf(prices, { ...usage, output: 0 }, at)) / read) * tokens).toFixed(12)))
}

/** A part of `counted`, when the vendor itself has said that all of it cost `billed`. In twelve places, as nobody can say it more exactly. */
export function inProportion(part: Decimal, counted: Decimal, billed: Decimal): Decimal {
  const all = Number(counted)
  if (all === 0) return '0'
  const share = Number(((Number(part) / all) * Number(billed)).toFixed(12))
  return share < 0 ? `-${fromNumber(-share)}` : fromNumber(share)
}

/**
 * The most that a call with up to `inputTokens` and `outputTokens` can cost. The input can be plain, read from the
 * cache or written into it, and shorter than expected, so the most expensive rate that the call can reach counts.
 */
export function highestCostOf(prices: ModelPrices, most: { inputTokens: number; outputTokens: number }): Decimal {
  const reachable: TokenRates[] = [prices, ...prices.above.filter(tier => most.inputTokens > tier.inputTokens)]
  return sum([
    perMillion(highest(reachable.flatMap(rates => [rates.input, rates.cacheRead, rates.cacheWrite])), most.inputTokens),
    perMillion(highest(reachable.map(rates => rates.output)), most.outputTokens),
  ])
}
