/** What the page says about a judge (QUA-1): its scale, a result, how often it agrees with people, and why something was refused. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { judgeCheck } from '../../changes/values'
import { agreementWords, agreesWords, goodFromWords, judgesProblem, looksWords, resultWords, wrongFields } from '../words'

setupI18n()
const { t } = i18n
const POINTS = { kind: 'points', least: 0, most: 4, goodFrom: 3 } as const
const LEVELS = { kind: 'levels', least: 1, most: 5, goodFrom: 4 } as const
const YES = { kind: 'yes_no', least: 0, most: 1, goodFrom: 1 } as const
const PERCENT = { kind: 'percent', least: 0, most: 100, goodFrom: 90 } as const
const PROGRAM = { kind: 'program', least: 0, most: 1, goodFrom: 1 } as const

test('each kind says what is good, and what one result is', () => {
  expect([POINTS, LEVELS, YES, PERCENT].map((one) => goodFromWords(t, one))).toEqual(['At least 3 of 4', 'At least 4 of 5', 'Yes', 'At least 90%'])
  expect([resultWords(t, POINTS, 0), resultWords(t, YES, 0), resultWords(t, PROGRAM, 1), resultWords(t, PERCENT, 85)]).toEqual(['0', 'No', 'Yes', '85%'])
})

test('how often a judge agrees with people is a number only from 20 marks on, and never rounded up', () => {
  expect(agreementWords(t, PROGRAM, null)).toBe('Always')
  expect(agreementWords(t, POINTS, null)).toBe('Not measured')
  expect(agreementWords(t, POINTS, { compared: 19, agreed: 19 })).toBe('Too few marks: 19 of 20')
  expect(agreementWords(t, POINTS, { compared: 20, agreed: 18 })).toBe('90%')
  expect(agreementWords(t, POINTS, { compared: 1_000, agreed: 899 })).toBe('89%')
})

test('the list says it as the two numbers, and never one without the other (EVA-1)', () => {
  expect(agreesWords(t, PROGRAM, null)).toBe('Always')
  expect(agreesWords(t, YES, null)).toBe('Not measured')
  expect(agreesWords(t, YES, { compared: 19, agreed: 19 })).toBe('Too few marks: 19 of 20')
  expect(agreesWords(t, YES, { compared: 60, agreed: 57 })).toBe('57 of 60')
  expect(agreesWords(t, YES, { compared: 1_200, agreed: 1_100 })).toBe('1,100 of 1,200')
})

test('what a judge looks at is said by itself when it comes with the program, and by what it sees for one of ours (EVA-1)', () => {
  expect(looksWords(t, ['answer', 'input', 'instructions', 'calls'], 'chose-the-right-tool')).toBe('calls, tools it had')
  expect(looksWords(t, ['answer', 'calls', 'talk'])).toBe('answer, calls, and the whole talk')
  expect(looksWords(t, ['answer'])).toBe('answer')
  // of a newer service, and of a judge with a strange name
  expect([looksWords(t, ['answer', 'pictures']), looksWords(t, ['answer'], 'constructor')]).toEqual(['answer', 'answer'])
})

test('each check of a program is a sentence, also the ones that look at how the work went (EVA-1)', () => {
  const said = (check: object): string => judgeCheck(check as never, { t, titles: {} as never })
  expect([{ kind: 'failures' }, { kind: 'failures', max: 0 }, { kind: 'failures', max: 2 }, { kind: 'repeats' }, { kind: 'repeats', max: 1 }, { kind: 'steps', max: 12 }].map(said)).toEqual([
    'no call of a tool fails', 'no call of a tool fails', 'calls of tools that fail: at most 2', 'no call is the same as an earlier one', 'calls that are the same as an earlier one: at most 1', 'calls of tools for one piece of work: at most 12',
  ])
  expect([{ kind: 'personal_data' }, { kind: 'personal_data', only: ['iban', 'email'] }, { kind: 'time', max: '30s' }, { kind: 'cost', max: '0.0005' }, { kind: 'json' }].map(said)).toEqual([
    'no personal data and no key is in it', 'nothing of this is in it: Account numbers (IBAN) and Email addresses', 'the answer is there within 30 seconds', 'the models cost at most USD\u00a00.0005', 'it can be read as JSON',
  ])
  // a kind of a newer format, or a value that is none, stays as it is written
  expect([{ kind: 'personal_data', only: ['aura'] }, { kind: 'cost', max: 'cheap' }, { kind: 'smell' }].map(said)).toEqual(['nothing of this is in it: aura', 'the models cost at most cheap USD', '{"kind":"smell"}'])
})

describe('a refusal', () => {
  const refused = (code: string, status: number, details?: unknown) => new PlatformApiError({ requestId: 'req_1', code, message: 'An English sentence of the service.', status, details } as ConstructorParameters<typeof PlatformApiError>[0])
  const words = (error: unknown) => {
    const { key, values } = judgesProblem(t, error)
    return t(key, values)
  }
  test('is said by its reason, with the names in it', () => {
    expect(words(refused('conflict', 409, { reason: 'name_taken', name: 'tone' }))).toBe('There is a judge with the name tone already.')
    expect(words(refused('conflict', 409, { reason: 'model_unknown', role: 'judge' }))).toContain('for the role judge')
    expect(words(refused('limit_reached', 422, { limit: 'studio_judge_answers', max: 1_200 }))).toContain('1,200 answers')
    expect(words(refused('not_found', 404))).toBe('It is not there any more. Somebody deleted it.')
    for (const error of [refused('internal', 500), new Error('gone'), null]) expect(judgesProblem(t, error).isRefusal).toBeUndefined()
  })
  test('of a file says which fields are wrong', () => {
    expect([...wrongFields(refused('validation_failed', 400, [{ path: 'file.question', message: 'Too long.' }, { path: 'file.scale.points.2', message: 'Empty.' }, { path: 'note', message: 'Not of the file.' }, { path: 7 }]))])
      .toEqual([['question', 'Too long.'], ['scale.points.2', 'Empty.']])
    expect(wrongFields(refused('conflict', 409, { reason: 'measuring' })).size).toBe(0)
  })
})
