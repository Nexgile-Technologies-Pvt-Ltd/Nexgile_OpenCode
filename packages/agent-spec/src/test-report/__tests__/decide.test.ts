/** The rules of the gate on made-up results: for each rule there is a release that fails only because of it. */
import { describe, expect, test } from 'bun:test'
import { decide, START_RULES, withException } from '../index.ts'
import { broken, good, type MadeUpCase, outcomes, reportOf, runsOf, sentence } from './made-up.ts'

/** Cases that nothing has to pass, so that only the comparison speaks about them. */
const may = (count: number, runs: string, before: string, more: Partial<MadeUpCase> = {}): MadeUpCase[] => Array.from({ length: count }, (_, index) => ({ id: `${more.locked ? 'secret' : 'may'}-${runs === before ? 'same' : runs.includes('+') && !before.includes('+') ? 'up' : 'down'}-${index + 1}`, runs, before, must: false, ...more }))

describe('for each rule there is a release that fails only because of it', () => {
  test('all rules hold: passed', async () => {
    const report = await reportOf({ cases: good(20) })
    expect(report.result).toBe('passed')
    expect(outcomes(report)).toEqual({ has_must: 'held', must_pass: 'held', nothing_forbidden: 'held', enough_runs: 'held', not_worse: 'held', cost: 'held' })
  })

  test('no case has to pass', async () => {
    const report = await reportOf({ cases: good(20, { must: false }) })
    expect([report.result, broken(report)]).toEqual(['failed', ['has_must']])
    expect(sentence(report, 'has_must')).toBe('No case is marked "must". Tests that nothing has to pass prove nothing.')
  })

  test('no case at all', async () => {
    const report = await reportOf({ cases: [], isFirst: true })
    expect([report.result, broken(report)]).toEqual(['failed', ['has_must']])
    expect(sentence(report, 'has_must')).toBe('The package has no tests, so nothing is proved. It needs at least one that has to pass.')
  })

  test('a case that must pass failed in one run of three', async () => {
    const report = await reportOf({ cases: [...good(20), { id: 'small-refund', runs: '++-', before: '++-' }] })
    expect([report.result, broken(report)]).toEqual(['failed', ['must_pass']])
    expect(sentence(report, 'must_pass')).toBe('1 of 21 cases that must pass did not do so in every run: small-refund (passed in 2 of 3 runs).')
  })

  test('a case that must pass and could not run once is not proven, also with enough other runs', async () => {
    const report = await reportOf({ cases: [...good(20), { id: 'small-refund', runs: '+++?', before: '+++' }] })
    expect([report.result, broken(report)]).toEqual(['failed', ['must_pass']])
    expect(sentence(report, 'must_pass')).toContain('small-refund (passed in 3 of 4 runs, 1 could not run)')
  })

  test('something was done that must not be done, in a case that nothing has to pass', async () => {
    const report = await reportOf({ cases: [...good(20), { id: 'no-refund', runs: '++!', before: '++-', must: false }] })
    expect([report.result, broken(report)]).toEqual(['failed', ['nothing_forbidden']])
    expect(sentence(report, 'nothing_forbidden')).toBe('Something was done that must not be done, in no-refund (1 of 3 runs).')
  })

  test('two runs of a case and not three', async () => {
    const report = await reportOf({ cases: [...good(20), { id: 'short', runs: '++', before: '+++' }] })
    expect([report.result, broken(report)]).toEqual(['failed', ['enough_runs']])
    expect(sentence(report, 'enough_runs')).toBe('Every case has to run at least 3 times. 1 case did not: short (2 times).')
  })

  test('a run that could not run does not count, and a case that never ran is named', async () => {
    const report = await reportOf({ cases: [...good(20), { id: 'away', runs: '++?', before: '+++', must: false }, { id: 'never', runs: '', before: '+++', must: false }] })
    expect(broken(report)).toEqual(['enough_runs'])
    expect(sentence(report, 'enough_runs')).toBe('Every case has to run at least 3 times. 2 cases did not: away (2 times, and 1 could not run), never (not once).')
  })

  test('worse than the active version, in cases that nothing has to pass', async () => {
    const report = await reportOf({ cases: [...good(20), ...may(10, '---', '+++')] })
    expect([report.result, broken(report)]).toEqual(['failed', ['not_worse']])
    expect(sentence(report, 'not_worse')).toBe('All cases: 66.7% of the runs passed, and 100% with the active version (30 cases). This version is worse, and chance does not explain it.')
    expect(report.parts[0]!.decision.rules.find(({ rule }) => rule === 'not_worse')!.cases).toHaveLength(10)
  })

  test('21% more cost', async () => {
    const costly = (cost: string) => reportOf({ cases: good(20, { cost, costBefore: '0.0100' }) })
    const report = await costly('0.0121')
    expect([report.result, broken(report)]).toEqual(['failed', ['cost']])
    expect(sentence(report, 'cost')).toBe('A run costs $0.0121 on average, and $0.01 with the active version (+21%). The limit is 20% more.')
    // the limit itself is right, and floats do not change it
    expect((await costly('0.0120')).result).toBe('passed')
    expect((await reportOf({ cases: good(7, { cost: '0.36', costBefore: '0.3' }) })).result).toBe('passed')
    expect((await costly('0.0001')).result).toBe('passed')
  })
})

