import { expect, test } from 'bun:test'
import { goesOnFor, isUnderWay, looked, money } from '../old-kinds.ts'

test('an amount is read with a point or a comma, and nothing else is one', () => {
  expect(['0', '2.50', ' 2,5 ', '1000', '0.0001', '99999'].map(money)).toEqual([0, 2.5, 2.5, 1000, 0.0001, 99_999])
  expect(['', ' ', '-1', '1e3', 'five', '1.', '.5', '1.00001', '1,000.00', '123456', '٣'].map(money)).toEqual(Array(11).fill(null))
  // fifteen hundred to one person, and one and a half to another
  expect(['1.500', ' 1,500 ', '20.000', '1.5000', '0,125', '1500'].map(money)).toEqual([null, null, null, 1.5, 0.125, 1500])
})

test('the work is under way until it is done or somebody ends it, and what no kind fits to is looked at as well', () => {
  expect((['open', 'paused', 'done', 'stopped'] as const).map((state) => isUnderWay({ state }))).toEqual([true, true, false, false])
  expect(looked({ byWords: 1, byModel: 20, without: 300 })).toBe(321)
})

test('what is offered for going on is what it has cost and what is left, above what it may cost now, and never more than anybody may give', () => {
  const offered = (left: string | null, usd: string, mostUsd: string) => goesOnFor({ mostUsd: left }, { usd, mostUsd })
  expect(offered('0.02', '0.004', '0.005')).toBe('0.03')
  // 0.1 and 0.2 are a little more than 0.3 for a computer
  expect(offered('0.2', '0.1', '0.1')).toBe('0.30')
  // too little was left for one more call, and what is left costs less than that
  expect(offered('0.01', '0.4', '0.5')).toBe('0.51')
  expect(offered(null, '0.4', '0.5')).toBe('0.51')
  expect(offered('5', '999', '1000')).toBe('1000.00')
})
