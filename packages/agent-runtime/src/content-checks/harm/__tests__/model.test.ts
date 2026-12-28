/** The file of the model, and what the model says of a sentence with words and without. */
import { describe, expect, test } from 'bun:test'
import { randomFrom } from '../../../testing/random.ts'
import { type Features, ROWS } from '../features.ts'
import { plainKernel } from '../kernel.ts'
import { ANSWERS, HarmModel, type HarmWeights, readHarmWeights, writeHarmWeights } from '../model.ts'

function madeUp(inner: number, wide = 4): HarmWeights {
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
    const model = new HarmModel(madeUp(4))
    expect([...model.chances({ rows: new Uint32Array(0), ends: new Uint32Array(0) })]).toEqual(Array(ANSWERS).fill(0))
    const chances = model.chances({ rows: Uint32Array.from([1, 2, 3, ROWS - 1]), ends: Uint32Array.from([1, 4]) })
    expect(chances).toHaveLength(ANSWERS)
    for (const chance of chances) expect(chance >= 0 && chance <= 1).toBe(true)
  })

  test('is the same with the instructions of the machine and without, bit for bit', () => {
    const { below } = randomFrom(9)
    for (const inner of [4, 32, 96]) {
      const weights = madeUp(inner, 32)
      const [fast, plain] = [new HarmModel(weights), new HarmModel(weights, plainKernel)]
      for (const words of [1, 2, 5, 80]) {
        const features: Features = { rows: Uint32Array.from({ length: words * 10 }, () => below(ROWS)), ends: Uint32Array.from({ length: words }, (_, i) => (i + 1) * 10) }
        expect(fast.chances(features)).toEqual(plain.chances(features))
      }
    }
  })

  test('is what the training calculates: each layer looks at the word, and at those one and then two words beside it', () => {
    const made = madeUp(8, 4)
    // small enough that a chance is neither 0 nor 1
    const weights = { ...made, scale: made.scale.map((one) => one / 100), last: made.last.map((one) => one / 4) }
    const { rows, scale, wide, inner } = weights
    const features = { rows: Uint32Array.from([5, 6, 7, 8, 9, 10, 11, 12]), ends: Uint32Array.from([2, 3, 6, 7, 8]) }
    const words = Array.from(features.ends, (end, i) => Array.from(features.rows.subarray(features.ends[i - 1] ?? 0, end)))
    const own = words.map((some) => Array.from({ length: wide }, (_, j) => (some.reduce((sum, row) => sum + rows[row * wide + j]!, 0) * scale[j]!) / Math.sqrt(some.length)))
    const layer = (from: number[][], times: Float32Array, plus: Float32Array, reach: number) =>
      from.map((_, word) => Array.from({ length: inner }, (_, k) => Math.max(0, [-reach, 0, reach].reduce((sum, step, part) => (from[word + step] ?? []).reduce((all, value, j) => all + value * times[(part * from[0]!.length + j) * inner + k]!, sum), plus[k]!))))
    const far = layer(layer(own, weights.first, weights.firstPlus, 1), weights.second, weights.secondPlus, 2)
    const most = [...Array.from({ length: inner }, (_, k) => Math.max(...far.map((word) => word[k]!))), ...Array.from({ length: inner }, (_, k) => far.reduce((sum, word) => sum + word[k]!, 0) / far.length)]
    const expected = Array.from({ length: ANSWERS }, (_, answer) => 1 / (1 + Math.exp(-most.reduce((sum, value, k) => sum + value * weights.last[k * ANSWERS + answer]!, weights.lastPlus[answer]!))))
    for (const [answer, chance] of new HarmModel(weights).chances(features).entries()) expect(chance).toBeCloseTo(expected[answer]!, 4)
    expect(expected.filter((chance) => chance > 0.01 && chance < 0.99).length).toBeGreaterThan(2)
  })

  test('a layer that the sums cannot take is refused', () => {
    expect(() => new HarmModel(madeUp(5))).toThrow('A row of a layer has a multiple of 4 numbers.')
  })
})
