import { describe, expect, test } from 'bun:test'
import { replacedIn, wordOf } from '../models.ts'

describe('the word of a run that nobody chose one for (CWK-7)', () => {
  const of = (...words: Array<'strong' | 'quick' | null>) => wordOf(words.map((model) => ({ model })))
  test('one item: its own', () => {
    expect([of('strong'), of('quick'), of(null)]).toEqual(['strong', 'quick', 'recommended'])
  })
  test('a story: Strong when one of its items says so, Quick only when all of them do', () => {
    expect(of('quick', null, 'strong')).toBe('strong')
    expect(of('quick', 'quick')).toBe('quick')
    expect(of('quick', null)).toBe('recommended')
    expect(of(null, 'quick')).toBe('recommended')
  })
  test('no item: Recommended', () => expect(of()).toBe('recommended'))
})

test('a model that is gone is named once, however many agents it was meant for', () => {
  const given = { kind: 'strong' as const, connection: 'main', model: 'b', insteadOf: 'a' }
  expect(replacedIn({ builder: given, checker: given, readers: { kind: 'middle', connection: 'main', model: 'c' }, summary: { ...given, kind: 'quick', model: 'c' } })).toEqual([{ model: 'b', insteadOf: 'a' }, { model: 'c', insteadOf: 'a' }])
  expect(replacedIn(null)).toEqual([])
})
