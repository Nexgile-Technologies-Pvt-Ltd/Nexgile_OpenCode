import { expect, test } from 'bun:test'
import { amountIn, pricesIn, writtenPrices } from '../price.ts'

test('two prices, with a comma or a point', () => {
  expect(pricesIn({ input: ' 2,50 ', output: '10' })).toEqual({ prices: { input: '2.50', output: '10' } })
  expect(pricesIn({ input: '0', output: '0' })).toEqual({ prices: { input: '0', output: '0' } })
  expect(pricesIn({ input: ' ', output: '' })).toEqual({ prices: null })
})
test('the field that is wrong is the one that is marked, and a price that can be read in two ways is asked again', () => {
  expect(pricesIn({ input: '3', output: '' })).toEqual({ wrong: { why: 'wrong', at: ['output'] } })
  expect(pricesIn({ input: 'free', output: '-1' })).toEqual({ wrong: { why: 'wrong', at: ['input', 'output'] } })
  for (const typed of ['1,500', '1.500']) expect(pricesIn({ input: '3', output: typed })).toEqual({ wrong: { why: 'unclear', at: ['output'] } })
  expect([amountIn('1,500'), amountIn('1,50'), amountIn('0.125'), amountIn('')]).toEqual([NaN, 1.5, 0.125, null])
})
test('a saved price is read again as the same one, and comes back as it was written', () => {
  const saved = { input: '1.125', output: '4.50' }
  expect(writtenPrices(saved)).toEqual({ input: '1.1250', output: '4.50' })
  expect(pricesIn(writtenPrices(saved), saved)).toEqual({ prices: saved })
  expect(pricesIn({ input: '1,125 ', output: '4.5' }, saved)).toMatchObject({ wrong: { at: ['input'] } })
  expect(pricesIn({ input: '1,13', output: '4,5' }, saved)).toEqual({ prices: { input: '1.13', output: '4.50' } })
  expect(writtenPrices(undefined)).toEqual({ input: '', output: '' })
})
