/** TIM-3: what a run costs with the models behind its word, before and after its first branches. Pure. */
import { describe, expect, test } from 'bun:test'
import { longWorkKindFor, MODEL_WORDS, type LongWorkStep, type ModelBehindWord, type ModelWord } from '@nexgile/platform-client'
import { ASSUMED_TREE_RATES } from '@nexgile/spec-model/product-tree'
import { ASSUMED_USD, pageCosts, ratesAfter, ruleRange, runEstimate, treeRates, wordCosts, type ModelPrice, type WorkDone } from '../run-estimate.ts'

const STRONG: ModelBehindWord = { connection: 'main', model: 'large' }
const QUICK: ModelBehindWord = { connection: 'main', model: 'small' }
const PRICES: Record<string, ModelPrice> = { large: { fresh: 1.32, again: 0.044, written: 3.96 }, small: { fresh: 0.3, again: 0.006, written: 1.2 } }
const both = (word: ModelWord, step: LongWorkStep) => (longWorkKindFor(word, step) === 'strong' ? STRONG : QUICK)
const COSTS = wordCosts(both, (m) => PRICES[m.model]!)
const NOTHING: WorkDone = { branches: [], rules: { checked: [], written: 0 } }
const each = (word: ModelWord, done = NOTHING, costs = COSTS) => {
  const { rates, factors } = treeRates(ratesAfter(costs, done))
  return ((rates.lowUsd + rates.highUsd) / 2) * factors[word].usd
}

describe('before anything is written', () => {
  test('the three words differ by the prices of their models: Quick below Recommended below Strong', () => {
    const [quick, recommended, strong] = (['quick', 'recommended', 'strong'] as const).map((w) => each(w))
    expect(quick!).toBeLessThan(recommended! * 0.5)
    expect(recommended!).toBeLessThan(strong!)
    // Recommended writes with the strong one, and only its checks are quick
    expect(COSTS.usd.recommended.write).toBe(COSTS.usd.strong.write)
    expect(COSTS.usd.recommended.check).toBeLessThan(COSTS.usd.strong.check * 0.8)
  })

  test('a model that costs twice as much makes the estimate twice as much', () => {
    const twice = wordCosts(both, (m) => Object.fromEntries(Object.entries(PRICES[m.model]!).map(([k, v]) => [k, v * 2])) as unknown as ModelPrice)
    expect(each('strong', NOTHING, twice)).toBeCloseTo(each('strong') * 2, 6)
  })

  test('one model behind all words: a word changes nothing', () => {
    const { rates, factors } = treeRates(ratesAfter(wordCosts(() => STRONG, (m) => PRICES[m.model]!), NOTHING))
    for (const word of MODEL_WORDS) expect(factors[word]).toEqual({ usd: 1, minutes: 1 })
    expect(rates.basis).toBe('assumed')
    // the default model, whatever it is
    expect(treeRates(ratesAfter(wordCosts(() => null, () => null), NOTHING)).factors.quick.usd).toBe(1)
  })

  test('nobody knows a price: the usual cost, and what a word usually does to it', () => {
    for (const priceOf of [() => null, (m: ModelBehindWord) => (m.model === 'large' ? null : PRICES.small!), () => ({ fresh: 0, again: 0, written: 0 })]) {
      const costs = wordCosts(both, priceOf)
      expect(costs.usd.strong).toEqual(ASSUMED_USD)
      expect(each('strong', NOTHING, costs)).toBeCloseTo((ASSUMED_TREE_RATES.lowUsd + ASSUMED_TREE_RATES.highUsd) / 2, 3)
      expect(each('quick', NOTHING, costs)).toBeLessThan(each('recommended', NOTHING, costs))
      expect(each('recommended', NOTHING, costs)).toBeLessThan(each('strong', NOTHING, costs))
    }
  })
})

