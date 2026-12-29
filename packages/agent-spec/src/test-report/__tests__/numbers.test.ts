import { describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { changesOf, mainPart, numbersOf, outcomesOf, readReport, type ReportCase, type ReportRun, type TestOutcomes } from '../index.ts'

const FIXTURES = join(import.meta.dir, '../../../fixtures/test-reports')
const run = (result: ReportRun['result'], cost_usd: string | null = '0.0100', ms = 100): ReportRun => ({ result, cost_usd, ms })
const reportOf = (cases: Array<Partial<ReportCase> & Pick<ReportCase, 'id' | 'runs'>>) =>
  ({ parts: [{ reserve_for: null, models: {}, first_run_at: '2026-12-01T09:00:00Z', last_run_at: '2026-12-01T09:10:00Z', cases: cases.map((one) => ({ title: one.id, must: false, locked: false, ...one })), before: null, decision: { result: 'passed', rules: [] } }] }) as unknown as Parameters<typeof numbersOf>[0]

describe('what a report comes down to', () => {
  test('a test is right when it passed in every run, and one that never ran is not', () => {
    expect(numbersOf(reportOf([
      { id: 'a', runs: [run('passed'), run('passed')] }, { id: 'b', runs: [run('passed'), run('failed')] }, { id: 'c', runs: [run('could_not_run', null, 0)] }, { id: 'd', runs: [] },
    ]))).toEqual({ tests: 4, right: 1, runs: 5, rightRuns: 3, costUsd: 0.01, ms: 100, judges: [], fairness: [] })
  })
  test('the cost is that of a run on average among those with a price, and the time that of the run in the middle', () => {
    const numbers = (runs: ReportRun[]) => numbersOf(reportOf([{ id: 'a', runs }]))
    expect(numbers([run('passed', '0.01', 1), run('passed', '0.03', 9), run('passed', null, 2)])).toMatchObject({ costUsd: 0.02, ms: 2 })
    expect(numbers([run('passed', '0', 1), run('passed', '0', 4)])).toMatchObject({ costUsd: 0, ms: 2.5 })
    expect(numbers([run('passed', null)])).toMatchObject({ costUsd: null })
    expect(numbers([])).toMatchObject({ costUsd: null, ms: null, tests: 1, right: 0 })
  })
  test('the numbers of each report of the examples are those that its own cases give, counted in another way', () => {
    const files = readdirSync(FIXTURES).filter((name) => name.endsWith('.json'))
    expect(files.length).toBeGreaterThan(3)
    for (const name of files) {
      const read = readReport(readFileSync(join(FIXTURES, name)))
      if (!read.ok) throw new Error(read.message)
      const numbers = numbersOf(read.report)
      let [right, runs, rightRuns, cost, priced] = [0, 0, 0, 0, 0]
      for (const one of mainPart(read.report).cases) {
        let all = one.runs.length > 0
        for (const { result, cost_usd } of one.runs) {
          runs++
          if (result === 'passed') rightRuns++
          else all = false
          if (cost_usd !== null) (cost += Number(cost_usd)), priced++
        }
        if (all) right++
      }
      expect([name, numbers.tests, numbers.right, numbers.runs, numbers.rightRuns]).toEqual([name, read.report.test_set.cases, right, runs, rightRuns])
      if (priced > 0) expect(numbers.costUsd).toBeCloseTo(cost / priced, 10)
      const outcomes = outcomesOf(read.report)
      expect([outcomes.right.length, outcomes.wrong.length]).toEqual([right, numbers.tests - right])
    }
  })
})

describe('which tests began to fail or to pass', () => {
  const outcomes = (some: Record<string, boolean>): TestOutcomes => ({
    right: Object.keys(some).filter((id) => some[id]),
    wrong: Object.keys(some).filter((id) => !some[id]).map((id) => ({ id, title: id.startsWith('#') ? null : `Test ${id}` })),
  })
  const both = (before: Record<string, boolean>, after: Record<string, boolean>, sameTests = true) => changesOf(outcomes(before), outcomes(after), sameTests)

  test('between two reports, and tests that only one of them has are counted and called neither', () => {
    expect(both({ a: true, b: false, c: true, d: false, gone: true }, { a: false, b: true, c: true, d: false, new: false, newer: true })).toEqual({
      fell: [{ id: 'a', title: 'Test a' }], rose: [{ id: 'b', title: 'Test b' }], added: 2, removed: 1,
    })
  })
  test('nothing before, and the same once more', () => {
    expect(both({}, { a: false })).toEqual({ fell: [], rose: [], added: 1, removed: 0 })
    expect(both({ a: false, b: true }, { b: true, a: false })).toEqual({ fell: [], rose: [], added: 0, removed: 0 })
  })
  test('a locked case is the same one only in the same set of tests', () => {
    const [before, after] = [{ a: true, '#1': true, '#2': false }, { a: true, '#1': false, '#2': true }]
    expect(both(before, after)).toEqual({ fell: [{ id: '#1', title: null }], rose: [{ id: '#2', title: null }], added: 0, removed: 0 })
    expect(both(before, { ...after, '#3': true }, false)).toEqual({ fell: [], rose: [], added: 0, removed: 0 })
  })
  test('ids that are words of the language are ids like others', () => {
    expect(both({ constructor: true, toString: false }, { constructor: false, toString: true })).toMatchObject({ fell: [{ id: 'constructor' }], rose: [{ id: 'toString' }], added: 0, removed: 0 })
  })
})
