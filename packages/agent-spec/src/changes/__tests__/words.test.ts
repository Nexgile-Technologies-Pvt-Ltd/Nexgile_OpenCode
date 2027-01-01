import { describe, expect, test } from 'bun:test'
import { pick, randomFrom } from '../../files/__tests__/random.ts'
import { changedWords } from '../index.ts'

const says = (before: string, after: string) => changedWords(before, after).map(({ kind, text }) => `${{ same: ' ', removed: '-', added: '+' }[kind]}${text}`)
const side = (pieces: ReturnType<typeof changedWords>, kind: 'removed' | 'added') => pieces.filter((piece) => piece.kind === 'same' || piece.kind === kind).map(({ text }) => text).join('')

describe('the words that changed', () => {
  test('one word, a sign, a line', () => {
    expect(says('Never promise anything.', 'Always promise anything.')).toEqual(['-Never', '+Always', '  promise anything.'])
    expect(says('At most 500 euros', 'At most 800 euros')).toEqual([' At most ', '-500', '+800', '  euros'])
    expect(says('One.\nTwo.', 'One.\n\nTwo.')).toEqual([' One.', '-\n', '+\n\n', ' Two.'])
    expect(says('', 'New.')).toEqual(['+New.'])
    expect(says('Same.', 'Same.')).toEqual([' Same.'])
    expect(changedWords('', '')).toEqual([])
  })
  test('a number is one word, with its points and commas', () => {
    expect(says('It costs 89.90 EUR.', 'It costs 79.90 EUR.')).toEqual([' It costs ', '-89.90', '+79.90', '  EUR.'])
    expect(says('1.250,00 am 3.1., um 14:30', '1.350,00 am 3.1., um 14:45')).toEqual(['-1.250,00', '+1.350,00', '  am 3.1., um ', '-14:30', '+14:45'])
    // the end of a sentence is none of it, and a name with digits is a word as before
    expect(says('At most 5.', 'At most 6.')).toEqual([' At most ', '-5', '+6', ' .'])
    expect(says('v1.2 and A-10', 'v1.3 and A-11')).toEqual([' v1.', '-2', '+3', '  and A-', '-10', '+11'])
  })
  test('words beside each other are one change', () => {
    expect(says('Ask the head of finance first.', 'Ask a person first.')).toEqual([' Ask ', '-the head of finance', '+a person', '  first.'])
  })
  test('scripts without spaces, accents and signs of two code units', () => {
    expect(says('退款需要批准', '退款不需要批准')).toEqual([' 退款', '+不', ' 需要批准'])
    expect(says('Prüfe die Rechnung', 'Prüfe die Rechnungen')).toEqual([' Prüfe die ', '-Rechnung', '+Rechnungen'])
    expect(says('Good 😀 day', 'Good 😁 day')).toEqual([' Good ', '-😀', '+😁', '  day'])
  })
  test('one word inside 20,000 characters, at once', () => {
    const text = (word: string) => Array.from({ length: 3_300 }, (_, index) => (index === 1_700 ? word : `w${index}`)).join(' ').slice(0, 20_000)
    const start = performance.now()
    const pieces = changedWords(text('always'), text('never'))
    expect(performance.now() - start).toBeLessThan(100)
    expect(pieces.map(({ kind }) => kind)).toEqual(['same', 'removed', 'added', 'same'])
    expect(pieces.slice(1, 3).map(({ text }) => text)).toEqual(['always', 'never'])
  })
  test('two long texts with nothing in common are one piece each, in time', () => {
    const text = (letter: string) => Array.from({ length: 3_000 }, (_, index) => `${letter}${index}`).join('.')
    const start = performance.now()
    const pieces = changedWords(text('a'), text('b'))
    expect(performance.now() - start).toBeLessThan(1_000)
    expect(pieces.map(({ kind }) => kind)).toEqual(['removed', 'added'])
  })
  test('the pieces always make both texts again', () => {
    const words = ['a', 'b', ' ', '\n', '  ', '.', '退', 'ü', '😀', 'word', '\t', '\u0301', '-', '"', 'ไ']
    for (let seed = 1; seed <= 500; seed++) {
      const random = randomFrom(seed)
      const make = () => Array.from({ length: random(40) }, () => pick(random, words)).join('')
      const [before, after] = [make(), make()]
      const pieces = changedWords(before, after)
      expect([side(pieces, 'removed'), side(pieces, 'added')]).toEqual([before, after])
    }
  })
})
