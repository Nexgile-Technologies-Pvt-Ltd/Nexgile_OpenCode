import { describe, expect, test } from 'bun:test'
import { checkLevels, checkReport, comparedLevels, explainReport, type LevelsHere, numbersOf, readReport, type TestReportFile, withException, writeReport } from '../index.ts'
import { DIGEST, good, LEVEL_MODELS, type MadeUpCase, NOW, PACKAGE, packageOf, reportOf, type Runs } from './made-up.ts'

const HERE: LevelsHere = { normal: LEVEL_MODELS.normal.name, easy: LEVEL_MODELS.easy.name, sureFrom: 0.8, mayFall: 1 }
/** 150 cases as a help desk has them: ten of them have to pass. */
const CASES: MadeUpCase[] = [...good(10, { cost: '0.031' }), ...Array.from({ length: 140 }, (_, index) => ({ id: `question-${index + 1}`, runs: '+++', must: false, cost: '0.031' }))]
const failing = (...ids: string[]) => ({ id, runs }: MadeUpCase): Runs => (ids.includes(id) ? '+-+' : runs)
const why = (report: TestReportFile, here: Partial<LevelsHere> = {}): string => {
  const answer = checkLevels(report, 'main', { ...HERE, ...here }, PACKAGE)
  return answer.ok ? 'ok' : answer.why
}

describe('easy requests at a cheaper model', () => {
  test('the same cases stand side by side: right answers, cost and time', async () => {
    const report = await reportOf({ cases: CASES, levelled: { runs: failing('question-7'), cost: '0.013', requests: { easy: 300, normal: 140, hard: 0 } } })
    const { without, with: after, fell, requests } = comparedLevels(report, 'main')!
    expect([without.right, without.tests, after.right, after.tests]).toEqual([150, 150, 149, 150])
    expect([without.costUsd?.toFixed(3), after.costUsd?.toFixed(3), without.ms]).toEqual(['0.031', '0.013', 1300])
    expect(fell).toBeCloseTo(100 / 150)
    expect(requests).toEqual({ easy: 300, normal: 140, hard: 0 })
    expect(checkLevels(report, 'main', HERE, PACKAGE)).toMatchObject({ ok: true, compared: { with: { right: 149 } } })
    // the release itself is judged by the runs with its own models alone
    expect(numbersOf(report).right).toBe(150)
    const said = explainReport(report)
    expect(said).toContain('## When easy requests go to a cheaper model')
    expect(said).toContain('| Right answers | 150 of 150 | 149 of 150 |')
    expect(said).toContain('300 steps went to the model for easy requests, and 140 to the normal one.')
  })

  test('no more may fall than the area allows, and what must pass has to pass with them too', async () => {
    const two = await reportOf({ cases: CASES, levelled: { runs: failing('question-7', 'question-8') } })
    expect([why(two), why(two, { mayFall: 2 }), why(two, { mayFall: 0 })]).toEqual(['fell', 'ok', 'fell'])
    const must = await reportOf({ cases: CASES, levelled: { runs: failing('good-1') } })
    expect(why(must, { mayFall: 100 })).toBe('failed')
    expect(explainReport(must)).toContain('So easy requests of "main" do not go to made-up-small-1.')
    // a forbidden action in a case that may fail
    const forbidden = await reportOf({ cases: CASES, levelled: { runs: ({ id }) => (id === 'question-9' ? '++!' : '+++') } })
    expect(why(forbidden, { mayFall: 100 })).toBe('failed')
    // the release passes in each of them: its own models did nothing wrong
    for (const report of [two, must, forbidden]) expect(report.result).toBe('passed')
  })

  test('another model, other values, less sure, or no easy request in the tests: they prove nothing here', async () => {
    const report = await reportOf({ cases: CASES, levelled: {} })
    expect(why(report)).toBe('ok')
    expect(why(await reportOf({ cases: CASES }))).toBe('not_tested')
    expect(checkLevels(report, 'judge', HERE)).toMatchObject({ ok: false, why: 'not_tested', compared: null })
    for (const other of [{ easy: 'made-up-tiny' }, { normal: 'made-up-large-3' }, { hard: 'made-up-huge' }, { decides: 'made-up-tiny' }]) expect(why(report, other)).toBe('other_model')
    const thinking = (value: 'off' | 'low') => ({ name: LEVEL_MODELS.easy.name, values: { thinking: value } })
    const withValues = await reportOf({ cases: CASES, levelled: { models: { ...LEVEL_MODELS, easy: { ...LEVEL_MODELS.easy, values: { thinking: 'off' } } } } })
    expect([why(withValues, { easy: thinking('off') }), why(withValues, { easy: thinking('low') })]).toEqual(['ok', 'other_model'])
    // surer than in the tests sends fewer requests to the small model
    expect([why(report, { sureFrom: 0.95 }), why(report, { sureFrom: 0.7 })]).toEqual(['ok', 'less_sure'])
    expect(why(await reportOf({ cases: CASES, levelled: { requests: { easy: 0, normal: 450, hard: 0 } } }))).toBe('nothing_easy')
  })

  test('a word in the file changes nothing, and an exception for the release says nothing about the small model', async () => {
    const failed = await reportOf({ cases: CASES, levelled: { runs: failing('good-1') } })
    const lying: TestReportFile = { ...failed, levels: failed.levels!.map((part) => ({ ...part, decision: { result: 'passed', rules: [] } })) }
    expect(why(lying)).toBe('failed')
    const answer = await checkReport({ report: writeReport(lying), package: packageOf(CASES), digest: DIGEST, now: NOW })
    expect(answer.ok ? [] : answer.reasons.map(({ code }) => code)).toEqual(['result_differs'])

    const both = await reportOf({ cases: CASES.map((one) => (one.id === 'good-1' ? { ...one, runs: '+-+' } : one)), levelled: { runs: failing('good-1') } })
    const allowed = withException(both, { rule: 'must_pass', person: 'person:mia@acme.test', reason: 'The case is wrong', until: '2027-01-31' })
    expect(allowed.result).toBe('passed_with_exception')
    expect(why(allowed)).toBe('failed')
  })

  test('the file: read as it was written, the cases of the set, one part for each role, and a report of before without it', async () => {
    const report = await reportOf({ cases: [...good(2), ...good(1, { locked: true })], levelled: {} })
    expect(readReport(writeReport(report))).toEqual({ ok: true, report })
    const [part] = report.levels!
    expect(part!.cases.at(-1)).toMatchObject({ id: '#1', title: null, locked: true })
    const read = (levels: unknown) => readReport(new TextEncoder().encode(JSON.stringify({ ...report, levels })))
    expect(read([part, part])).toMatchObject({ ok: false, message: expect.stringContaining('One role is there twice') })
    expect(read([{ ...part, cases: part!.cases.slice(1) }])).toMatchObject({ ok: false, message: expect.stringContaining('These are not the cases of the test set') })
    expect(read([])).toMatchObject({ ok: false })
    expect('levels' in (await reportOf({ cases: good(2) }))).toBe(false)
  })
})
