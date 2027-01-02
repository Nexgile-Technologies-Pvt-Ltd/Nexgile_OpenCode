/** #2523: two people change the same words or the same list at the same moment. */
import { describe, expect, test } from 'bun:test'
import { ApiError } from '../errors.ts'
import { idsOfBoth, refuseOverwriting } from '../meanwhile.ts'

const refused = (run: () => unknown): unknown => {
  try {
    return run()
  } catch (error) {
    return error instanceof ApiError ? [error.code, error.details] : error
  }
}
const meanwhile = (now: object) => ['conflict', { reason: 'changed_meanwhile', now }]

describe('words', () => {
  const now = { name: 'Till', description: null as string | null, layout: { zoom: 'week', columns: ['a', 'b'] } }

  test('are written when nobody else wrote, and when somebody wrote the same', () => {
    expect(refused(() => refuseOverwriting(now, { name: 'Shop' }, { name: 'Till' }))).toBeUndefined()
    expect(refused(() => refuseOverwriting(now, { name: 'Till' }, { name: 'Counter' }))).toBeUndefined()
    expect(refused(() => refuseOverwriting(now, { name: 'Shop' }, undefined))).toBeUndefined()
    expect(refused(() => refuseOverwriting(now, { layout: { zoom: 'day', columns: [] } }, { layout: { columns: ['a', 'b'], zoom: 'week' } }))).toBeUndefined()
  })

  test('of somebody else are named, and only those that this person would overwrite', () => {
    expect(refused(() => refuseOverwriting(now, { name: 'Shop', description: 'Mine' }, { name: 'Counter', description: 'Theirs' }))).toEqual(meanwhile({ name: 'Till', description: null }))
    expect(refused(() => refuseOverwriting(now, { name: 'Shop', description: 'Mine' }, { name: 'Counter', description: null }))).toEqual(meanwhile({ name: 'Till' }))
    // seen, but not changed by this person
    expect(refused(() => refuseOverwriting(now, { description: 'Mine' }, { name: 'Counter', description: null }))).toBeUndefined()
    expect(refused(() => refuseOverwriting(now, { layout: { zoom: 'day', columns: [] } }, { layout: { zoom: 'week', columns: ['b', 'a'] } }))).toEqual(meanwhile({ layout: now.layout }))
  })
})

describe('a list', () => {
  const both = (now: string[], to: string[], was?: string[], room: { min?: number; max: number } = { max: 5 }) => refused(() => idsOfBoth('ids', now, to, was, room))

  test('that nobody else changed is as this person sent it, in its order and each once', () => {
    expect(both(['a', 'b'], ['c', 'A', 'a'], ['b', 'a'])).toEqual(['c', 'a'])
    expect(both(['a', 'b'], ['c'])).toEqual(['c'])
  })

  test('that somebody else changed has both changes', () => {
    expect(both(['a', 'b'], ['a', 'c'], ['a'])).toEqual(['a', 'b', 'c'])
    expect(both(['a', 'b'], ['a', 'c'], ['a', 'b', 'c'])).toEqual(['a'])
    expect(both(['a', 'x'], ['b'], ['a', 'b'])).toEqual(['x'])
    // both put the same one in
    expect(both(['a', 'c'], ['a', 'C'], ['a'])).toEqual(['a', 'c'])
  })

  test('is refused when both changes together leave too few or too many', () => {
    expect(both(['a'], ['b'], ['a', 'b'], { min: 1, max: 5 })).toEqual(meanwhile({ ids: ['a'] }))
    expect(both(['a', 'b'], ['a', 'c'], ['a'], { max: 2 })).toEqual(meanwhile({ ids: ['a', 'b'] }))
  })
})
