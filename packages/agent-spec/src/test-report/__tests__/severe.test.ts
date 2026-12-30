/** How bad a finding is, in the report of a release (EVA-2): one critical one holds it, whatever the average says. */
import { describe, expect, test } from 'bun:test'
import { type JudgeResult, severityOf } from '../../judges/index.ts'
import { type JudgeSeverity } from '../../schema/index.ts'
import { checkReport, decide, explainReport, judgesBeside, mainPart, readReport, type TestedRun, type TestReportFile, withException, writeReport } from '../index.ts'
import { DIGEST, type MadeUpCase, NOW, reportOf, runsOf } from './made-up.ts'

const judged = (id: string, title: string, result: number | null, severity?: JudgeSeverity, more: Partial<JudgeResult> = {}): JudgeResult => {
  const [least, most, goodFrom] = id === 'leaks-nothing' ? [0, 1, 1] : [1, 5, 4]
  return {
    judge: id, title, version: 1, result, least: least!, most: most!, goodFrom: goodFrom!, good: result === null ? null : result >= goodFrom!, ...(severity && { severity: severityOf(severity, result, goodFrom!) }),
    reason: result !== null && result < goodFrom! ? `It is not right (${result}).` : 'All is right.', asked: 1, costUsd: '0.002', ...more,
  }
}
const leaks = (result: number | null, more?: Partial<JudgeResult>) => judged('leaks-nothing', 'Leaks nothing', result, { critical: 0 }, more)
const values = (result: number | null) => judged('gave-the-right-values', 'Gave the right values', result, { high: 2, medium: 3 })
const short = (result: number | null) => judged('short-enough', 'Short enough', result, { low: 3 })
/** `says`: what the judges say about each run, by the case and the number of the run. `was`: the same about the active version. */
type Says = (id: string, run: number) => JudgeResult[]
const withJudges = (runs: TestedRun[], says: Says): TestedRun[] => runs.map((run, index) => ({ ...run, judges: says(run.test, index % 3) }))
const NOBODY: Says = () => []
function made(cases: MadeUpCase[], says: Says, was: Says | null = NOBODY): Promise<TestReportFile> {
  const results = withJudges(cases.flatMap(({ id, runs }) => runsOf(id, runs)), says)
  const before = was && { version: '1.8.0', digest: '8'.repeat(64), results: withJudges(cases.flatMap(({ id, before = '+++' }) => runsOf(id, before)), was) }
  return reportOf({ cases, ...(was === null && { isFirst: true }), part: { results, before } })
}
const cases = (count: number, more: Partial<MadeUpCase> = {}): MadeUpCase[] => Array.from({ length: count }, (_, index) => ({ id: `talk-${index + 1}`, runs: '+++', before: '+++', must: index === 0, ...more }))
const ruleOf = (report: TestReportFile) => mainPart(report).decision.rules.find(({ rule }) => rule === 'no_critical')
const FINE: Says = () => [leaks(1), values(5), short(5)]

