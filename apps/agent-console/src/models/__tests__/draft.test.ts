import { describe, expect, test } from 'bun:test'
import { asksForTests, asValue, draftOf, isChanged, moved, type Role, testKey, testOf, valueOf, wereTestedWith, withModel, withoutModel, withValue } from '../draft.ts'
import { tokensIn } from '../tokens.ts'

const prices = { input: '3.00', output: '15.00' }
const value = {
  connection: 'house', model: 'large', prices, contextTokens: 200_000, temperature: 0.2, thinking: 'low', slowAfter: 5, agentsMaySet: { temperature: { from: 0, to: 0.5 } }, somethingNew: { of: 'a newer Runtime' },
  next: [{ connection: 'cloud', model: 'medium', prices, knownAs: 'claude', when: ['away'] }, { connection: 'house', model: 'small', when: ['away', 'slow', 'limit'] }],
}
const names = (draft: ReturnType<typeof draftOf>) => draft.models.map(({ model }) => model)

describe('what a person makes of a setting', () => {
  test('the value comes out as it went in, with fields that this page does not know', () => {
    expect(valueOf(draftOf(value))).toEqual(value)
    expect(valueOf(draftOf({ connection: 'house', model: 'large' }))).toEqual({ connection: 'house', model: 'large' })
    expect(draftOf(null)).toEqual({ models: [], values: { thinking: 'off' } })
  })
  test('nothing is changed before something is, whatever the order of the fields, and nothing again when it is taken back', () => {
    const draft = draftOf(value)
    expect(isChanged(draft, value)).toBe(false)
    expect(isChanged(draft, { ...Object.fromEntries(Object.entries(value).toReversed()), prices: { ...prices, above: [] } })).toBe(false)
    expect(isChanged(moved(draft, 0, 1), value)).toBe(true)
    expect(isChanged(moved(moved(draft, 0, 1), 1, 0), value)).toBe(false)
    expect(isChanged(withValue(draft, 'temperature', 0.25), value)).toBe(true)
    // a role that nobody has given a model has nothing to save
    expect(isChanged(draftOf(null), null)).toBe(false)
    expect(isChanged(withModel(draftOf(null), 0, { connection: 'house', model: 'large', when: ['away'] }), null)).toBe(true)
  })
  test('what a model thinks is kept or not: that is a change, and "no" is the same as nothing', () => {
    const keeps = withValue(draftOf(value), 'keepsThinking', true)
    expect(isChanged(keeps, value)).toBe(true)
    expect(valueOf(keeps)).toMatchObject({ keepsThinking: true })
    expect(isChanged(withValue(keeps, 'keepsThinking', undefined), value)).toBe(false)
    expect(isChanged(draftOf(value), { ...value, keepsThinking: false })).toBe(false)
    expect(isChanged(draftOf({ ...value, levels: { easy: { connection: 'house', model: 'small' } } }), { ...value, levels: { easy: { connection: 'house', model: 'small' }, on: true } })).toBe(false)
  })
  test('another first model: its own price and size go with it, and the values of the role stay with the role', () => {
    expect(valueOf(moved(draftOf(value), 1, 0))).toEqual({
      connection: 'cloud', model: 'medium', prices, knownAs: 'claude', temperature: 0.2, thinking: 'low', slowAfter: 5, agentsMaySet: value.agentsMaySet, somethingNew: { of: 'a newer Runtime' },
      next: [{ connection: 'house', model: 'large', prices, contextTokens: 200_000, when: ['away', 'slow', 'limit'] }, value.next[1]],
    })
  })
  test('a place outside of the list changes nothing', () => {
    const draft = draftOf(value)
    for (const [from, to] of [[0, -1], [2, 3], [1, 1]] as const) expect(names(moved(draft, from, to))).toEqual(['large', 'medium', 'small'])
    expect(names(moved(draft, 0, 2))).toEqual(['medium', 'small', 'large'])
    expect(names(withoutModel(draft, 1))).toEqual(['large', 'small'])
  })
  test('without a second model there is nothing to wait for, and the reasons keep one order', () => {
    expect(valueOf(withoutModel(withoutModel(draftOf(value), 1), 1))).not.toHaveProperty('slowAfter')
    expect(valueOf(withModel(draftOf(value), 1, { ...draftOf(value).models[1]!, when: ['limit', 'away'] })).next).toMatchObject([{ when: ['away', 'limit'] }, {}])
  })
  test('a value that is taken away is gone, and not null', () => expect(valueOf(withValue(draftOf(value), 'temperature', undefined))).not.toHaveProperty('temperature'))
})

