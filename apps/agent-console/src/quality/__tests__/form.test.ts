import { describe, expect, test } from 'bun:test'
import type { AgentScore } from '../words.ts'
import { draftOf, expected, firstDraft, type JudgeChoice, MOST_JUDGES, newName, offerOf, priceOf, type Problems, type QualityDraft, severityProblem, valueOf, withJudges, withoutJudge } from '../form.ts'

const good: QualityDraft = { ...firstDraft('en'), agent: 'invoices/refund-agent', judges: ['judge:refund-letter', 'ready:tone@1'] }
const problems = (more: Partial<QualityDraft>): Problems => {
  const found = valueOf({ ...good, ...more })
  return 'problems' in found ? found.problems : {}
}
const value = (more: Partial<QualityDraft> = {}) => {
  const found = valueOf({ ...good, ...more })
  if ('problems' in found) throw new Error(JSON.stringify(found.problems))
  return found.value
}

describe('what a person writes', () => {
  test('becomes what the settings file would say', () => {
    expect(value()).toEqual({ package: 'invoices', agent: 'refund-agent', judges: [{ judge: 'refund-letter' }, { ready: 'tone', version: 1 }], percent: 5, atLeast: 20, atMost: 200, money: '1.00', warnUnder: 4 })
    // nothing written: no least, and nobody is warned for a low score
    expect(value({ atLeast: ' ', warnUnder: '' })).toMatchObject({ atLeast: 0 })
    expect(value({ warnUnder: '' })).not.toHaveProperty('warnUnder')
  })
  test('is the same in German, and as people type it', () => {
    expect(value({ ...firstDraft('de'), agent: good.agent, judges: good.judges })).toEqual(value())
    expect(value({ percent: ' 0,5 ', atMost: '0200', money: '007,50' })).toMatchObject({ percent: 0.5, atMost: 200, money: '7.50' })
    expect(value({ percent: '0' })).toMatchObject({ percent: 0 })
    expect(value({ percent: '100', atMost: '1000', atLeast: '1000', warnUnder: '5', money: '999999.99' })).toMatchObject({ percent: 100, atLeast: 1000, atMost: 1000, warnUnder: 5 })
  })
  test.each([
    ['percent', ['', '101', '-1', '5%', '1e1', 'five']],
    ['atLeast', ['1.5', '1001', '-1']],
    ['atMost', ['', '0', '1.5', '1001']],
    ['money', ['', '0', '0.0000001', '1000000', '-1', '$1']],
    ['warnUnder', ['0.9', '5.1', 'x']],
  ] as const)('%s: what cannot be is said at its field alone', (field, wrong) => {
    for (const text of wrong) expect([text, Object.keys(problems({ [field]: text }))]).toEqual([text, [field]])
  })
  test('a number that can be read in two ways is asked again', () => {
    expect(problems({ money: '1,250' })).toEqual({ money: 'inbox.field.unclear' })
    expect(problems({ percent: '1.000' })).toEqual({ percent: 'inbox.field.unclear' })
  })
  test('an agent and one to ten judges are needed, and the least is not more than the most', () => {
    expect(problems({ agent: '', judges: [] })).toEqual({ agent: 'quality.form.agent.missing', judges: 'quality.form.judges.missing' })
    expect(problems({ judges: Array.from({ length: MOST_JUDGES + 1 }, (_, at) => `judge:j${at}`) })).toEqual({ judges: 'quality.form.judges.many' })
    expect(problems({ judges: Array.from({ length: MOST_JUDGES }, (_, at) => `judge:j${at}`) })).toEqual({})
    expect(problems({ atLeast: '201' })).toEqual({ atLeast: 'quality.form.atLeast.more' })
    // of two mistakes the one behind it is not said before it is one
    expect(problems({ atLeast: '201', atMost: 'x' })).toEqual({ atMost: 'quality.form.atMost.wrong' })
  })
})

describe('a setting that is there', () => {
  const setting = { judges: [{ id: 'judge:refund-letter' }, { id: 'ready:tone@1' }], percent: 0.5, atLeast: 0, atMost: 30, money: '0.05', warnUnder: null } as unknown as NonNullable<AgentScore['setting']>
  test.each(['en', 'de'] as const)('%s: is read again as it was written', (language) => {
    for (const money of ['0.05', '1.00', '1234.50', '0.001', '0.1234', '12.345', '0.000001'])
      for (const percent of [0, 0.5, 33.333, 100]) {
        const again = valueOf(draftOf(language, { package: 'invoices', agent: 'refund-agent' }, { ...setting, money, percent }))
        expect([money, percent, again]).toMatchObject([money, percent, { value: { percent, atLeast: 0, atMost: 30 } }])
        expect('value' in again && Number(again.value.money)).toBe(Number(money))
      }
  })
})

describe('the name of a new entry', () => {
  test('says whose work it is, and is none that somebody has or had', () => {
    const of = { package: 'invoices', agent: 'refund-agent' }
    expect(newName(of, new Set())).toBe('invoices-refund-agent')
    expect(newName(of, new Set(['invoices-refund-agent', 'invoices-refund-agent-3']))).toBe('invoices-refund-agent-2')
  })
  test('is one that the Runtime takes, however long the two are', () => {
    const of = { package: 'p'.repeat(60), agent: 'Agent.One_two' }
    const [first, second] = [newName(of, new Set()), newName(of, new Set([newName(of, new Set())]))]
    expect(first).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/)
    expect(second).toMatch(/^p{60}-a-2$|^[a-z0-9-]{62}-2$/)
    expect(second).toHaveLength(64)
  })
})