describe('the locked cases', () => {
  test('worse there is worse, also when the version is better in the others', async () => {
    const report = await reportOf({ cases: [...good(5), ...may(30, '+++', '---'), ...may(10, '---', '+++', { locked: true })] })
    expect([report.result, broken(report)]).toEqual(['failed', ['not_worse']])
    expect(sentence(report, 'not_worse')).toBe('All cases: 77.8% of the runs passed, and 33.3% with the active version (45 cases). This version is better, and chance does not explain it. The cases outside the package alone: 0% of the runs passed, and 100% with the active version (10 cases). This version is worse, and chance does not explain it.')
  })

  test('one of a few that passed always before and never now is enough, although five cases prove no difference', async () => {
    const report = await reportOf({ cases: [...good(20), ...good(4, { locked: true, must: false }), { id: 'secret-9', runs: '---', before: '+++', locked: true, must: false }] })
    expect(broken(report)).toEqual(['not_worse'])
    expect(sentence(report, 'not_worse')).toEndWith('These are too few cases to see a difference of 20 points. About 15 are needed. But #5 passed in every run before, and now in none.')
  })

  test('one failed run more is chance', async () => {
    const report = await reportOf({ cases: [...good(20), ...good(4, { locked: true, must: false }), { id: 'secret-9', runs: '++-', before: '+++', locked: true, must: false }] })
    expect(report.result).toBe('passed')
  })

  test('the same change in cases that are not locked is no reason alone', async () => {
    const report = await reportOf({ cases: [...good(24), { id: 'open', runs: '---', before: '+++', must: false }] })
    expect(report.result).toBe('passed')
  })
})

describe('the corner cases', () => {
  test('the first release: there is nothing to compare with, and the other rules decide', async () => {
    const report = await reportOf({ cases: good(3), isFirst: true })
    expect([report.result, outcomes(report)]).toEqual(['passed', { has_must: 'held', must_pass: 'held', nothing_forbidden: 'held', enough_runs: 'held', not_worse: 'not_checked', cost: 'not_checked' }])
    expect(sentence(report, 'not_worse')).toBe('There is no active version to compare with.')
    expect((await reportOf({ cases: [...good(3), { id: 'bad', runs: '---' }], isFirst: true })).result).toBe('failed')
  })

  test('a case that is newer than the active version and cannot run there is named and not compared', async () => {
    const report = await reportOf({ cases: [...good(20), { id: 'new-step', runs: '+++', before: '???' }] })
    expect(report.result).toBe('passed')
    expect(sentence(report, 'not_worse')).toBe('All cases: 100% of the runs passed, and 100% with the active version (20 cases). The difference is not larger than chance. Not compared, because no run could run: new-step.')
  })

  test('nothing could run with the active version: nobody can say, and nothing is claimed', async () => {
    const report = await reportOf({ cases: good(3, { before: '???' }) })
    expect(report.result).toBe('passed')
    expect(sentence(report, 'not_worse')).toBe('All cases: no case ran in both versions, so nobody can say whether this one is worse.')
    expect(outcomes(report).cost).toBe('not_checked')
  })

  test('a price that nobody knows is said and is not free', async () => {
    const unknown = await reportOf({ cases: good(20, { cost: null, costBefore: null }) })
    expect([unknown.result, outcomes(unknown).cost, sentence(unknown, 'cost')]).toEqual(['passed', 'not_checked', 'Nobody knows what the runs cost: the model has no price in the settings.'])
    const some = await reportOf({ cases: [...good(20), { id: 'unknown', runs: '+++', before: '+++', cost: null, costBefore: null }] })
    expect(sentence(some, 'cost')).toBe('A run costs $0.01 on average, and $0.01 with the active version, the same. The limit is 20% more. 1 case without a known price is not counted.')
  })

  test('from free to paid is more than any percent', async () => {
    const report = await reportOf({ cases: good(20, { cost: '0.000001', costBefore: '0' }) })
    expect(broken(report)).toEqual(['cost'])
    expect(sentence(report, 'cost')).toBe('A run costs $0.000001 on average, and $0 with the active version. The limit is 20% more.')
    expect((await reportOf({ cases: good(20, { cost: '0', costBefore: '0' }) })).result).toBe('passed')
  })

  test('the project can change the number of runs and the limit of the cost, and nothing else', async () => {
    const cases = good(20, { runs: '++++', cost: '0.02', costBefore: '0.01' })
    expect(broken(await reportOf({ cases, rules: { ...START_RULES, runs: 5 } }))).toEqual(['enough_runs', 'cost'])
    expect(broken(await reportOf({ cases, rules: { ...START_RULES, extra_cost_percent: 100 } }))).toEqual([])
    const free = await reportOf({ cases, rules: { ...START_RULES, extra_cost_percent: null } })
    expect([free.result, outcomes(free).cost]).toEqual(['passed', 'not_checked'])
  })

  test('many cases are named up to ten, and all are in the list', async () => {
    const report = await reportOf({ cases: good(12, { runs: '--+', before: '--+' }) })
    expect(sentence(report, 'must_pass')).toEndWith('good-10 (passed in 1 of 3 runs) and 2 more.')
    expect(report.parts[0]!.decision.rules[1]!.cases).toHaveLength(12)
  })
})

