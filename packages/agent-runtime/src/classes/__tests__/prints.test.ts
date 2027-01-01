import { describe, expect, test } from 'bun:test'
import { MOST_PRINTS, printsOf, textsIn } from '../prints.ts'

const word = (n: number): string => `w${(n * 7919) % 100_003}`
const textOf = (from: number, count: number): string => Array.from({ length: count }, (_, i) => word(from + i)).join(' ')
const share = (a: string, b: string): boolean => {
  const known = new Set(printsOf([a]))
  return printsOf([b]).some((print) => known.has(print))
}

describe('a part of a text is known again', () => {
  const plan = textOf(0, 2_000)

  test('16 words in a row, wherever they stand in it', () => {
    for (let from = 0; from <= 2_000 - 16; from += 7) expect({ from, isFound: share(plan, `Look at this: ${textOf(from, 16)} What do you think?`) }).toEqual({ from, isFound: true })
  })
  test('with other lines, signs, letters and quotation marks', () => {
    const part = textOf(300, 20).split(' ')
    expect(share(plan, part.map((one, i) => (i % 5 === 4 ? `${one.toUpperCase()},\n> ` : `${one}  `)).join(''))).toBe(true)
  })
  test('a sentence of 11 words is not, and neither is another text', () => {
    expect(printsOf([textOf(300, 11)])).toEqual([])
    expect(share(plan, textOf(50_000, 500))).toBe(false)
  })
  test('the exact length: 12 words that stand alone are one part, and an empty text has none', () => {
    expect(printsOf([textOf(0, 12)])).toHaveLength(1)
    expect(printsOf(['', '   ', '…'])).toEqual([])
  })
  test('about one part for three words, and never more than the most', () => {
    const count = printsOf([plan]).length
    expect(count).toBeGreaterThan(550)
    expect(count).toBeLessThan(850)
    expect(printsOf([textOf(0, 99_000)]).length).toBeLessThanOrEqual(MOST_PRINTS)
  })
  test('texts wherever they stand in a value', () => {
    expect([...textsIn({ a: ['one', { b: 'two' }], c: 3, d: null, e: true })].sort()).toEqual(['one', 'two'])
    expect([...textsIn('alone')]).toEqual(['alone'])
  })
})
