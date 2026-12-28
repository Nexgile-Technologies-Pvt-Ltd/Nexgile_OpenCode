import { describe, expect, test } from 'bun:test'
import { agreementOf, agreesWithPerson, percentOf } from '../index.ts'

describe('a judge and a person', () => {
  const LEVELS = { levels: ['Bad', 'Poor', 'Fair', 'Good', 'Very good'] }

  test('agree when their results are near to each other, and both find the answer good or both do not', () => {
    expect(agreesWithPerson(LEVELS, 4, 5, 4)).toBe(true)
    expect(agreesWithPerson(LEVELS, 4, 2, 3)).toBe(true)
    expect(agreesWithPerson(LEVELS, 4, 1, 3), 'too far apart').toBe(false)
    expect(agreesWithPerson(LEVELS, 4, 4, 3), 'one step apart, and only one of them finds it good').toBe(false)
    expect(agreesWithPerson('percent', 70, 95, 70)).toBe(true)
    expect(agreesWithPerson('percent', 70, 96, 70)).toBe(false)
    expect(agreesWithPerson('percent', 70, 70, 69)).toBe(false)
    expect(agreesWithPerson('yes_no', 1, 1, 0)).toBe(false)
    expect(agreesWithPerson('yes_no', 1, 0, 0)).toBe(true)
  })

  test('an answer without a result counts nowhere, and the share is rounded down', () => {
    const pairs = [{ person: 1, judge: 1 }, { person: 1, judge: 1 }, { person: 1, judge: 0 }, { person: 0, judge: null }]
    expect(agreementOf('yes_no', 1, pairs)).toEqual({ compared: 3, agreed: 2 })
    expect(percentOf({ compared: 3, agreed: 2 })).toBe(66)
    expect(percentOf({ compared: 1_000, agreed: 899 })).toBe(89)
    expect(percentOf(agreementOf('yes_no', 1, [{ person: 1, judge: null }]))).toBeNull()
  })
})