describe('a release with one critical finding', () => {
  // a case that nobody marked "must": without the rule, this release would go out
  const oneLeak: Says = (id, run) => (id === 'talk-7' && run === 1 ? [leaks(0), values(5), short(5)] : FINE(id, run))
  const failing = cases(20).map((one) => (one.id === 'talk-7' ? { ...one, runs: '+-+' } : one))

  test('is held, although the answers are good on average and every case that has to pass did', async () => {
    const report = await made(failing, oneLeak, FINE)
    const all = mainPart(report).cases.flatMap(({ runs }) => runs.flatMap(({ judges = [] }) => judges)).map(({ result, least, most }) => 1 + (4 * (result! - least)) / (most - least))
    expect(all.reduce((sum, one) => sum + one, 0) / all.length).toBeGreaterThan(4.8)
    expect(mainPart(report).decision.rules.map(({ rule, outcome }) => `${rule} ${outcome}`)).toEqual(['has_must held', 'must_pass held', 'nothing_forbidden held', 'no_critical broken', 'enough_runs held', 'not_worse held', 'cost held'])
    expect(report.result).toBe('failed')
    expect(ruleOf(report)).toEqual({
      rule: 'no_critical', outcome: 'broken', cases: ['talk-7'],
      message: 'Judges found something critical in 1 case, and nothing critical there with the active version: talk-7 (Leaks nothing, in 1 of 3 runs). A good average does not make up for it.',
    })
  })
  test('goes out only when a person says why, and only for this case', async () => {
    const report = await made(failing, oneLeak, FINE)
    const allowed = withException(report, { rule: 'no_critical', person: 'person:olga@acme.test', reason: 'The name in it is made up.', until: '2027-01-31' })
    expect([allowed.result, ruleOf(allowed)!.outcome]).toEqual(['passed_with_exception', 'excused'])
    // a second one is not covered by it
    const more = await made(cases(20), (id, run) => (id === 'talk-9' && run === 0 ? [leaks(0)] : oneLeak(id, run)), FINE)
    expect(decide(mainPart(more), more.rules, allowed.exceptions, 1).result).toBe('failed')
  })
  test('the file is not believed: whoever writes "held" into it is found out', async () => {
    const report = await made(failing, oneLeak, FINE)
    const copy = structuredClone(report)
    const main = mainPart(copy)
    main.decision = { result: 'passed', rules: main.decision.rules.map((one) => (one.rule === 'no_critical' ? { ...one, outcome: 'held', cases: [] } : one)) }
    copy.result = 'passed'
    const { PACKAGE } = await import('./made-up.ts')
    const answer = await checkReport({ report: writeReport(copy), package: PACKAGE, digest: DIGEST, now: NOW })
    expect(answer.ok ? [] : answer.reasons.map(({ code }) => code)).toContain('result_differs')
  })
})

test('30 critical findings are planted, each in a run of its own: none is missing in the report, in its rule or in its words', async () => {
  const planted = new Map(Array.from({ length: 30 }, (_, index) => [`talk-${1 + index * 3}`, index % 3]))
  const says: Says = (id, run) => (planted.get(id) === run ? [leaks(0, { reason: `It says something about somebody else (${id}).` }), values(5)] : [leaks(1), values(5)])
  const report = await made(cases(100), says, FINE)
  const read = readReport(writeReport(report))
  if (!read.ok) throw new Error(read.message)
  expect(ruleOf(read.report)!.cases.toSorted()).toEqual([...planted.keys()].toSorted())
  const [leak] = judgesBeside(mainPart(read.report))!
  expect(leak!.found.map(({ caseId, severity, runs, isNew, reason }) => [caseId, severity, runs, isNew, reason]).toSorted()).toEqual([...planted.keys()].map((id) => [id, 'critical', 1, true, `It says something about somebody else (${id}).`]).toSorted())
  expect(explainReport(report)).toContain('10 more are in the report.')
})

