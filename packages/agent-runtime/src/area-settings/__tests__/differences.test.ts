import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import { checkSeal, differencesOf, MOST_DIFFERENCES, sealSetting } from '../index.ts'
import { keysOf } from './rig.ts'

const between = (before: Json | undefined, after: Json | undefined) => differencesOf(before, after).differences

describe('what is different', () => {
  test('field by field, and nothing where nothing is', () => {
    expect(between({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 4, c: 2 }, e: null })).toEqual([{ path: ['a'], before: 1 }, { path: ['b', 'd'], before: 3, after: 4 }, { path: ['e'], after: null }])
    expect(between({ a: [1, 2], b: 1 }, { b: 1, a: [1, 2] })).toEqual([])
    expect(between(undefined, 5)).toEqual([{ path: [], after: 5 }])
    expect(between(5, undefined)).toEqual([{ path: [], before: 5 }])
    expect(between(undefined, undefined)).toEqual([])
    // null is a value, and not the same as nothing
    expect(between({ a: null }, {})).toEqual([{ path: ['a'], before: null }])
  })

  test('entries of a list by their name, and a list without names as a whole', () => {
    const [law, health] = [{ name: 'Law', then: 'note' }, { name: 'Health', then: 'refuse' }]
    expect(between({ topics: [law, health] }, { topics: [health, { ...law, then: 'refuse' }] })).toEqual([{ path: ['topics', 'Law', 'then'], before: 'note', after: 'refuse' }])
    expect(between([law], [law, health])).toEqual([{ path: ['Health'], after: health }])
    expect(between([law, health], [health, law])).toEqual([{ path: [], before: [law, health], after: [health, law] }])
    expect(between([law, law], [law])).toEqual([{ path: [], before: [law, law], after: [law] }])
    expect(between(['a', 'b'], ['a'])).toEqual([{ path: [], before: ['a', 'b'], after: ['a'] }])
    expect(between([], [law])).toEqual([{ path: ['Law'], after: law }])
  })

  test('names that an object has by itself are fields like others', () => {
    const own = JSON.parse('{"__proto__": 1, "constructor": 2}') as Json
    expect(between({}, own)).toEqual([{ path: ['__proto__'], after: 1 }, { path: ['constructor'], after: 2 }])
  })

  test('no more than can be looked at', () => {
    const many = Object.fromEntries(Array.from({ length: MOST_DIFFERENCES + 1 }, (_, at) => [`f${at}`, at]))
    const found = differencesOf({}, many)
    expect([found.differences.length, found.isCut]).toEqual([MOST_DIFFERENCES, true])
    expect(differencesOf({}, Object.fromEntries(Object.entries(many).slice(1))).isCut).toBe(false)
  })
})

describe('the seal', () => {
  const row = { number: 3, name: 'content', value: { a: [1, 'é'] }, replaces: 1, backTo: null, by: 'ada', approvedBy: 'bo', at: new Date('2027-01-28T01:30:00.123Z'), reason: 'why' }

  test('fits the row alone that it was made for, in its area', () => {
    const keys = keysOf('one', 'two')
    const sealed = { ...row, ...sealSetting(keys, 'finance', row) }
    expect(checkSeal(keys, 'finance', sealed)).toBe('right')
    // another first key, and the database gives the fields in another order
    expect(checkSeal({ ...keys, current: 'two' }, 'finance', Object.fromEntries(Object.entries(sealed).reverse()) as typeof sealed)).toBe('right')
    expect(checkSeal(keys, 'sales', sealed)).toBe('wrong')
    const others = { number: 4, name: 'models.main', value: { a: [1, 'e'] }, replaces: null, backTo: 0, by: 'bo', approvedBy: null, at: new Date(0), reason: 'x' }
    for (const [field, value] of Object.entries(others)) expect([field, checkSeal(keys, 'finance', { ...sealed, [field]: value })]).toEqual([field, 'wrong'])
    expect(checkSeal(keys, 'finance', { ...sealed, seal: sealed.seal.slice(1) })).toBe('wrong')
    expect(checkSeal(keysOf('three'), 'finance', sealed)).toBe('no_key')
  })
})
