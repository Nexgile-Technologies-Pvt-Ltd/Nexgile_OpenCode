import { expect, test } from 'bun:test'
import { percentile, reachOf } from '../thread-machines-eval/numbers.ts'

test('the nearest-rank percentile, also of one value and of none', () => {
  const twenty = Array.from({ length: 20 }, (_, i) => 20 - i)
  expect(percentile(twenty, 95)).toBe(19)
  expect(percentile(twenty, 50)).toBe(10)
  expect(percentile(twenty, 100)).toBe(20)
  expect(percentile([7], 95)).toBe(7)
  expect(percentile([], 95)).toBe(0)
})

test('says what was killed, and how often nothing was', () => {
  expect(reachOf([{ killed: 'copying' }, { killed: 'machine' }, { killed: 'copying' }, { killed: 'nothing' }])).toBe('copying 2, machine 1, nothing 1')
  expect(reachOf([])).toBe('')
})
