/** Whether a page without words is blank (`../recognise/ink.ts`). */
import { describe, expect, test } from 'bun:test'
import { hasInk } from '../recognise/ink.ts'

const [width, height] = [500, 700]
/** A page of one shade, with rectangles of others on it. */
function page(paper: number, ...marks: { x: number; y: number; w: number; h: number; shade: number }[]) {
  const grey = new Uint8Array(width * height).fill(paper)
  for (const { x, y, w, h, shade } of marks) for (let row = y; row < y + h; row++) grey.fill(shade, row * width + x, row * width + x + w)
  return { grey, width, height }
}

describe('hasInk', () => {
  test('a blank page has none, whatever its paper: white, grey, with a shadow and the holes of a file at its edge, with a speck of dust', () => {
    expect(hasInk(page(255))).toBe(false)
    expect(hasInk(page(170))).toBe(false)
    expect(hasInk(page(20))).toBe(false)
    expect(hasInk(page(240, { x: 0, y: 0, w: 40, h: height, shade: 60 }, { x: 10, y: 200, w: 30, h: 30, shade: 0 }))).toBe(false)
    expect(hasInk(page(250, { x: 200, y: 300, w: 6, h: 6, shade: 0 }))).toBe(false)
  })

  test('a signature, blurred words and a drawing are', () => {
    expect(hasInk(page(250, { x: 200, y: 500, w: 100, h: 3, shade: 40 }))).toBe(true)
    expect(hasInk(page(255, { x: 100, y: 100, w: 300, h: 20, shade: 180 }))).toBe(true)
    expect(hasInk(page(255, { x: 100, y: 100, w: 300, h: 500, shade: 30 }))).toBe(true)
  })

  test('a page without a size', () => {
    expect(hasInk({ grey: new Uint8Array(0), width: 0, height: 0 })).toBe(false)
  })
})
