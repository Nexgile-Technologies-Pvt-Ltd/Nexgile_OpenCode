/** TIM-3: what a run costs with the models behind its word, before and after its first branches. Pure. */
import { describe, expect, test } from 'bun:test'
import { longWorkKindFor, MODEL_WORDS, type LongWorkStep, type ModelBehindWord, type ModelWord } from '@nexgile/platform-client'
import { ASSUMED_TREE_RATES, treeEstimate, type ProductFeature } from '@nexgile/spec-model/product-tree'
import { ASSUMED_USD, checkMinutes, pageCosts, ratesAfter, ruleRange, runEstimate, treeRates, wordCosts, type ModelPrice, type WorkDone } from '../run-estimate.ts'

const STRONG: ModelBehindWord = { connection: 'main', model: 'large' }
const QUICK: ModelBehindWord = { connection: 'main', model: 'small' }
const PRICES: Record<string, ModelPrice> = { large: { fresh: 1.32, again: 0.044, written: 3.96 }, small: { fresh: 0.3, again: 0.006, written: 1.2 } }
const both = (word: ModelWord, step: LongWorkStep) => (longWorkKindFor(word, step) === 'strong' ? STRONG : QUICK)
const COSTS = wordCosts(both, (m) => PRICES[m.model]!)
const NOTHING: WorkDone = { branches: [], rules: { checked: [], written: 0 }, looked: [] }
/** Helpers that write and answers that check rules at the same time, where nobody set another number. */
const AT_ONCE = { helpers: 6, checks: 2 }
const each = (word: ModelWord, done = NOTHING, costs = COSTS) => {
  const { rates, factors } = treeRates(ratesAfter(costs, done), AT_ONCE)
  return ((rates.lowUsd + rates.highUsd) / 2) * factors[word].usd
}

