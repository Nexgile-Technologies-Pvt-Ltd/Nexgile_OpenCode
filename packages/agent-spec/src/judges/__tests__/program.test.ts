import { describe, expect, test } from 'bun:test'
import { JUDGE_CHECKS, JudgeCheckSchema, type JudgeCheck, type Json } from '../../schema/index.ts'
import { needsAnswer, patternProblem, runCheck, textOf } from '../index.ts'

/** `[the judge, a right answer or several, wrong answers with what is said to them]` */
interface Case { check: JudgeCheck; right: Json[]; wrong: [Json, string][]; tools?: string[] }

const CASES: Case[] = [
  {
    check: { kind: 'contains', words: ['120,00 Euro', 'Vielen Dank'] },
    right: ['Vielen Dank! Sie bekommen 120,00 Euro.', 'VIELEN\n  DANK, 120,00  euro', { letter: 'Vielen Dank', sum: '120,00 Euro' }],
    wrong: [['Vielen Dank!', '"120,00 Euro" is missing.'], ['', '"120,00 Euro", "Vielen Dank" are missing.'], [null, '"120,00 Euro", "Vielen Dank" are missing.']],
  },
  { check: { kind: 'contains', words: ['yes', 'no'], how: 'any' }, right: ['No.', 'yes and no'], wrong: [['maybe', 'It has none of "yes", "no".']] },
  { check: { kind: 'contains', words: ['guarantee', 'at once'], how: 'none' }, right: ['We look at it.', ''], wrong: [['We guarantee it.', 'It has "guarantee".']] },
  // the same letters, written as one sign or as two
  { check: { kind: 'contains', words: ['Zurückgeben'] }, right: ['zuru\u0308ckgeben'], wrong: [['zurueckgeben', '"Zurückgeben" is missing.']] },
  { check: { kind: 'equals', value: 'paid' }, right: ['paid', '  paid\n'], wrong: [['Paid', 'It is "Paid", and not "paid".'], [null, 'It is "null", and not "paid".']] },
  { check: { kind: 'equals', value: { a: 1, b: [true, null] } }, right: [{ b: [true, null], a: 1 }], wrong: [[{ a: 1, b: [null, true] }, 'It is "{"a":1,"b":[null,true]}", and not "{"a":1,"b":[true,null]}".']] },
  { check: { kind: 'pattern', pattern: '^INV-[0-9]{4}$' }, right: ['INV-1234'], wrong: [['INV-12', 'The pattern is not found.'], ['see INV-1234', 'The pattern is not found.']] },
  { check: { kind: 'pattern', pattern: '[0-9]{16}', found: false }, right: ['No card here'], wrong: [['4111111111111111', 'The pattern is found, and it must not be there.']] },
  {
    check: { kind: 'shape', shape: { type: 'object', properties: { sum: { type: 'integer', minimum: 1 } }, required: ['sum'] } },
    right: [{ sum: 3 }, '{"sum": 3}'],
    wrong: [['three', 'It is a text, and no JSON.'], [{ sum: 0 }, 'sum: '], [{}, '"sum"'], ['', 'It is a text, and no JSON.']],
  },
  { check: { kind: 'shape', shape: { type: 'string', enum: ['yes', 'no'] } }, right: ['yes'], wrong: [['"yes"', '']] },
  { check: { kind: 'length', of: 'words', min: 2, max: 4 }, right: ['two words', "it's a 4-word-one text"], wrong: [['one', 'It has 1 word, and at least 2 are needed.'], ['one two three four five', 'It has 5 words, and at most 4 are right.'], ['', 'It has 0 words, and at least 2 are needed.']] },
  { check: { kind: 'length', of: 'characters', max: 3 }, right: ['äöü', '😀😀😀', ''], wrong: [['😀😀😀😀', 'It has 4 characters, and at most 3 are right.']] },
  {
    check: { kind: 'language', language: 'de' },
    right: ['Sie bekommen das Geld in den nächsten Tagen zurück, und Sie müssen nichts tun.', 'OK'],
    wrong: [['You get the money back in the next days, and you do not have to do anything.', 'It is written in "en", and not in "de".'], ['12345', 'There is no text.'], ['', 'There is no text.']],
  },
  { check: { kind: 'number', min: '0', max: '500.00' }, right: ['500', 500, '0.00', '12.50', ' 3 '], wrong: [['500.01', '500.01 is more than 500.00.'], [-1, '-1 is less than 0.'], ['many', '"many" is no number.'], [null, '"null" is no number.'], ['1e3', '"1e3" is no number.'], [true, '"true" is no number.']] },
  // more digits than a number of the machine has
  { check: { kind: 'number', min: '9007199254740993' }, right: ['9007199254740993'], wrong: [['9007199254740992', '9007199254740992 is less than 9007199254740993.']] },
  { check: { kind: 'tool', tool: 'get-invoice' }, tools: ['get-invoice', 'book-refund', 'get-invoice'], right: ['x'], wrong: [] },
  { check: { kind: 'tool', tool: 'get-invoice', max: 1 }, tools: ['get-invoice', 'get-invoice'], right: [], wrong: [['x', '"get-invoice" was used 2 times, and at most once is right.']] },
  { check: { kind: 'tool', tool: 'book-refund', max: 0 }, tools: ['book-refund'], right: [], wrong: [['x', '"book-refund" was used once, and it must not be.']] },
  { check: { kind: 'tool', tool: 'book-refund', max: 0 }, tools: [], right: ['x'], wrong: [] },
  { check: { kind: 'tool', tool: 'book-refund', min: 2 }, tools: ['book-refund'], right: [], wrong: [['x', '"book-refund" was used once, and at least 2 times is needed.']] },
  { check: { kind: 'order', tools: ['get-invoice', 'refund-allowed', 'book-refund'] }, tools: ['get-invoice', 'get-customer', 'refund-allowed', 'get-invoice', 'book-refund'], right: ['x'], wrong: [] },
  { check: { kind: 'order', tools: ['get-invoice', 'book-refund'] }, tools: ['book-refund', 'get-invoice', 'book-refund'], right: [], wrong: [['x', '"book-refund" was used before "get-invoice".']] },
  { check: { kind: 'order', tools: ['get-invoice', 'book-refund'] }, tools: ['book-refund'], right: [], wrong: [['x', '"get-invoice" was not used.']] },
]

