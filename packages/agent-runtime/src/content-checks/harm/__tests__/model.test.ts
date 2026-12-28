/** The file of the model, and what the model says of a sentence with words and without. */
import { describe, expect, test } from 'bun:test'
import { randomFrom } from '../../../testing/random.ts'
import { type Features, ROWS } from '../features.ts'
import { ANSWERS, chancesOfHarm, type HarmWeights, readHarmWeights, writeHarmWeights } from '../model.ts'

function madeUp(inner: number, wide = 2): HarmWeights {
  const { below } = randomFrom(inner)
  const some = (length: number) => Float32Array.from({ length }, () => below(2001) / 1000 - 1)
  const rows = Int8Array.from({ length: ROWS * wide }, (_, i) => ((i * 37) % 255) - 127)
  return { rows, scale: some(wide), wide, first: some(3 * wide * inner), firstPlus: some(inner), second: some(3 * inner * inner), secondPlus: some(inner), inner, last: some(2 * inner * ANSWERS), lastPlus: some(ANSWERS), sure: some(ANSWERS) }
}

describe('the file of the model', () => {
  test('what was written is read as the same, however long its head is', () => {
    // the head names `inner`, so it gets longer by one letter or more from one to the next: the numbers after it begin at every possible place
    for (const inner of [1, 4, 10, 32, 101]) {
      const weights = madeUp(inner)
      expect(readHarmWeights(writeHarmWeights(weights))).toEqual(weights)
      // a part of a longer row of bytes, as a file is that was read into a place that others use too
      const file = writeHarmWeights(weights)
      const longer = new Uint8Array(file.length + 9)
      longer.set(file, 5)
      expect(readHarmWeights(longer.subarray(5, 5 + file.length))).toEqual(weights)
    }
  })

  test('another file, and one that was cut off, is no model', () => {
    const file = writeHarmWeights(madeUp(4))
    expect(() => readHarmWeights(Bun.gzipSync(new TextEncoder().encode('NXGOTHER and more')))).toThrow('This file is not the model for harmful content.')
    expect(() => readHarmWeights(file.subarray(0, file.length - 100))).toThrow()
  })
})

describe('what the model says', () => {
  test('without a word nothing is harmful, and with words each answer is a chance', () => {
    const weights = madeUp(4)
    expect([...chancesOfHarm({ rows: new Uint32Array(0), ends: new Uint32Array(0) } as Features, weights)]).toEqual(Array(ANSWERS).fill(0))
    const chances = chancesOfHarm({ rows: Uint32Array.from([1, 2, 3, ROWS - 1]), ends: Uint32Array.from([1, 4]) } as Features, weights)
    expect(chances).toHaveLength(ANSWERS)
    for (const chance of chances) expect(chance >= 0 && chance <= 1).toBe(true)
  })
})