describe('what a day is going to bring', () => {
  const judges = [{ id: 'judge:a', costUsd: 0.01 }, { id: 'ready:tone@1', costUsd: 0.03 }, { id: 'judge:short', costUsd: 0 }, { id: 'judge:new', costUsd: null }]
  const of = (runsADay: number, more: object = {}) => expected({ runsADay, judges }, { judges: ['judge:a', 'ready:tone@1'], percent: 5, atLeast: 20, atMost: 200, money: '1.00', ...more })
  test('the share, at least so many and at most so many, and never more than there are', () => {
    expect([0, 0.4, 7, 100, 1000, 100_000].map((runs) => of(runs).judged)).toEqual([0, 0.4, 7, 20, 50, 200])
    expect(of(100, { atLeast: 0 }).judged).toBe(5)
    expect(of(100, { percent: 0, atLeast: 0 }).judged).toBe(0)
  })
  test('what it costs, and for how many of them the money is enough', () => {
    expect(of(100)).toMatchObject({ costUsd: 0.8, forMoney: 20 })
    expect(of(1000)).toMatchObject({ costUsd: 2, forMoney: 25 })
    expect(of(1000, { judges: ['judge:short'], money: '0.01' })).toMatchObject({ costUsd: 0, forMoney: 50 })
    expect(of(1000, { judges: ['judge:a', 'judge:new'] })).toMatchObject({ costUsd: null, forMoney: 0 })
  })
})

describe('how bad a finding is', () => {
  const LEVELS = { least: 1, most: 5, goodFrom: 4 }
  const scales = new Map([['judge:refund-letter', LEVELS], ['ready:tone@1', LEVELS]])
  test('goes with each judge that says it, and comes back the same', () => {
    const severities = { 'ready:tone@1': { critical: 1, medium: 3 }, 'judge:gone': { critical: 1 } }
    expect(value({ severities }).judges).toEqual([{ judge: 'refund-letter' }, { ready: 'tone', version: 1, severity: { critical: 1, medium: 3 } }])
    const setting = { judges: [{ id: 'judge:refund-letter', severity: null }, { id: 'ready:tone@1', severity: { critical: 1 } }], percent: 5, atLeast: 0, atMost: 30, money: '1.00', warnUnder: null } as unknown as NonNullable<AgentScore['setting']>
    expect(draftOf('en', { package: 'a', agent: 'b' }, setting).severities).toEqual({ 'ready:tone@1': { critical: 1 } })
  })
  test('is refused where a result can never be, or says nothing', () => {
    const wrong = (severity: object) => {
      const found = valueOf({ ...good, severities: { 'ready:tone@1': severity } }, scales)
      return 'problems' in found ? found.problems : {}
    }
    for (const severity of [{ critical: 4 }, { critical: 0 }, { critical: 1.5 }, { critical: Number.NaN }, { critical: 2, high: 2 }, { high: 3, medium: 1 }]) expect([severity, wrong(severity)]).toEqual([severity, { judges: 'quality.form.severity.wrong' }])
    for (const severity of [{ critical: 3 }, { critical: 1, high: 2, medium: 3 }, { low: 3 }]) expect([severity, wrong(severity)]).toEqual([severity, {}])
    expect([severityProblem({ critical: 9 }, LEVELS), severityProblem({ critical: 3, high: 2 }, LEVELS), severityProblem({ critical: 9 }, null)]).toEqual([{ why: 'outside' }, { why: 'further', severity: 'high' }, null])
  })
  test('begins with what the program proposes, and nobody loses what they said', () => {
    const more = [{ id: 'ready:leaks-nothing@1', proposed: { critical: 0 } }, { id: 'ready:tone@1', proposed: { medium: 2 } }, { id: 'judge:own', proposed: null }]
    const one = withJudges({ ...good, severities: { 'ready:tone@1': { high: 1 } } }, more)
    expect([one.judges, one.severities]).toEqual([['judge:refund-letter', 'ready:tone@1', 'ready:leaks-nothing@1', 'judge:own'], { 'ready:leaks-nothing@1': { critical: 0 }, 'ready:tone@1': { high: 1 } }])
    const less = withoutJudge(one, 'ready:tone@1')
    expect([less.judges, less.severities]).toEqual([['judge:refund-letter', 'ready:leaks-nothing@1', 'judge:own'], { 'ready:leaks-nothing@1': { critical: 0 } }])
  })
})

describe('which judges stand where', () => {
  const one = (id: string, state: string | null, costUsd: number | null = 0.01) => ({ id, title: id, costUsd, fits: state === null ? null : { state, why: 'has_tools', what: null, count: 2 } }) as unknown as JudgeChoice
  const judges = [one('judge:own', null), one('ready:a@1', 'offered'), one('ready:b@1', 'possible'), one('ready:c@1', 'nothing')]
  const others = [{ ready: 'd', title: 'd', why: 'no_tools' as const, what: null, count: 0 }]
  const ids = (taken: string[]) => Object.values(offerOf({ judges, others }, taken)).map((group: ReadonlyArray<{ id: string }>) => group.map(({ id }) => id))
  test('the ones that see nothing are not offered, but stay where they are taken', () => {
    expect(ids([])).toEqual([['judge:own'], ['ready:a@1'], ['ready:b@1'], ['ready:c@1', 'd']])
    expect(ids(['ready:c@1'])).toEqual([['judge:own'], ['ready:a@1'], ['ready:b@1', 'ready:c@1'], ['d']])
    expect(Object.values(offerOf({ judges: [], others: [] }, []))).toEqual([[], [], [], []])
  })
  test('what several of them cost for a hundred runs, and nobody knows it when the price of one is missing', () => {
    expect([priceOf([]), priceOf([one('a', null, 0.002), one('b', null, 0.001), one('c', null, 0)]), priceOf([one('a', null), one('b', null, null)])]).toEqual([0, expect.closeTo(0.3), null])
  })
})
