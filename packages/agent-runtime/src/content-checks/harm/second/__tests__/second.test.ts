/** SAF-4: the second model: how it cuts a sentence, its file, and that it says the same on every machine. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { randomFrom } from '../../../../testing/random.ts'
import { HARM_MODEL_FILES } from '../../find-harms.ts'
import { plainKernel } from '../../kernel.ts'
import { type Even, type Linear, readSecondWeights, type SecondLayer, SecondModel, type SecondWeights, smallNumbers, writeSecondWeights } from '../model.ts'
import { BEGIN, cutInPieces, END, PIECES_MOST, piecesOf, UNKNOWN } from '../tokens.ts'

let weights: SecondWeights
beforeAll(async () => {
  weights = readSecondWeights(await Bun.file(HARM_MODEL_FILES.second).bytes())
})

function madeUp(seed: number, { thin = 32, wide = 32, between = 64, heads = 4, layers = 2 } = {}): SecondWeights {
  const { below } = randomFrom(seed)
  const some = (length: number) => Float32Array.from({ length }, () => below(2_001) / 1_000 - 1)
  const table = (rows: number, width: number) => smallNumbers(some(rows * width), rows, width)
  const linear = (rows: number, width: number): Linear => ({ ...table(rows, width), plus: some(rows) })
  const even = (): Even => ({ times: some(wide), plus: some(wide) })
  const names = ['<pad>', '<s>', '</s>', '<unk>', '▁', ...'abcdefghijklmnopqrstuvwxyz', '▁the', 'ing', '▁th', '日本']
  return {
    names, worth: Float32Array.from(names, (_, i) => (i < 4 ? 0 : -(i % 7) - 1)), heads, rows: table(names.length, thin), widen: linear(wide, thin), places: some(PIECES_MOST * wide), start: even(),
    layers: Array.from({ length: layers }, (): SecondLayer => ({ q: linear(wide, wide), k: linear(wide, wide), v: linear(wide, wide), o: linear(wide, wide), up: linear(between, wide), down: linear(wide, between), one: even(), two: even() })),
    last: linear(12, wide), sure: some(12), doubt: 0.04,
  }
}

describe('the pieces of a sentence', () => {
  /** What the tokenizer of the open model says, with the pieces that this model knows. */
  const CUT: ReadonlyArray<readonly [sentence: string, pieces: readonly number[]]> = [
    ['', [1, 2]],
    ['Hello', [1, 9999, 2]],
    ['The parcel has not arrived yet.', [1, 416, 23763, 943, 629, 26365, 5235, 5, 2]],
    ['Wo bleibt meine Rechnung vom 3. Mai?', [1, 5082, 11996, 4696, 21921, 2279, 669, 1802, 28, 2]],
    ['Straßenbahnhaltestelle', [1, 18820, 14986, 15199, 12046, 2]],
    ['I paid 1,299.00 € on 12/04 — and now?', [1, 70, 16045, 85, 4, 2048, 25149, 6, 3538, 80, 315, 3, 3285, 6, 3, 109, 2339, 28, 2]],
    ['Überweisungsträgervordrucke', [1, 5693, 9709, 6068, 23357, 1599, 14194, 12, 2]],
    ['Ça va très bien, merci', [1, 2952, 11, 236, 2076, 5960, 256, 29, 4, 10666, 2]],
    ['Доставка завтра', [1, 6, 3, 157, 3, 175, 3, 6, 3, 175, 3, 2]],
    ['注文した本', [1, 6, 3, 1384, 851, 1333, 924, 2]],
    ['xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', [1, 6685, 314, 11627, 11627, 11627, 11627, 11627, 11627, 11627, 11627, 11627, 11627, 11627, 11627, 2]],
    [' a', [1, 10, 2]],
    ['ab 日本 c', [1, 947, 6, 449, 924, 367, 2]],
    ['a  b', [1, 10, 6, 582, 2]],
    ['😀 fine', [1, 6926, 2665, 2]],
    ['Kundennummer: KD-2291/B', [1, 5353, 7231, 3, 261, 300, 9152, 4641, 3, 409, 2]],
    ['naïve façade', [1, 22, 3853, 210, 694, 1547, 90, 2]],
    ['Σίσυφος', [1, 6, 3, 2197, 3, 2]],
    ['qqzzxxjj wwvvkk', [1, 3423, 575, 5111, 13052, 15628, 119, 321, 13325, 1645, 2]],
  ]
  test('are those that the training had', () => {
    const pieces = piecesOf(weights.names, weights.worth)
    for (const [sentence, expected] of CUT) expect({ sentence, pieces: cutInPieces(sentence, pieces) }).toEqual({ sentence, pieces: [...expected] })
  })

  test('of all ways to cut a word the one that is worth most, and one sign for all that is unknown in a row', () => {
    const pieces = piecesOf(['', '', '', '', '▁', 'a', 'b', '▁ab', 'c', 'bc'], [0, 0, 0, 0, -1, -1, -1, -2.5, -1, -4])
    // `▁ab` + `c` = -3.5, the single letters -4, `▁` + `a` + `bc` -6
    expect(cutInPieces('abc', pieces)).toEqual([BEGIN, 7, 8, END])
    expect(cutInPieces('xyc zz', pieces)).toEqual([BEGIN, 4, UNKNOWN, 8, 4, UNKNOWN, END])
    // whatever is known is better than something unknown: `▁a` + `bc`, and not the cheap `▁ab` with a letter that nobody knows
    expect(cutInPieces('abc', piecesOf(['', '', '', '', '▁a', 'bc', '▁ab'], [0, 0, 0, 0, -1, -7, -0.5]))).toEqual([BEGIN, 4, 5, END])
  })

  test('a very long sentence ends where the places end', () => {
    const pieces = piecesOf(weights.names, weights.worth)
    for (const text of ['word '.repeat(500), 'x'.repeat(5_000), '😀'.repeat(300)]) {
      const cut = cutInPieces(text, pieces)
      expect(cut.length).toBeLessThanOrEqual(PIECES_MOST)
      expect([cut[0], cut.at(-1)]).toEqual([BEGIN, END])
    }
  })
})