describe('before anything is written', () => {
  test('the three words differ by the prices of their models: Quick below Recommended below Strong', () => {
    const [quick, recommended, strong] = (['quick', 'recommended', 'strong'] as const).map((w) => each(w))
    expect(quick!).toBeLessThan(recommended! * 0.7)
    expect(recommended!).toBeLessThan(strong! * 0.75)
    // Recommended writes with the strong one, and only its checks are quick
    for (const part of ['start', 'write', 'page'] as const) expect(COSTS.usd.recommended[part]).toBe(COSTS.usd.strong[part])
    expect(COSTS.usd.recommended.check).toBeLessThan(COSTS.usd.strong.check * 0.8)
    // so is the second agent that looks whether a page is complete, and it reads much
    expect(COSTS.usd.recommended.look).toBeLessThan(COSTS.usd.strong.look * 0.3)
  })

  test('a model that costs twice as much makes the estimate twice as much', () => {
    const twice = wordCosts(both, (m) => Object.fromEntries(Object.entries(PRICES[m.model]!).map(([k, v]) => [k, v * 2])) as unknown as ModelPrice)
    expect(each('strong', NOTHING, twice)).toBeCloseTo(each('strong') * 2, 6)
  })

  test('one model behind all words: a word changes nothing', () => {
    const { rates, factors } = treeRates(ratesAfter(wordCosts(() => STRONG, (m) => PRICES[m.model]!), NOTHING), AT_ONCE)
    for (const word of MODEL_WORDS) expect(factors[word]).toEqual({ ...factors.strong, usd: 1, minutes: 1 })
    expect(rates.basis).toBe('assumed')
    // the default model, whatever it is
    expect(treeRates(ratesAfter(wordCosts(() => null, () => null), NOTHING), AT_ONCE).factors.quick.usd).toBe(1)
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

/**
 * WHL-2: two runs that were really made over a shop of 107 files in six languages, with the quick model behind all steps. `files`: the files of the
 * features of each family. The first was made before a second agent looked at a page.
 */
describe('compared with what two runs cost', () => {
  const RUNS = [
    { files: ['0,6,1,1', '0,1,0,4', '0,1,2,1,1,1', '0,1,7,0', '0,7,1', '0,1,1,0,2', '0,1,1,0,1,0,1,2,1,2', '0', '0,2,7,0,1,3'], usd: 4.46, minutes: 121, isBefore: true },
    { files: ['0,1,1,1', '3', '1', '6,1,2,1', '1,0,6,7,0,2,0,2,1', '3,1,1,4', '2', '8,0,0,0,0', '0,0,1,2', '0,1,1,1,1'], usd: 9.29, minutes: 115, isBefore: false },
  ]
  const treeOf = (families: readonly string[]) =>
    families.flatMap((family, i) => family.split(',').map((files, n) => ({ id: `${i}.${n}`, parentId: n === 0 ? null : `${i}.0`, files: Number(files), requirements: null, state: 'in', approvedAt: null, documentId: null }))) as unknown as ProductFeature[]
  test.each(RUNS)('what is said before is within 40 percent of $usd dollars', ({ files, usd, minutes, isBefore }) => {
    const rates = ratesAfter(wordCosts(() => QUICK, (m) => PRICES[m.model]!), NOTHING)
    const said = treeEstimate(treeOf(files), { ...treeRates(isBefore ? { ...rates, looks: 0 } : rates, AT_ONCE), model: 'strong', shared: 0 })
    expect(Math.abs((said.lowUsd + said.highUsd) / 2 / usd - 1)).toBeLessThan(0.4)
    expect(Math.abs(said.minutes / minutes - 1)).toBeLessThan(0.4)
  })
  test('the rules of a run take their time, less with more answers beside each other', () => {
    expect(checkMinutes(820, 2)).toBeCloseTo(95.7, 1)
    expect(checkMinutes(820, 7)).toBeCloseTo(27.3, 1)
    expect([checkMinutes(0, 2), checkMinutes(60, 0, 2)]).toEqual([0, 2])
  })
})

describe('with each branch that is finished', () => {
  /** What a branch with ten requirements is thought to cost. */
  const thought = (word: ModelWord) => COSTS.usd[word].start + 10 * COSTS.usd[word].write
  const branch = (o: Partial<WorkDone['branches'][number]> = {}) => ({ requirements: 10, usd: thought('recommended') * 2, ms: 10 * 60_000, word: 'recommended' as const, ...o })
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
    const quick = ratesAfter(COSTS, { ...NOTHING, branches: [branch({ word: 'quick', usd: thought('quick') })], rules: { checked: [], written: 10 } })
    for (const word of MODEL_WORDS) for (const part of ['start', 'write'] as const) expect(quick.usd[word][part]).toBeCloseTo(COSTS.usd[word][part], 9)
  })

  test('how many requirements are written, and how many rules come with them, is seen in the branches', () => {
    const [none, three] = [ratesAfter(COSTS, NOTHING), ratesAfter(COSTS, { ...after(3), rules: { checked: [], written: 180 }, looked: [{ word: 'recommended', count: 12, costUsd: 12 * COSTS.usd.recommended.look }] })]
    expect(three.rules).toBeGreaterThan(none.rules)
    expect(three.rules).toBeLessThan(6)
    expect(three.looks).toBeLessThan(none.looks)
    expect(three.looks).toBeGreaterThan(0.4)
  })

  test('a branch without a price, or without a requirement, says nothing', () => {
    expect(ratesAfter(COSTS, { ...NOTHING, branches: [branch({ usd: 0 }), branch({ requirements: 0 })] }).basis).toBe('assumed')
  })

  test('the checks of rules move by themselves', () => {
    const rates = ratesAfter(COSTS, { ...NOTHING, rules: { checked: [{ word: 'recommended', count: 20, costUsd: 20 * COSTS.usd.recommended.check * 3 }], written: 0 } })
    expect(rates.usd.recommended.check).toBeCloseTo(COSTS.usd.recommended.check * 2, 9)
    expect(rates.usd.recommended.write).toBe(COSTS.usd.recommended.write)
  })

  test('so does the look at whether the requirements are complete, whichever word it had', () => {
    const rates = ratesAfter(COSTS, { ...NOTHING, looked: [{ word: 'strong', count: 6, costUsd: 6 * COSTS.usd.strong.look * 3 }, { word: 'quick', count: 4, costUsd: 4 * COSTS.usd.quick.look * 3 }] })
    for (const word of MODEL_WORDS) expect(rates.usd[word].look).toBeCloseTo(COSTS.usd[word].look * 2, 9)
    expect(rates.usd.recommended.check).toBe(COSTS.usd.recommended.check)
    expect(rates.usd.recommended.write).toBe(COSTS.usd.recommended.write)
  })

  test('rules that were checked with another word count by what that word costs', () => {
    const checked = (['strong', 'quick', null] as const).map((word) => ({ word, count: 30, costUsd: 30 * COSTS.usd[word ?? 'recommended'].check }))
    for (const word of MODEL_WORDS) expect(ratesAfter(COSTS, { ...NOTHING, rules: { checked, written: 0 } }).usd[word].check).toBeCloseTo(COSTS.usd[word].check, 9)
    // no price: nothing was learned
    expect(ratesAfter(COSTS, { ...NOTHING, rules: { checked: [{ word: 'quick', count: 30, costUsd: 0 }], written: 0 } }).usd.quick.check).toBe(COSTS.usd.quick.check)
  })
})

describe('a product that nobody built yet (WHL-7)', () => {
  const FLASH: ModelPrice = { fresh: 0.3, again: 0.006, written: 1.2 }
  /** The run that the tokens come from: 14 branches with 30 features, taken to have 139 requirements, after the four pages of the product. */
  const left = [{ requirements: 4, usd: 0 }, ...Array.from({ length: 14 }, () => ({ requirements: 139 / 14, usd: 0 }))]
  const whole = (isNew: boolean) => runEstimate(ratesAfter(wordCosts(() => QUICK, () => FLASH, isNew), NOTHING), { spentUsd: 0.12, word: 'recommended', left, open: 0, branches: 0 })

  test('the run that was measured cost $3.14, which is what is named before it', () => {
    const { lowUsd, highUsd } = whole(true)
    expect(Math.abs((lowUsd + highUsd) / 2 / 3.14 - 1)).toBeLessThan(0.1)
    // with the numbers of a product that is there it would be nearly three times as much
    expect((whole(false).lowUsd + whole(false).highUsd) / 2).toBeGreaterThan(2 * 3.14)
  })

  test('nobody holds a rule against code, and also without a price each part costs less', () => {
    for (const priceOf of [() => FLASH, () => null]) {
      const [built, planned] = [wordCosts(both, priceOf), wordCosts(both, priceOf, true)]
      for (const word of MODEL_WORDS) {
        for (const part of ['start', 'write', 'look'] as const) expect(planned.usd[word][part]).toBeLessThan(built.usd[word][part] * 0.85)
        expect([planned.usd[word].check, planned.usd[word].page]).toEqual([0, built.usd[word].page])
      }
      const [ofBuilt, ofPlanned] = [treeRates(ratesAfter(built, NOTHING), AT_ONCE), treeRates(ratesAfter(planned, NOTHING), AT_ONCE)]
      expect(ofPlanned.rates.minutes).toBe(ofBuilt.rates.minutes / 2)
      expect(ofPlanned.factors.quick.minutes).toBeCloseTo(ofBuilt.factors.quick.minutes, 9)
      expect([ofPlanned.rates.checkMinutes, ofBuilt.rates.checkMinutes > 0]).toEqual([0, true])
    }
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

  test('a branch costs something however little it writes, and so does each page of the design', () => {
    const of = (left: Array<{ requirements: number; usd: number }>, pages = 0) => est({ left, pages }).highUsd
    const [together, apart] = [of([{ requirements: 12, usd: 0 }]), of(Array.from({ length: 4 }, () => ({ requirements: 3, usd: 0 })))]
    expect(apart - together).toBeCloseTo(3 * COSTS.usd.recommended.start * 1.35, 1)
    expect(of([], 4) - of([])).toBeCloseTo(4 * COSTS.usd.recommended.page * 1.35, 1)
  })

  test('a branch at work takes less the more it cost already, and never nothing', () => {
    const at = (usd: number) => est({ left: [{ requirements: 100, usd }] }).highUsd
    expect(at(2)).toBeLessThan(at(0))
    expect(at(1000)).toBeGreaterThan(1)
    expect(at(1000)).toBe(at(2000))
  })

  test('each requirement that is still to write is looked at too', () => {
    const dear = ratesAfter(COSTS, { ...NOTHING, looked: [{ word: 'recommended', count: 90, costUsd: 90 * COSTS.usd.recommended.look * 11 }] })
    const more = runEstimate(dear, { spentUsd: 1, word: 'recommended', left: [{ requirements: 100, usd: 0 }], open: 0, branches: 0 }).highUsd - est().highUsd
    expect(more).toBeCloseTo(100 * rates.looks * COSTS.usd.recommended.look * 9 * 1.35, 1)
  })

  test('rules that wait for their check cost what a check costs', () => {
    expect(est({ left: [], open: 1000 }).highUsd).toBeCloseTo(1 + 1000 * COSTS.usd.recommended.check * 1.35, 1)
    const { low, high } = ruleRange(COSTS, [], 'strong')
    expect(low).toBeLessThan(COSTS.usd.strong.check)
    expect(high).toBeGreaterThan(COSTS.usd.strong.check)
    const measured = ruleRange(COSTS, [{ word: 'strong', count: 100, costUsd: 100 * COSTS.usd.strong.check }], 'strong')
    expect(measured.high - measured.low).toBeLessThan(high - low)
  })
})

/** Real runs over the shop of `specs-depth load shop`, with the prices of the models above. */
describe('beside what real runs cost', () => {
  const near = (e: { lowUsd: number; highUsd: number }, truth: number) => expect(Math.abs((e.lowUsd + e.highUsd) / 2 / truth - 1)).toBeLessThan(0.4)

  test('the whole shop with one quick model: 36 features in 9 branches, 8 pages of the design', () => {
    const one = ratesAfter(wordCosts(() => QUICK, (m) => PRICES[m.model]!), NOTHING)
    near(runEstimate(one, { spentUsd: 0, word: 'recommended', left: Array.from({ length: 9 }, () => ({ requirements: 12, usd: 0 })), open: 0, branches: 0, pages: 8 }), 5.79)
  })
})

test('DGN-2: a page of the design costs what the word costs, and one that another word wrote counts by that word', () => {
  const costs = wordCosts(() => null, () => null)
  const usd: Record<ModelWord, number> = { strong: 0.08, recommended: 0.08, quick: 0.02 }
  for (const word of MODEL_WORDS) costs.usd[word].page = usd[word]
  const ended = [{ usd: 0.4, word: 'strong' as const }, { usd: 0.1, word: 'quick' as const }, { usd: 0.3, word: null }]
  expect(pageCosts(costs, ended, 'quick').ended).toEqual([0.1, 0.1, 0.3])
  expect(pageCosts(costs, ended, 'strong').ended).toEqual([0.4, 0.4, 0.3])
  const [quick, strong] = [pageCosts(costs, [], 'quick').assumed, pageCosts(costs, [], 'strong').assumed]
  expect([strong.low / quick.low, strong.high / quick.high]).toEqual([4, 4])
})
