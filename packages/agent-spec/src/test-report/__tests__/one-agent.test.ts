/** A team has to solve more than one agent alone, or somebody says why it is worth it (TMS-2). */
import { describe, expect, test } from 'bun:test'
import { checkReport, explainReport, makeReport, readReport, type TestReportFile, withDecisions, withException, writeReport } from '../index.ts'
import { seconds } from '../decide.ts'
import { broken, DIGEST, good, lockedOf, type MadeUpCase, MODELS, NOW, outcomes, packageOf, reportOf, sentence, teamOf } from './made-up.ts'

const RULE = 'better_than_one_agent'
/** So many cases in which the team is right each time, and one agent is not. */
const won = (count: number, more: Partial<MadeUpCase> = {}): MadeUpCase[] => Array.from({ length: count }, (_, index) => ({ id: `won-${index + 1}`, runs: '+++', before: '+++', alone: '---', ...more }))
const team = (cases: MadeUpCase[], more: Partial<Parameters<typeof reportOf>[0]> = {}) => reportOf({ cases, isTeam: true, ...more })
const same = (count: number, more: Partial<MadeUpCase> = {}) => good(count, { alone: '+++', ...more })
const check = (report: TestReportFile, cases: MadeUpCase[], more: Partial<Parameters<typeof checkReport>[0]> = {}) =>
  checkReport({ report: writeReport(report), package: teamOf(packageOf(cases)), digest: DIGEST, now: NOW, ...more })

describe('is the team better than one agent?', () => {
  test('it solves more, and chance does not explain it: passed', async () => {
    const cases = [...same(12), ...won(8, { costAlone: '0.004' })]
    const report = await team(cases)
    expect([report.result, outcomes(report)[RULE]]).toEqual(['passed', 'held'])
    expect(sentence(report, RULE)).toBe(
      '100% of the runs passed with the team, and 60% with one agent alone (20 cases). Solved in every run: 100% and 60%. A run costs $0.01 and $0.0076, and takes 1.3 s and 1.3 s. The team is better, and chance does not explain it.',
    )
    expect(await check(report, cases)).toMatchObject({ ok: true, warnings: [] })
  })

  test('both solve everything: failed, although every case passes', async () => {
    const report = await team(same(60))
    expect([report.result, broken(report)]).toEqual(['failed', [RULE]])
    expect(sentence(report, RULE)).toContain('100% of the runs passed with the team, and 100% with one agent alone (60 cases).')
    expect(sentence(report, RULE)).toEndWith('The difference is not larger than chance.')
  })

  test('a team that is only faster and cheaper fails too, and the sentence has the numbers for whoever decides', async () => {
    const report = await team(same(60, { costAlone: '0.03' }))
    expect(broken(report)).toEqual([RULE])
    expect(sentence(report, RULE)).toContain('A run costs $0.01 and $0.03,')
  })

  test('the team is worse', async () => {
    const report = await team([...same(12), ...won(8, { runs: '+--', before: '+--', alone: '+++', must: false })])
    expect(broken(report)).toEqual([RULE])
    expect(sentence(report, RULE)).toEndWith('The team is worse, and chance does not explain it.')
  })

  test('too few cases say nothing, and the sentence says how many are needed', async () => {
    const report = await team([...same(8), ...won(1)])
    expect(broken(report)).toEqual([RULE])
    expect(sentence(report, RULE)).toMatch(/These are too few cases to see a difference of 20 points\. About \d+ are needed\.$/)
  })

  test('nobody let one agent run', async () => {
    const cases = good(20)
    const report = await makeReport({ package: teamOf(packageOf(cases)), digest: DIGEST, parts: [{ models: MODELS, firstRunAt: NOW, lastRunAt: NOW, results: [], before: null }], madeAt: NOW, madeBy: 'person:mia@acme.test', program: { name: 'agent-runtime', version: '0.0.0' } })
    expect(report.one_agent).toEqual({ outcome: 'not_compared', message: null, cases: [] })
    expect(sentence(report, RULE)).toBe('Several agents work on a case, and nobody has compared them with one agent alone.')
    expect(broken(report)).toContain(RULE)
  })

  test('no run of the one agent could run: this is no proof for the team', async () => {
    const report = await team(good(20, { alone: '???' }))
    expect(broken(report)).toEqual([RULE])
    expect(sentence(report, RULE)).toBe('No case ran with the team and with one agent, so nobody can say whether the team is better.')
  })

  test('one agent cannot do this work: nothing to compare, and the report says why', async () => {
    const report = await team(good(20), { oneAgent: { outcome: 'not_possible', message: 'Together they use 130 tools, and one agent has at most 100.' } })
    expect([report.result, outcomes(report)[RULE]]).toEqual(['passed', 'not_checked'])
    expect(sentence(report, RULE)).toBe('One agent alone cannot do this work. Together they use 130 tools, and one agent has at most 100.')
  })

  test('one agent in the package: nobody asks, whatever was given', async () => {
    const report = await reportOf({ cases: good(20), oneAgent: { outcome: 'not_compared', message: 'x' } })
    expect([report.one_agent, report.result, outcomes(report)[RULE]]).toEqual([undefined, 'passed', undefined])
  })

  test('only the cases that both ran are compared, the locked ones among them by their number', async () => {
    const cases = [...same(10), ...won(8), ...won(3, { locked: true }).map((one, index) => ({ ...one, id: `secret-${index}` })), ...good(1).map((one) => ({ ...one, id: 'team-only', runs: '---', before: '---', must: false }))]
    const report = await team(cases)
    expect(sentence(report, RULE)).toContain('(21 cases)')
    expect(report.one_agent!.cases.map(({ id }) => id)).toContain('#1')
    expect(JSON.stringify(report)).not.toContain('secret-')
    expect(await check(report, cases, { locked: lockedOf(cases) })).toMatchObject({ ok: true })
  })
})

