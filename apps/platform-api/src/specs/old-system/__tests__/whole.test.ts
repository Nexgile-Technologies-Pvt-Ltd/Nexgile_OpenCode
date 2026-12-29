import { describe, expect, test } from 'bun:test'
import { CHECK_OF_WRITING, wholeOf, type Price } from '../whole.ts'

const price = (lowUsd: number, highUsd: number, measured = false): Price => ({ lowUsd, highUsd, measured })
const NONE = { sort: null, write: null, check: null, compare: null }

describe('what all steps that are left cost', () => {
  test('is the sum of those with a price, with the check of rules that nobody has written yet as a part of the writing', () => {
    expect(wholeOf({ ...NONE, sort: price(0.1, 0.5), write: price(1, 5) }, { checksWritten: true })).toEqual({ lowUsd: 1.5, highUsd: 11.5, steps: ['sort', 'write', 'check'] })
    expect(wholeOf({ ...NONE, sort: price(0.1, 0.5), write: price(1, 5), compare: price(0.2, 0.4) }, { checksWritten: false })).toEqual({ lowUsd: 1.3, highUsd: 5.9, steps: ['sort', 'write', 'compare'] })
    // rules that wait for their check, and those that are still to come: one step
    expect(wholeOf({ ...NONE, write: price(1, 1), check: price(2, 2) }, { checksWritten: true })).toEqual({ lowUsd: 3 + CHECK_OF_WRITING.low, highUsd: 3 + CHECK_OF_WRITING.high, steps: ['write', 'check'] })
  })
  test('says nothing where one step has a price: that one says it itself; what is done or free is none', () => {
    expect(wholeOf({ ...NONE, sort: price(0.1, 0.5) }, { checksWritten: true })).toBeNull()
    expect(wholeOf(NONE, { checksWritten: true })).toBeNull()
    expect(wholeOf({ ...NONE, check: price(0, 0), compare: price(0.1, 0.2) }, { checksWritten: true })).toBeNull()
    expect(wholeOf({ ...NONE, write: price(1, 2) }, { checksWritten: false })).toBeNull()
  })
  test('holds what a real program cost: US$0.06, 0.22 and 0.19 (bench/old-systems/README.md)', () => {
    // 36 pieces and 5 files in 3 areas, before anything was measured
    const whole = wholeOf({ ...NONE, sort: price(0.03, 0.55), write: price(0.3, 1.5) }, { checksWritten: true })!
    expect(whole.lowUsd).toBeLessThanOrEqual(0.47)
    expect(whole.highUsd).toBeGreaterThanOrEqual(0.47)
  })
})
