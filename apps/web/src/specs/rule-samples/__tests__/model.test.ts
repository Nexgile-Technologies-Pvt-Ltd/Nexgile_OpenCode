/** OLD-5: the words and numbers of a sample, and the answer that waits for a connection. */
import { describe, expect, test } from 'bun:test'
import type { RuleCheckAreas, RuleSample } from '@nexgile/platform-client'
import { wholePercent } from '@nexgile/spec-model/rule-samples'
import { en } from '../../__tests__/fixtures'
import { effectKey, figureWords, firstList, firstWords, gradedPercent, gradeOfKey, grownWords, handbookSays, isOffline, myAnswerNow, peopleToOffer, readKept, readSampleQuery, sampleProblem, sampleSearch, sharePointsOf, sureWords, writeKept, type KeptAnswer } from '../model'
import { ANNA, BEN, graded, rule, SAMPLE, said, sample, uid } from './world'

const memory = (items: Record<string, string> = {}) => ({
  items,
  getItem: (key: string) => items[key] ?? null,
  setItem: (key: string, value: string) => void (items[key] = value),
  removeItem: (key: string) => void delete items[key],
})
const refusal = (code: string, reason?: string) => ({ code, status: 409, details: reason ? { reason } : undefined })
const words = (over: Parameters<typeof sample>[0]) => sureWords(sample(over), 'en').map((w) => en(w.key, w.values)).join(' ')

describe('shares', () => {
  test('one that is not all is never said to be all, and one that is something never nothing', () => {
    expect([0, 0.001, 0.504, 0.94, 0.9401, 0.995, 0.9999, 1].map(wholePercent)).toEqual([0, 1, 50, 94, 94, 99, 99, 100])
  })
  test('the range is rounded outwards, and never by a digit that only the computer sees', () => {
    expect(figureWords({ share: 0.9401, from: 0.8903, to: 0.9681 }, 'en')).toEqual({ share: '94%', from: '89%', to: '97%' })
    expect(figureWords({ share: 0.94, from: 0.9, to: 0.9700000000000001 }, 'en')).toEqual({ share: '94%', from: '90%', to: '97%' })
    expect(figureWords({ share: 0.94, from: 0.8999999999999999, to: 0.97 }, 'en')).toEqual({ share: '94%', from: '90%', to: '97%' })
    // every rule was graded: 56 of 60 are not "93 to 94 %"
    expect(figureWords({ share: 56 / 60, from: 56 / 60, to: 56 / 60 }, 'en')).toEqual({ share: '93%', from: '93%', to: '93%' })
    expect(figureWords({ share: 1, from: 1, to: 1 }, 'en')).toEqual({ share: '100%', from: '100%', to: '100%' })
  })
  test('the part that is graded is all only when all are', () => {
    expect([{ graded: 0, size: 0 }, { graded: 12, size: 40 }, { graded: 199, size: 200 }, { graded: 200, size: 200 }, { graded: 3, size: 2 }].map(gradedPercent)).toEqual([0, 30, 99, 100, 100])
  })
})

describe('what stands under the figure', () => {
  test('while it is graded: the goal, and how many more', () => {
    expect(words({})).toBe('Your goal is 97%. About 60 more rules to grade, chosen by chance, most of them where money moves.')
    expect(words({ moreOfMoney: false, more: 1 })).toBe('Your goal is 97%. About 1 more rule to grade, chosen by chance.')
    // the last one is with somebody, or nobody knows it
    expect(words({ more: 0 })).toBe('Your goal is 97%.')
  })
  test('at the end: that it is enough, and how the goal lies to the range', () => {
    expect(words({ state: 'enough', stand: 'met' })).toBe('Enough: the range is as narrow as you wanted. Your goal of 97% is reached.')
    expect(words({ state: 'enough', stand: 'possible' })).toBe('Enough: the range is as narrow as you wanted. Your goal of 97% is inside the range, so it may be reached or not.')
    expect(words({ state: 'enough', stand: 'missed', figure: { share: 0.9, from: 0.88, to: 0.921 } })).toBe('Enough: the range is as narrow as you wanted. Your goal of 97% is missed: at most 93% are right.')
    // without a doubt nothing is "at most", and what rounds to the goal is still short of it
    const all = (right: number, of: number) => words({ state: 'all', stand: 'missed', graded: of, size: of, figure: { share: right / of, from: right / of, to: right / of } })
    expect(all(56, 60)).toBe('Enough: every rule was graded, so there is no doubt left. Your goal of 97% is missed: 56 of 60 are right.')
    expect(all(29, 30)).toEndWith('Your goal of 97% is missed: 29 of 30 are right.')
    expect(words({ state: 'ended', graded: 25 })).toBe('Somebody ended this sample after 25 rules.')
  })
})

