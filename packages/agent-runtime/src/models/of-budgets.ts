/** What the budgets of an area (ORG-2) need to know of its models: the highest price for a call without one, and how many tokens a sum of money can buy. */
import type { Decimal } from '../contracts/index.ts'
import type { ModelPrices } from './prices.ts'

/** The models of an area that write texts, by their roles: with the first one of a role those that step in for it. Null: nobody knows it. */
export type ModelsOfArea = Record<string, ReadonlyArray<{ prices: ModelPrices | null; contextTokens: number | null; outputTokens: number | null }>>

/** When the settings and the list say nothing. */
const USUAL_CONTEXT = 200_000
const USUAL_OUTPUT = 64_000

/** US dollars for a million tokens of the dearest model, also of a long input. "0": no model of the area has a price. */
export function dearestOf(models: ModelsOfArea): { input: Decimal; output: Decimal } {
  const rates = Object.values(models).flat().flatMap(({ prices }) => (prices ? [prices, ...prices.above] : []))
  const highest = (all: readonly Decimal[]): Decimal => all.reduce((most, next) => (Number(next) > Number(most) ? next : most), '0')
  return { input: highest(rates.flatMap(({ input, cacheRead, cacheWrite }) => [input, cacheRead, cacheWrite])), output: highest(rates.map(({ output }) => output)) }
}

/** The most tokens that a step can use with this money and so many calls. The reserve can answer in the place of the main model, and the next one of a list in the place of the first. */
export function mostTokensOf(models: ModelsOfArea, role: string, usd: Decimal, calls: number): number {
  const its = [role, ...(role === 'main' ? ['reserve'] : [])].flatMap((name) => (Object.hasOwn(models, name) ? models[name]! : []))
  if (its.length === 0) return 0
  return Math.max(...its.map(({ prices, contextTokens, outputTokens }) => {
    const byCalls = calls * ((contextTokens ?? USUAL_CONTEXT) + (outputTokens ?? USUAL_OUTPUT))
    const least = prices && Math.min(...[prices, ...prices.above].flatMap(({ input, output, cacheRead, cacheWrite }) => [input, output, cacheRead, cacheWrite].map(Number)))
    return least ? Math.min(byCalls, Math.ceil((Number(usd) * 1_000_000) / least)) : byCalls
  }))
}
