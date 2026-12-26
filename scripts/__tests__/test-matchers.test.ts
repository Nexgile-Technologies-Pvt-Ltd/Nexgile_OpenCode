/** `toMatchObject` and `toEqual` with values that Bun 1.4.5 does not compare (scripts/test-matchers.ts). `bun test` in the root of the repository loads it for every test. */
import { describe, expect, test } from 'bun:test'

const headers = (value: string): Headers => new Headers({ a: value })
const PAIRS: Array<[what: string, one: unknown, same: unknown, other: unknown]> = [
  ['a time', new Date(1), new Date(1), new Date(2)],
  ['a map', new Map([['a', 1]]), new Map([['a', 1]]), new Map([['a', 2]])],
  ['a set', new Set([1]), new Set([1]), new Set([2])],
  ['a pattern', /a/, /a/, /a/i],
  ['an error', new Error('gone'), new Error('gone'), new Error('there')],
  ['headers', headers('1'), headers('1'), headers('2')],
  ['the parameters of an address', new URLSearchParams('a=1'), new URLSearchParams('a=1'), new URLSearchParams('a=2')],
]

describe.each(PAIRS)('%s in toMatchObject', (_, one, same, other) => {
  test('is compared, wherever it stands', () => {
    for (const around of [(value: unknown) => ({ value }), (value: unknown) => [{ list: [value] }], (value: unknown) => ({ deep: { value }, more: 1 })]) {
      expect(around(one)).toMatchObject(around(same))
      expect(around(one)).not.toMatchObject(around(other))
      expect(() => expect(around(one)).toMatchObject(around(other))).toThrow()
      expect(() => expect(around(one)).not.toMatchObject(around(same))).toThrow()
    }
  })

  test('is not the same as nothing, as a text, or as something else', () => {
    for (const received of [null, undefined, 'a', 1, {}]) expect({ value: received }).not.toMatchObject({ value: one })
  })

  test('in what a promise gives', async () => {
    await expect(Promise.resolve({ value: one })).resolves.toMatchObject({ value: same })
    await expect(Promise.resolve({ value: one })).resolves.not.toMatchObject({ value: other })
  })
})

test('everything else in toMatchObject is as before', () => {
  expect({ at: new Date(1), more: 1 }).toMatchObject({ at: expect.any(Date) })
  expect({ at: new Date(1), id: 'a-1' }).toMatchObject({ id: expect.stringMatching(/^a-/) })
  expect({ a: { b: 1, c: 2 } }).toMatchObject({ a: { b: 1 } })
  expect({ a: { b: 1, c: 2 } }).not.toMatchObject({ a: { b: 2 } })
  expect({ a: [1, 2] }).not.toMatchObject({ a: [1] })
  const round: Record<string, unknown> = { at: new Date(1) }
  round.self = round
  expect(round).toMatchObject(round)
  // An object is not changed by being compared
  const expected = { list: [{ at: new Date(1) }] }
  expect({ list: [{ at: new Date(1) }] }).toMatchObject(expected)
  expect(expected.list[0]!.at).toBeInstanceOf(Date)
})

describe('entries that are undefined at the end of a list', () => {
  const PAIRS: Array<[one: unknown[], other: unknown[]]> = [[[1, undefined], [1]], [[undefined], []], [[1, undefined, undefined], [1, undefined]], [[1, , ], [1]]]
  const AROUND: Array<(list: unknown[]) => unknown> = [(list) => list, (list) => ({ list, more: 1 }), (list) => [[], { deep: { list } }], (list) => new Map([['list', list]])]

  test('make another list for toEqual, wherever it stands', () => {
    for (const around of AROUND) {
      for (const [one, other] of PAIRS) {
        for (const [received, expected] of [[one, other], [other, one]] as const) {
          expect(around(received)).not.toEqual(around(expected))
          expect(() => expect(around(received)).toEqual(around(expected))).toThrow()
          expect(around(received)).toEqual(around([...received]))
          expect(() => expect(around(received)).not.toEqual(around([...received]))).toThrow()
        }
      }
    }
  })

  test('in what a promise gives', async () => {
    const later = <T>(value: T, isRight = true): Promise<T> => new Promise((resolve, reject) => setTimeout(() => (isRight ? resolve(value) : reject(value)), 1))
    await expect(later([1])).resolves.toEqual([1])
    await expect(later([1, undefined])).resolves.not.toEqual([1])
    await expect((async () => expect(later([1, undefined])).resolves.toEqual([1]))()).rejects.toThrow()
    await expect(later([1, undefined], false)).rejects.not.toEqual([1])
  })

  test('everything else in toEqual is as before', () => {
    expect({ a: 1, b: undefined }).toEqual({ a: 1 })
    expect([1, , 2]).toEqual([1, undefined, 2])
    expect({ list: [1, undefined], at: new Date(1) }).toEqual({ list: expect.any(Array), at: new Date(1) })
    expect([1, 2, undefined]).toEqual(expect.arrayContaining([2, 1]))
    expect([{ a: 1 }]).not.toEqual([{ a: 2 }])
    expect(() => expect([1, 2]).toEqual([1])).toThrow()
    const round: unknown[] = [1]
    round.push(round)
    const other: unknown[] = [1]
    other.push(other)
    expect(round).toEqual(other)
  })
})
