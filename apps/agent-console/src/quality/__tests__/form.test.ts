import { describe, expect, test } from 'bun:test'
import type { AgentScore } from '../words.ts'
import { draftOf, expected, firstDraft, type Problems, type QualityDraft, newName, valueOf } from '../form.ts'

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
  test('an agent and one to five judges are needed, and the least is not more than the most', () => {
    expect(problems({ agent: '', judges: [] })).toEqual({ agent: 'quality.form.agent.missing', judges: 'quality.form.judges.missing' })
    expect(problems({ judges: ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => `judge:${name}`) })).toEqual({ judges: 'quality.form.judges.many' })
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
