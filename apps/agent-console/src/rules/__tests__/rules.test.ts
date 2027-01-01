/** What the pages say about the rules for texts: their names in both languages, the addresses that name them, and how often a model was right. */
import { expect, test } from 'bun:test'
import { CONTENT_HARMS, CONTENT_SHAPES } from '@nexgile/agent-spec/content'
import { nameOfQuestion, QUESTION_IDS, QUESTION_SETS, questionsOfSet, usualPlacesOf } from '@nexgile/agent-spec/content-rules'
import { textsOf } from '../../i18n/all.ts'
import { mayMeasure, measureWords, type MeasuredRule } from '../measuring.ts'
import { keyOfRule, nameOfAny, nameOfRule, ruleOfKey } from '../names.ts'
import { ASKED_COMING_IN, QUESTIONS_OF_SET } from '../sets.ts'
import { fromSeverity, LEAST, leastOf, ownKey, severitiesWorstFirst } from '../words.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const plain = (text: string): string => text.replaceAll(/[\u00A0\u202F]/g, ' ')

test('each ready rule has the name here that it has in Studio and in the package, in both languages', () => {
  for (const language of ['en', 'de'] as const) expect(new Set(QUESTION_IDS.map((id) => nameOfQuestion(id, language))).size).toBe(QUESTION_IDS.length)
  for (const id of QUESTION_IDS) {
    expect([id, nameOfRule(en, { what: 'rule', rule: id })]).toEqual([id, nameOfQuestion(id, 'en')])
    expect([id, nameOfRule(de, { what: 'rule', rule: id })]).toEqual([id, nameOfQuestion(id, 'de')])
  }
})

test('each law and standard has the ready rules here that it has in the package', () => {
  const sets = QUESTION_SETS.map((set) => [set, questionsOfSet(set)] as const).filter(([, questions]) => questions.length > 0)
  expect(Object.entries(QUESTIONS_OF_SET).map(([set, questions]) => `${set}: ${questions.join()}`)).toEqual(sets.map(([set, questions]) => `${set}: ${questions.map(({ id }) => id).join()}`))
  expect(ASKED_COMING_IN).toEqual(QUESTION_IDS.filter((id) => usualPlacesOf(id).includes('input')))
})

test('whatever a rule is about has a name, and one that nobody knows here stands there as it is, with nothing that is unseen', () => {
  for (const texts of [en, de]) {
    for (const rule of CONTENT_SHAPES) expect(nameOfRule(texts, { what: 'value', rule })).not.toBe(rule)
    for (const rule of CONTENT_HARMS) expect(nameOfRule(texts, { what: 'harm', rule })).not.toBe(rule)
    for (const rule of ['coded_part', 'foreign_sign', 'invisible_characters', 'speaks_to_model', 'unseen_text']) expect(nameOfRule(texts, { what: 'mark', rule })).not.toBe(rule)
  }
  expect(nameOfRule(en, { what: 'rule', rule: 'of-a-newer-runtime' })).toBe('of-a-newer-runtime')
  // a rule of the area with the name of a ready one is a rule of the area
  expect(nameOfRule(en, { what: 'own', rule: 'promises-return' })).toBe('promises-return')
  expect(nameOfRule(en, { what: 'value', rule: 'constructor' })).toBe('constructor')
  expect(nameOfRule(en, { what: 'own', rule: 'Dis\u202Ecounts' })).not.toContain('\u202E')
  expect([nameOfAny(en, 'iban'), nameOfAny(en, 'promises-return'), nameOfAny(en, 'Discounts')]).toEqual([nameOfRule(en, { what: 'value', rule: 'iban' }), nameOfQuestion('promises-return', 'en'), 'Discounts'])
})

test('an address names a rule, whatever stands in its name', () => {
  for (const rule of ['promises-return', 'Discounts, large ones', 'a/b', 'Größe & Preis', '/']) expect(ruleOfKey(keyOfRule({ what: 'own', rule }))).toEqual({ what: 'own', rule })
  expect(ownKey('a/b')).toBe('own/a/b')
})

test('from a severity on, the worst first', () => {
  expect(severitiesWorstFirst.map(fromSeverity)).toEqual(['critical', 'critical,high', 'critical,high,medium', 'critical,high,medium,low'])
  expect([...LEAST, 'low', 'none', '', null, 'constructor'].map(leastOf)).toEqual(['medium', 'high', 'critical', null, null, null, null, null])
})

test('how often a model was right, and what it did wrong', () => {
  const measure = (more: Partial<NonNullable<MeasuredRule['measure']>> = {}): NonNullable<MeasuredRule['measure']> => ({
    of: 50, against: 20, right: 49, rightPercent: 98, missed: 0, wrongAlarms: 1, notJudged: 0, verdict: 'good', p95Ms: 1_240, costUsd: '0.0123', ...more,
  })
  const say = (texts: typeof en, one: NonNullable<MeasuredRule['measure']> | null, of = 50, running: Parameters<typeof measureWords>[2] = null): unknown[] => {
    const { text, more, tone } = measureWords(texts, { texts: of, measure: one }, running)
    return [plain(text), more === undefined ? undefined : plain(more), tone]
  }
  expect(say(en, measure())).toEqual(['49 of 50 texts right', '1 wrong alarm · 95 of 100 within 1.2 s · USD 0.0123', 'good'])
  expect(say(de, measure({ costUsd: '0' }))[0]).toBe('49 von 50 Texten richtig')
  expect(say(en, measure({ right: 40, missed: 7, wrongAlarms: 2, notJudged: 1, verdict: 'weak' }))).toEqual([
    '40 of 50 texts right: this model is too weak for this rule', '2 wrong alarms · 7 not found · 1 without an answer · 95 of 100 within 1.2 s · USD 0.0123', 'bad',
  ])
  // not all of them yet: neither good nor weak, however few were right
  expect(say(en, measure({ of: 8, right: 3, missed: 5, wrongAlarms: 0, verdict: 'few' }))).toEqual(['3 of 8 texts right so far, of 50', '5 not found · 95 of 100 within 1.2 s · USD 0.0123', 'none'])
  // a rule of the area with a few examples
  expect(say(en, measure({ of: 6, right: 6, wrongAlarms: 0, verdict: 'few' }), 6)).toEqual(['6 of 6 texts right', 'To say it for sure, 20 texts are needed. 95 of 100 within 1.2 s · USD 0.0123', 'none'])
  expect([say(en, null), say(en, null, 0)].map(([text]) => text)).toEqual(['Not measured yet', 'There are no texts to measure with. The first three examples of each side go to the model with the rule. More of them measure it.'])
  expect(say(en, measure(), 50, { rule: 'rule/promises-return', done: 16 })).toEqual(['16 of 50 texts judged …', undefined, 'none'])
})

test('those who may change what an agent does may measure', () => {
  expect([['builder'], ['administrator'], ['operator', 'auditor'], []].map(mayMeasure)).toEqual([true, true, false, false])
})
