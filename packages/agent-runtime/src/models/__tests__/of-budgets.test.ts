import { expect, test } from 'bun:test'
import { dearestOf, type ModelsOfArea, mostTokensOf } from '../of-budgets.ts'

const price = (input: string, output: string, more: object = {}) => ({ input, output, cacheRead: '0.1', cacheWrite: '1', above: [], ...more })
const models = {
  main: [{ prices: price('3', '15', { above: [{ fromTokens: 200_000, input: '6', output: '22.5', cacheRead: '0.6', cacheWrite: '7.5' }] }), contextTokens: 1_000_000, outputTokens: 64_000 }],
  reserve: [{ prices: price('0.5', '2'), contextTokens: 100_000, outputTokens: 10_000 }],
  house: [{ prices: null, contextTokens: null, outputTokens: null }],
} as unknown as ModelsOfArea

test('the dearest price is the highest of all models of the area, also of a long input and of what goes into the cache', () => {
  expect(dearestOf(models)).toEqual({ input: '7.5', output: '22.5' })
  expect(dearestOf({ reserve: models.reserve! })).toEqual({ input: '1', output: '2' })
  expect([dearestOf({ house: models.house! }), dearestOf({})]).toEqual([{ input: '0', output: '0' }, { input: '0', output: '0' }])
})

test('of a list each model counts: any of them can answer in the place of the first', () => {
  const [first, next] = [models.reserve![0]!, models.main![0]!]
  expect(dearestOf({ quick: [first, next] })).toEqual({ input: '7.5', output: '22.5' })
  expect(mostTokensOf({ quick: [first] }, 'quick', '1.00', 5)).toBe(550_000)
  expect(mostTokensOf({ quick: [first, next] }, 'quick', '1.00', 5)).toBe(5_320_000)
})

test('money buys so many tokens at the lowest price, and calls take no more than the model can read and write', () => {
  // 0.10 dollars at 0.1 dollars for a million, by the cache; five calls of the reserve could take 550,000
  expect(mostTokensOf(models, 'reserve', '0.01', 5)).toBe(100_000)
  expect(mostTokensOf(models, 'reserve', '1.00', 5)).toBe(550_000)
  // the reserve can answer in the place of the main model, and each has its own most
  expect(mostTokensOf(models, 'main', '1.00', 5)).toBe(5_320_000)
  // of a model without a price only the calls say it, with what a model usually can
  expect(mostTokensOf(models, 'house', '0.01', 2)).toBe(528_000)
  expect(mostTokensOf(models, 'nobody', '1.00', 5)).toBe(0)
})