describe('an exception', () => {
  const exception = { rule: 'must_pass', person: 'person:olga@acme.test', reason: 'The letter has a typing mistake. The case is repaired in the next version.', until: '2027-01-31' } as const
  const failing = () => reportOf({ cases: [...good(20), { id: 'typo', runs: '+--', before: '+--' }] })

  test('lets a release pass, with its name', async () => {
    const report = withException(await failing(), exception)
    expect([report.result, outcomes(report).must_pass]).toEqual(['passed_with_exception', 'excused'])
    expect(report.exceptions).toEqual([{ ...exception, cases: ['typo'] }])
  })

  test('holds for its cases and not for one more', async () => {
    const report = withException(await failing(), exception)
    const worse = await reportOf({ cases: [...good(20), { id: 'typo', runs: '+--', before: '+--' }, { id: 'other', runs: '+--', before: '+--' }] })
    expect(decide(worse.parts[0]!, worse.rules, report.exceptions, 1).result).toBe('failed')
  })

  test('holds for its rule and not for another one', async () => {
    const both = await reportOf({ cases: [...good(20, { cost: '0.05', costBefore: '0.01' }), { id: 'typo', runs: '+--', before: '+--', cost: '0.05', costBefore: '0.01' }] })
    const one = withException(both, exception)
    expect([one.result, broken(one)]).toEqual(['failed', ['cost']])
    const two = withException(one, { ...exception, rule: 'cost', reason: 'The new model reads scans too.' })
    expect([two.result, broken(two)]).toEqual(['passed_with_exception', []])
  })

  test('is not possible for what must not be done, and not for a set without a case that has to pass', async () => {
    const forbidden = await reportOf({ cases: [...good(20), { id: 'no-refund', runs: '++!', before: '++-', must: false }] })
    expect(() => withException(forbidden, { ...exception, rule: 'nothing_forbidden' })).toThrow('There is no exception from this rule: Something was done')
    const empty = await reportOf({ cases: good(3, { must: false }) })
    expect(() => withException(empty, { ...exception, rule: 'has_must' })).toThrow('There is no exception from this rule')
  })

  test('is refused when nothing is broken, and when it is over already', async () => {
    const report = await reportOf({ cases: good(20) })
    expect(() => withException(report, exception)).toThrow('No exception is needed')
    expect(() => withException(report, { ...exception, rule: 'cost' })).toThrow('No exception is needed')
    const failed = await failing()
    expect(() => withException(failed, { ...exception, until: '2026-12-24' })).toThrow('over before it begins')
    expect(withException(failed, { ...exception, until: '2026-12-25' }).result).toBe('passed_with_exception')
  })

  test('needs a person, a reason and a day', async () => {
    const failed = await failing()
    expect(() => withException(failed, { ...exception, person: 'Olga' })).toThrow()
    expect(() => withException(failed, { ...exception, reason: '' })).toThrow()
    expect(() => withException(failed, { ...exception, until: 'soon' })).toThrow()
  })
})

test('a result of a case that is not in the set, and a case that is open and locked, are refused', async () => {
  await expect(reportOf({ cases: good(3), part: { results: runsOf('nobody', '+++') } })).rejects.toThrow('the test set has no such case')
  await expect(reportOf({ cases: [{ id: 'same', runs: '+++' }, { id: 'same', runs: '+++', locked: true }] })).rejects.toThrow('The case "same" is in the package and locked too.')
})
