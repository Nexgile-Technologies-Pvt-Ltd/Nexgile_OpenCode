/**
 * Made-up versions whose truth is known: how often is the answer wrong? 1,000 rounds and not 10,000, which changes the shares by less than
 * the seed does, so that the tests take seconds.
 */
import { describe, expect, test } from 'bun:test'
import { answersIn, BETTER_WORLDS, COIN_WORLD, SAME_WORLDS } from './made-up.ts'

const OPTIONS = { rounds: 1000 }

describe('two versions that are the same are called better or worse in at most 5% of the comparisons', () => {
  for (const [name, world] of Object.entries(SAME_WORLDS)) {
    test(name, () => {
      // 2,000 where the issue names them; the others are there to find a kind of input that is treated unfairly
      const { better, worse } = answersIn(world, name.startsWith('100 cases, 3 runs, ') ? 2000 : 500, 11, OPTIONS)
      expect(better + worse).toBeLessThanOrEqual(0.05)
    }, 30_000)
  }
})

describe('20 points more with 100 cases are found in at least 80% of the comparisons', () => {
  for (const [name, world] of Object.entries(BETTER_WORLDS)) {
    test(name, () => {
      const { better, worse } = answersIn(world, 500, 12, OPTIONS)
      expect(better).toBeGreaterThanOrEqual(0.8)
      expect(worse).toBe(0)
    }, 30_000)
  }

  test('one run and cases like the throw of a coin, 40% to 60%: only three of four are found, so run each case three times', () => {
    const once = answersIn(COIN_WORLD, 500, 13, OPTIONS)
    expect(once.better).toBeGreaterThan(0.68)
    expect(once.better).toBeLessThan(0.8)
    expect(answersIn({ ...COIN_WORLD, runs: [3, 3] }, 200, 13, OPTIONS).better).toBeGreaterThan(0.97)
  }, 30_000)
})
