import { describe, expect, test } from 'bun:test'
import { Turns } from '../../clock/index.ts'
import type { Json } from '../../contracts/index.ts'
import { randomFrom } from '../../testing/random.ts'
import { longestStop } from '../../testing/standstill.ts'
import { canonicalInTurns, canonicalJson, inputDigest, isUsableKey, keyDigest, largeDigest, sentKey } from '../key.ts'

describe('the key of an attempt', () => {
  test('area, action and each field count, and where one ends', () => {
    const keys = [
      keyDigest('finance', 'book-refund', ['case-1', 'inv-1']),
      keyDigest('sales', 'book-refund', ['case-1', 'inv-1']),
      keyDigest('finance', 'cancel-refund', ['case-1', 'inv-1']),
      keyDigest('finance', 'book-refund', ['case-1', 'inv-2']),
      keyDigest('finance', 'book-refund', ['case-1i', 'nv-1']),
      keyDigest('finance', 'book-refund', ['case-1', 'inv-1', 'inv-1']),
      keyDigest('finance', 'book-refund', ['inv-1', 'case-1']),
      keyDigest('finance', 'book-refund', ['case-1","inv-1']),
      keyDigest('finance', 'book-refund', ['CASE-1', 'inv-1']),
    ]
    expect(new Set(keys).size).toBe(keys.length)
    expect(keyDigest('finance', 'book-refund', ['case-1', 'inv-1'])).toBe(keys[0]!)
  })

  test('another spelling of the same number is the same key, and what a system can tell apart is not', () => {
    const key = (part: string) => keyDigest('finance', 'book-refund', ['case-1', part])
    for (const part of [' INV 1', 'INV 1 ', 'INV  1', 'INV\u00a01', 'INV\t1', 'INV 1\r\n', 'I\u200bNV 1', '\ufeffINV 1', 'IN\u00adV 1', 'INV \u200b 1', 'ＩＮＶ　１', 'INV\u202e 1', 'INV 1\ufe0f']) expect([part, key(part) === key('INV 1')]).toEqual([part, true])
    expect(key('Gr\u00f6\u00dfe')).toBe(key('Gro\u0308\u00dfe'))
    const others = ['INV 1', 'inv 1', 'INV1', 'INV-1', 'INV\u20101', 'INV 01', 'INV 1.0', '\u0406NV 1', 'INV 1/']
    expect(new Set(others.map(key)).size).toBe(others.length)
  })

  test('a key with an empty field is refused: it would make different work look the same', () => {
    for (const parts of [[], [''], ['case-1', ''], ['case-1', '  \n'], ['case-1', '\u200b\ufeff'], ['case-1', 'a\0'], ['\ud83d']]) {
      expect(isUsableKey(parts)).toBe(false)
      expect(() => keyDigest('finance', 'book-refund', parts)).toThrow('a key field has no value')
    }
  })

  test('the key for the business system is the same each time and does not show the case', () => {
    const digest = keyDigest('finance', 'book-refund', ['case-of-magda', 'inv-1'])
    expect(sentKey(digest)).toBe(sentKey(digest))
    expect(sentKey(digest)).toMatch(/^nxg-[0-9a-f]{40}$/)
  })
})

describe('the digest of an input', () => {
  test('is the same when a large value is written in pieces of time', async () => {
    const names = ['b', 'a', '10', '9', 'é', '__proto__', '"', '']
    for (let story = 1; story <= 2_000; story++) {
      const random = randomFrom(story * 7_919)
      const valueOf = (depth: number): Json => {
        const kind = random.below(depth > 4 ? 5 : 10)
        if (kind < 5) return random.pick<Json>([null, true, 0, 1e21, 0.1, '', 'a"b', '\u2028', 'é', '\\'])
        const items = Array.from({ length: random.below(4) }, () => valueOf(depth + 1))
        return kind < 7 ? items : Object.fromEntries(items.map((item) => [random.pick(names), item]))
      }
      const value = valueOf(0)
      expect({ story, text: await canonicalInTurns(value, new Turns()) }).toEqual({ story, text: canonicalJson(value) })
    }
    const lines = Array.from({ length: 60_000 }, (_, i) => ({ note: `Main Street ${i}`, id: `inv-${i}`, amount: `${i}.50` }))
    let digest = ''
    const stopped = await longestStop(async () => {
      digest = await largeDigest(lines, new Turns())
    })
    expect(digest).toBe(inputDigest(lines))
    // 30 ms on a quiet machine, and 100 in one piece
    expect(stopped).toBeLessThan(250)
  })

  test('the order of names does not count, everything else does', () => {
    expect(inputDigest({ a: 1, b: { d: [1, 2], c: null } })).toBe(inputDigest({ b: { c: null, d: [1, 2] }, a: 1 }))
    const different: Json[] = [{ a: 1 }, { a: '1' }, { a: 1, b: null }, { a: [1] }, { A: 1 }, {}, [], null, '', 0, false, { a: '1.0' }, { a: '1 ' }]
    expect(new Set(different.map(inputDigest)).size).toBe(different.length)
  })

  test('no input at all, other scripts, an emoji and a name such as __proto__', () => {
    expect(canonicalJson({})).toBe('{}')
    expect(canonicalJson(JSON.parse('{"__proto__":{"x":1},"名":"退款 😀 استرداد"}'))).toBe('{"__proto__":{"x":1},"名":"退款 😀 استرداد"}')
    expect(inputDigest(JSON.parse('{"__proto__":1}'))).not.toBe(inputDigest({}))
  })

  test('what JSON does not have is refused, not written as null', () => {
    for (const value of [undefined, Number.NaN, Number.POSITIVE_INFINITY, new Date(0), () => 1, 1n, new Map()]) {
      expect(() => inputDigest({ value } as unknown as Json)).toThrow('this is not JSON')
    }
  })
})
