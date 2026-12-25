import { describe, expect, test } from 'bun:test'
import { lookAgainIn, nextLookIn, UNSEEN_MS } from '../schedule.ts'

describe('looks after a result', () => {
  test('an unknown result is looked at again, each time later, and not for ever', () => {
    const minutes = [0, 1, 2, 3, 4, 5].map((looks) => nextLookIn('unknown', null, looks)).map((ms) => ms && ms / 60_000)
    expect(minutes).toEqual([15, 60, 240, 960, 3840, null])
  })

  test('what a look or a person said is looked at twice more: the system may do it late', () => {
    expect([0, 1, 2].map((n) => nextLookIn('failed', 'check', n))).toEqual([30 * 60_000, 24 * 3_600_000, null])
    expect([0, 1, 2].map((n) => nextLookIn('failed', 'person', n))).toEqual([30 * 60_000, 24 * 3_600_000, null])
    expect(nextLookIn('done', 'person', 0)).toBe(30 * 60_000)
  })

  test('the answer of the system itself, and a result that was seen, are proof', () => {
    expect(nextLookIn('failed', 'answer', 0)).toBeNull()
    expect(nextLookIn('done', 'answer', 0)).toBeNull()
    expect(nextLookIn('done', 'check', 0)).toBeNull()
    expect(nextLookIn('claimed', null, 0)).toBeNull()
  })

  test('whatever the end is, when the work of an attempt before it can still come', () => {
    for (const state of ['done', 'failed'] as const) for (const by of ['answer', 'check'] as const) expect([0, 1, 2].map((n) => nextLookIn(state, by, n, true))).toEqual([30 * 60_000, 24 * 3_600_000, null])
    expect(nextLookIn('unknown', null, 0, true)).toBe(15 * 60_000)
  })

  test('a look that the system did not answer is done again, each time later, at most 4 hours later, and not for ever', () => {
    const hours: number[] = []
    for (let age = 0.5; hours.length < 100; ) {
      const pause = lookAgainIn(age * 3_600_000)
      if (pause === null) break
      hours.push((age += pause / 3_600_000))
    }
    expect(hours.slice(0, 6)).toEqual([1, 2, 4, 8, 12, 16])
    expect(hours).toHaveLength(24)
    expect(hours.at(-1)).toBeGreaterThanOrEqual(UNSEEN_MS / 3_600_000)
    // also right after the end
    expect(lookAgainIn(0)).toBe(30 * 60_000)
  })
})
