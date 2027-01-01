/** What a choice on the page "Checks by a model" makes of the rules (GRD-4). In the browser: apps/web/e2e/studio/judged-rules.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { CONTENT_PLACES, CONTENT_SHAPES, ORDER_MARKS } from '@nexgile/agent-spec/content'
import { FOLLOWS, followTableOf, isTableInOrder, type OrganizationRules, OrganizationRulesSchema, questionsOfSet, SETS_WITH_QUESTIONS, SEVERITIES, USUAL_FOLLOWS } from '@nexgile/agent-spec/content-rules'
import { setupI18n, i18n } from '@nexgile/shared/i18n'
import type { StudioRuleMeasure } from '@nexgile/platform-client'
import {
  asksAnything, asksWhom, awayOf, followsOf, isSetAsked, mostOf, nextFollows, otherSeverities, type OwnInWords, ownInWords, placesAsked, questionLines, roleOf, sharedOf, whereAsked, withAsks, withAway, withFollow, withMost, withOwnInWords, withQuestion, withRole, withSetAsked,
  withSeverityOf, withWhere,
} from '../judged'
import { costWords, effortWords, measureProblem, measureWords, ruleName, triedWords, withoutWords, wordsIn } from '../judged-words'
import type { Change, Rules } from '../rules'

setupI18n()
const t = i18n.getFixedT('en')
const all = (...changes: Change[]): Rules => changes.reduce<Rules>((rules, change) => change(rules), {})
const isRight = (rules: Rules): Rules => {
  const read = OrganizationRulesSchema.safeParse(rules)
  expect(read.success ? null : read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)).toBeNull()
  return rules
}
const DISCOUNT: OwnInWords = { name: 'Discounts', rule: 'No discount above 10 percent is promised.', against: ['I can give you 15 percent.'], fine: ['The discount is 5 percent.'], severity: 'high' }

describe('standards', () => {
  test('each standard writes its questions one by one, and all of them together are right for a Runtime', () => {
    for (const set of SETS_WITH_QUESTIONS) {
      const rules = isRight(all(withSetAsked(set, true)))
      expect((rules as OrganizationRules).content!.judged!.sets![set]).toEqual(questionsOfSet(set).map(({ id }) => id))
      expect(isSetAsked(rules, set)).toBe(true)
      expect(questionLines(rules).map(({ question }) => question.id)).toEqual(questionsOfSet(set).map(({ id }) => id))
    }
    const every = isRight(all(...SETS_WITH_QUESTIONS.map((set) => withSetAsked(set, true))))
    expect(new Set(questionLines(every).map(({ question }) => question.id)).size).toBe(questionLines(every).length)
  })
  test('nothing is left when the last standard goes, and what was said of all rules together is there again with the next one', () => {
    const one = all(withSetAsked('gdpr', true), withRole('judge-eu'), withAway('go_on'), withWhere('out'), withMost({ usd: '0.002', seconds: 3 }))
    isRight(one)
    expect(sharedOf(one)).toEqual({ places: ['to_system'], model: 'judge-eu', away: 'go_on', most: { usd: '0.002', seconds: 3 } })
    const none = withSetAsked('gdpr', false)(one)
    expect(none).toEqual({})
    expect(asksAnything(none)).toBe(false)
    expect(sharedOf(withSetAsked('hipaa', true, sharedOf(one))(none))).toEqual(sharedOf(one))
    // what somebody else has said meanwhile is not written over
    const other = all(withSetAsked('hipaa', true), withRole('judge-us'))
    expect(roleOf(withSetAsked('gdpr', true, sharedOf(one))(other))).toBe('judge-us')
  })
  test('a question that two standards have goes from both, and the last one takes its standard with it', () => {
    const both = questionsOfSet('gdpr').find(({ sets }) => sets.hipaa !== undefined)!
    const rules = all(withSetAsked('gdpr', true), withSetAsked('hipaa', true), withQuestion(both.id, false))
    isRight(rules)
    const line = questionLines(rules).find(({ question }) => question.id === both.id)!
    expect(line).toMatchObject({ isAsked: false, sets: ['gdpr', 'hipaa'] })
    expect(questionLines(withQuestion(both.id, true)(rules)).find(({ question }) => question.id === both.id)!.isAsked).toBe(true)
    expect(withQuestion(both.id, true)(rules)).toEqual(all(withSetAsked('gdpr', true), withSetAsked('hipaa', true)))
    const gone = questionsOfSet('hipaa').reduce<Rules>((now, { id }) => withQuestion(id, false)(now), all(withSetAsked('hipaa', true)))
    expect(gone).toEqual({})
  })
  test('a rule about what the company says is asked in what goes out alone, until somebody names the places', () => {
    const rules = all(withSetAsked('eu-ai-act', true))
    expect(whereAsked(rules)).toBe('usual')
    expect(questionLines(rules).find(({ question }) => question.id === 'claims-human')!.places).toEqual(['to_system'])
    const both = withWhere('both')(rules)
    expect(whereAsked(both)).toBe('both')
    expect(questionLines(both).find(({ question }) => question.id === 'claims-human')!.places).toEqual(['input', 'to_system'])
    for (const where of ['in', 'out', 'all'] as const) expect(whereAsked(isRight(withWhere(where)(rules)))).toBe(where)
    expect(withWhere('usual')(both)).toEqual(rules)
    const written: Rules = { content: { judged: { sets: { gdpr: ['asks-health-data'] }, places: ['from_outside'] } } } as never
    expect([whereAsked(written), placesAsked(written)]).toEqual([null, ['from_outside']])
  })
})

describe('how bad, and what follows', () => {
  test('the usual severity is written nowhere, and another one stands for a kind of data too', () => {
    const rules = all(withSetAsked('gdpr', true), withSeverityOf('asks-health-data', 'low'))
    expect((rules as OrganizationRules).content!.severity).toEqual({ of: { 'asks-health-data': 'low' } })
    isRight(rules)
    const { usual } = questionLines(rules).find(({ question }) => question.id === 'asks-health-data')!
    expect(withSeverityOf('asks-health-data', usual)(rules)).toEqual(all(withSetAsked('gdpr', true)))
  })
  test('a kind of data and a hidden order have a severity too, and only another one than the usual is written', () => {
    const lines = otherSeverities({})
    expect(lines.length).toBe(CONTENT_SHAPES.length + ORDER_MARKS.length)
    expect(lines.every(({ severity, usual }) => severity === usual)).toBe(true)
    const rules = isRight(all(withSeverityOf('iban', 'critical'), withSeverityOf('speaks_to_model', 'low')))
    expect(otherSeverities(rules).filter(({ severity, usual }) => severity !== usual).map(({ id, severity }) => [id, severity])).toEqual([['iban', 'critical'], ['speaks_to_model', 'low']])
    expect(all(withSeverityOf('iban', 'critical'), withSeverityOf('iban', lines.find(({ id }) => id === 'iban')!.usual))).toEqual({})
  })
  test('whatever somebody chooses, a worse find is never treated with less care', () => {
    for (const severity of SEVERITIES) {
      for (const follow of FOLLOWS) {
        const next = nextFollows(USUAL_FOLLOWS, severity, follow)
        expect(next[severity]).toBe(follow)
        expect(isTableInOrder(next)).toBe(true)
        const rules = isRight(withFollow(severity, follow)({}))
        expect(followsOf(rules)).toEqual(next)
        expect(followTableOf((rules as OrganizationRules).content?.severity?.then)).toEqual(next)
      }
    }
    expect(withFollow('low', 'note')({})).toEqual({})
    expect(nextFollows(USUAL_FOLLOWS, 'low', 'ask')).toEqual({ low: 'ask', medium: 'ask', high: 'ask', critical: 'refuse' })
    expect(nextFollows(USUAL_FOLLOWS, 'critical', 'warn')).toEqual({ low: 'note', medium: 'warn', high: 'warn', critical: 'warn' })
  })
  test('who is asked goes when nobody is asked any more', () => {
    const rules = all(withAsks('service-head'))
    expect(asksWhom(isRight(rules))).toBe('service-head')
    expect(asksWhom(withFollow('high', 'refuse')(rules))).toBeNull()
    expect(asksWhom(withFollow('low', 'warn')(rules))).toBe('service-head')
    expect(withAsks(null)(rules)).toEqual({})
  })
  test('it goes beside the other content rules, and changes none of them', () => {
    const before: Rules = { content: { readable: ['Example Ltd'], harm: {} } } as never
    const after = withOwnInWords(null, DISCOUNT)(withFollow('high', 'refuse')(before))
    expect((after as OrganizationRules).content).toMatchObject({ readable: ['Example Ltd'], harm: {} })
    expect(withFollow('high', 'ask')(withOwnInWords(DISCOUNT, null)(after))).toEqual(before)
  })
})

describe('own rules in words', () => {
  test('a change says only what the person changed, so what somebody else wrote meanwhile stays', () => {
    const rules = all(withOwnInWords(null, DISCOUNT))
    isRight(rules)
    const theirs = withOwnInWords(DISCOUNT, { ...DISCOUNT, against: ['Half the price, only today.'] })(rules)
    const mine = withOwnInWords(DISCOUNT, { ...DISCOUNT, severity: 'critical' })(theirs)
    expect(ownInWords(mine)).toEqual([{ ...DISCOUNT, against: ['Half the price, only today.'], severity: 'critical' }])
    expect(ownInWords(withOwnInWords(DISCOUNT, { ...DISCOUNT, name: 'Low prices' })(theirs))[0]).toMatchObject({ name: 'Low prices', against: ['Half the price, only today.'] })
  })
  test('one that somebody else deleted meanwhile is there again with what the person wrote, and texts that are taken away are gone', () => {
    expect(ownInWords(withOwnInWords(DISCOUNT, { ...DISCOUNT, severity: 'low' })({}))).toEqual([{ ...DISCOUNT, severity: 'low' }])
    const { fine: _, ...without } = DISCOUNT
    expect(ownInWords(withOwnInWords(DISCOUNT, without)(all(withOwnInWords(null, DISCOUNT))))).toEqual([without])
  })
  test('two names that differ in capital letters alone are one rule', () => {
    const rules = all(withOwnInWords(null, DISCOUNT), withOwnInWords(null, { ...DISCOUNT, name: 'DISCOUNTS', severity: 'low' }))
    expect(ownInWords(isRight(rules)).map(({ name }) => name)).toEqual(['DISCOUNTS'])
  })
  test('the last one takes the settings of all with it, and places of its own stay', () => {
    const rules = all(withOwnInWords(null, { ...DISCOUNT, places: ['input'] }), withRole('judge-eu'))
    expect(ownInWords(isRight(rules))[0]!.places).toEqual(['input'])
    expect(withOwnInWords(DISCOUNT, null)(rules)).toEqual({})
  })
  test('the usual words are written nowhere', () => {
    const rules = all(withOwnInWords(null, DISCOUNT))
    expect([roleOf(rules), awayOf(rules), mostOf(rules)]).toEqual(['judge', 'ask', { usd: '0.01', seconds: 10 }])
    expect(withRole('judge')(withRole('judge-eu')(rules))).toEqual(rules)
    expect(withMost({ usd: '0.01' })(withMost({ usd: '0.5' })(rules))).toEqual(rules)
    expect(mostOf(withMost({ seconds: 3 })(rules))).toEqual({ usd: '0.01', seconds: 3 })
    expect(CONTENT_PLACES.length).toBe(4)
  })
})

describe('words', () => {
  const measure: StudioRuleMeasure = { of: 50, right: 48, missed: 1, wrongAlarms: 1, notJudged: 0, p95Ms: 1_140, costUsd: '0.0123', verdict: 'good', at: '2026-12-31T10:00:00.000Z' }
  test('a measure names only what there is', () => {
    expect(measureWords(t, measure)).toBe('1 missed · 1 wrong alarm · 1.1 s a text · $0.01')
    expect(measureWords(t, { ...measure, missed: 0, wrongAlarms: 3, notJudged: 2, p95Ms: 0, costUsd: null })).toBe('3 wrong alarms · 2 without an answer')
    expect([ruleName('own/No discount'), ruleName('asks-health-data'), ruleName('of-a-newer-version')]).toEqual(['No discount', 'Asks for health data that is not needed', 'of-a-newer-version'])
  })
  test('the words that weigh stand out where the sentence has them', () => {
    expect(wordsIn('You get 15 percent off.', '15 percent off')).toEqual(['You get ', '15 percent off', '.'])
    expect(wordsIn('You get 15 percent off.', 'something else')).toEqual(['You get 15 percent off.', '', ''])
    expect(wordsIn('You get 15 percent off.', null)).toEqual(['You get 15 percent off.', '', ''])
  })
  test('what a try took, and why a model did not judge', () => {
    expect(effortWords(t, { calls: 1, tookMs: 1_120, costUsd: '0.0011' })).toBe('One call for all rules · 1.1 s · $0.0011')
    expect(effortWords(t, { calls: 3, tookMs: 20, costUsd: '0' })).toBe('3 calls for all rules · 0.1 s')
    expect(withoutWords(t, { why: 'too_slow', then: 'ask' })).toBe('The model needed longer than the rules allow. A person decides.')
    expect(withoutWords(t, { why: 'something_new', then: 'go_on' })).toBe('The model gave no answer. The text goes on.')
    expect(triedWords(t, { rules: [] })).toBe('The model found nothing against these rules.')
  })
  test('what 1,000 texts cost is said before a rule holds, and why nobody can say it', () => {
    expect(costWords(t, { state: 'told', costOf1000: '0.5312' }, true)).toBe('1,000 texts of 600 characters cost about $0.53 there with these rules.')
    expect(costWords(t, { state: 'told', costOf1000: '0.5312' }, false)).toBeNull()
    for (const state of ['told', 'kept_back', 'not_told', 'no_model'] as const) expect(costWords(t, { state, costOf1000: null }, true)).not.toMatch(/studio\.|\{\{/)
  })
  test('a refusal has words of its own', () => {
    expect(measureProblem(t, new Error('lost'))).not.toHaveProperty('text')
  })
})
