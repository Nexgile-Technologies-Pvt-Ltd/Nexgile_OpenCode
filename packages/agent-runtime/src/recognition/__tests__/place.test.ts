/** The way back from a text of a page to its place on the paper (BLD-4). */
import { describe, expect, test } from 'bun:test'
import { partsOf } from '@nexgile/agent-spec/documents'
import type { Piece } from '@nexgile/text-recognition/pieces/piece'
import { type KeptPage, type PageOfFile, pageOfPlace, type PlaceOnPage, placesOf } from '../index.ts'
import type { PiecesOfPage } from '../pieces/page-pieces.ts'
import { hand } from '../pieces/__tests__/support.ts'
import { linesOfPage } from '../text.ts'
import { pageOf } from './support.ts'

type Page = Pick<PageOfFile, 'content' | 'pieces'>
const found = (pieces: Piece[], size: { width?: number; height?: number; angle?: number } = {}): PiecesOfPage => ({ found: { width: 1000, height: 1400, angle: 0, ...size, pieces } }) as unknown as PiecesOfPage
const textOf = (page: Page): string => linesOfPage(page).join('\n')
/** The words of the text that a search has marked. */
const span = (text: string, words: string, nth = 0) => {
  let from = -1
  for (let i = 0; i <= nth; i++) from = text.indexOf(words, from + 1)
  if (from < 0) throw new Error(`"${words}" does not stand in the text`)
  return { from, to: from + words.length }
}
const near = (places: readonly PlaceOnPage[]) => places.map(({ x, y, w, h }) => [x, y, w, h].map(Math.round))

describe('the page', () => {
  const papers = [{ name: '', first: 1, count: 3, form: 'pdf' }] as const
  test('of a PDF is the one of its name, and a chapter is none', () => {
    expect(pageOfPlace(papers, 'Page 3')).toBe(3)
    for (const place of ['Page 4', 'Page 0x3', 'Page', '', 'Refunds', 'page 3', 'a.pdf, Page 1', 'Page 1234567']) expect([place, pageOfPlace(papers, place)]).toEqual([place, null])
  })
  test('of a photo is the only one, and in an archive each file has its own', () => {
    expect(pageOfPlace([{ name: '', first: 1, count: 1, form: 'picture' }], '')).toBe(1)
    const archive = [{ name: 'a, Page 1.png', first: 1, count: 1, form: 'picture' }, { name: 'in/b.pdf', first: 2, count: 4, form: 'pdf' }] as const
    expect(['a, Page 1.png', 'in/b.pdf, Page 3', 'in/b.pdf, Page 5', 'c.pdf, Page 1', 'Page 1', ''].map((place) => pageOfPlace(archive, place))).toEqual([1, 4, null, null, null, null])
  })
})

