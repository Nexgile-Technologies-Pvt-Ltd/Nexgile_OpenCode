/** Whether a page has something on it that is no printed word. The words are grey blocks here, as the engine has found them. */
import { expect, test } from 'bun:test'
import { marksOn } from '../marks.ts'
import type { Frame } from '../straighten.ts'

const [WIDTH, HEIGHT, WORD] = [700, 900, 24]
const WORDS: readonly Frame[] = Array.from({ length: 24 }, (_, i) => ({ x: 60 + (i % 4) * 150, y: 80 + Math.floor(i / 4) * 60, w: 110, h: WORD }))

function marks(draw: (box: (x: number, y: number, w: number, h: number, shade?: number) => void) => void, words = WORDS): number {
  const data = new Uint8Array(WIDTH * HEIGHT).fill(250)
  const box = (x: number, y: number, w: number, h: number, shade = 30) => {
    for (let row = y; row < y + h; row++) data.fill(shade, row * WIDTH + x, row * WIDTH + x + w)
  }
  for (const { x, y, w, h } of words) box(x + 2, y + 2, w - 4, h - 4)
  draw(box)
  const sheet = { data, width: WIDTH, height: HEIGHT }
  // when the light is evened out, a pale area is paper
  return marksOn({ ...sheet, data: data.map((shade) => (shade > 120 ? 255 : shade)) }, sheet, { x: 0, y: 0, w: WIDTH, h: HEIGHT }, 1, words, WORD)
}
/** The four sides of a box. */
const frame = (box: (x: number, y: number, w: number, h: number) => void, x: number, y: number, w: number, h: number, thick = 2) => {
  box(x, y, w, thick)
  box(x, y + h - thick, w, thick)
  box(x, y, thick, h)
  box(x + w - thick, y, thick, h)
}

test('print alone has none', () => expect(marks(() => {})).toBe(0))
test('neither have the lines of a table, an underline, dust, and the shadow at the edge', () => {
  expect(marks((box) => {
    frame(box, 40, 60, 620, 380)
    for (let y = 122; y < 440; y += 60) box(40, y, 620, 2)
    box(200, 60, 2, 380)
    box(60, 500, 300, 2)
    box(500, 600, 5, 5)
    box(0, 0, 9, HEIGHT)
  })).toBe(0)
})
test('one letter that was left out beside a word is none', () => expect(marks((box) => box(175, 82, 8, 20))).toBe(0))
test('a tick box is one', () => expect(marks((box) => frame(box, 60, 600, 22, 22, 3))).toBe(1))
test('so is a stroke of a pen', () => {
  expect(marks((box) => {
    for (let i = 0; i < 150; i++) box(80 + i, 600 + Math.round(Math.sin(i / 9) * 20), 4, 4)
  })).toBeGreaterThan(0)
})
test('writing in a table is found between its lines', () => {
  expect(marks((box) => {
    frame(box, 40, 500, 500, 200)
    box(40, 600, 500, 2)
    for (let i = 0; i < 100; i++) box(80 + i, 600 + Math.round(Math.sin(i / 9) * 30), 4, 4)
  })).toBeGreaterThan(0)
})
test('pale bars of a chart are found, and the shaded head of a table is none', () => {
  expect(marks((box) => {
    for (let i = 0; i < 3; i++) box(100 + i * 100, 600 - i * 30, 50, 150 + i * 30, 185)
  })).toBe(3)
  expect(marks((box) => {
    box(50, 70, 600, 44, 200)
    for (const { x, y, w, h } of WORDS.slice(0, 4)) box(x + 2, y + 2, w - 4, h - 4)
  })).toBe(0)
})
test('the stroke of a fraction, and an equals sign that was not read', () => {
  const around: readonly Frame[] = [...WORDS, { x: 100, y: 600, w: 40, h: WORD }, { x: 100, y: 640, w: 40, h: WORD }]
  expect(marks((box) => box(92, 631, 56, 2), around)).toBe(1)
  expect(marks((box) => {
    box(300, 600, 18, 3)
    box(300, 608, 18, 3)
  })).toBe(1)
})
