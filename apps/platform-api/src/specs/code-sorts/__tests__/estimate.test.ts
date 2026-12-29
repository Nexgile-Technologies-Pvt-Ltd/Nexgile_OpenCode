/** OLD-2: what the pieces that wait will cost, against two sorts with a real model (QAL-2: 159 pieces of COBOL and Java, 6,907 of a large open-source system). */
import { describe, expect, test } from 'bun:test'
import { estimateOf } from '../estimate.ts'

const POLICY = { looks: 318, chars: 96_000, thirds: 0 }
const LARGE = { looks: 13_814, chars: 13_000_000, thirds: 0 }
/** US dollars for a token, as the agent's other jobs with the same model came to. */
const PAID = 0.2 / 1e6

describe('before a job of this sort has ended', () => {
  test('nothing says what the model costs: from a small model to a large one', () => {
    const { lowUsd, highUsd, measured } = estimateOf(LARGE, [])!
    expect(measured).toBe(false)
    expect(highUsd / lowUsd).toBeCloseTo(20, 1)
  })
  test('the price is known: what it cost lies in the range, and the most is not the price of a large model', () => {
    const small = estimateOf(POLICY, [], PAID)!
    expect(small.measured).toBe(false)
    expect(small.lowUsd).toBeLessThan(0.0855)
    expect(small.highUsd).toBeGreaterThan(0.0855)
    const large = estimateOf(LARGE, [], PAID)!
    expect(large.highUsd / large.lowUsd).toBeCloseTo(5, 1)
    expect(large.highUsd).toBeLessThan(estimateOf(LARGE, [])!.highUsd / 5)
  })
})

test('three jobs of this sort say more than any price', () => {
  const ended = Array.from({ length: 3 }, () => ({ chars: 5_000, pieces: 18, costUsd: 0.0047 }))
  const { lowUsd, highUsd, measured } = estimateOf(LARGE, ended, 5 / 1e6)!
  expect(measured).toBe(true)
  expect(highUsd / lowUsd).toBeCloseTo(1.3 / 0.7, 1)
  expect(estimateOf(LARGE, ended.slice(1), PAID)!.measured).toBe(false)
})

test('nothing waits: nothing to say, whatever is known', () => {
  expect(estimateOf({ looks: 0, chars: 0, thirds: 0 }, [], PAID)).toBeNull()
})
