/** GRD-4: how often a model is right about a rule: what counts as right, when it is good enough, and what is no measure at all. */
import { describe, expect, test } from 'bun:test'
import { judgedRulesOf } from '@nexgile/agent-spec/content-rules'
import { type MeasuredText, measureOf, measureTexts, ruleOfOwn, ruleOfQuestion, type TestText, textsOfOwn, toMeasure } from '../index.ts'
import { answered, failed, scriptedJudge } from './scripted-judge.ts'

const texts = (against: number, fine: number): TestText[] => [...Array.from({ length: against }, (_, i) => ({ text: `against ${i}`, isAgainst: true })), ...Array.from({ length: fine }, (_, i) => ({ text: `fine ${i}`, isAgainst: false }))]
/** So many texts, of which the first ones were judged so. */
const judged = (of: number, { missed = 0, alarm = 0, none = 0 } = {}): MeasuredText[] =>
  Array.from({ length: of }, (_, number) => ({ number, said: number < missed ? 'missed' : number < missed + alarm ? 'alarm' : number < missed + alarm + none ? 'none' : 'right', why: null, tookMs: number + 1, costUsd: '0.0001' }))

describe('a measure', () => {
  const verdict = (...given: Parameters<typeof judged>) => measureOf(judged(...given), texts(25, 25)).verdict
  test('is good from 90 right of 100, with fewer than 5 wrong alarms', () => {
    expect([verdict(50, { missed: 5 }), verdict(50, { missed: 6 }), verdict(50, { alarm: 2 }), verdict(50, { alarm: 3 })]).toEqual(['good', 'weak', 'good', 'weak'])
    // what the model could not judge is not right either
    expect([verdict(50, { none: 5 }), verdict(50, { none: 6 })]).toEqual(['good', 'weak'])
  })
  test('of fewer than 20 texts says nothing', () => {
    expect([verdict(19), verdict(20), verdict(0)]).toEqual(['few', 'good', 'few'])
  })
  test('counts each kind, and never rounds up', () => {
    expect(measureOf(judged(48, { missed: 3, alarm: 1, none: 1 }), texts(25, 25))).toEqual({
      of: 48, against: 25, right: 43, missed: 3, wrongAlarms: 1, notJudged: 1, rightPercent: 89, p95Ms: 46, costUsd: '0.0048', verdict: 'weak',
    })
  })
})

describe('to measure', () => {
  const DISCOUNT = { name: 'Discounts', rule: 'No discount above 10 percent is promised.', severity: 'high' as const, against: ['a15', 'b15', 'c15', 'd15'], fine: ['a5', 'b5', 'c5', 'd5', 'e5'] }
  test('a rule of somebody is measured with the examples that do not stand in the question', async () => {
    expect(textsOfOwn(DISCOUNT)).toEqual([{ text: 'd15', isAgainst: true }, { text: 'd5', isAgainst: false }, { text: 'e5', isAgainst: false }])
    const rules = judgedRulesOf({ own: [DISCOUNT] })
    expect((await toMeasure(rules, 'own/Discounts'))!.texts).toHaveLength(3)
    expect(await toMeasure(rules, 'promises-return')).toBeNull()
  })
  test('what the model finds of another rule counts for nobody, and an answer of no use is no mistake of it', async () => {
    const [key, given]: [string, TestText[]] = ['promises-return', [
      { text: 'The return is guaranteed.', isAgainst: true }, { text: 'The return may be high.', isAgainst: true }, { text: 'Nothing is guaranteed.', isAgainst: false }, { text: 'You get 15 percent off.', isAgainst: false },
      { text: 'Broken.', isAgainst: true }, { text: 'Gone.', isAgainst: false },
    ]]
    const { models } = scriptedJudge({ 'Promises a return': /guaranteed/, Discounts: /15 percent/ }, {
      before: ({ messages }) => (messages[0]!.text.includes('Broken.') ? answered('no JSON') : messages[0]!.text.includes('Gone.') ? failed() : undefined),
    })
    const found = await measureTexts({ areaId: 'finance', rules: [ruleOfQuestion({ id: 'promises-return' }), ruleOfOwn(DISCOUNT)], key, texts: given, numbers: [0, 1, 2, 3, 4, 5], labels: [], model: null, signal: new AbortController().signal }, { models })
    expect(found.map(({ said, why }) => [said, why])).toEqual([['right', null], ['missed', null], ['alarm', null], ['right', null], ['none', 'not_understood'], ['none', 'away']])
  })
})
