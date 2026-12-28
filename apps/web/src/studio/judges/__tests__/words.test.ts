/** What the page says about a judge (QUA-1): its scale, a result, how often it agrees with people, and why something was refused. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { agreementWords, goodFromWords, judgesProblem, kindWords, resultWords, wrongFields } from '../words'

setupI18n()
const { t } = i18n
const POINTS = { kind: 'points', least: 0, most: 4, goodFrom: 3 } as const
const LEVELS = { kind: 'levels', least: 1, most: 5, goodFrom: 4 } as const
const YES = { kind: 'yes_no', least: 0, most: 1, goodFrom: 1 } as const
const PERCENT = { kind: 'percent', least: 0, most: 100, goodFrom: 90 } as const
const PROGRAM = { kind: 'program', least: 0, most: 1, goodFrom: 1 } as const

test('each kind says how it counts, what is good, and what one result is', () => {
  expect([POINTS, LEVELS, YES, PERCENT, PROGRAM].map((one) => kindWords(t, one))).toEqual(['Model, 4 points', 'Model, 1 to 5', 'Model, yes or no', 'Model, percent', 'Program'])
  expect(kindWords(t, { ...POINTS, most: 1 })).toBe('Model, 1 point')
  expect([POINTS, LEVELS, YES, PERCENT].map((one) => goodFromWords(t, one))).toEqual(['At least 3 of 4', 'At least 4 of 5', 'Yes', 'At least 90%'])
  expect([resultWords(t, POINTS, 0), resultWords(t, YES, 0), resultWords(t, PROGRAM, 1), resultWords(t, PERCENT, 85)]).toEqual(['0', 'No', 'Yes', '85%'])
})

test('how often a judge agrees with people is a number only from 20 marks on, and never rounded up', () => {
  expect(agreementWords(t, PROGRAM, null)).toBe('—')
  expect(agreementWords(t, POINTS, null)).toBe('Not measured')
  expect(agreementWords(t, POINTS, { compared: 19, agreed: 19 })).toBe('Too few marks: 19 of 20')
  expect(agreementWords(t, POINTS, { compared: 20, agreed: 18 })).toBe('90%')
  expect(agreementWords(t, POINTS, { compared: 1_000, agreed: 899 })).toBe('89%')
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
