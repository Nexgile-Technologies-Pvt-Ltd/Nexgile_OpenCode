/** What an agent reads of a page that was recognised, and what it hears about the rest. */
import { describe, expect, test } from 'bun:test'
import { isUnclear, type KeptPage, linesOf, type PageOfFile, textOfPages } from '../index.ts'
import { pageOf } from './support.ts'

const read = (page: number, content: KeptPage, change: Partial<PageOfFile> = {}): PageOfFile => {
  const words = content.lines.flat(2)
  return { page, state: 'read', why: null, words: words.length, unsure: words.filter(({ isSure }) => !isSure).length, certainty: content.certainty, content, ...change }
}
const none = (page: number, state: 'blank' | 'failed'): PageOfFile => ({ page, state, why: state === 'failed' ? 'too_much' : null, words: 0, unsure: 0, certainty: 0, content: null })

test('a line of a table keeps its cells, and names the words that are not sure', () => {
  expect(linesOf(pageOf('Position | Article | Delivered', '1 | Seal ring | 118?', 'Sum 640.00? EUR?'))).toEqual(['Position | Article | Delivered', '1 | Seal ring | 118 [not sure: 118]', 'Sum 640.00 EUR [not sure: 640.00, EUR]'])
})

describe('the text of a file', () => {
  test('of one picture has no page, and says how much of it is sure', () => {
    const { parts, notes, unclear } = textOfPages([read(1, pageOf('Delivery note 7731', 'Pump 3?'))], true)
    expect([...parts]).toEqual([[1, [{ place: '', text: 'Delivery note 7731\nPump 3 [not sure: 3]' }]]])
    expect(notes).toEqual(['This is a picture, and a program has read the text in it: 5 words, 1 of them not sure. Behind a line stand its words that are not sure. Do not rely on such a word: compare it with something else, or say that a person has to look.'])
    expect(unclear).toEqual([])
    expect(textOfPages([read(1, pageOf('Hello'))], true).notes).toEqual(['This is a picture, and a program has read the text in it: 1 word, all of them sure.'])
  })

  test('of several pages says of each what became of it', () => {
    const badly = pageOf('a? b? c d')
    const { parts, notes, unclear } = textOfPages([read(2, pageOf('Invoice 4711')), none(3, 'blank'), read(4, badly), read(5, pageOf('Sum 12.00')), none(6, 'failed'), read(7, pageOf('all is sure'), { certainty: 40 })], false)
    expect([...parts].map(([page, [part]]) => [page, part!.place, part!.text])).toEqual([[2, 'Page 2', 'Invoice 4711'], [5, 'Page 5', 'Sum 12.00']])
    expect(unclear).toEqual([4, 7])
    expect(notes).toEqual([
      'The pages 2, 5 are pictures, and a program has read the text in them: 4 words, all of them sure.',
      'The pages 4, 7 cannot be read for sure, because of handwriting or a bad picture. Say so when you need what stands there, and do not guess it.',
      'Page 6 is a picture and was not read: it took too long or too much memory, or it is damaged. What stands there is not known.',
    ])
  })

  test('is cut into parts of a size that a search and a person can use, and no line is cut', () => {
    const lines = Array.from({ length: 200 }, (_, i) => `Line ${i} of a long page that somebody has scanned`)
    const [own] = textOfPages([read(1, pageOf(...lines))], false).parts.values()
    expect(own!.length).toBeGreaterThan(4)
    expect(own!.every(({ text, place }) => text.length <= 1_600 && place === 'Page 1')).toBe(true)
    expect(own!.map(({ text }) => text).join('\n').split('\n')).toEqual(lines)
  })

  test('that nobody can open any more is none', () => {
    expect(textOfPages([read(1, pageOf('gone'), { content: null })], true)).toEqual({ parts: new Map(), notes: [], unclear: [1] })
  })
})

test('handwriting and a photo without a word are no text: below 60 of 100, or when more than 4 of 10 words are not sure', () => {
  expect([[10, 0, 60], [10, 0, 59.9], [10, 4, 90], [10, 5, 90], [0, 0, 0], [1, 0, 95], [1, 1, 95]].map(([words, unsure, certainty]) => isUnclear({ words: words!, unsure: unsure!, certainty: certainty! }))).toEqual([false, true, false, true, true, false, true])
})
