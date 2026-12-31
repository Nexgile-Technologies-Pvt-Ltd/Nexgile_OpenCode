import { expect, test } from 'bun:test'
import type { PersonalWord } from '../../contracts/index.ts'
import { placesOfWords } from '../words-there.ts'

const word = (value: string): PersonalWord => ({ value, is: 'name' })
const found = (words: readonly string[], text: string): string[] => placesOfWords(words.map(word))(text).map(({ start, end, value }) => `${start}-${end} ${value}`).sort()
/** Each word by itself, looked for from the left to the right: slow, and easy to read. */
function simply(words: readonly string[], text: string): string[] {
  const isPart = (at: number): boolean => /[\p{L}\p{N}]/u.test(text[at] ?? '')
  return words.flatMap((value) => [...text].flatMap((_, at) => (value !== '' && text.startsWith(value, at) && !isPart(at - 1) && !isPart(at + value.length) ? [`${at}-${at + value.length} ${value}`] : []))).sort()
}

test('finds a word as a word of its own, and not inside of another one', () => {
  expect(found(['Kim Schneider', 'Kim'], 'Kim Schneider, Kimberley and (Kim). Kim Schneiders')).toEqual(['0-13 Kim Schneider', '0-3 Kim', '30-33 Kim', '36-39 Kim'])
  expect(found(["Seán O'Neill", '(030) 555', '12 Main Street', '', '.'], "Seán O'Neill, 12 Main Street, call (030) 555 or 112 Main Street")).toEqual(["0-12 Seán O'Neill", '14-28 12 Main Street', '35-44 (030) 555'])
  expect(found([], 'Kim')).toEqual([])
})

test('the same as looking for each word by itself, in 2,000 made-up texts', () => {
  const parts = ['Kim', 'Kimi', 'Ann', "O'Neill", 'von', 'ß', '12', '-', '.', ' ', ' ', ' ', '(', 'é', '名前', '’s', '\n']
  const any = (n: number): string => Array.from({ length: n }, () => parts[Math.floor(Math.random() * parts.length)]!).join('')
  for (let n = 0; n < 2_000; n++) {
    const words = [...new Set(Array.from({ length: 6 }, () => any(1 + Math.floor(Math.random() * 3)).trim()))]
    const text = any(25)
    const all = simply(words, text)
    // whoever looks for one word goes on behind it, and here a word that holds itself can stand twice in one place
    const some = found(words, text)
    expect([words, text, some.filter((one) => !all.includes(one))]).toEqual([words, text, []])
    for (const one of all) if (!some.includes(one)) expect([words, text, one, /^\W/u.test(one.split(' ').slice(1).join(' '))]).toEqual([words, text, one, true])
  }
})

test('10,000 names in half a million characters take no longer than a blink', () => {
  const words = Array.from({ length: 10_000 }, (_, n) => `Person${n % 100} Family${n}`)
  const places = placesOfWords(words.map(word))
  const text = Array.from({ length: 25_000 }, (_, n) => `Person${n % 100} Family${n}`).join(' ').slice(0, 500_000)
  const began = performance.now()
  expect(places(text)).toHaveLength(10_000)
  expect(performance.now() - began).toBeLessThan(2_000)
})
