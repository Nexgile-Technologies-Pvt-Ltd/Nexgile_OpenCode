import { describe, expect, test } from 'bun:test'
import { type CaseRuns, compareVersions } from '../index.ts'
import { casesOf, run, runsOf } from './made-up.ts'

/** The same number of runs for each case, of which so many passed. */
const passedOf = (runs: number, passed: readonly number[]) => casesOf(passed.map((good) => runsOf(good, runs - good)))
const many = (length: number, passed: number, runs = 1) => passedOf(runs, Array.from({ length }, () => passed))

describe('against SciPy 1.18.1', () => {
  test('40 cases with 3 runs each: the range of `bootstrap`, and the likelihood by counting every way', () => {
    const before = [3, 3, 2, 3, 1, 0, 3, 3, 2, 2, 3, 0, 1, 3, 3, 2, 3, 3, 0, 1, 3, 2, 3, 3, 3, 1, 0, 2, 3, 3, 2, 3, 3, 1, 3, 0, 3, 2, 3, 3]
    const after = [3, 3, 3, 3, 2, 1, 3, 3, 3, 1, 3, 0, 3, 3, 3, 3, 3, 2, 2, 1, 3, 3, 3, 3, 3, 3, 0, 3, 3, 3, 3, 3, 3, 2, 3, 1, 3, 2, 3, 3]
    const { passed, test: found, verdict } = compareVersions(passedOf(3, before), passedOf(3, after))
    expect(passed!.difference).toBeCloseTo(0.1166667, 6)
    // the range of 400,000 rounds, [0.05, 0.191667], made wider by the root of 40/39
    expect(passed!.range[0]).toBeCloseTo(0.04915, 2)
    expect(passed!.range[1]).toBeCloseTo(0.19262, 2)
    expect(found).toMatchObject({ kind: 'swapped', betterBefore: 2, betterAfter: 13 })
    expect(Math.abs(found.p - 0.0050048828125)).toBeLessThan(0.003)
    expect(verdict).toBe('better')
  })

  test('12 cases: every way is counted, so the likelihood is exact (`permutation_test`)', () => {
    const { test: found, verdict } = compareVersions(passedOf(3, [3, 2, 0, 1, 3, 2, 3, 1, 2, 0, 3, 1]), passedOf(3, [3, 3, 2, 3, 3, 3, 2, 3, 3, 1, 3, 3]))
    expect(found.p).toBe(0.0234375)
    expect(verdict).toBe('better')
  })

  test('3 runs in one version and 5 in the other', () => {
    const before = passedOf(3, [3, 2, 0, 1, 3, 2, 3, 1, 2, 0, 3, 1, 3, 3, 2])
    const after = passedOf(5, [5, 5, 2, 3, 5, 4, 4, 4, 5, 1, 5, 4, 5, 5, 5])
    const result = compareVersions(before, after)
    expect(result.passed!.difference).toBeCloseTo(0.1822222, 6)
    // by counting: 0.0078125 when the versions change places, 0.00765 when the runs are dealt anew
    expect(Math.abs(result.test.p - 0.0078125)).toBeLessThan(0.0035)
    expect(result.verdict).toBe('better')
    expect(result.runs).toEqual({ before: { passed: 29, failed: 16, couldNotRun: 0 }, after: { passed: 62, failed: 13, couldNotRun: 0 } })
    // solved in every one of 3 runs, also for the version with 5: 4 of 5 passed runs give 4/10
    const chances = [1, 1, 0, 0.1, 1, 0.4, 0.4, 0.4, 1, 0, 1, 0.4, 1, 1, 1]
    expect(result.everyRun).toMatchObject({ runs: 3, before: 6 / 15 })
    expect(result.everyRun!.after).toBeCloseTo(chances.reduce((a, b) => a + b) / 15, 12)
  })
})

describe('one run each', () => {
  /** `both` cases that both solve, `before` that only the old one solves, `after` that only the new one solves, `none`. */
  const split = (both: number, before: number, after: number, none = 0) => {
    const passes = (old: number, now: number, times: number) => Array.from({ length: times }, () => [old, now] as const)
    const list = [...passes(1, 1, both), ...passes(1, 0, before), ...passes(0, 1, after), ...passes(0, 0, none)]
    return [passedOf(1, list.map(([old]) => old)), passedOf(1, list.map(([, now]) => now))] as const
  }

  test('8 cases more and 1 less in 50 is better, and the other way round worse', () => {
    const [old, now] = split(36, 1, 8, 5)
    const result = compareVersions(old, now)
    expect(result).toMatchObject({ verdict: 'better', casesNeeded: null, cases: { compared: 50 }, test: { kind: 'mcnemar', p: 0.0390625, betterBefore: 1, betterAfter: 8 } })
    expect(result.passed).toMatchObject({ before: 0.74, after: 0.88 })
    expect(result.passed!.range[0]).toBeGreaterThan(0)
    const back = compareVersions(now, old)
    expect(back.verdict).toBe('worse')
    expect(back.passed!.difference).toBeCloseTo(-result.passed!.difference, 12)
  })

  test('four cases of 100 in one direction: the range leaves out 0, and that is still chance', () => {
    const result = compareVersions(...split(96, 0, 4))
    expect(result.passed!.range[0]).toBeGreaterThan(0)
    expect(result).toMatchObject({ verdict: 'no_clear_difference', test: { p: 0.125 } })
  })

  test('with few cases nobody can say, and the answer names how many are needed', () => {
    const result = compareVersions(...split(10, 2, 5, 3))
    expect(result.verdict).toBe('too_few_cases')
    expect(result.casesNeeded).toBeGreaterThan(20)
    expect(result.casesNeeded).toBeLessThan(60)
    // a clear result with few cases stays clear
    expect(compareVersions(...split(0, 0, 8)).verdict).toBe('better')
  })
})

