import { describe, expect, it } from 'bun:test'
import { compareChange, differs, resultOf, worthOf } from '../compared.ts'
import type { ImproveState, TriedRun, TriedTest } from '../orders.ts'

const run = (result: TriedRun['result'], more: Partial<TriedRun> = {}): TriedRun => ({ result, usd: '0.01', ms: 1_000, ...more })
const [good, bad, unknown, gone] = [run('good'), run('not_good'), run('unknown'), run('not_there')]
const test = (id: string, before: TriedRun[], after: TriedRun[], of: TriedTest['of'] = 'package'): TriedTest => ({ id, title: id, of, before, after, why: null })
const uuid = (at: number) => `00000000-0000-4000-8000-00000000000${at}`
const state = (more: Partial<ImproveState> = {}): ImproveState => ({
  cases: [uuid(1), uuid(2), uuid(3)], before: [bad, bad, good], best: 1, testsOf: 0, tests: [], spentUsd: '0.5',
  ways: [{ edits: null, missing: { kind: 'document', what: 'x' }, why: '', left: null, runs: [] }, { edits: [{ do: 'say', agent: 'a', text: 'b' }], missing: null, why: '', left: null, runs: [good, bad, good] }], ...more,
})

describe('before and after', () => {
  it('goes by the larger number of runs, and by the worse one when they are even', () => {
    expect([resultOf([good]), resultOf([bad, good, good]), resultOf([good, bad]), resultOf([unknown]), resultOf([]), resultOf([unknown, bad])]).toEqual([true, true, false, null, null, false])
    expect(differs({ before: [good], after: [bad] })).toBe(true)
    expect(differs({ before: [good], after: [unknown] })).toBe(false)
  })
  it('says better only when more cases are good and nothing fell', () => {
    const better = compareChange(state({ testsOf: 1, tests: [test('a', [good], [good])] }))
    expect(better).toMatchObject({ verdict: 'better', isComplete: true, cases: { before: { good: 1, of: 3 }, after: { good: 2, of: 3 } }, tests: { before: { good: 1, of: 1 }, after: { good: 1, of: 1 } } })
    expect(compareChange(state({ ways: state().ways!.map((way) => ({ ...way, runs: way.runs.length ? [bad, bad, good] : [] })) })).verdict).toBe('same')
    const worse = compareChange(state({ testsOf: 3, tests: [test('a', [good], [bad]), test('b', [bad], [good]), test('c', [good], [bad], 'other')] }))
    expect([worse.verdict, worse.fell.map(({ id }) => id), worse.repaired.map(({ id }) => id), worse.others]).toEqual(['worse', ['a', 'c'], ['b'], { before: { good: 1, of: 1 }, after: { good: 0, of: 1 } }])
  })
  it('does not call half of the work a result', () => {
    expect(compareChange(state({ testsOf: 4, tests: [test('a', [good], [good])] }))).toMatchObject({ verdict: 'unknown', isComplete: false })
    // a test that fell is told at once
    expect(compareChange(state({ testsOf: 4, tests: [test('a', [good], [bad])] }))).toMatchObject({ verdict: 'worse', isComplete: false })
    expect(compareChange(state({ testsOf: 1, tests: [test('a', [good], [])] })).verdict).toBe('unknown')
    expect(compareChange(state({ best: null }))).toMatchObject({ verdict: 'unknown', cases: { before: { good: 0, of: 0 } }, usd: null })
    expect(compareChange(state({ before: [gone, gone, gone] })).verdict).toBe('unknown')
  })
  it('says nothing about a change when no case could be judged, and says how many were not', () => {
    const runs = (after: TriedRun[]) => state().ways!.map((way) => ({ ...way, runs: way.runs.length ? after : [] }))
    // the judge did not answer: that is no "as good as before"
    expect(compareChange(state({ before: [unknown, unknown, unknown], ways: runs([unknown, unknown, unknown]) }))).toMatchObject({ verdict: 'unknown', unjudged: 3, isComplete: true, cases: { after: { good: 0, of: 0 } } })
    // a case whose data is gone was never tried, and one that is known on one side alone says nothing
    expect(compareChange(state({ before: [gone, bad, bad], ways: runs([gone, unknown, good]) }))).toMatchObject({ verdict: 'better', unjudged: 1, cases: { before: { good: 0, of: 1 }, after: { good: 1, of: 1 } } })
    expect([compareChange(state()).unjudged, compareChange(state({ best: 0 })).unjudged, compareChange(state({ best: null })).unjudged]).toEqual([0, 0, 0])
    expect(compareChange(state({ before: [unknown, unknown, unknown], testsOf: 1, tests: [test('a', [good], [bad])] })).verdict).toBe('worse')
  })
  it('counts only what ran on both sides, with its scores and its cost', () => {
    const [low, high] = [run('not_good', { scores: [{ judge: 'Helps', value: 40 }], usd: '0.02', ms: 2_000 }), run('good', { scores: [{ judge: 'Helps', value: 90 }, { judge: 'Polite', value: 100 }] })]
    const seen = compareChange(state({ before: [low, unknown, gone], ways: [{ ...state().ways![1]!, runs: [high, good, gone] }], best: 0 }))
    expect(seen).toMatchObject({ cases: { before: { good: 0, of: 1 }, after: { good: 1, of: 1 } }, scores: [{ judge: 'Helps', before: 40, after: 90 }], usd: { before: 0.02, after: 0.01 }, ms: { before: 2_000, after: 1_000 } })
  })
  it('takes the way with the most repaired cases, and a case that gets worse weighs more', () => {
    expect(worthOf([bad, bad, good], [good, good, good])).toBe(2)
    expect(worthOf([bad, bad, good], [good, good, bad])).toBe(0)
    expect(worthOf([bad, unknown], [unknown, good])).toBe(1)
  })
})