describe('why more are graded than the draw said', () => {
  const none = { right: 20, nearly: 0, wrong: 0, handbook: 0 }
  const why = (over: Partial<RuleSample>) => {
    const w = grownWords(sample({ firstSize: 40, size: 61, unknown: 1, answers: { right: 19, nearly: 1, wrong: 0, handbook: 0 }, ...over }), 'en')
    return w && en(w.key, w.values)
  }
  test('mistakes, rules that nobody knows, or neither', () => {
    expect(why({})).toBe('It was to be about 40 rules. Now it is 61, because 1 of the graded ones is not right: the more mistakes there are, the more rules it takes to be as sure.')
    expect(why({ answers: { right: 14, nearly: 1, wrong: 2, handbook: 3 } })).toContain('because 6 of the graded ones are not right')
    // every rule that came on top takes the place of one that nobody knows
    expect(why({ size: 45, unknown: 5 })).toBe('It was to be about 40 rules. Now it is 45, because others take the place of those that nobody knows.')
    expect(why({ size: 60, unknown: 0, answers: none })).toBe('It was to be about 40 rules. Now it is 60, because it takes more of them to be as sure as you wanted.')
    expect(why({ firstSize: 1_140, size: 2_000 })).toContain('about 1,140 rules. Now it is 2,000,')
  })
  test('nothing while they are no more, and of one that a person ended', () => {
    for (const same of [{ size: 40 }, { size: 38 }, { state: 'ended' as const }]) expect(why(same)).toBeNull()
    expect(why({ state: 'enough' })).toContain('Now it is 61')
  })
})

test('the list begins with the own answers, and once the sample is over with what was not right', () => {
  const shows = ['mine', 'not_right', 'differ', 'unknown', 'all'] as const
  const none = { right: 19, nearly: 0, wrong: 0, handbook: 0 }
  expect(firstList(sample(), shows)).toBe('mine')
  for (const state of ['enough', 'all', 'ended'] as const) {
    expect(firstList(sample({ state }), shows)).toBe('not_right')
    for (const kind of ['nearly', 'wrong', 'handbook'] as const) expect(firstList(sample({ state, answers: { ...none, [kind]: 1 } }), shows)).toBe('not_right')
    expect(firstList(sample({ state, answers: none }), shows)).toBe('mine')
    // somebody who sees only their own answers
    expect(firstList(sample({ state }), ['mine'])).toBe('mine')
    expect(firstList(sample({ state }), [])).toBeUndefined()
  }
  expect(firstList(null, shows)).toBe('mine')
})

describe('what became of an answer', () => {
  test('is said in one sentence', () => {
    const say = (answer: Parameters<typeof effectKey>[0]['answer'], effect: Parameters<typeof effectKey>[0]['effect']) => en(effectKey({ answer, effect })!)
    expect(say('right', 'confirmed')).toBe('The rule is confirmed in your name.')
    expect(say('right', 'marked')).toBe('The rule is confirmed once somebody else says that it is right too.')
    expect(say('nearly', 'suggested')).toBe('Your words wait in the document as a suggestion.')
    expect(say('wrong', 'marked')).toBe('It stands beside the rule, for those who look after the document.')
    expect(say('handbook', 'point')).toBe('An open point says that the code does it another way.')
    expect(say('unknown', 'none')).toBe('Somebody else gets this rule.')
    // nobody else grades: there is nobody who gets it
    expect(en(effectKey({ answer: 'unknown', effect: 'none', nobodyKnows: true })!)).toStartWith('Nobody else is left to grade this rule.')
    expect(say('right', 'none')).toBe('It counts for the sample. The rule in the document stays as it is.')
  })
})

describe('a goal', () => {
  test('is a whole number of percent that a goal can have', () => {
    expect(['97', ' 97 % ', '97%', '50', '99', '９７'].map(sharePointsOf)).toEqual([97, 97, 97, 50, 99, 97])
    expect(['', '49', '100', '97.5', '-97', 'many', '9 7'].map(sharePointsOf)).toEqual([null, null, null, null, null, null, null])
  })
})

describe('who is offered', () => {
  test('who may know the most rules first, then by name', () => {
    const counts = (read: number) => ({ read, concluded: 1, observed: 0, confirmed: 1, withoutEvidence: 0 })
    const feature = (n: number) => ({ id: uid(n), name: 'x', title: 'X' })
    const person = (id: string, name: string | null, waiting = 0) => ({ id, name, waiting, role: 'commenter' as const })
    const areas: RuleCheckAreas = {
      areas: [
        { feature: feature(1), parentId: null, level: 1, counts: counts(10), waiting: 0, proposed: [BEN.id] },
        { feature: feature(2), parentId: null, level: 1, counts: counts(3), waiting: 0, proposed: [BEN.id, ANNA.id] },
      ],
      people: [person(uid(3), 'Zoe'), person(ANNA.id, ANNA.name), person(uid(4), null), person(BEN.id, BEN.name, 4)],
    }
    expect(peopleToOffer(areas).map((p) => [p.name, p.knows])).toEqual([['Ben Broker', 17], ['Anna Actuary', 5], [null, 0], ['Zoe', 0]])
  })
})

