/** A test that runs over the variants of a decision table, in the report of a release (STP-2). */
import { expect, test } from 'bun:test'
import { readReport, type ReportCase, type TestedRun, variantsOf, writeReport } from '../index.ts'
import { type MadeUpCase, reportOf, runsOf } from './made-up.ts'

type Each = NonNullable<TestedRun['each']>
const one = (variant: string, title: string | null, result: TestedRun['result'] = 'passed', message = 'It gives "ask".'): Each[number] => ({
  variant, title, result, failures: result === 'failed' ? [{ check: 'rule', forbidden: false, step: null, message }] : [], problem: result === 'could_not_run' ? { code: 'bad_test', message: 'There is no such variant.' } : null,
})
const casesOf = async (cases: MadeUpCase[], said: Record<string, Each[]>): Promise<ReportCase[]> => {
  const made = await reportOf({ cases, isFirst: true, part: { results: cases.flatMap(({ id, runs }) => runsOf(id, runs).map((run, index) => ({ ...run, ...(said[id]?.[index] && { each: said[id][index] }) }))) } })
  expect(readReport(writeReport(made))).toEqual({ ok: true, report: made })
  return made.parts[0]!.cases
}

test('each variant stands in the report with the first reason why it did not pass', async () => {
  const [found, single] = await casesOf([{ id: 'everywhere', runs: '-+' }, { id: 'single', runs: '+' }], {
    everywhere: [[one('basis', null), one('austria', 'Austria', 'failed'), one('gone', null, 'could_not_run')], [one('basis', null), one('austria', 'Austria'), one('gone', null, 'could_not_run')]],
  }) as [ReportCase, ReportCase]
  expect(found.runs[0]!.variants).toEqual([
    { variant: 'basis', title: null, result: 'passed' }, { variant: 'austria', title: 'Austria', result: 'failed', message: 'It gives "ask".' }, { variant: 'gone', title: null, result: 'could_not_run', message: 'There is no such variant.' },
  ])
  // over all runs: what passed every time is only counted
  expect(variantsOf(found)).toEqual({
    all: 3, wrong: [{ variant: 'austria', title: 'Austria', passed: 1, runs: 2, why: 'It gives "ask".' }, { variant: 'gone', title: null, passed: 0, runs: 2, why: 'There is no such variant.' }],
  })
  expect([single.runs[0]!.variants, variantsOf(single)]).toEqual([undefined, null])
})

test('of a locked case the report says nothing about its variants, and a table with all 200 of them fits', async () => {
  const all = [one('basis', null), ...Array.from({ length: 200 }, (_, at) => one(`v-${at}`, `Variant ${at}`, at % 2 === 0 ? 'failed' : 'passed'))]
  const [open, locked] = await casesOf([{ id: 'open', runs: '-' }, { id: 'secret', runs: '-', locked: true }], { open: [all], secret: [all] }) as [ReportCase, ReportCase]
  const cases = [open, locked]
  expect(cases.map((found) => variantsOf(found)?.wrong.length ?? null).toSorted()).toEqual([100, null])
  expect(JSON.stringify(cases.filter(({ locked: isLocked }) => isLocked))).not.toContain('Variant ')
})