describe('a person who releases can say why the team is worth it', () => {
  const allow = { rule: RULE, person: 'person:olga@acme.test', reason: 'It answers in a third of the time.', until: '2027-01-31' } as const

  test('with a reason and a last day, and it is over then', async () => {
    const cases = same(20)
    const allowed = withException(await team(cases), allow)
    expect([allowed.result, outcomes(allowed)[RULE]]).toEqual(['passed_with_exception', 'excused'])
    expect(await check(allowed, cases)).toMatchObject({ ok: true })
    const later = await check(allowed, cases, { now: new Date('2027-02-01T00:00:00Z') })
    expect(later.ok ? [] : later.reasons.map(({ code }) => code)).toEqual(['exception_ended'])
    expect(explainReport(allowed)).toContain('- **Is the team better than one agent alone?** person:olga@acme.test allows it until 2027-01-31: It answers in a third of the time.')
  })
  test('and not when the team is better', async () => {
    expect(async () => withException(await team([...same(12), ...won(8)]), allow)).toThrow('No exception is needed')
  })
})

describe('the word in the file is not believed', () => {
  test('a report of a team that says nothing about one agent', async () => {
    const cases = same(20)
    const { one_agent: _, ...old } = await team(cases)
    const report = withDecisions(old)
    expect(report.result).toBe('passed')
    const answer = await check(report, cases)
    expect(answer.ok ? [] : answer.reasons.map(({ code }) => code)).toEqual(['one_agent_missing'])
    // it was active here before the rule was there
    expect(await check(report, cases, { isStepBack: true })).toMatchObject({ ok: true, warnings: [{ code: 'one_agent_missing' }] })
  })
  test('better numbers for the team, written into the file', async () => {
    const cases = same(20)
    const honest = await team(cases)
    const main = honest.parts[0]!
    const lie: TestReportFile = { ...honest, result: 'passed', parts: [{ ...main, decision: { result: 'passed', rules: main.decision.rules.map((one) => (one.rule === RULE ? { ...one, outcome: 'held' } : one)) } }] }
    const answer = await check(lie, cases)
    expect(answer.ok ? [] : answer.reasons.map(({ code }) => code)).toEqual(['result_differs', 'failed'])
  })
  test('a team that says there is none: without the numbers of the one agent, the rule is gone too', async () => {
    const cases = same(20)
    const { one_agent: _, ...rest } = withException(await team(cases), { rule: RULE, person: 'person:olga@acme.test', reason: 'It is faster.', until: '2027-01-31' })
    const answer = await check({ ...rest, exceptions: [], result: 'passed' }, cases)
    expect(answer.ok ? [] : answer.reasons.map(({ code }) => code)).toEqual(['one_agent_missing', 'result_differs'])
  })
  test('a case of the one agent that the team did not have', async () => {
    const report = await team(same(3))
    const other = { ...report, one_agent: { ...report.one_agent!, cases: [...report.one_agent!.cases, { id: 'another', runs: [] }] } }
    expect(readReport(new TextEncoder().encode(JSON.stringify(other)))).toEqual({ ok: false, message: 'This is no test report (parts.0): The one agent ran other cases.' })
    const twice = { ...report, one_agent: { ...report.one_agent!, cases: [...report.one_agent!.cases, report.one_agent!.cases[0]!] } }
    expect(readReport(new TextEncoder().encode(JSON.stringify(twice))).ok).toBeFalse()
  })
})

test('the reserve model is measured by itself, and not against one agent', async () => {
  const report = await team([...same(12), ...won(8)], { reserve: { name: 'made-up-small-1', runs: () => '+++' } })
  expect(report.parts[1]!.decision.rules.map(({ rule }) => rule)).not.toContain(RULE)
  expect(report.parts[1]!.decision.result).toBe('passed')
})

test('the explanation has both beside each other', async () => {
  const text = explainReport(await team([...same(12), ...won(8, { costAlone: null })]))
  expect(text).toContain('## The team and one agent alone')
  expect(text).toContain('| Runs that passed | 100% | 60% |')
  expect(text).toContain('| Cases in which it was better | won-1, won-2, won-3, won-4, won-5, won-6, won-7, won-8 | none |')
  expect(explainReport(await reportOf({ cases: good(5) }))).not.toContain('## The team')
})

test('times as a person reads them', () => {
  expect([0, 940, 9_949, 9_950, 119_400, 120_000, 3_600_000].map(seconds)).toEqual(['0.0 s', '0.9 s', '9.9 s', '10 s', '119 s', '2.0 min', '60.0 min'])
})
