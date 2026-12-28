/** What another program has hidden in a text that it gives back. */
import { describe, expect, test } from 'bun:test'
import { hiddenIn } from '../hidden-in.ts'

const said = (text: string, changed: string) => hiddenIn(text, changed).map(({ start, end }) => text.slice(start, end))

describe('hidden in a text', () => {
  test.each([
    ['nothing', 'Two chairs.', 'Two chairs.', []],
    ['one word, and the point behind it stays', 'Write to ben@acme.test.', 'Write to [EMAIL_ADDRESS].', ['ben@acme.test']],
    ['two words that became one', 'Ask Mia Kern, please', 'Ask <PERSON>, please', ['Mia Kern']],
    ['a word in brackets', 'She (Mia) knows', 'She (***) knows', ['Mia']],
    ['a part of a word: all of it', 'The case KD-4711 is open', 'The case KD-**** is open', ['KD-4711']],
    ['a value that is left out', 'Call 0171 5550 now', 'Call now', ['0171 5550 ']],
    ['the first and the last word', 'Mia writes to Ben', '[NAME] writes to [NAME]', ['Mia', 'Ben']],
    ['several lines and signs of other scripts', 'مرحبا ليلى\n😀 Mia\n', 'مرحبا [NAME]\n😀 [NAME]\n', ['ليلى', 'Mia']],
    ['all of it', 'Mia', '***', ['Mia']],
    ['a word that was only put in', 'Two chairs', 'Two [safe] chairs', []],
    ['another space', 'Two  chairs\r\n', 'Two chairs\n', []],
  ] as Array<[string, string, string, string[]]>)('%s', (_what, text, changed, hidden) => {
    expect(said(text, changed)).toEqual(hidden)
  })

  test('nothing of a hidden word stays, wherever it stands', () => {
    const words = ['a', 'b.', '(c)', 'KD-1', 'x@y.z', 'Ä', '-', '“d”']
    let seed = 7
    const next = (most: number) => (seed = (seed * 48271) % 2147483647) % most
    for (let round = 0; round < 500; round++) {
      const all = Array.from({ length: 1 + next(12) }, () => words[next(words.length)]!)
      const isHidden = all.map((word) => /[\p{L}\p{N}]/u.test(word) && next(3) === 0)
      const text = all.join(' ')
      const places = hiddenIn(text, all.map((word, i) => (isHidden[i] ? '[X]' : word)).join(' '))
      let at = 0
      for (const [i, word] of all.entries()) {
        const letters = [...word.matchAll(/[\p{L}\p{N}]/gu)].map(({ index }) => at + index)
        if (isHidden[i]) expect(letters.every((letter) => places.some(({ start, end }) => start <= letter && letter < end))).toBe(true)
        at += word.length + 1
      }
    }
  })

  test('another text altogether is no answer', () => {
    const many = (word: string) => Array.from({ length: 1_500 }, (_, i) => `${word}${i}`).join(' ')
    expect(() => hiddenIn(many('a'), many('b'))).toThrow('gives back another text')
  })
})
