/** Signs that stand on the page and in no reading (`../left-over.ts`), drawn here as black boxes on white paper. */
import { expect, test } from 'bun:test'
import { leftOver } from '../left-over.ts'
import type { Grey } from '../picture.ts'

const WHOLE = { x: 0, y: 0, w: 400, h: 200 }
type Box = [x: number, y: number, w: number, h: number]
/** A sheet with these boxes of ink. */
function sheet(...boxes: Box[]): Grey {
  const data = new Uint8Array(WHOLE.w * WHOLE.h).fill(255)
  for (const [x, y, w, h] of boxes) for (let row = y; row < y + h; row++) data.fill(0, row * WHOLE.w + x, row * WHOLE.w + x + w)
  return { data, width: WHOLE.w, height: WHOLE.h }
}
/** Three words that both readings know: at the left, at the right, and below. */
const WORDS = [{ x: 20, y: 100, w: 80, h: 20 }, { x: 300, y: 100, w: 60, h: 20 }, { x: 20, y: 140, w: 100, h: 20 }]
const inWords: Box[] = WORDS.map(({ x, y, w, h }) => [x, y, w, h])
const found = (...boxes: Box[]) => leftOver(sheet(...inWords, ...boxes), WHOLE, 1, WORDS, 20).map(({ x, y, w, h }) => [x, y, w, h])

test('a digit that stands alone in its column is found, and what the readings know is not', () => {
  expect(found()).toEqual([])
  expect(found([200, 101, 9, 18])).toEqual([[200, 101, 9, 18]])
  // two signs side by side are one place, and those of two columns are two
  expect(found([200, 101, 9, 18], [212, 100, 9, 19])).toEqual([[200, 100, 21, 19]])
  expect(found([200, 101, 9, 18], [240, 101, 9, 18])).toHaveLength(2)
})

test('dust, commas, lines, frames and the edge of the sheet are no signs', () => {
  expect(found([200, 110, 3, 3], [220, 112, 4, 8])).toEqual([])
  expect(found([130, 130, 160, 2], [250, 20, 2, 120])).toEqual([])
  expect(found([150, 40, 90, 60])).toEqual([])
  // left of all words, right of them, and far above
  expect(found([4, 101, 5, 18], [380, 101, 5, 18], [200, 0, 5, 18])).toEqual([])
  expect(found([0, 101, 25, 18])).toEqual([])
})

test('the number of the page below the last line is found, and a drawing full of small strokes is left alone', () => {
  expect(found([180, 172, 8, 17])).toHaveLength(1)
  expect(found(...Array.from({ length: 45 }, (_, i): Box => [130 + (i % 15) * 11, 20 + Math.floor(i / 15) * 25, 3, 16]))).toHaveLength(0)
})

test('a long table keeps each of its digits', () => {
  const rows = Array.from({ length: 60 }, (_, i) => i * 30 + 20)
  const page: Grey = { data: new Uint8Array(400 * 1900).fill(255), width: 400, height: 1900 }
  const ink = ([x, y, w, h]: Box): void => { for (let row = y; row < y + h; row++) page.data.fill(0, row * 400 + x, row * 400 + x + w) }
  const words = rows.flatMap((y) => [{ x: 20, y, w: 80, h: 20 }, { x: 300, y, w: 60, h: 20 }])
  for (const { x, y, w, h } of words) ink([x, y, w, h])
  for (const y of rows) ink([200, y + 1, 9, 18])
  expect(leftOver(page, { x: 0, y: 0, w: 400, h: 1900 }, 1, words, 20)).toHaveLength(60)
})

test('the places are those of the page when it is seen smaller and only in part', () => {
  const [x, y] = [100, 50]
  const page = sheet(...inWords.map(([left, top, w, h]): Box => [left / 2, top / 2, w / 2, h / 2]), [100, 50, 5, 9])
  const [place] = leftOver(page, { x, y, w: 800, h: 400 }, 0.5, WORDS.map((word) => ({ ...word, x: word.x + x, y: word.y + y })), 20)
  expect(place).toEqual({ x: 300, y: 150, w: 10, h: 18 })
})
