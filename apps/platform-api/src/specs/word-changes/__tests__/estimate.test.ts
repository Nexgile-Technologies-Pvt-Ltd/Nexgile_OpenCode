/** OLD-6: what the rest of a change will cost, worked out from its trial, against what runs with a real model cost (bench/old-systems/README.md). */
import { describe, expect, test } from 'bun:test'
import { estimateOf, firstBatch, tokensOf, type Ended } from '../estimate.ts'
import type { WordStep } from '../store.ts'

const ended = (step: WordStep, texts: number, costUsd: number, charsOfText: number): Ended => ({ step, texts, tokens: tokensOf(step, { n: texts, chars: texts * charsOfText }), costUsd })
/** The middle of a range, a thousand times larger than the run was: it is told in cents. */
const middle = (waiting: Parameters<typeof estimateOf>[0], trial: readonly Ended[]) => {
  const estimate = estimateOf(waiting, trial.map((e) => ({ ...e, costUsd: e.costUsd * 1000 })))!
  expect(estimate.measured).toBe(true)
  return (estimate.lowUsd + estimate.highUsd) / 2 / 1000
}
const within = (guess: number, real: number, share: number) => expect(Math.abs(guess - real) / real).toBeLessThan(share)

describe('what the rest costs, after the trial', () => {
  test('120 sentences whose grammar was read: within a quarter of what the other 110 cost', () => {
    within(middle([{ step: 'read', n: 110, chars: 110 * 65 }], [ended('read', 10, 0.0011, 65)]), 0.0091, 0.25)
  })
  test('36 rules written again and read beside their code: within a quarter, though some were right as they stood', () => {
    const trial = [ended('write', 10, 0.0011, 68), ended('check', 6, 0.0018, 68), ended('check', 1, 0.0015, 68)]
    within(middle([{ step: 'write', n: 26, chars: 26 * 68 }], trial), 0.0095, 0.25)
  })
  test('of the rules that are written again as many are checked as in the trial, never more than all', () => {
    const waiting = [{ step: 'write' as const, n: 300, chars: 300 * 68 }]
    const few = middle(waiting, [ended('write', 10, 0.001, 68), ended('check', 2, 0.001, 68)])
    const all = middle(waiting, [ended('write', 10, 0.001, 68), ended('check', 10, 0.005, 68)])
    const twice = middle(waiting, [ended('write', 10, 0.001, 68), ended('check', 10, 0.005, 68), ended('check', 10, 0.005, 68)])
    expect(few).toBeLessThan(all * 0.5)
    within(twice, all, 0.01)
  })
})

describe('before anything is measured', () => {
  test('a wide range from a small model to a large one, and every rule is checked', () => {
    const write = { step: 'write' as const, n: 30, chars: 2_000 }
    const estimate = estimateOf([write], [])!
    expect(estimate.measured).toBe(false)
    expect(estimate.highUsd / estimate.lowUsd).toBeGreaterThan(10)
    // the checks need more than the writing: they read code
    expect(estimate.highUsd).toBeGreaterThan(2 * estimateOf([{ ...write, step: 'read' }], [])!.highUsd)
  })
  test('the price of a token is known from other work: a narrower range, inside the wide one, until the trial says more', () => {
    const write = { step: 'write' as const, n: 3_000, chars: 200_000 }
    const wide = estimateOf([write], [])!
    const known = estimateOf([write], [], 0.6 / 1e6)!
    expect([known.measured, known.highUsd / known.lowUsd < 6, known.lowUsd > wide.lowUsd, known.highUsd < wide.highUsd]).toEqual([false, true, true, true])
    const trial = [ended('write', 10, 0.0011, 68)]
    expect(estimateOf([write], trial, 5 / 1e6)).toEqual(estimateOf([write], trial))
  })
  test('nothing waits: nothing to say; jobs that cost nothing measure nothing', () => {
    expect(estimateOf([], [])).toBeNull()
    expect(estimateOf([{ step: 'read', n: 0, chars: 0 }], [])).toBeNull()
    expect(estimateOf([{ step: 'read', n: 5, chars: 300 }], [ended('read', 10, 0, 65)])!.measured).toBe(false)
  })
})

test('one job gets texts up to its number and its characters, at least one, and those that are asked about again go apart', () => {
  const text = (chars: number, tries = 0) => ({ before: 'x'.repeat(chars), tries })
  expect(firstBatch('read', [])).toEqual([])
  expect(firstBatch('read', Array.from({ length: 50 }, () => text(10)))).toHaveLength(40)
  expect(firstBatch('write', [text(5_000), text(5_000), text(5_000)])).toHaveLength(2)
  expect(firstBatch('check', [text(20_000), text(10)])).toHaveLength(1)
  expect(firstBatch('read', [text(10, 1), ...Array.from({ length: 30 }, () => text(10, 1)), text(10)])).toHaveLength(10)
  expect(firstBatch('read', [text(10), text(10, 1), text(10)]).map((t) => t.tries)).toEqual([0, 0])
})
