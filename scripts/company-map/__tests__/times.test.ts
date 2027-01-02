import { expect, test } from 'bun:test'
import { together, within } from '../times.ts'

const step = (from: number, to: number) => ({ what: 'source: read', from, to })

test('two sources at the same time count once, and what lies between them does not count', () => {
  expect(together([])).toBe(0)
  expect(together([step(10, 20), step(0, 5)])).toBe(15)
  expect(together([step(0, 100), step(10, 20), step(90, 130), step(130, 140)])).toBe(140)
})

test('95 of 100 are the value of the 95th, also where there are fewer', () => {
  const all = Array.from({ length: 100 }, (_, at) => 100 - at)
  expect([within(all, 50), within(all, 95), within(all, 100)]).toEqual([50, 95, 100])
  expect([within([3, 1, 2], 50), within([3, 1, 2], 95), within([7], 50), within([], 95)]).toEqual([2, 3, 7, 0])
})
