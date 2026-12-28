/** The texts of a value as the parts that a service takes, and a place in a part back in its text. */
import { describe, expect, test } from 'bun:test'
import { inTexts, partsOf } from '../parts.ts'
import { Times } from '../times.ts'

describe('parts', () => {
  test('short texts go together, and a text without a letter or a number is nothing to look at', () => {
    expect(partsOf(['One', '   ', '…', 'Two', '3'], 100).map(({ text }) => text)).toEqual(['One\nTwo\n3'])
    expect(partsOf([], 100)).toEqual([])
    expect(partsOf(['', '--'], 100)).toEqual([])
  })

  test('for any texts: no part is too long, nothing is left out, each place comes back, and what stands on a border is whole in one part', () => {
    let seed = 11
    const next = (most: number) => (seed = (seed * 48271) % 2147483647) % most
    const words = ['a', 'blue', 'Straßenbahn', '😀', '\n', 'x'.repeat(30), '12', 'ليلى', '😀'.repeat(30)]
    for (let round = 0; round < 400; round++) {
      const texts = Array.from({ length: next(6) }, () => Array.from({ length: next(40) }, () => words[next(words.length)]!).join(' '))
      const longest = 40 + next(60)
      const parts = partsOf(texts, longest)
      const seen = texts.map((text) => new Array<boolean>(text.length).fill(false))
      for (const part of parts) {
        expect(part.text.length).toBeLessThanOrEqual(longest)
        expect(part.text.isWellFormed()).toBe(true)
        for (const { text, start, end } of inTexts(part, 0, part.text.length)) seen[text]!.fill(true, start, end)
        for (const { text, from, at, length } of part.pieces) expect(part.text.slice(at, at + length)).toBe(texts[text]!.slice(from, from + length))
      }
      texts.forEach((text, i) => {
        if (!/[\p{L}\p{N}]/u.test(text)) return
        expect(seen[i]!.every(Boolean)).toBe(true)
        // a value of up to a quarter of a part
        for (let at = 0; at + 9 <= text.length; at += 5) expect(parts.some(({ pieces }) => pieces.some((piece) => piece.text === i && piece.from <= at && at + 9 <= piece.from + piece.length))).toBe(true)
      })
    }
  })

  test('a place over the end of a text is a place in both', () => {
    const [part] = partsOf(['Mia', 'Kern'], 100)
    expect(inTexts(part!, 1, 6)).toEqual([{ text: 0, start: 1, end: 3 }, { text: 1, start: 0, end: 2 }])
    expect(inTexts(part!, 3, 4)).toEqual([])
  })
})

test('the time in the middle of the last hundred: one slow answer changes nothing, and old ones are forgotten', () => {
  const times = new Times()
  expect(times.middleOf('a')).toBeNull()
  for (const ms of [80, 9_000, 84.4]) times.add('a', ms)
  expect([times.middleOf('a'), times.middleOf('b')]).toEqual([84, null])
  for (let i = 0; i < 100; i++) times.add('a', 20)
  expect(times.middleOf('a')).toBe(20)
})