describe('the place', () => {
  const page: Page = { content: pageOf('Delivery notes of May', '1 | Hose clamp | 640.00?', '2 | Oil filter | 12.50', 'Total | 652.50') }
  const text = textOf(page)

  test('of a word is where the word stands, of several words one place for each line, and of the whole part one around all', () => {
    // the words of a line begin at 0, 100, 200 … and are 90 wide around that
    expect(near(placesOf(page, text, [span(text, 'notes')]))).toEqual([[100, 0, 90, 30]])
    expect(near(placesOf(page, text, [span(text, 'Delivery notes')]))).toEqual([[50, 0, 190, 30]])
    expect(near(placesOf(page, text, [span(text, 'Oil filter | 12.50\nTotal')]))).toEqual([[50, 80, 190, 30], [0, 120, 90, 30]])
    expect(near(placesOf(page, text, []))).toEqual([[150, 60, 390, 150]])
  })

  test('what is said behind a line, because a word is not sure, has the place of no other word', () => {
    expect(text).toContain('640.00 [not sure: 640.00]')
    expect(placesOf(page, text, [span(text, '640.00')])).toHaveLength(1)
    expect(placesOf(page, text, [span(text, '640.00', 1)])).toEqual([])
    expect(near(placesOf(page, text, [span(text, 'Hose clamp | 640.00 [not sure')]))).toEqual(near(placesOf(page, text, [span(text, 'Hose clamp | 640.00')])))
  })

  test('of a note by hand, a table or a stamp is its own one, also when it was found on a picture of another size', () => {
    const content = pageOf('Dear Sir', 'your order is late', '', 'Yours')
    const pieces = [hand(1, 'Call back\nbefore noon', { x: 150, w: 100, h: 20 }), { kind: 'table', rows: [['Part', 'Count'], ['Clamp', '4']], certainty: 96, place: { x: 200, y: 30, w: 200, h: 15 } } as unknown as Piece]
    const both: Page = { content, pieces: found(pieces, { width: 500, height: 700 }) }
    const all = textOf(both)
    expect(near(placesOf(both, all, [span(all, 'before noon')]))).toEqual([[300, 80, 200, 40]])
    expect(near(placesOf(both, all, [span(all, 'Clamp | 4')]))).toEqual([[400, 60, 400, 30]])
    // several lines of one thing are one place
    expect(placesOf(both, all, [span(all, 'Part'), span(all, 'Count\nClamp')])).toHaveLength(1)
    // the first reading has found no word at all: what the second one has is measured on its own picture
    const alone: Page = { content: null, pieces: found([hand(1, 'Call back', { x: 150, w: 100, h: 20 })], { width: 500, height: 700 }) }
    expect(near(placesOf(alone, textOf(alone), []))).toEqual([[150, 40, 100, 20]])
  })

  test('on a page that lies turned is turned with it', () => {
    // a line that goes down the right side of the page: turned by 90 degrees around the middle
    const turned = (x: number, y: number) => ({ x: 500 - (y - 700), y: 700 + (x - 500) })
    const level = pageOf('Delivery notes of May')
    const content: KeptPage = { ...level, angle: 90, lines: level.lines.map((cells) => cells.map((words) => words.map((word) => ({ ...word, ...turned(word.x, word.y) })))) }
    const line = textOf({ content })
    expect(near(placesOf({ content }, line, [span(line, 'Delivery notes')]))).toEqual([[1200, 250, 190, 30]])
  })

  test('is found in a part that begins in the middle of the page, and with a part that begins with the end of the one before', () => {
    const long: Page = { content: pageOf(...Array.from({ length: 30 }, (_, i) => `Clause ${i + 1} is about the ${['zebra', 'okapi', 'llama'][i % 3]}`)) }
    const blocks = linesOfPage(long).map((one) => ({ text: one, page: 1 }))
    for (const cutting of [{ length: 200, shared: 0 }, { length: 200, shared: 40 }]) {
      const parts = partsOf({ blocks }, Infinity, cutting)
      expect(parts.length).toBeGreaterThan(4)
      for (const { text: one } of parts) {
        for (const [words, number] of [...one.matchAll(/Clause (\d+)/g)].map(([all, number]) => [all, Number(number)] as const)) {
          expect(near(placesOf(long, one, [span(one, words)]))).toEqual([[50, (number - 1) * 40, 190, 30]])
        }
      }
    }
  })

  test('of a line that stands on the page twice is the one that has the same lines around it', () => {
    const twice: Page = { content: pageOf('First van', 'Oil filter | 4', 'Second van', 'Oil filter | 4') }
    const second = 'Second van\nOil filter | 4'
    expect(near(placesOf(twice, second, [span(second, 'Oil filter')]))).toEqual([[50, 120, 190, 30]])
  })

  test('of a line that says something else by now is all of the line, and of a text that is gone there is none', () => {
    const now: Page = { content: pageOf('Delivery notes of June', '1 | Hose clamp | 64.00', '2 | Oil filter | 12.50', 'Total | 652.50') }
    expect(near(placesOf(now, text, [span(text, '640.00')]))).toEqual([[50, 40, 190, 30]])
    // also when it is the first line of all, as long as it is like the one that stands there now
    expect(near(placesOf(now, text, [span(text, 'May')]))).toEqual([[150, 0, 390, 30]])
    const other: Page = { content: pageOf('A new heading', '1 | Hose clamp | 640.00?', '2 | Oil filter | 12.50', 'Total | 652.50') }
    expect(placesOf(other, text, [span(text, 'May')])).toEqual([])
    expect(placesOf(other, text, [span(text, 'Oil')])).toHaveLength(1)
    expect(placesOf({ content: pageOf('Something else', 'altogether') }, text, [])).toEqual([])
    expect(placesOf({ content: null }, text, [])).toEqual([])
    expect(placesOf(page, '', [])).toEqual([])
    // words of a person who looked at another text
    expect(placesOf(page, text, [{ from: 5000, to: 5010 }])).toEqual([])
  })
})
