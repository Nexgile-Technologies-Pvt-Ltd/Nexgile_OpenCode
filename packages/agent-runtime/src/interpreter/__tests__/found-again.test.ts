import { describe, expect, test } from 'bun:test'
import { randomFrom } from '../../testing/random.ts'
import { foundAgain } from '../found-again.ts'

const of = (...values: string[]) => foundAgain(values.map((value, at) => ({ value, sign: `[${at + 1}]` })))

describe('values that are found again in a text', () => {
  test('every one of them, wherever it stands and however it is written', () => {
    expect(of('DE12', 'jo@acme.test').signed('Pay de12, not DE13. Write to Jo@ACME.test or jo@acme.testde12')).toBe('Pay [1], not DE13. Write to [2] or [2][1]')
    expect(of('a.c', '$&').signed('abc a.c $& $1')).toBe('abc [1] [2] $1')
    expect(of('ab').isIn('xxAB')).toBeTrue()
    expect(of('ab').isIn('xxA B')).toBeFalse()
  })
  test('the longer one counts where two begin, and nothing is found inside a sign that was just written', () => {
    expect(of('12', '1234', '1').signed('1234 12 1 2')).toBe('[2] [1] [3] 2')
    expect(of('AB', '1').signed('ab')).toBe('[1]')
  })
  test('no value, an empty one, and a text that is shorter than every value', () => {
    expect(of().signed('abc')).toBe('abc')
    expect(of('').signed('abc')).toBe('abc')
    expect(of('', 'b').signed('abc')).toBe('a[2]c')
    expect(of('abcd').signed('abc')).toBe('abc')
    expect(of('abc').isIn('')).toBeFalse()
  })
  test('letters of every language, also those whose length changes with their size', () => {
    expect(of('Straße 1').signed('in der STRAẞE 1!')).toBe('in der [1]!')
    expect(of('ΝΙΚΟΣ').signed('ο Νικος, ο νικοσ')).toBe('ο [1], ο [1]')
    expect(of('İzmir').signed('😀 İZMİR İzmir ızmir')).toBe('😀 İZMİR [1] ızmir')
    expect(of('😀 Jo').signed('Hi 😀 JO😀')).toBe('Hi [1]😀')
  })
  test('it finds what a pattern without capital letters finds, in 2,000 made-up texts', () => {
    const random = randomFrom(7)
    const letters = ['a', 'B', 'ſ', 's', 'K', 'k', 'σ', 'ς', 'Σ', 'é', 'É', '1', ' ', '😀', 'İ', 'ß', 'ẞ']
    const text = (most: number) => Array.from({ length: 1 + random.below(most) }, () => random.pick(letters)).join('')
    for (let round = 0; round < 2_000; round++) {
      const [value, whole] = [text(3), text(12)]
      expect([value, whole, foundAgain([{ value, sign: '#' }]).signed(whole)]).toEqual([value, whole, whole.replace(new RegExp(value, 'giu'), '#')])
    }
  })
  test('10,000 values in 10,000 texts take no minutes', () => {
    const accounts = Array.from({ length: 10_000 }, (_, at) => `DE${String(at * 7919).padStart(20, '0')}`)
    const from = performance.now()
    const all = of(...accounts)
    expect(accounts.every((one, at) => all.signed(`Pay to ${one} today`) === `Pay to [${at + 1}] today`)).toBeTrue()
    expect(performance.now() - from).toBeLessThan(5_000)
  })
})
