import { describe, expect, test } from 'bun:test'
import { Pattern, PatternError } from '../pattern.ts'

const found = (pattern: string, text: string) => {
  let work = 0
  return { is: new Pattern(pattern).test(text, (more) => (work += more)), work }
}

describe('a pattern', () => {
  test('gives the same as a regular expression of JavaScript, for 30,000 made-up pairs', () => {
    let seed = 11
    const random = (max: number) => (seed = (seed * 48_271) % 2_147_483_647) % max
    const pick = <T>(from: readonly T[]) => from[random(from.length)]!
    const single = (depth: number): string =>
      depth > 0 && random(3) === 0
        ? `(${random(2) ? '?:' : ''}${either(depth - 1)})`
        : pick(['a', 'b', 'c', '.', '\\d', '\\w', '\\s', '\\S', '\\W', '\\D', '[ab]', '[^a]', '[a-c1]', '[\\d-]', '[^\\s]', '\\.', '\\-', '1', ' ', 'é', '😀', '[😀-😂]'])
    const repeated = (depth: number) => single(depth) + pick(['', '', '', '*', '+', '?', '{2}', '{1,2}', '{0,1}', '{2,}', '{0}', '*?', '+?'])
    const sequence = (depth: number) => pick(['', '', '^']) + Array.from({ length: random(4) }, () => repeated(depth)).join('') + pick(['', '', '$'])
    const either = (depth: number): string => Array.from({ length: 1 + (random(4) === 0 ? 1 : 0) }, () => sequence(depth)).join('|')
    let yes = 0
    for (let i = 0; i < 30_000; i++) {
      const pattern = either(2)
      const text = Array.from({ length: random(8) }, () => pick(['a', 'b', 'c', '1', ' ', '.', '-', '\n', 'é', '😀', '😁'])).join('')
      const wanted = new RegExp(pattern.replaceAll('\\-', '-'), 'u').test(text)
      if (wanted) yes++
      let is: boolean
      try {
        ({ is } = found(pattern, text))
      } catch (error) {
        // "(^)*" is refused here, and means nothing in JavaScript
        expect([pattern, String(error)]).toEqual([pattern, 'Error: "^" and "$" cannot be repeated.'])
        continue
      }
      expect([pattern, text, is]).toEqual([pattern, text, wanted])
    }
    expect(yes).toBeGreaterThan(5_000)
    expect(yes).toBeLessThan(25_000)
  })

  test('of the largest length, without any repeat, is read', () => {
    expect(found('a'.repeat(500), 'a'.repeat(500)).is).toBe(true)
    expect(found('a'.repeat(500), 'a'.repeat(499)).is).toBe(false)
  })

  test('that meets more places than are kept still gives the right answer', () => {
    let seed = 5
    const text = Array.from({ length: 10_000 }, () => ((seed = (seed * 48_271) % 2_147_483_647) % 2 ? 'a' : 'b')).join('')
    const last = text.lastIndexOf('a', 10_000 - 14)
    const pattern = new Pattern('a[ab]{12}c')
    for (const [read, wanted] of [[text, false], [`${text.slice(0, last + 13)}c`, true], [text, false]] as const) expect(pattern.test(read, () => {})).toBe(wanted)
  })

  test.each([
    ['^(a+)+$', 'a'.repeat(9_999) + '!'],
    ['^(a|a)*$', 'a'.repeat(9_999) + '!'],
    ['^(a|aa)+$', 'a'.repeat(9_999) + '!'],
    ['(.*a){20}', 'b'.repeat(10_000)],
    ['.*.*.*.*.*.*=x', 'a'.repeat(10_000)],
    ['(a?){50}a{50}b', 'a'.repeat(10_000)],
    ['[ab]*a[ab]{12}c', 'ab'.repeat(5_000)],
  ])('%s, which stops other programs, is read once through the text', (pattern, text) => {
    const { is, work } = found(pattern, text)
    expect(is).toBe(false)
    expect(work).toBeLessThan(2_000_000)
  })

  test.each([
    ['(a)\\1', 'points back'], ['(?=a)', 'Looking ahead'], ['(?<!a)b', 'looking back'], ['(?<name>a)', 'names'], ['(?i)a', 'only known as'], ['\\bword', '"\\b" is not known'], ['\\p{L}', '"\\p" is not known'],
    ['a**', 'Two repeats'], ['a+{2}', 'Two repeats'], ['*a', 'nothing before it'], ['a|+', 'nothing before it'], ['(a', 'not closed'], ['a)', 'no "("'], ['[a', 'not closed'], ['[]', 'holds no character'], ['[z-a]', 'wrong way round'],
    ['[a-\\d]', 'one character on each side'], ['a{3,2}', 'wrong way round'], ['a{x}', 'number of repeats'], ['a{', 'number of repeats'], ['a}', 'for the sign'], ['^*', 'cannot be repeated'], ['a\\', 'ends with a backslash'],
    ['a{9999}', 'too many repeats'], ['((a{50}){50}){50}', 'too many repeats'], ['a'.repeat(501), 'at most 500'], ['('.repeat(40) + ')'.repeat(40), 'nested'],
  ])('%s is refused with a sentence', (pattern, hint) => {
    expect(() => new Pattern(pattern)).toThrow(PatternError)
    expect(() => new Pattern(pattern)).toThrow(hint)
  })
})