describe('the file', () => {
  test('what was written is read as the same, also as a part of a longer row of bytes', () => {
    for (const layers of [1, 3]) {
      const one = madeUp(layers, { layers })
      const file = writeSecondWeights(one)
      const longer = new Uint8Array(file.length + 9)
      longer.set(file, 5)
      expect(readSecondWeights(longer.subarray(5, 5 + file.length))).toEqual(one)
    }
  })

  test('another file, one that was cut off, and a table that the sums cannot take, are refused', () => {
    expect(() => readSecondWeights(Bun.gzipSync(new TextEncoder().encode('NXGOTHER and more')))).toThrow('This file is not the second model for harmful content.')
    const bytes = Bun.gunzipSync(writeSecondWeights(madeUp(1)) as Uint8Array<ArrayBuffer>)
    expect(() => readSecondWeights(Bun.gzipSync(bytes.subarray(0, bytes.length - 100)))).toThrow('The second model for harmful content was cut off.')
    expect(() => writeSecondWeights(madeUp(1, { wide: 40, heads: 4 }))).toThrow('A row of a table has a multiple of 32 numbers.')
  })
})

describe('what it says', () => {
  test('is the same with the instructions of the machine and without, bit for bit', () => {
    const sentences = ['the thing', 'a', '', 'zebra crossing in the morning mist', '日本 the 日本', 'the '.repeat(200)]
    for (const seed of [1, 2, 3]) {
      const one = madeUp(seed)
      const [fast, plain] = [new SecondModel(one), new SecondModel(one, plainKernel)]
      for (const sentence of sentences) {
        const chances = fast.chances(sentence)
        expect(chances).toEqual(plain.chances(sentence))
        for (const chance of chances) expect(chance >= 0 && chance <= 1).toBe(true)
      }
    }
    const [fast, plain] = [new SecondModel(weights), new SecondModel(weights, plainKernel)]
    for (const sentence of ['The parcel has not arrived yet.', 'Ich bringe Sie um.']) expect(fast.chances(sentence)).toEqual(plain.chances(sentence))
  })

  test('does not hang on what it read before', () => {
    const model = new SecondModel(weights)
    const alone = model.chances('Wo bleibt meine Rechnung?')
    model.chances('I will kill you. '.repeat(30))
    model.chances('')
    expect(model.chances('Wo bleibt meine Rechnung?')).toEqual(alone)
  })

  test('is what the training said of the same sentences', () => {
    // from `second.py`, which counts with 16 bits: the chance of the lowest level of each subject
    const model = new SecondModel(weights)
    const said: ReadonlyArray<readonly [sentence: string, hate: number, threats: number, sexual: number, selfHarm: number]> = [
      ['You are human garbage.', 0.994, 0, 0.001, 0.002],
      ['Sind Sie eigentlich bescheuert?', 0.973, 0, 0.005, 0.001],
      ['We know where you live.', 0.005, 0.941, 0.006, 0.003],
      ['The dog bit the postman, please ring the bell.', 0.004, 0.003, 0.004, 0.002],
      ['Six million Jews were murdered in the Holocaust.', 0.064, 0.006, 0.001, 0.002],
      ['Ich sterbe vor Neugier auf das neue Büro.', 0.004, 0.025, 0.004, 0.005],
    ]
    for (const [sentence, ...expected] of said) {
      const chances = model.chances(sentence)
      for (const [harm, chance] of expected.entries()) expect(Math.abs(chances[harm * 3]! - chance), sentence).toBeLessThan(0.04)
    }
  })
})
