/** The parts of the search that need no database (#1994): codes in a question, and one list out of two. */
import { describe, expect, test } from 'bun:test'
import { randomFrom } from '../../testing/index.ts'
import { codesOf, hasCode, joinByRank, RANK_CONSTANT, saysSomething } from '../index.ts'

describe('two lists', () => {
  const join = (words: string[], meaning: string[], isFirst?: (hit: string) => boolean) => joinByRank({ words, meaning, keyOf: (hit) => hit, ...(isFirst && { isFirst }) })
  const order = (...args: Parameters<typeof join>) => join(...args).map(({ hit }) => hit).join('')

  test('become one, by the places in them', () => {
    // b is second and first, a is first and third
    expect(order(['a', 'b', 'c'], ['b', 'd', 'a'])).toBe('badc')
    const [first] = join(['a', 'b'], ['b'])
    expect(first).toEqual({ hit: 'b', by: 'both', inWords: 2, inMeaning: 1, score: 1 / (RANK_CONSTANT + 2) + 1 / (RANK_CONSTANT + 1) })
  })
  test('with nothing in one of them, or in both', () => {
    expect(order(['a', 'b'], [])).toBe('ab')
    expect(order([], ['a', 'b'])).toBe('ab')
    expect(join([], [])).toEqual([])
    expect(join(['a'], [])[0]).toMatchObject({ by: 'words', inWords: 1, inMeaning: null })
    expect(join([], ['a'])[0]).toMatchObject({ by: 'meaning', inWords: null, inMeaning: 1 })
  })
  test('with the same score: what the words found comes first, each time again', () => {
    expect(order(['a', 'b'], ['c', 'd'])).toBe('acbd')
    expect(order(['a', 'b'], ['b', 'a'])).toBe('ab')
    for (let i = 0; i < 5; i++) expect(order(['a', 'b', 'c'], ['d', 'e', 'f'])).toBe('adbecf')
  })
  test('with a hit twice in one list count its first place', () => {
    expect(join(['a', 'a', 'b'], ['b', 'b'])).toEqual([
      { hit: 'b', by: 'both', inWords: 3, inMeaning: 1, score: 1 / 63 + 1 / 61 },
      { hit: 'a', by: 'words', inWords: 1, inMeaning: null, score: 1 / 61 },
    ])
  })
  test('what has the code comes first, whatever its places are', () => {
    expect(order(['a', 'b', 'c'], ['a', 'b'], (hit) => hit === 'c')).toBe('cab')
  })
  test('what has little of the question comes behind whatever the meaning found, and is not lost', () => {
    const joined = (words: string[], meaning: string[], faint: string) => joinByRank({ words, meaning, keyOf: (hit) => hit, isFaint: (hit) => faint.includes(hit) })
    const orderOf = (...args: Parameters<typeof joined>) => joined(...args).map(({ hit }) => hit).join('')
    expect(orderOf(['a', 'b'], ['c', 'd', 'e'], 'ab')).toBe('cdeab')
    // in both lists, it stays where its meaning is
    expect(orderOf(['a', 'b'], ['c', 'b', 'd'], 'ab')).toBe('cbda')
    // the first one that says something counts as a first one, and its place is told as it was
    expect(joined(['a', 'b'], ['c'], 'a')[0]).toEqual({ hit: 'b', by: 'words', inWords: 2, inMeaning: null, score: 1 / 61 })
    // nothing was found by meaning: then the words alone decide, as always
    expect(orderOf(['a', 'b', 'c'], [], 'a')).toBe('abc')
  })
  test('any two lists: nothing is lost, nothing is there twice, and what is above in both is above', () => {
    const random = randomFrom(7)
    for (let i = 0; i < 300; i++) {
      const all = [...'abcdefghij']
      const [words, meaning] = [random.shuffle(all).slice(0, random.below(11)), random.shuffle(all).slice(0, random.below(11))]
      const joined = join(words, meaning)
      expect(joined.map(({ hit }) => hit).toSorted()).toEqual([...new Set([...words, ...meaning])].toSorted())
      const place = (hit: string) => joined.findIndex((one) => one.hit === hit)
      for (const a of words) for (const b of words) if (words.indexOf(a) < words.indexOf(b) && meaning.includes(a) && meaning.includes(b) && meaning.indexOf(a) < meaning.indexOf(b)) expect(place(a)).toBeLessThan(place(b))
    }
  })
})

describe('codes', () => {
  test('are seen in a question', () => {
    const all: Array<[string, string[]]> = [
      ['What does P-20 cost?', ['p-20']], ['ERR_4711 and SKU12', ['err_4711', 'sku12']], ['Rechnung 2026-0417', ['2026-0417']], ['v2.4', ['v2.4']], ['ABC.12/7', ['abc.12/7']], ['P‑20 and p–20', ['p-20']],
      ['a 30-day limit in 2026, 2nd try, 80 euros, 10-20 days, 2026-12', []], ['follow-up e-mail', []], ['', []], ['１２３', []],
    ]
    for (const [question, codes] of all) expect({ question, codes: codesOf(question) }).toEqual({ question, codes })
  })
  test('are in a text only as a whole', () => {
    for (const text of ['The pump P-20.', 'p-20', '(P‑20)', 'P-20/P-21']) expect({ text, has: hasCode(text, ['p-20']) }).toEqual({ text, has: true })
    for (const text of ['P-200', 'XP-20', 'P-2', 'P 20', '']) expect({ text, has: hasCode(text, ['p-20']) }).toEqual({ text, has: false })
    expect(hasCode('anything', [])).toBe(false)
    expect(hasCode('P-200 and P-20', ['p-20'])).toBe(true)
  })
  test('alone say nothing that could be compared by its meaning', () => {
    for (const question of ['P-20', 'P-20, P-21', '2026-0417', '4711', '???', '']) expect({ question, says: saysSomething(question) }).toEqual({ question, says: false })
    for (const question of ['P-20 warranty', 'Garantie', '保証', 'どれ']) expect({ question, says: saysSomething(question) }).toEqual({ question, says: true })
  })
})
