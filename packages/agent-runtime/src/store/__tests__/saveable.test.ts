import { describe, expect, test } from 'bun:test'
import { isSaveable, madeSaveable, saveableJson, unsaveableIn } from '../saveable.ts'

describe('text that the database does not take', () => {
  test('has the sign 0 or half of a character in it, and nothing else is refused', () => {
    for (const text of ['\0', 'a\0b', '\ud800', 'a\udc00', '\udc00\ud800']) expect([text, isSaveable(text)]).toEqual([text, false])
    for (const text of ['', ' ', '\u0001\n\t', '😀', '\ufffd', '\\u0000', '\u202e']) expect([text, isSaveable(text)]).toEqual([text, true])
  })

  test('is found wherever it stands, and the first one is named', () => {
    expect(unsaveableIn({ a: 1, b: [null, true, { c: 'fine' }], d: '\\u0000' })).toBeNull()
    expect(unsaveableIn('a\0')).toEqual([])
    expect(unsaveableIn({ a: 'fine', b: ['fine', { c: 'a\ud800' }], d: '\0' })).toEqual(['b', '1', 'c'])
    expect(unsaveableIn({ '\0': 1 })).toEqual(['\ufffd'])
    expect(unsaveableIn({ a: { 'x\ud800': {} } })).toEqual(['a', 'x\ufffd'])
    for (const nothing of [null, undefined, 0, true, {}, []]) expect(unsaveableIn(nothing)).toBeNull()
  })

  test('gets another sign in words about a value, and other words stay as they are', () => {
    expect(['\0', 'a\0b\0', '\ud800', 'a\udc00b', '\udc00\ud800', 'The end 😀'.slice(0, -1)].map(madeSaveable)).toEqual(['\ufffd', 'a\ufffdb\ufffd', '\ufffd', 'a\ufffdb', '\ufffd\ufffd', 'The end \ufffd'])
    for (const text of ['', ' \n', '😀', '\\u0000', 'It is not valid.']) expect(madeSaveable(text)).toBe(text)
  })

  test('gets another sign in the JSON of what a system says about itself, in values and in names, and all else stays', () => {
    for (const value of [{ a: 'x\0y', '\ud83d': ['\udc00\ud800', '😀\ud83d'] }, '\\\0', '"\0"', '\\\\\ud83d']) {
      const written = JSON.parse(saveableJson(value)) as unknown
      expect([written, unsaveableIn(written)]).toEqual([JSON.parse(JSON.stringify(value), (_, one: unknown) => (typeof one === 'string' ? madeSaveable(one) : typeof one === 'object' && one !== null && !Array.isArray(one) ? Object.fromEntries(Object.entries(one).map(([name, inner]) => [madeSaveable(name), inner])) : one)), null])
    }
    for (const value of ['\\u0000', '\\\\ud83d', 'C:\\ud83d\\u0000', { a: ['\u0001\n"', null, 1.5], '\\ud800': '😀' }]) expect(saveableJson(value)).toBe(JSON.stringify(value))
  })

  test('is found in a value that is deeper than a function can call itself', () => {
    let value: unknown = '\0'
    for (let depth = 0; depth < 200_000; depth++) value = [value]
    expect(unsaveableIn(value)).toHaveLength(200_000)
  })
})