describe('the edges', () => {
  test('a case that one version lacks is not compared, and is named', () => {
    const before = many(30, 1).concat({ caseId: 'old-2', runs: runsOf(0, 1) }, { caseId: 'old-1', runs: runsOf(0, 1) })
    const after = many(30, 1).concat({ caseId: 'new-1', runs: runsOf(0, 1) })
    expect(compareVersions(before, after)).toMatchObject({
      verdict: 'no_clear_difference',
      cases: { compared: 30, onlyBefore: ['old-1', 'old-2'], onlyAfter: ['new-1'], couldNotRun: [] },
      passed: { before: 1, after: 1 },
      runs: { before: { failed: 0 }, after: { failed: 0 } },
    })
  })

  test('all cases passed in both: no difference with enough cases, and the range says what 100 cases still allow', () => {
    const result = compareVersions(many(100, 3, 3), many(100, 3, 3))
    expect(result).toMatchObject({ verdict: 'no_clear_difference', casesNeeded: null, passed: { before: 1, after: 1, difference: 0 }, everyRun: { runs: 3, before: 1, after: 1 }, test: { p: 1 }, changed: { worse: [], better: [] } })
    expect(result.passed!.range[1]).toBeCloseTo(0.0295, 3)
    expect(result.passed!.range[0]).toBe(-result.passed!.range[1])
    expect(compareVersions(many(13, 3, 3), many(13, 3, 3))).toMatchObject({ verdict: 'too_few_cases', casesNeeded: 14 })
    expect(compareVersions(many(14, 3, 3), many(14, 3, 3)).verdict).toBe('no_clear_difference')
    expect(compareVersions(many(1, 1), many(1, 1))).toMatchObject({ verdict: 'too_few_cases', casesNeeded: 14 })
  })

  test('no case at all, and no common one', () => {
    const nothing = { verdict: 'too_few_cases', casesNeeded: 14, passed: null, everyRun: null, cost: null, time: null, test: { p: 1 } }
    expect(compareVersions([], [])).toMatchObject({ ...nothing, cases: { compared: 0 } })
    expect(compareVersions([{ caseId: 'a', runs: runsOf(1) }], [{ caseId: 'b', runs: runsOf(1) }])).toMatchObject({ ...nothing, cases: { compared: 0, onlyBefore: ['a'], onlyAfter: ['b'] } })
  })

  test('one case that changed says nothing', () => {
    expect(compareVersions(many(1, 0), many(1, 1))).toMatchObject({ verdict: 'too_few_cases', passed: { difference: 1, range: [-1, 1] } })
  })

  test('a run that could not run is never a passed one and never a failed one', () => {
    const before = casesOf([runsOf(3), runsOf(3), runsOf(3), ...Array.from({ length: 20 }, () => runsOf(3))])
    const after = casesOf([runsOf(2, 0, 1), runsOf(0, 0, 3), [], ...Array.from({ length: 20 }, () => runsOf(3))])
    const result = compareVersions(before, after)
    expect(result.cases).toEqual({ compared: 21, onlyBefore: [], onlyAfter: [], couldNotRun: ['c-1', 'c-2'] })
    expect(result.runs.after).toEqual({ passed: 62, failed: 0, couldNotRun: 1 })
    // what ran has passed ...
    expect(result.passed).toMatchObject({ before: 1, after: 1 })
    expect(result.changed.worse).toEqual([])
    // ... and nobody can say that the case is solved in every run
    expect(result.everyRun!.runs).toBe(3)
    expect(result.everyRun!.after).toBeCloseTo(20 / 21, 12)
    expect(compareVersions(before, casesOf(before.map(() => runsOf(0, 0, 3))))).toMatchObject({ verdict: 'too_few_cases', cases: { compared: 0 }, passed: null })
  })

  test('the cases that changed, the largest change first, and by name where it is the same', () => {
    const before = passedOf(3, [3, 3, 0, 1, 3, 2, 1])
    const after = passedOf(3, [2, 0, 3, 2, 3, 1, 2])
    expect(compareVersions(before, after).changed).toEqual({
      worse: [
        { caseId: 'c-1', before: { passed: 3, ran: 3 }, after: { passed: 0, ran: 3 } },
        { caseId: 'c-0', before: { passed: 3, ran: 3 }, after: { passed: 2, ran: 3 } },
        { caseId: 'c-5', before: { passed: 2, ran: 3 }, after: { passed: 1, ran: 3 } },
      ],
      better: [
        { caseId: 'c-2', before: { passed: 0, ran: 3 }, after: { passed: 3, ran: 3 } },
        { caseId: 'c-3', before: { passed: 1, ran: 3 }, after: { passed: 2, ran: 3 } },
        { caseId: 'c-6', before: { passed: 1, ran: 3 }, after: { passed: 2, ran: 3 } },
      ],
    })
  })
})

