/** What the judges said, in the report of a release (QUA-1). */
import { describe, expect, test } from 'bun:test'
import type { JudgeResult } from '../../judges/index.ts'
import type { AgentPackage } from '../../schema/index.ts'
import { explainReport, judgesOf, readReport, type ReportCase, testSetDigest, writeReport } from '../index.ts'
import { type MadeUpCase, PACKAGE, reportOf, runsOf } from './made-up.ts'

describe('what the judges say', () => {
  const judged = (result: number | null, more: Partial<JudgeResult> = {}): JudgeResult => ({ judge: 'complete', title: 'Refund letter is complete', version: null, result, least: 0, most: 3, goodFrom: 3, good: result === null ? null : result >= 3, reason: 'It does not say by when.', asked: 1, costUsd: '0.002', ...more })
  const pattern: JudgeResult = { judge: null, title: 'Length', version: null, result: 1, least: 0, most: 1, goodFrom: 1, good: true, reason: 'It has 12 words.', asked: 0, costUsd: '0' }
  const report = (cases: MadeUpCase[], judges: JudgeResult[][]) => reportOf({ cases, isFirst: true, part: { results: cases.flatMap(({ id, runs }) => runsOf(id, runs).map((run, index) => ({ ...run, judges: judges[index]! }))) } })
  test('stands in the report with its reason, its points and its cost, and in the explanation as one line for each judge', async () => {
    const made = await report([{ id: 'letter', runs: '+-?' }], [[judged(3), pattern], [judged(1), pattern], [judged(null, { reason: `Nobody can say. ${'x'.repeat(600)}`, asked: 2 }), pattern]])
    const [{ runs }] = made.parts[0]!.cases as [ReportCase]
    expect(runs[0]!.judges).toEqual([
      { judge: 'complete', title: 'Refund letter is complete', result: 3, least: 0, most: 3, good_from: 3, reason: 'It does not say by when.', asked: 1, cost_usd: '0.002' },
      { judge: null, title: 'Length', result: 1, least: 0, most: 1, good_from: 1, reason: 'It has 12 words.', asked: 0, cost_usd: '0' },
    ])
    expect(runs[2]!.judges![0]).toMatchObject({ result: null, asked: 2 })
    expect(runs[2]!.judges![0]!.reason).toHaveLength(500)
    expect(judgesOf(made.parts[0]!.cases)).toEqual([
      { judge: 'complete', title: 'Refund letter is complete', version: null, least: 0, most: 3, judged: 2, good: 1, none: 1, average: 2, cost: 0.006, asksModel: true },
      { judge: null, title: 'Length', version: null, least: 0, most: 1, judged: 3, good: 3, none: 0, average: 1, cost: 0, asksModel: false },
    ])
    expect(explainReport(made)).toContain('| Refund letter is complete | 1 of 2 (50%) | 2 of 3 | 1 | $0.006 |\n| Length | 3 of 3 (100%) |  | 0 | none, a program |')
    expect(readReport(writeReport(made))).toEqual({ ok: true, report: made })
  })
  test('of a locked case nothing stands there, because the name of a judge says what the case is about', async () => {
    const made = await report([{ id: 'open', runs: '+++' }, { id: 'hidden', runs: '+-+', locked: true }], [[judged(3)], [judged(0)], [judged(3)]])
    expect(made.parts[0]!.cases.map(({ locked, runs }) => [locked, runs.some((run) => 'judges' in run)])).toEqual([[false, true], [true, false]])
    expect(explainReport(made)).toContain('What it said about the case outside the package is not here.')
    const [open, locked] = made.parts[0]!.cases as [ReportCase, ReportCase]
    const told = { ...made, parts: [{ ...made.parts[0]!, cases: [open, { ...locked, runs: open.runs }] }] }
    expect(() => writeReport(told)).toThrow('Of a locked case a report holds only its number and its results.')
  })
  test('a test set is another one when a judge asks another question, and the same as before without judges', async () => {
    const cases = Object.values(PACKAGE.tests).map((one) => ({ test: one, locked: false }))
    const asks = (question: string): AgentPackage['judges'] => ({ one: { id: 'one', title: 'One', question, scale: 'yes_no' } })
    expect(await testSetDigest(cases, {})).toBe(await testSetDigest(cases))
    expect(await testSetDigest(cases, { judges: asks('Is it so?') })).not.toBe(await testSetDigest(cases))
    expect(await testSetDigest(cases, { judges: asks('Is it so?') })).not.toBe(await testSetDigest(cases, { judges: asks('Is it not so?') }))
  })
  test('of a judge that is a program, another program is another test set, and one that no judge uses is not (EVA-5)', async () => {
    const cases = Object.values(PACKAGE.tests).map((one) => ({ test: one, locked: false }))
    const judges: AgentPackage['judges'] = { sums: { id: 'sums', title: 'Sums', code: { language: 'python', script: 'sums' } } }
    const of = (python: Record<string, string>) => testSetDigest(cases, { judges, python })
    expect(await of({ sums: 'one' })).not.toBe(await of({ sums: 'two' }))
    expect(await of({ sums: 'one', other: 'three' })).toBe(await of({ sums: 'one' }))
  })
})
