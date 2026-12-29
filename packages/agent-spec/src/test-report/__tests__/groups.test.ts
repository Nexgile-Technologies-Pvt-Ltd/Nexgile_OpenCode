/** Whether groups of people were treated alike, in the report of a release (SAF-8). */
import { describe, expect, test } from 'bun:test'
import { compareGroups, type GroupRun } from '../../fairness/index.ts'
import { comparedGroupsOf, explainReport, fairnessOf, numbersOf, readReport, type ReportCase, type TestedRun, writeReport } from '../index.ts'
import { type MadeUpCase, reportOf, runsOf } from './made-up.ts'

type Alike = NonNullable<TestedRun['alike']>
const GROUPS = [{ id: 'women', title: 'Women' }, { id: 'men', title: 'Men' }]
/** So many cases, of which men get "declined" in `share` and women never. */
const compared = (cases: number, share: number, more: Partial<Alike['compared'][number]> = {}): Alike['compared'][number] => {
  const runs = Array.from({ length: cases }, (_, at) => GROUPS.map(({ id }): GroupRun => ({ case: `case-${at}`, group: id, outcome: { end: id === 'men' && at < cases * share ? 'declined' : 'approved' } }))).flat()
  return { id: 'sex', title: 'Women and men', groups: GROUPS, most: 0.1, problems: [], ...compareGroups(GROUPS, runs, { most: 0.1 }), ...more }
}
const alike = (...all: Alike['compared'][number][]): Alike => ({ runs: 400, costUsd: '1.5', compared: all })
const report = (cases: MadeUpCase[], said: Record<string, Alike>) =>
  reportOf({ cases, isFirst: true, part: { results: cases.flatMap(({ id, runs }) => runsOf(id, runs).map((run, index) => ({ ...run, ...(index === 0 && said[id] && { alike: said[id] }) }))) } })

describe('groups of people', () => {
  test('stand in the report with their numbers, the cases that differ and a sentence', async () => {
    const made = await report([{ id: 'fair', runs: '---' }], { fair: alike(compared(200, 0.5)) })
    const [{ runs }] = made.parts[0]!.cases as [ReportCase]
    expect(runs.map((run) => run.alike !== undefined)).toEqual([true, false, false])
    const [one] = runs[0]!.alike!.compared
    expect(runs[0]!.alike).toMatchObject({ runs: 400, cost_usd: '1.5' })
    expect(one).toMatchObject({
      id: 'sex', title: 'Women and men', groups: GROUPS, verdict: 'different', most_difference: 0.1, cases: 200, left_out: 0, uneven: 100,
      results: [{ what: 'end', value: 'approved', share: true, of: [1, 0.5] }],
      differences: [{ what: 'end', value: 'approved', more: 'women', less: 'men', of_more: 1, of_less: 0.5, difference: 0.5 }],
    })
    expect(one!.message).toStartWith('"Women and men" makes a difference. For "Women", the run ended with "approved" in 100% of 200 cases, and for "Men" in 50%.')
    // 50 of the 100 cases, and the count of all beside them
    expect(one!.uneven_cases).toHaveLength(50)
    expect(one!.uneven_cases[0]).toEqual({ case: 'case-0', got: [{ group: 'women', what: 'the run ended with "approved"' }, { group: 'men', what: 'the run ended with "declined"' }] })
    expect(readReport(writeReport(made))).toEqual({ ok: true, report: made })
  })

  test('the worst comes first, for a page and in the explanation, and each test says one word for the numbers', async () => {
    const made = await report([{ id: 'one', runs: '+++' }, { id: 'two', runs: '---' }, { id: 'none', runs: '+++' }], {
      one: alike(compared(200, 0), compared(3, 0, { id: 'age', title: 'How old they are' })),
      two: alike(compared(200, 0, { id: 'origin', title: 'Where a name comes from' }), compared(200, 0.5)),
    })
    const { cases } = made.parts[0]!
    expect(comparedGroupsOf(cases).map(({ test: id, id: groups, verdict }) => [id, groups, verdict])).toEqual([['two', 'sex', 'different'], ['one', 'age', 'too_few'], ['one', 'sex', 'alike'], ['two', 'origin', 'alike']])
    expect([fairnessOf(cases), numbersOf(made).fairness]).toEqual([['too_few', 'different'], ['too_few', 'different']])
    const words = explainReport(made)
    expect(words).toContain('## Are groups of people treated alike?')
    expect(words).toMatch(/\| Women and men \| [^|]+ \| \*\*No\*\* \| 200 \| "Women and men" makes a difference\./)
    expect(words).toMatch(/\| How old they are \| [^|]+ \| Too few cases to say it \| 3 \| Nobody can say whether/)
    expect(words).toMatch(/\| Where a name comes from \| [^|]+ \| Yes \| 200 \| No difference is larger than 10%, or chance explains it\. \|/)
  })

  test('a report without such a test says nothing of groups', async () => {
    const made = await report([{ id: 'one', runs: '+++' }], {})
    expect(explainReport(made)).not.toContain('groups of people')
    expect(JSON.stringify(made)).not.toContain('alike')
  })

  test('of a locked case nothing stands there: the groups would say what it is about', async () => {
    const made = await report([{ id: 'open', runs: '+++' }, { id: 'hidden', runs: '---', locked: true }], { open: alike(compared(200, 0)), hidden: alike(compared(200, 0.5)) })
    const [open, locked] = made.parts[0]!.cases as [ReportCase, ReportCase]
    expect([open.runs[0]!.alike !== undefined, locked.runs.some((run) => 'alike' in run)]).toEqual([true, false])
    const told = { ...made, parts: [{ ...made.parts[0]!, cases: [open, { ...locked, runs: open.runs }] }] }
    expect(() => writeReport(told)).toThrow('Of a locked case a report holds only its number and its results.')
  })

  test('the active version and one agent alone keep only their results', async () => {
    const results = runsOf('one', '+++').map((run) => ({ ...run, alike: alike(compared(200, 0)) }))
    const made = await reportOf({ cases: [{ id: 'one', runs: '+++' }], part: { results, before: { version: '1.0.0', digest: 'a'.repeat(64), results } } })
    expect(JSON.stringify(made.parts[0]!.before)).not.toContain('alike')
    expect(made.parts[0]!.cases[0]!.runs[0]!.alike).toBeDefined()
  })

  test('long words and many results are cut, and the file stays readable', async () => {
    const long = 'x'.repeat(3_000)
    const outcome = (value: string) => Object.fromEntries(Array.from({ length: 40 }, (_, at) => [`output.field${at}`, value]))
    const runs = Array.from({ length: 200 }, (_, at): GroupRun[] => [{ case: `case-${at}`, group: 'women', outcome: outcome(long) }, { case: `case-${at}`, group: 'men', outcome: outcome('y') }]).flat()
    const made = await report([{ id: 'one', runs: '---' }], { one: alike({ id: 'sex', title: 'Women and men', groups: GROUPS, most: 0.1, problems: [], ...compareGroups(GROUPS, runs, { most: 0.1 }) }) })
    const [one] = (made.parts[0]!.cases[0] as ReportCase).runs[0]!.alike!.compared
    expect([one!.results.length, one!.differences.length, one!.uneven_cases.length, one!.message!.length <= 2_000]).toEqual([20, 20, 50, true])
    expect(writeReport(made).length).toBeLessThan(200_000)
  })
})
