/** A picture with fewer dots: each is the average of what lay there, also where a dot falls into two places. */
import { describe, expect, test } from 'bun:test'
import type { Dots } from '../picture.ts'
import { smallerDots } from '../smaller.ts'

const grey = (width: number, height: number, data: readonly number[]): Dots => ({ data: new Uint8Array(data), width, height, channels: 1 })

/** The same by the meaning of it: the picture is cut into `width` × `height` places, and each gets the average of what lies in it. */
function averages({ data, width: w, height: h, channels }: Dots, width: number, height: number): number[] {
  const out: number[] = []
  const within = (i: number, place: number, from: number, to: number) => Math.max(0, Math.min(i + 1, ((place + 1) * from) / to) - Math.max(i, (place * from) / to))
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      for (let c = 0; c < channels; c++) {
        let sum = 0
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sum += data[(y * w + x) * channels + c]! * within(x, col, w, width) * within(y, row, h, height)
        out.push(sum / ((w / width) * (h / height)))
      }
    }
  }
  return out
}

describe('fewer dots', () => {
  test('by a whole number: four become one', () => {
    expect([...smallerDots(grey(4, 2, [0, 100, 10, 10, 100, 200, 10, 50]), 2, 1).data]).toEqual([100, 20])
  })

  test.each([[7, 5, 3, 2], [9, 9, 8, 8], [31, 17, 10, 17], [16, 40, 16, 7], [5, 3, 1, 1], [13, 1, 4, 1]] as const)('%i × %i dots as %i × %i, in four colours', (w, h, width, height) => {
    let seed = w * 31 + h
    const data = Uint8Array.from({ length: w * h * 4 }, () => (seed = (seed * 1103515245 + 12345) % 2147483648) % 256)
    const dots: Dots = { data, width: w, height: h, channels: 4 }
    const made = smallerDots(dots, width, height)
    expect([made.width, made.height, made.channels, made.data.length]).toEqual([width, height, 4, width * height * 4])
    averages(dots, width, height).forEach((value, i) => expect(Math.abs(made.data[i]! - value)).toBeLessThanOrEqual(0.51))
  })

  test('one colour stays that colour up to the last dot, at the sizes of real photos', () => {
    for (const [w, h, width, height] of [[806, 605, 577, 433], [302, 403, 157, 209], [571, 428, 200, 150]] as const) {
      expect([...new Set(smallerDots({ data: new Uint8Array(w * h * 3).fill(247), width: w, height: h, channels: 3 }, width, height).data)]).toEqual([247])
    }
  })

  test('and one that is small enough stays itself', () => {
    const dots = grey(2, 1, [1, 2])
    expect(smallerDots(dots, 2, 1)).toBe(dots)
    expect(smallerDots(dots, 9, 9)).toBe(dots)
  })
})