describe('with each branch that is finished', () => {
  const branch = (o: Partial<WorkDone['branches'][number]> = {}) => ({ requirements: 10, usd: 10 * COSTS.usd.recommended.write * 2, ms: 10 * 60_000, word: 'recommended' as const, ...o })
  const after = (n: number): WorkDone => ({ ...NOTHING, branches: Array.from({ length: n }, () => branch()), rules: { checked: [], written: n * 10 } })

  test('it moves towards what they cost, and the range gets smaller', () => {
    const rates = [0, 1, 3, 9].map((n) => ratesAfter(COSTS, after(n)))
    expect(rates.map((r) => r.basis)).toEqual(['assumed', 'measured', 'measured', 'measured'])
    expect(rates.map((r) => Math.round((r.usd.recommended.write / COSTS.usd.recommended.write) * 1000))).toEqual([1000, 1500, 1750, 1900])
    const widths = rates.map((r) => r.width)
    expect(widths).toEqual(widths.toSorted((a, b) => b - a))
    expect(widths[3]!).toBeLessThan(0.13)
  })

  test('a branch that was written with another word counts by what that word costs', () => {
    // it cost what Quick was thought to cost: nothing was learned
    const quick = ratesAfter(COSTS, { ...NOTHING, branches: [branch({ word: 'quick', usd: 10 * COSTS.usd.quick.write })], rules: { checked: [], written: 10 } })
    for (const word of MODEL_WORDS) expect(quick.usd[word].write).toBeCloseTo(COSTS.usd[word].write, 9)
  })

  test('a branch without a price, or without a requirement, says nothing', () => {
    expect(ratesAfter(COSTS, { ...NOTHING, branches: [branch({ usd: 0 }), branch({ requirements: 0 })] }).basis).toBe('assumed')
  })

  test('the checks of rules move by themselves', () => {
    const rates = ratesAfter(COSTS, { ...NOTHING, rules: { checked: [{ word: 'recommended', rules: 20, costUsd: 20 * COSTS.usd.recommended.check * 3 }], written: 0 } })
    expect(rates.usd.recommended.check).toBeCloseTo(COSTS.usd.recommended.check * 2, 9)
    expect(rates.usd.recommended.write).toBe(COSTS.usd.recommended.write)
  })

  test('rules that were checked with another word count by what that word costs', () => {
    const checked = (['strong', 'quick', null] as const).map((word) => ({ word, rules: 30, costUsd: 30 * COSTS.usd[word ?? 'recommended'].check }))
    for (const word of MODEL_WORDS) expect(ratesAfter(COSTS, { ...NOTHING, rules: { checked, written: 0 } }).usd[word].check).toBeCloseTo(COSTS.usd[word].check, 9)
    // no price: nothing was learned
    expect(ratesAfter(COSTS, { ...NOTHING, rules: { checked: [{ word: 'quick', rules: 30, costUsd: 0 }], written: 0 } }).usd.quick.check).toBe(COSTS.usd.quick.check)
  })
})

describe('the whole run', () => {
  const rates = ratesAfter(COSTS, NOTHING)
  const est = (o: Partial<Parameters<typeof runEstimate>[1]> = {}) => runEstimate(rates, { spentUsd: 1, word: 'recommended', left: [{ requirements: 100, usd: 0 }], open: 0, branches: 0, ...o })

  test('what is spent, with what is left at the word of the run', () => {
    const [quick, recommended, strong] = (['quick', 'recommended', 'strong'] as const).map((word) => est({ word }))
    expect(quick!.highUsd).toBeLessThan(recommended!.highUsd)
    expect(recommended!.highUsd).toBeLessThan(strong!.highUsd)
    expect(est({ left: [], open: 0 })).toEqual({ lowUsd: 1, highUsd: 1, basis: 'assumed', areas: 0 })
  })

  test('a branch at work takes less the more it cost already, and never nothing', () => {
    const at = (usd: number) => est({ left: [{ requirements: 100, usd }] }).highUsd
    expect(at(2)).toBeLessThan(at(0))
    expect(at(1000)).toBeGreaterThan(1)
    expect(at(1000)).toBe(at(2000))
  })

  test('rules that wait for their check cost what a check costs', () => {
    expect(est({ left: [], open: 1000 }).highUsd).toBeCloseTo(1 + 1000 * COSTS.usd.recommended.check * 1.35, 1)
    const { low, high } = ruleRange(COSTS, [], 'strong')
    expect(low).toBeLessThan(COSTS.usd.strong.check)
    expect(high).toBeGreaterThan(COSTS.usd.strong.check)
    const measured = ruleRange(COSTS, [{ word: 'strong', rules: 100, costUsd: 100 * COSTS.usd.strong.check }], 'strong')
    expect(measured.high - measured.low).toBeLessThan(high - low)
  })
})

test('DGN-2: a page of the design costs what the word costs, and one that another word wrote counts by that word', () => {
  const costs = wordCosts(() => null, () => null)
  const usd: Record<ModelWord, number> = { strong: 0.08, recommended: 0.08, quick: 0.02 }
  for (const word of MODEL_WORDS) costs.usd[word].write = usd[word]
  const ended = [{ usd: 0.4, word: 'strong' as const }, { usd: 0.1, word: 'quick' as const }, { usd: 0.3, word: null }]
  expect(pageCosts(costs, ended, 'quick').ended).toEqual([0.1, 0.1, 0.3])
  expect(pageCosts(costs, ended, 'strong').ended).toEqual([0.4, 0.4, 0.3])
  const [quick, strong] = [pageCosts(costs, [], 'quick').assumed, pageCosts(costs, [], 'strong').assumed]
  expect([strong.low / quick.low, strong.high / quick.high]).toEqual([4, 4])
})
