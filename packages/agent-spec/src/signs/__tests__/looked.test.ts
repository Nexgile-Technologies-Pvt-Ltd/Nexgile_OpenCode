import { describe, expect, test } from 'bun:test'
import { lookedFor, lookedForIn, wordForm } from '../index.ts'

/** PostgreSQL writes a sign above U+FFFF in another way than JavaScript. */
const patternOf = (typed: string): RegExp => new RegExp(lookedForIn(typed).replace(/\\U0*([0-9a-f]+?)(?=[^0-9a-f]|$)/g, '\\u{$1}'), 'u')
const TWO_SIGNS = 'Mu\u0308ller'
/** What is typed, what it finds, and what it does not find. */
const FINDS: Array<[typed: string, finds: string[], not?: string[]]> = [
  ['muller', ['Müller', TWO_SIGNS, 'MÜLLER', 'Frau müller-Lüdenscheidt', 'Mul\u00adler', 'Ｍｕｌｌｅｒ', 'mu\u200bller'], ['Mueller', 'Mülle', 'Mu ller']],
  ['Müller', ['Muller', TWO_SIGNS, 'MÜLLER'], ['Möller']],
  [TWO_SIGNS, ['Müller', 'muller']],
  ['strasse', ['Lange Straße', 'STRASSE', 'STRAẞE'], ['Strase']],
  ['straße', ['Strasse', 'STRASSE']],
  ['istanbul', ['İstanbul', 'ISTANBUL', 'ıstanbul']],
  ['İSTANBUL', ['istanbul', 'Istanbul']],
  ['orsted', ['Ørsted', 'ØRSTED']],
  ['Łódź', ['lodz', 'LODZ', 'Łódź']],
  ['οδος', ['ΟΔΟΣ', 'οδός', 'ΟΔΟΣΗ']],
  ['елка', ['Ёлка', 'ёлка']],
  ['ガス', ['ガス', 'ｶﾞｽ', 'カ\u3099ス'], ['カス']],
  ['한국', ['한국 서울', '한국'.normalize('NFD')]],
  ['अनुमति', ['अनुमति'], ['अनमत']],
  ['Hung Dao', ['Trần Hưng Đạo']],
  // one sign of a PDF for two or three letters, with a mark or a hint for a line break between them
  ['office', ['oﬃce', 'oﬀice', 'ofﬁce', 'of\u00adﬁce', 'OFFICE']],
  ['¨', [' ']],
  // what Word, a Mac and a PDF write in the place of the signs of a keyboard
  ["o'brien", ['O’Brien', 'O´Brien', 'O`Brien', 'OʼBrien'], ['OBrien']],
  ['d’Été', ["D'ÉTÉ", 'd´été']],
  ['jean-luc', ['Jean‑Luc', 'Jean–Luc', 'JEAN—LUC', 'Jean−Luc', 'Jean－Luc'], ['Jean Luc']],
  ['"large"', ['„large“', '“Large”', '＂large＂'], ["''large''"]],
  ['50%', ['50 % and 50%', '50％'], ['500']],
  ['a_b', ['a_b'], ['acb']],
  ['(c) [d] \\ "e" ^$ | {1} .*+?', ['(c) [d] \\ "e" ^$ | {1} .*+?'], ['c d']],
  ['.', ['a.b'], ['ab']],
  ['a b', ['a b', 'a\u00a0b'], ['ab']],
  ['👍', ['👍 done', '👍🏽'], ['👎']],
  ['', ['', 'anything']],
]

describe('what somebody looks for', () => {
  for (const [typed, finds, not = []] of FINDS)
    test(`${JSON.stringify(typed)} finds the same with and without its marks, in any letters`, () => {
      const isFound = (text: string): boolean => lookedFor(text).includes(lookedFor(typed))
      expect(finds.filter((text) => !isFound(text))).toEqual([])
      expect(not.filter(isFound)).toEqual([])
    })

  test('the pattern for a database finds just the same', () => {
    const all = [...new Set(FINDS.flatMap(([typed, finds, not = []]) => [typed, ...finds, ...not]))]
    for (const typed of all) {
      const pattern = patternOf(typed)
      expect([typed, all.filter((text) => pattern.test(text))]).toEqual([typed, all.filter((text) => lookedFor(text).includes(lookedFor(typed)))])
    }
  })

  test('the longest text that a field takes is looked for at once', () => {
    const typed = 'größenwahn und ﬁnanzen '.repeat(22).slice(0, 500)
    const text = `${'Müller und Söhne in der langen Straße 12, '.repeat(5_000)}${typed.toUpperCase()}`
    const began = performance.now()
    expect(patternOf(typed).test(text)).toBe(true)
    expect(patternOf('s'.repeat(500)).test('ß'.repeat(20_000) + 'x')).toBe(true)
    expect(patternOf(`${'f'.repeat(499)}x`).test('ﬀ'.repeat(5_000))).toBe(false)
    expect(performance.now() - began).toBeLessThan(2_000)
  })
})

/** What is typed into a search of a list, what it finds, and what it does not find. */
const WORDS: Array<[typed: string, finds: string[], not?: string[]]> = [
  ['oconnor', ['O’Connor', "O'Connor", 'O´Connor', 'O`Connor', 'OʼCONNOR', 'Oconnor'], ['O Connor', 'O-Connor']],
  ["o'connor", ['O’Connor', 'OConnor'], ['O Connor']],
  ['rules house', ['House rules', 'HOUSE\nof the rules'], ['House', 'rule house']],
  ['  gross   ä ', ['Große Ämter', 'GROSS, a'], ['Groß']],
  ['d’ete', ['L’été à Dété', "d'Été"], ['l’été']],
  ['dont', ["Don't", 'Do­n’t']],
  ['ﬁn', ['FIN', 'f­i’n'], ['fn']],
  ['محمد', ['مُحَمَّد']],
  ['مُحَمَّد', ['محمد']],
  ['שלום', ['שָׁלוֹם']],
  ['한국 서울', ['서울, 한국']],
  ['कि', ['कि'], ['का', 'क']],
  ["'", ['anything']],
  ["’ 50%", ['50 %, 50%'], ['500']],
  ['', ['', 'anything']],
  [' \t ', ['', 'anything']],
]
describe('the words of a search of a list', () => {
  const isFound = (typed: string, text: string): boolean => wordForm(typed).split(/\s+/).every((word) => wordForm(text).includes(word))
  for (const [typed, finds, not = []] of WORDS)
    test(`${JSON.stringify(typed)} finds each text that has all of them, in any order, without the signs that people leave out`, () => {
      expect(finds.filter((text) => !isFound(typed, text))).toEqual([])
      expect(not.filter((text) => isFound(typed, text))).toEqual([])
    })
})