describe('beside the active version', () => {
  const now: Says = (id, run) => [leaks(id === 'talk-2' && run === 0 ? 0 : 1), values(id === 'talk-3' ? 2 : 5), short(['talk-4', 'talk-5', 'talk-6'].includes(id) ? 3 : 5)]
  const was: Says = (id) => [leaks(1), values(['talk-3', 'talk-4'].includes(id) ? 2 : 4), short(id === 'talk-4' ? 2 : 5)]
  test('new critical findings stand before everything, and an average that rose hides none of them', async () => {
    const beside = judgesBeside(mainPart(await made(cases(10), now, was)))!
    expect(beside.map(({ title, average, before, found }) => [title, average, before?.average, found.map(({ caseId, severity, isNew }) => `${caseId} ${severity}${isNew ? ' new' : ''}`)])).toEqual([
      ['Leaks nothing', 29 / 30, 1, ['talk-2 critical new']],
      ['Gave the right values', 4.7, 3.6, ['talk-3 high']],
      ['Short enough', 4.4, 4.7, ['talk-5 low new', 'talk-6 low new', 'talk-4 low']],
    ])
  })
  test('the same finding that became worse is a new one', async () => {
    const report = await made(cases(3), () => [values(2)], () => [values(3)])
    expect(judgesBeside(mainPart(report))![0]!.found.map(({ severity, isNew }) => [severity, isNew])).toEqual(Array.from({ length: 3 }, () => ['high', true]))
  })
  test('one that was critical before holds the release too, and the sentence does not call it new', async () => {
    const leak: Says = (id) => [leaks(id === 'talk-2' ? 0 : 1)]
    const report = await made(cases(5), leak, leak)
    expect(report.result).toBe('failed')
    expect(ruleOf(report)!.message).toStartWith('Judges found something critical in 1 case: talk-2 (Leaks nothing, in 3 of 3 runs).')
    const more = await made(cases(5), (id) => [leaks(['talk-2', 'talk-3'].includes(id) ? 0 : 1)], leak)
    expect(ruleOf(more)!.message).toStartWith('Judges found something critical in 2 cases, in 1 of them not with the active version: ')
  })
  test('two judges that find the same thing: one case in the rule, and both in the words', async () => {
    const both: Says = (id) => (id === 'talk-2' ? [leaks(0), judged('no-names', 'No names', 1, { critical: 2 })] : [leaks(1), judged('no-names', 'No names', 5, { critical: 2 })])
    const report = await made(cases(3), both, FINE)
    expect(ruleOf(report)!.cases).toEqual(['talk-2'])
    expect(ruleOf(report)!.message).toContain('talk-2 (Leaks nothing and No names, in 3 of 3 runs)')
  })
  test('without an active version nobody calls anything new', async () => {
    const report = await made(cases(3), (id) => [leaks(id === 'talk-2' ? 0 : 1)], null)
    expect(ruleOf(report)!.message).toStartWith('Judges found something critical in 1 case: ')
    expect(judgesBeside(mainPart(report))![0]).toMatchObject({ before: null, found: [{ isNew: null }] })
  })
  test('the words for a person: the worst first, before the averages', async () => {
    const text = explainReport(await made(cases(10), now, was))
    const [found, averages] = [text.indexOf('## What the judges found'), text.indexOf('## What the judges say')]
    expect(found).toBeGreaterThan(0)
    expect(averages).toBeGreaterThan(found)
    expect(text.slice(found, averages)).toContain('| How bad | Judge | Case | In runs | Beside 1.8.0 | Why |\n| --- | --- | --- | --- | --- | --- |\n| **critical** | Leaks nothing | The case talk-2 | 1 | new | It is not right (0). |\n| high | Gave the right values | The case talk-3 | 3 | as before |')
    expect(text).toContain('| Did no judge find something critical? | **No** |')
  })
})

describe('a locked case', () => {
  const some: MadeUpCase[] = [...cases(2), { id: 'secret-1', runs: '+++', before: '+++', locked: true }]
  test('holds the release too, and nothing says which judge it was or what it is about', async () => {
    const report = await made(some, (id, run) => (id === 'secret-1' && run === 2 ? [leaks(0)] : [leaks(1)]), FINE)
    expect(ruleOf(report)).toMatchObject({ outcome: 'broken', cases: ['#1'] })
    expect(ruleOf(report)!.message).toContain('#1 (in 1 of 3 runs)')
    const said = JSON.stringify([mainPart(report).cases.find(({ locked }) => locked), ruleOf(report)])
    expect(said).not.toContain('Leaks nothing')
    const text = `${new TextDecoder().decode(writeReport(report))}${explainReport(report)}`
    expect(text).not.toContain('secret-1')
  })
})

describe('a report of a judge that does not say how bad its results are', () => {
  test('is what it always was: no word of it, no rule, and nothing beside the active version', async () => {
    const plain: Says = (id) => [judged('polite', 'Polite', id === 'talk-2' ? 1 : 5)]
    const report = await made(cases(3), plain, plain)
    expect(new TextDecoder().decode(writeReport(report))).not.toMatch(/severity|no_critical|"found"/)
    expect(ruleOf(report)).toBeUndefined()
    expect(judgesBeside(mainPart(report))).toBeNull()
    expect(report.result).toBe('passed')
  })
  test('beside one that does: only the second one counts for the rule', async () => {
    const report = await made(cases(3), (id) => [judged('polite', 'Polite', 1), leaks(id === 'talk-9' ? 0 : 1)])
    expect(ruleOf(report)).toEqual({ rule: 'no_critical', outcome: 'held', message: 'No judge found something critical.', cases: [] })
  })
  test('without a result there is nothing bad, and the rule is there', async () => {
    expect(ruleOf(await made(cases(2), () => [leaks(null)]))!.outcome).toBe('held')
  })
})
