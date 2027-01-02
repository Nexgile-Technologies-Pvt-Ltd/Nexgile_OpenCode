import { expect, test } from 'bun:test'
import { wholeNumberOf } from '../whole-number.ts'

test('the signs between thousands of each country', () => {
  for (const typed of ['1500', ' 1500 ', '1,500', '1.500', '1 500', '1\u00a0500', '1\u202f500', "1'500", '1’500', '01500']) expect([typed, wholeNumberOf(typed)]).toEqual([typed, 1500])
  expect(['1,234,567', '1.234.567', '12,34,567', '0', '7', '007'].map(wholeNumberOf)).toEqual([1_234_567, 1_234_567, 1_234_567, 0, 7, 7])
})
test('what is no whole number is none, and never another one', () => {
  for (const typed of ['', ' ', '2.5', '2,50', '0.500', '0,500', '1.500,00', '1,500.00', '1.500,000', '1,5000', '1,,500', ',500', '1500,', '-5', '+5', '1e3', '0x10', 'ten', '5 days', '1234567890123456']) expect([typed, wholeNumberOf(typed)]).toEqual([typed, null])
})