describe('the first words of the field', () => {
  test('are the rule’s own, and for the handbook what it says', () => {
    const one = rule({ text: 'A policy that was unpaid for {Days} days ends. (Days: 61)' })
    expect(firstWords('nearly', one, said('After 90 days the policy ends.'))).toBe('A policy that was unpaid for {Days} days ends.')
    expect(firstWords('handbook', one, said('After 90 days\n without  payment the policy ends.'))).toBe('After 90 days without payment the policy ends.')
    expect(firstWords('handbook', one, null)).toBe('A policy that was unpaid for {Days} days ends.')
  })
  test('nothing of a file that the reader may not open', () => {
    expect(handbookSays(said('Secret.', { hidden: true }))).toBeNull()
    expect(handbookSays(said(null))).toBeNull()
  })
})

test('the answer that a person has now is the one that is not replaced', () => {
  const mine = graded({ answer: 'wrong' })
  expect(myAnswerNow(rule({ answers: [graded({ by: BEN }), graded({ replacedAt: '2026-12-28T10:00:00.000Z' }), mine] }), ANNA.id)).toBe(mine)
  expect(myAnswerNow(rule({ answers: [graded({ by: BEN }), graded({ by: null })] }), ANNA.id)).toBeNull()
})

describe('an answer that waits for a connection', () => {
  const kept: KeptAnswer = { sampleId: SAMPLE, ruleId: uid(200), text: 'A rule.', body: { answer: 'nearly', right: 'Another rule.' } }
  test('is kept for the person and the sample, and gone once it was sent', () => {
    const store = memory()
    expect(writeKept(ANNA.id, SAMPLE, kept, store)).toBe(true)
    expect(readKept(ANNA.id, SAMPLE, store)).toEqual(kept)
    expect([readKept(BEN.id, SAMPLE, store), readKept(ANNA.id, uid(101), store)]).toEqual([null, null])
    writeKept(ANNA.id, SAMPLE, null, store)
    expect(store.items).toEqual({})
  })
  test('what is no answer is not sent', () => {
    const key = `nexgile.specs.ruleGrade.${ANNA.id}.${SAMPLE}`
    for (const value of ['', '{', 'null', '7', '{}', JSON.stringify({ ...kept, body: { answer: 'maybe' } }), JSON.stringify({ ...kept, body: { answer: 'nearly' } }), JSON.stringify({ ...kept, ruleId: 7 }), JSON.stringify({ ...kept, sampleId: uid(9) })]) expect(readKept(ANNA.id, SAMPLE, memory({ [key]: value }))).toBeNull()
  })
  test('a browser that keeps nothing says so', () => {
    const full = { ...memory(), setItem: () => { throw new Error('full') } }
    expect([writeKept(ANNA.id, SAMPLE, kept, full), writeKept(ANNA.id, SAMPLE, kept, null), readKept(ANNA.id, SAMPLE, null)]).toEqual([false, false, null])
  })
  test('only when no answer came back', () => {
    expect(['network', 'timeout', 'conflict', 'internal'].map((code) => isOffline({ code }))).toEqual([true, true, false, false])
  })
})

test('a refusal is a sentence, and what the page shows is read again', () => {
  const say = (code: string, reason?: string) => {
    const problem = sampleProblem(refusal(code, reason))
    return [en(problem.key), problem.stale ?? false]
  }
  expect(say('conflict', 'no_rules')).toEqual(['There are no business rules with code yet. Write the documents first.', true])
  expect(say('conflict', 'sample_open')).toEqual(['Somebody has drawn a sample meanwhile. This page shows it now.', true])
  expect(say('conflict', 'sample_ended')).toEqual(['This sample is not graded any more, so your answer was not stored.', true])
  expect(say('conflict', 'rule_not_given')).toEqual(['This rule is with somebody else by now, so your answer was not stored.', true])
  expect(say('not_found')).toEqual(['This sample is not there any more.', true])
  expect(say('forbidden')).toEqual(['You are not asked to grade this sample any more.', true])
  expect(say('feature_disabled')).toEqual(['Samples of rules are switched off at the moment.', true])
  // something that happens to every page
  expect(sampleProblem({ code: 'network' })).toMatchObject({ retryable: true })
  expect(sampleProblem({ code: 'network' }).stale).toBeUndefined()
})

test('the keys 1 to 5 are the buttons in their order', () => {
  expect(['1', '2', '3', '4', '5', '6', '0', 'a', '12'].map(gradeOfKey)).toEqual(['right', 'nearly', 'wrong', 'handbook', 'unknown', null, null, null, null])
})

test('the address names an earlier sample', () => {
  expect(readSampleQuery(`?step=experts&sample=${SAMPLE.toUpperCase()}`)).toBe(SAMPLE)
  expect([readSampleQuery('?sample=1'), readSampleQuery('')]).toEqual([null, null])
  expect(sampleSearch(SAMPLE, '?step=experts')).toBe(`?step=experts&sample=${SAMPLE}`)
  expect(sampleSearch(null, `?step=experts&sample=${SAMPLE}`)).toBe('?step=experts')
  expect(sampleSearch(null, `?sample=${SAMPLE}`)).toBe('')
})