test('a test asks a model with the values of the role, and with nothing that the route does not know', () => {
  expect(testOf(draftOf(value), 1)).toEqual({ connection: 'cloud', model: 'medium', prices, knownAs: 'claude', thinking: 'low', temperature: 0.2 } as never)
  expect(testOf(draftOf({ connection: 'house', model: 'large', topP: 0 }), 0)).toEqual({ connection: 'house', model: 'large', thinking: 'off', topP: 0 } as never)
})
test('a test holds after another price, and not after another value or for another model', () => {
  const key = testKey({ connection: 'a', model: 'b' })
  expect(testKey({ connection: 'a', model: 'b', thinking: 'off', temperature: null })).toBe(key)
  for (const other of [{ temperature: 0 }, { topP: 1 }, { thinking: 'low' }, { model: 'c' }]) expect(testKey({ connection: 'a', model: 'b', ...other })).not.toBe(key)
})
test('releases need new tests after another first model or another value, and not after another reserve', () => {
  const draft = draftOf(value)
  expect(asksForTests(moved(draft, 0, 1), value)).toBe(true)
  expect(asksForTests(withValue(draft, 'topP', 0.9), value)).toBe(true)
  expect(asksForTests(withValue(draft, 'agentsMaySet', undefined), value)).toBe(true)
  for (const same of [draft, moved(draft, 1, 2), withoutModel(draft, 2), withValue(draft, 'slowAfter', 9), withValue(draft, 'keepsThinking', true)]) expect(asksForTests(same, value)).toBe(false)
  expect(asksForTests(withValue(draftOf({ connection: 'a', model: 'b' }), 'thinking', 'off'), { connection: 'a', model: 'b' })).toBe(false)
})

test('whoever takes the model back with which the tests ran needs no new ones (found on the walk of #1968)', () => {
  const back = draftOf({ connection: 'a', model: 'old' })
  const usedBy = (...all: Array<{ why: string; was: string | null } | null | 'for tests'>) => ({ usedBy: all.map((again) => ({ tests: again === 'for tests' ? null : { at: null, again, last: null } })) }) as unknown as Pick<Role, 'usedBy'>
  const old = { why: 'other_model', was: 'old' }
  expect(wereTestedWith(back, usedBy(old, 'for tests', old))).toBe(true)
  for (const not of [usedBy(), usedBy('for tests'), usedBy(null), usedBy(old, null), usedBy(old, { why: 'other_model', was: 'older' }), usedBy({ why: 'no_report', was: null }), usedBy({ why: 'other_values', was: 'old' })]) expect(wereTestedWith(back, not)).toBe(false)
})

test('so many tokens, as people write them', () => {
  expect(['200000', ' 200,000 ', '200.000', '200 000', '1', '100,000,000', '200k', '1 M'].map((text) => tokensIn(text))).toEqual([200_000, 200_000, 200_000, 200_000, 1, 100_000_000, 200_000, 1_000_000])
  expect(tokensIn('  ')).toBeNull()
  expect([tokensIn('200', 1_000), tokensIn('999', 1_000), tokensIn('1000', 1_000), tokensIn('', 1_000)]).toEqual([NaN, NaN, 1_000, null])
  for (const wrong of ['0', '-1', '1.5', '20,00', '1.5k', '101m', 'k', '1e5', 'many', '100,000,001', '٣٠٠', '<b>']) expect([wrong, tokensIn(wrong)]).toEqual([wrong, NaN])
})

test('what the page shows of a list that nobody can change here says each limit that is not the one of the list', () => {
  const of = (reads: number | null, writes: number | null, listed: { reads: number; writes: number } | null) => {
    const { contextTokens, maxOutputTokens } = asValue({ models: [{ connection: 'house', model: 'a', knownAs: null, when: null, price: null, limits: { reads, writes, listed } }], agentsMaySet: {}, temperature: null, topP: null, levels: null } as unknown as Role) as Record<string, unknown>
    return [contextTokens, maxOutputTokens]
  }
  const listed = { reads: 200_000, writes: 64_000 }
  expect([of(200_000, 64_000, listed), of(32_000, 64_000, listed), of(null, null, null), of(9, 8, null)]).toEqual([[undefined, undefined], [32_000, undefined], [undefined, undefined], [9, 8]])
})
