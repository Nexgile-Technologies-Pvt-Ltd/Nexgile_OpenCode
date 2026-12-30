/**
 * What a model call costs: tokens times the price, tokens from the vendor's cache counted apart. The customer sets the
 * prices, in US dollars; where they set none, the list that comes with Pi gives a start (`price-list.ts`).
 */
import type { Decimal, ModelUsage } from '../contracts/index.ts'
import { highest, less, perMillion, sum } from './decimal.ts'

/** US dollars for one million tokens. */
export interface TokenRates {
  input: Decimal
  output: Decimal
  /** Input that the vendor read from its cache. */
  cacheRead: Decimal
  /** Input that the vendor wrote into its cache. */
  cacheWrite: Decimal
}

export interface ModelPrices extends TokenRates {
  /** Other prices for the whole call when its input is longer than `inputTokens`. */
  above: ReadonlyArray<TokenRates & { inputTokens: number }>
  /** Who said so: the customer's settings, or the list that comes with this program. */
  from: 'settings' | 'list'
}

/** All input of a call, from the cache or not. */
export const inputOf = (usage: ModelUsage): number => usage.input + usage.cacheRead + usage.cacheWrite

/** The prices of a call: longer inputs can have others, for all of it. */
function ratesOf(prices: ModelPrices, usage: ModelUsage): TokenRates {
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

export function costOf(prices: ModelPrices, usage: ModelUsage): Decimal {
  const rates = ratesOf(prices, usage)
  return sum([
    perMillion(rates.input, usage.input),
    perMillion(rates.output, usage.output),
    perMillion(rates.cacheRead, usage.cacheRead),
    perMillion(rates.cacheWrite, usage.cacheWrite),
  ])
}

/** The part of `costOf` that was thinking. Every vendor takes for it what it takes for the words of the answer. */
export const thinkingCostOf = (prices: ModelPrices, usage: ModelUsage, thinking: number): Decimal => perMillion(ratesOf(prices, usage).output, Math.min(thinking, usage.output))

/**
 * What the cache of the vendor has saved: what the call would have cost with nothing read from a cache and nothing written into it, less what it
 * has cost. Below 0 for a call that only wrote into the cache, where the vendor takes more for that.
 */
export function savedOf(prices: ModelPrices, usage: ModelUsage): Decimal {
  const rates = ratesOf(prices, usage)
  const { cacheRead, cacheWrite } = usage
  return less(perMillion(rates.input, cacheRead + cacheWrite), sum([perMillion(rates.cacheRead, cacheRead), perMillion(rates.cacheWrite, cacheWrite)]))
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
