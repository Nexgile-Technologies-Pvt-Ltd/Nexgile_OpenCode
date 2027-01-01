import { describe, expect, test } from 'bun:test'
import { lookedFor, lookedForIn, wordForm, wordsLookedForIn } from '../index.ts'

/** PostgreSQL writes a sign above U+FFFF in another way than JavaScript. */
const inScript = (pattern: string): RegExp => new RegExp(pattern.replace(/\\U0*([0-9a-f]+?)(?=[^0-9a-f]|$)/g, '\\u{$1}'), 'u')
const patternOf = (typed: string): RegExp => inScript(lookedForIn(typed))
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
  const isFoundIn = (typed: string, text: string): boolean => wordsLookedForIn(typed).every((pattern) => inScript(pattern).test(text))
  for (const [typed, finds, not = []] of WORDS)
    test(`${JSON.stringify(typed)} finds each text that has all of them, in any order, without the signs that people leave out`, () => {
      expect(finds.filter((text) => !isFound(typed, text))).toEqual([])
      expect(not.filter((text) => isFound(typed, text))).toEqual([])
    })

  test('the patterns for a database find just the same, also in the texts of the others', () => {
    const all = [...new Set([...WORDS, ...FINDS].flatMap(([typed, finds, not = []]) => [typed, ...finds, ...not]))]
    for (const typed of all) expect([typed, all.filter((text) => isFoundIn(typed, text))]).toEqual([typed, all.filter((text) => isFound(typed, text))])
  })

  test('each sign is found by what it is compared as, and finds it', () => {
    const other: string[] = []
    for (let code = 0x21; code < 0xfffe; code++) {
      if (code >= 0xd800 && code < 0xf900) continue
      const sign = String.fromCharCode(code)
      const form = wordForm(sign)
      // a few signs of Japan and of Arabic stand for four letters and more: nobody writes names with them
      if (form === sign || form.length > 3 || /\s/.test(form + sign)) continue
      // between two letters, so that a sign that is left out is seen too
      if (!isFoundIn(`a${form}b`, `a${sign}b`) || !isFoundIn(`a${sign}b`, `a${form}b`)) other.push(`U+${code.toString(16)}`)
    }
    expect(other).toEqual([])
  })
})
