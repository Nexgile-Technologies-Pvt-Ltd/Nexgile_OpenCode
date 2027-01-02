import { expect, test } from 'bun:test'
import { isSameWriting, valueOfWriting, writingIn } from '../draft.ts'

test('what is saved is read again as the same, and what this page does not know counts as nothing', () => {
  for (const value of [{}, { days: 'day_first' }, { days: 'ask', numbers: 'comma' }, { numbers: 'point' }] as Array<Record<string, string>>) expect(valueOfWriting(writingIn(value))).toEqual(value)
  for (const value of [null, undefined, 'day_first', [], { days: 'week_first', numbers: 3 }]) expect(writingIn(value)).toEqual({ days: null, numbers: null })
  expect(isSameWriting(writingIn({ days: 'ask' }), writingIn({ days: 'ask' }))).toBe(true)
  expect(isSameWriting(writingIn({ days: 'ask' }), writingIn({ days: 'ask', numbers: 'ask' }))).toBe(false)
})
