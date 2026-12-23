/** REG-1 and REG-4: what a new open point may say, by its kind, and when two questions are the same one. */
import { describe, expect, test } from 'bun:test'
import { CreateOpenPointBody, OPEN_POINT_LIMITS, openQuestionKey, UpdateOpenPointBody } from '@nexgile/platform-client'

const statement = (text: string) => ({ target: { kind: 'statement' as const, statement: text } })
const problems = (body: unknown) => {
  const r = CreateOpenPointBody.safeParse(body)
  return r.success ? [] : r.error.issues.map((i) => i.path.join('.'))
}

describe('a new open point', () => {
  test('without a kind it is a contradiction, which needs two sides and says nothing of an assumption', () => {
    const body = { title: 'Which limit holds?', sides: [statement('14 days'), statement('30 days')] }
    expect(CreateOpenPointBody.parse(body).kind).toBe('contradiction')
    expect(problems({ ...body, sides: [statement('14 days')] })).toEqual(['sides'])
    expect(problems({ ...body, assumed: '14 days', ifWrong: 'All of it' })).toEqual(['assumed', 'ifWrong'])
    expect(problems({ ...body, assumed: ' ', howToCheck: null })).toEqual([])
  })

  test('an assumption needs its question only, and has no sides', () => {
    expect(CreateOpenPointBody.parse({ kind: 'assumption', title: ' How long? ' })).toEqual({ kind: 'assumption', title: 'How long?', sides: [] })
    expect(problems({ kind: 'assumption', title: 'How long?', sides: [statement('14 days')] })).toEqual(['sides'])
    expect(problems({ kind: 'assumption', title: ' ' })).toEqual(['title'])
    const longest = '長'.repeat(OPEN_POINT_LIMITS.assumptionChars)
    expect(problems({ kind: 'assumption', title: 'How long?', assumed: longest })).toEqual([])
    expect(problems({ kind: 'assumption', title: 'How long?', assumed: `${longest}長` })).toEqual(['assumed'])
    expect(problems({ kind: 'guess', title: 'How long?' })).toEqual(['kind'])
  })

  test('a change of one of its texts is a change; none is not', () => {
    const updatedAt = '2026-12-23T10:00:00.000Z'
    expect(UpdateOpenPointBody.safeParse({ ifWrong: '', updatedAt }).success).toBe(true)
    expect(UpdateOpenPointBody.safeParse({ updatedAt }).success).toBe(false)
  })
})

describe('the same question', () => {
  test('whatever its case, its spaces and the mark at its end', () => {
    const key = openQuestionKey('How long is a refund open?')
    for (const same of ['how long  is a refund\nopen', ' HOW LONG IS A REFUND OPEN ?? ', 'Ｈｏｗ long is a refund open…', 'How long is a refund open：']) expect(openQuestionKey(same)).toBe(key)
    for (const other of ['How long is a refund open for buyers?', 'How long is a refund?', 'How long is a refund. Open?']) expect(openQuestionKey(other)).not.toBe(key)
    expect(openQuestionKey('退款多久有效？')).toBe(openQuestionKey('退款多久有效'))
    expect(openQuestionKey('?!')).toBe('')
  })
})
