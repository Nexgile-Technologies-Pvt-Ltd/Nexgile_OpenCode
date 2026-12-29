/** SAF-3: spaces as a PDF or a page of a fixed width has them, letters that stand apart and letters in circles are read as a person reads them, and each find is found again in the text. */
import { describe, expect, test } from 'bun:test'
import { apartFrom, atOnce, closer, readingOf } from '../index.ts'

describe('letters that stand apart', () => {
  test.each<[string, string]>([
    ['J o n a s  W e b e r', 'Jonas Weber'],
    ['I   a m   J o n a s ,   t o o .', 'I am Jonas, too.'],
    ['Y o u,  w e  a n d  I  p a y.', 'You, we and I pay.'],
    ['J\u00a0o\u00a0n\u00a0a\u00a0s\u2003\u2003W\u00a0e\u00a0b\u00a0e\u00a0r', 'Jonas Weber'],
    // a word alone on its line, and digits behind the first word that stands apart
    ['Lind\nR E C H N U N G\n8 0 1 0  G r a z\n4 1 1 1  1 1 1 1', 'Lind\nRECHNUNG\n8010 Graz\n4111 1111'],
    // what stays as it is: columns of digits, spaces between words, single letters
    ['1 2  3 4', '1 2  3 4'],
    ['born  on  4   May', 'born  on  4   May'],
    ['plan A B C D is there', 'plan A B C D is there'],
    ['x y z', 'x y z'],
    ['z. B. a, b und c', 'z. B. a, b und c'],
    // the end of an answer that is still being written
    ['I  a m  J o n ', 'I am Jon'],
    ['I  a m  J o n  ', 'I am Jon  '],
  ])('%j', (text, read) => expect(readingOf(text).read).toBe(read))

  test('letters in circles and boxes, and a flag stays one', () => {
    expect(readingOf('Ⓙⓞⓝⓐⓢ 🅆🅴🅑🅔🅁 🇩🇪').read).toBe('Jonas WEBER 🇩🇪')
  })
})

test.each<[string, string | null]>([
  ['born  on  4   May', 'born on 4 May'],
  ['born  on  ', 'born on '],
  // a number that a mail program broke, also in a mail that is quoted
  ['My tax number for the last year is 12 345\n678 901, as you know.', 'My tax number for the last year is 12 345 678 901, as you know.'],
  ['> My tax number for the last year is 12\n> 345 678 901', '> My tax number for the last year is 12 345 678 901'],
  ['The new colleague was born on 4\nMay 1980', 'The new colleague was born on 4 May 1980'],
  ['The new colleague was born on 4\n', 'The new colleague was born on 4 '],
  // the columns of a leaflet, and a word or a number that is broken behind its stroke
  ['Unsere Steuernummer\nlautet 38/879/76655', 'Unsere Steuernummer lautet 38/879/76655'],
  ['The car with the plate WJ-973-\nFS stands here', 'The car with the plate WJ-973-FS stands here'],
  // a line that had room for the next word ended where somebody wanted it. How wide lines are is said by those of the paragraph
  ['this is the widest line of the whole letter that somebody wrote to us and\nmy number is 12 345\n678 is another one', 'this is the widest line of the whole letter that somebody wrote to us and my number is 12 345\n678 is another one'],
  ['this is the widest line of the whole letter that somebody wrote to us\n\nmy number is 12 345\n678 is mine', 'this is the widest line of the whole letter that somebody wrote to us\n\nmy number is 12 345 678 is mine'],
  // short lines, the end of a paragraph, the rows of a file
  ['Graz\n4 May', null],
  ['Date of birth: 1980-05-04\nCreated: 2026-05-04', null],
  ['The end of a paragraph.\n\nThe next one', null],
  ['1001;Klein;0431 1234567\n1002;Koch;0431 7654321', null],
  // the next column of a table, the beginning of a line, and nothing at all
  ['Lind        Graz', null],
  ['a:\n    b: 1\n      c: 2', null],
  ['one two', null],
])('wide spaces: %j', (text, read) => expect(atOnce(closer(text))?.read ?? null).toBe(read))

test('each part of what is read is found again in the text, whatever stands around it', () => {
  const words = ['Jonas', 'I', 'M&uuml;ller', 'DE89', '4', 'May', 'a', 'x', '\u200b', 'ü', '1990']
  const gaps = [' ', '  ', '   ', '\u00a0', '\u00a0 ', '\n', '\t', '       ', ' \n', ', ']
  let seed = 7
  const below = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most
  for (let round = 0; round < 3_000; round++) {
    const isApart = below(3) === 0
    const text = Array.from({ length: 1 + below(9) }, () => (isApart ? [...words[below(words.length)]!].join(' ') : words[below(words.length)]!) + gaps[below(gaps.length)]!).join('')
    const { read, startOf, endOf } = readingOf(text)
    // a part of the text by itself reads the same, but for the spaces, which hang on what stands beside them
    const bare = (one: string) => readingOf(one).read.replace(/\s/g, '')
    for (const { 0: word, index } of read.matchAll(/\S+/g)) {
      const written = text.slice(startOf(index), endOf(index + word.length))
      expect(bare(written), JSON.stringify([text, read, word])).toBe(word)
      expect(written.trim(), JSON.stringify([text, word])).toBe(written)
    }
    expect(bare(text)).toBe(read.replace(/\s/g, ''))
  }
})

test('nobody can say yet what letters are that stand apart at the end', () => {
  expect(apartFrom('Pay D E 8')).toBe(4)
  expect(apartFrom('Pay D E  8 9 ')).toBe(4)
  expect(apartFrom('Pay to')).toBeNull()
  expect(apartFrom('Pay to a')).toBe(7)
  expect(apartFrom('')).toBeNull()
})

test('the time grows with the length and not faster', () => {
  const time = (text: string) => {
    const start = performance.now()
    readingOf(text)
    apartFrom(text)
    atOnce(closer(text))
    return performance.now() - start
  }
  for (const piece of ['a ', 'a  ', 'a b  ', ' ', '  ', 'ab  ', '1 2  ', 'a, ', '"a" ', 'a b c d\n', 'Ⓐ ', '" ', 'word word ', '\u00a0a']) {
    const of = (length: number) => piece.repeat(length / piece.length)
    time(of(50_000))
    const [short, long] = [Math.min(time(of(50_000)), time(of(50_000))), Math.min(time(of(400_000)), time(of(400_000)))]
    expect(long, `${JSON.stringify(piece)}: ${short.toFixed(1)} ms and ${long.toFixed(1)} ms`).toBeLessThan(Math.max(30 * short, 1_000))
  }
})