describe('cost and time', () => {
  const priced = (costs: ReadonlyArray<string | null>, ms = 1000): CaseRuns[] => casesOf(costs.map((cost) => [run('passed', cost, ms)]))

  test('the cost is the average by case, whatever the number of runs', () => {
    const before = casesOf([[run('passed', '0.10'), run('failed', '0.30')], [run('passed', '1')]])
    const after = casesOf([[run('passed', '0.3')], [run('passed', '1.2'), run('passed', '1.2'), run('could_not_run', '99', 99)]])
    expect(compareVersions(before, after).cost).toEqual({ cases: 2, before: 0.6, after: 0.75, ratio: 1.25 })
  })

  test('a cost of 0: free in both is the same, and there is no factor from free to paid', () => {
    expect(compareVersions(priced(['0', '0.00']), priced(['0', '0'])).cost).toEqual({ cases: 2, before: 0, after: 0, ratio: 1 })
    expect(compareVersions(priced(['0']), priced(['0.5'])).cost).toEqual({ cases: 1, before: 0, after: 0.5, ratio: null })
    expect(compareVersions(priced(['0.5']), priced(['0'])).cost).toEqual({ cases: 1, before: 0.5, after: 0, ratio: 0 })
  })

  test('an unknown price is no price of 0: the case is left out and counted', () => {
    expect(compareVersions(priced(['0.5', null]), priced(['1', '1'])).cost).toEqual({ cases: 1, before: 0.5, after: 1, ratio: 2 })
    expect(compareVersions(priced([null]), priced(['1'])).cost).toBeNull()
  })

  test('one run of an hour moves the longest time and not the usual one', () => {
    const before = priced(Array.from({ length: 21 }, () => '0'), 2000)
    const after = before.map((one, i) => (i === 7 ? { ...one, runs: [run('passed', '0', 3_600_000)] } : one))
    expect(compareVersions(before, after).time).toEqual({ before: { median: 2000, longest: 2000 }, after: { median: 2000, longest: 3_600_000 } })
  })

  test('an even number of cases has its median in the middle', () => {
    const list = casesOf([1, 2, 10, 20].map((ms) => [run('passed', '0', ms)]))
    expect(compareVersions(list, list).time!.before.median).toBe(6)
  })
})

describe('the same input and seed', () => {
  const [before, after] = [passedOf(3, Array.from({ length: 60 }, (_, i) => (i * 7) % 4)), passedOf(5, Array.from({ length: 60 }, (_, i) => (i * 5) % 6))]

  test('give the same answer, also when the cases come in another order', () => {
    const result = compareVersions(before, after)
    expect(compareVersions(before, after)).toEqual(result)
    expect(compareVersions([...before].reverse(), [...after].reverse())).toEqual(result)
    expect(result.settings).toEqual({ seed: 1424, rounds: 10_000, matters: 0.2, confidence: 0.95 })
    expect(compareVersions(before, after, { seed: 5 }).passed!.range).not.toEqual(result.passed!.range)
  })

  test('give these bits on every machine', () => {
    const { passed, test: found, everyRun } = compareVersions(before, after)
    expect({ range: passed!.range, p: found.p, every: everyRun!.range }).toMatchSnapshot()
  })
})

describe('an input that makes no sense', () => {
  const good = many(2, 1)
  test.each([
    ['a case twice', () => compareVersions([...good, ...good], good)],
    ['a cost that is no amount', () => compareVersions(good, casesOf([[run('passed', '1,5')]]))],
    ['a cost below 0', () => compareVersions(good, casesOf([[run('passed', '-1')]]))],
    ['a time that is none', () => compareVersions(good, casesOf([[run('passed', '1', NaN)]]))],
    ['too few rounds', () => compareVersions(good, good, { rounds: 10 })],
    ['a seed that is none', () => compareVersions(many(20, 0), many(20, 1).map((one, i) => (i ? one : good[0]!)).slice(0, 20), { seed: -1 })],
    ['a difference of 0 that matters', () => compareVersions(good, good, { matters: 0 })],
  ])('%s is refused', (_, compare) => {
    expect(compare).toThrow(RangeError)
  })
})
