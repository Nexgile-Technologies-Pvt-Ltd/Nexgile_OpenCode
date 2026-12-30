/**
 * The small model that says how likely it is that somebody hit the keys and meant nothing by it. Each word gets a number from its groups of letters
 * (`features.ts`), and the numbers of all words, the long ones more than the short ones, give one for the text.
 */
import { gunzipSync, gzipSync } from 'node:zlib'
import { ROWS, ROWS_MOST, rowsOf, WORDS } from './features.ts'

export interface SenseWeights {
  /** One small number for each row, and what a step of it is worth. */
  rows: Int8Array
  scale: number
  /** What every word begins with. */
  plus: number
  /** For the text: the mean of its words, the same mean once more for the number of words, the part of its letters in words with sense, and what is added. */
  text: { mean: number; many: number; sense: number; plus: number }
}

/** A word says at most so much for or against the text. */
const LOUDEST = 6
/** More letters of one word do not count. */
const LONG = 14
/** So many letters are enough to know. A longer text is read at its beginning, in its middle and at its end. */
export const ENOUGH = 6_000

export interface OfWords {
  words: number
  letters: number
  mean: number
  sense: number
}

/** Nine words that all look a little like nothing say more than one. */
export const manyOf = ({ mean, words }: OfWords): number => mean * Math.sqrt(Math.min(words, 16))

export class SenseModel {
  private readonly found = new Uint32Array(ROWS_MOST)
  constructor(readonly weights: SenseWeights) {}

  /** Above zero: this word looks like nothing. */
  word(word: string): number {
    const { rows, scale, plus } = this.weights
    const count = rowsOf(word, this.found)
    let sum = 0
    for (let i = 0; i < count; i++) sum += rows[this.found[i]!]!
    return plus + (sum * scale) / Math.sqrt(Math.max(count, 1))
  }

  look(text: string): OfWords {
    let [words, letters, all, sense] = [0, 0, 0, 0]
    for (const [word] of text.matchAll(WORDS)) {
      const size = Math.min(word.length, LONG)
      const z = Math.max(-LOUDEST, Math.min(LOUDEST, this.word(word)))
      words++
      letters += size
      all += size * z
      if (z < 0) sense += size
    }
    return { words, letters, mean: letters === 0 ? 0 : all / letters, sense: letters === 0 ? 1 : sense / letters }
  }

  /** From 0 to 1: how likely nobody meant anything by these words. `less`: what speaks for them beside their letters. */
  chance(of: OfWords, less = 0): number {
    if (of.words === 0) return 0
    const { mean, many, sense, plus } = this.weights.text
    return 1 / (1 + Math.exp(-(plus - less + mean * of.mean + many * manyOf(of) + sense * of.sense)))
  }
}

// ── the file ────────────────────────────────────────────────────────────────

const MAGIC = 'NXGSENS1'
const HEAD = MAGIC.length + 6 * Float64Array.BYTES_PER_ELEMENT

export function readSenseWeights(file: Uint8Array): SenseWeights {
  const bytes = new Uint8Array(gunzipSync(file))
  if (new TextDecoder().decode(bytes.subarray(0, MAGIC.length)) !== MAGIC || bytes.length !== HEAD + ROWS) throw new TypeError('This file is not the model for texts without sense.')
  const [scale, plus, mean, many, sense, textPlus] = new Float64Array(bytes.slice(MAGIC.length, HEAD).buffer) as unknown as [number, number, number, number, number, number]
  return { rows: new Int8Array(bytes.slice(HEAD).buffer), scale, plus, text: { mean, many, sense, plus: textPlus } }
}

export function writeSenseWeights({ rows, scale, plus, text }: SenseWeights): Uint8Array {
  const bytes = new Uint8Array(HEAD + ROWS)
  bytes.set(new TextEncoder().encode(MAGIC))
  bytes.set(new Uint8Array(new Float64Array([scale, plus, text.mean, text.many, text.sense, text.plus]).buffer), MAGIC.length)
  bytes.set(new Uint8Array(rows.buffer, rows.byteOffset, rows.byteLength), HEAD)
  return gzipSync(bytes, { level: 9 })
}