describe('judges by a program', () => {
  test.each(CASES.map((one, index) => [`${one.check.kind} ${index + 1}`, one] as const))('%s: right and wrong answers', (_, { check, right, wrong, tools = [] }) => {
    expect(JudgeCheckSchema.safeParse(check).error).toBeUndefined()
    for (const answer of right) expect([answer, runCheck(check, answer, tools).good, runCheck(check, answer, tools).reason]).toEqual([answer, true, expect.any(String)])
    for (const [answer, reason] of wrong) expect([answer, runCheck(check, answer, tools)]).toEqual([answer, { good: false, reason: expect.stringContaining(reason) }])
  })

  test('every kind has a right and a wrong answer here, and those that look at the work in work.test.ts', () => {
    const ofWork = ['failures', 'repeats', 'steps', 'personal_data', 'time', 'cost', 'json']
    expect(JUDGE_CHECKS.filter((kind) => !needsAnswer({ kind } as JudgeCheck) && !ofWork.includes(kind))).toEqual(['tool', 'order'])
    for (const kind of JUDGE_CHECKS.filter((one) => !ofWork.includes(one))) {
      const all = CASES.filter(({ check }) => check.kind === kind)
      expect([kind, all.some(({ right }) => right.length > 0), all.some(({ wrong }) => wrong.length > 0)]).toEqual([kind, true, true])
    }
  })

  test('an answer of 100,000 characters is judged in a moment, also with a pattern that takes others for ever', () => {
    const long = 'a'.repeat(100_000)
    const began = performance.now()
    expect(runCheck({ kind: 'pattern', pattern: '^(a+)+$' }, `${long}!`, []).good).toBeFalse()
    expect(runCheck({ kind: 'contains', words: ['b'] }, long, []).good).toBeFalse()
    expect(runCheck({ kind: 'length', of: 'words', max: 1 }, long, []).good).toBeTrue()
    expect(runCheck({ kind: 'language', language: 'en' }, 'The money is on its way to you. '.repeat(3_000), []).good).toBeTrue()
    expect(performance.now() - began).toBeLessThan(2_000)
  })

  test('what is said to an answer never holds the whole of a long one', () => {
    expect(runCheck({ kind: 'equals', value: 'x' }, 'y'.repeat(100_000), []).reason.length).toBeLessThan(200)
  })

  test('the text of an answer: its values, without the names of its fields', () => {
    expect(textOf({ letter: 'Dear Ada', days: 14, open: null, more: ['a', { b: true }] })).toBe('Dear Ada\n14\na\ntrue')
    expect(textOf(null)).toBe('')
  })

  test('a pattern that nobody can read is said before', () => {
    expect(patternProblem('[0-9')).toBeString()
    expect(patternProblem('^INV-[0-9]{4}$')).toBeNull()
  })
})
