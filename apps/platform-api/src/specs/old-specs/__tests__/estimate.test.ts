import { describe, expect, test } from 'bun:test'
import { estimateFor } from '../service.ts'

const file = (state: 'waiting' | 'done', run: number | null = null, costUsd = 0) =>
  ({ fileId: crypto.randomUUID(), position: 1, state, reason: null, copyOf: null, version: 1, readTo: 0, characters: 1_000, tries: 0, error: null, run, costUsd })
const waiting = (n: number) => Array.from({ length: n }, () => file('waiting'))
const rules = (n: number) => Array.from({ length: n }, () => ({ state: 'waiting' as const }))

describe('what a comparison with old files will cost', () => {
  test('before a run ended it is a guess for each run, which holds what a real one cost', () => {
    expect(estimateFor(waiting(1), null, [])).toEqual({ runs: 1, files: 1, rules: 0, lowUsd: 0.02, highUsd: 0.5, measured: false })
    // a handbook of one file and the rules of 28 programs cost 0.18 with a real model (the second walk of QAL-2)
    expect(estimateFor(waiting(1), rules(120), [])).toEqual({ runs: 5, files: 1, rules: 120, lowUsd: 0.1, highUsd: 2.5, measured: false })
  })
  test('nothing left costs nothing, and a rule that is left does', () => {
    expect(estimateFor([file('done', 1, 0.1)], [], [])).toBeNull()
    expect(estimateFor([file('done', 1, 0.1)], rules(1), [])).toMatchObject({ runs: 1, files: 0, rules: 1 })
  })
  test('from three runs on it goes by what they cost, also when they looked for rules', () => {
    const ended = [1, 2].flatMap((run) => Array.from({ length: 10 }, () => file('done', run, 0.004)))
    expect(estimateFor([...ended, ...waiting(10)], null, [])!.measured).toBe(false)
    // as many rules as go into one run take the time and the money of ten files
    expect(estimateFor(ended, rules(30), [{ rules: 30, costUsd: 0.04 }])).toEqual({ runs: 1, files: 0, rules: 30, lowUsd: 0.03, highUsd: 0.05, measured: true })
  })
})
