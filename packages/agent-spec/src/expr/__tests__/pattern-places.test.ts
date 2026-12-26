/** Where a pattern fits in a text: the same places as the regular expressions of JavaScript give, but in a time that cannot run away. */
import { describe, expect, test } from 'bun:test'
import { randomFrom } from '../../testing/index.ts'
import { Pattern } from '../pattern.ts'

function placesOf(pattern: string, text: string, longest = 200, most = Infinity): string[] {
  let work = 0
  const all = new Pattern(pattern).findAll(text, longest, (more) => {
    work += more
    if (work > most) throw new RangeError('too much work')
  })
  for (;;) {
    const { done, value } = all.next()
    if (done) return value.map(([start, end]) => text.slice(start, end))
  }
}

describe('the places of a pattern', () => {
  test.each<[string, string, string[]]>([
    ['K-[0-9]{6}', 'K-123456, k-123456 and K-654321.', ['K-123456', 'K-654321']],
    ['K-[0-9]{6}', 'K-1234567 AK-123456 K-12345', []],
    ['[0-9]{3}', '123 4567 890', ['123', '890']],
    ['ab|abc|abcde', 'abcde abcd ab', ['abcde', 'ab']],
    ['a|a b', 'a b a', ['a b', 'a']],
    ['(ab)+', 'ababab ab', ['ababab', 'ab']],
    ['^x', 'x x', ['x']],
    ['x$', 'x x', ['x']],
    ['^x$', 'x', ['x']],
    ['x*', 'yy', []],
    ['', 'abc', []],
    ['#[0-9]+', 'a#12 #3', ['#12', '#3']],
    ['ü+', 'ü über üü', ['ü', 'üü']],
    ['😀.', '😀😀 😀a', ['😀😀', '😀a']],
    ['a.c', 'a\nc abc', ['abc']],
    ['a b|b c d', 'a b c d', ['a b']],
    ['.+', 'one line\nand two', ['one line', 'and two']],
  ])('%s in %j', (pattern, text, wanted) => expect(placesOf(pattern, text)).toEqual(wanted))

  test('one that is longer than allowed is none', () => {
    expect(placesOf('a+', 'aaaa', 4)).toEqual(['aaaa'])
    expect(placesOf('a+', 'aaaaa', 4)).toEqual([])
    expect(placesOf('a+', 'aaaaa aa', 4)).toEqual(['aa'])
  })
})

/** The longest place from the earliest start, by trying all of them. */
function byTrying(pattern: string, text: string): string[] {
  const whole = new RegExp(`^(?:${pattern})$`, 'su')
  const isIn = (at: number) => at > 0 && at < text.length && /[a-z0-9]/.test(text[at - 1]!) && /[a-z0-9]/.test(text[at]!)
  const found: string[] = []
  for (let start = 0; start < text.length; start++) {
    if (isIn(start)) continue
    for (let end = text.length; end > start; end--) {
      if (isIn(end) || !whole.test(text.slice(start, end))) continue
      found.push(text.slice(start, end))
      start = end - 1
      break
    }
  }
  return found
}

test('30,000 made-up patterns and texts give what trying all places gives', () => {
  let many = 0
  for (let seed = 0; seed < 30_000; seed++) {
    const { below, pick } = randomFrom(seed)
    const part = (depth: number): string => (depth === 0 || below(3) === 0 ? pick(['a', 'b', '-', ' ', '[ab]', '.', '[^a]', '[0-9]']) : pick([
      () => `${part(depth - 1)}${part(depth - 1)}`,
      () => `(?:${part(depth - 1)}|${part(depth - 1)})`,
      () => `(?:${part(depth - 1)})${pick(['*', '+', '?', '{2}', '{1,3}'])}`,
    ])())
    const pattern = part(3)
    const text = Array.from({ length: below(12) }, () => pick(['a', 'b', 'a', '-', ' ', '7'])).join('')
    const wanted = byTrying(pattern, text)
    many += wanted.length
    expect({ seed, pattern, text, places: placesOf(pattern, text) }).toEqual({ seed, pattern, text, places: wanted })
  }
  expect(many).toBeGreaterThan(10_000)
})

test('a hostile pattern in a long text is quick, or ends when the work is too much', () => {
  const start = performance.now()
  expect(placesOf('(a+)+b', 'a'.repeat(200_000))).toEqual([])
  expect(placesOf('(?:a?){30}a{30}', `${'a'.repeat(30)} `.repeat(1_000)).length).toBe(1_000)
  expect(() => placesOf('(?:-|(?:-*)*x)', '-'.repeat(300_000), 500, 20_000_000)).toThrow('too much work')
  expect(performance.now() - start).toBeLessThan(5_000)
})
