/**
 * The small model that says how likely a sentence is hate, a threat, sexual or about self-harm, and how bad it is. Each word gets a short row of
 * numbers from its features (`features.ts`), two layers look at the words beside each other, and what stands out most in the sentence decides.
 * It takes less than a millisecond for a sentence and needs nothing but this file and its weights.
 */
import { gunzipSync, gzipSync } from 'node:zlib'
import { CONTENT_HARMS, HARM_LEVELS } from '../../contracts/index.ts'
import { type Features, ROWS } from './features.ts'

export const ANSWERS = CONTENT_HARMS.length * HARM_LEVELS.length

export interface HarmWeights {
  /** `ROWS` times `wide`, and what a step of each column is worth. */
  rows: Int8Array
  scale: Float32Array
  wide: number
  /** The two layers: from three words to `inner` numbers, and what is added to them. */
  first: Float32Array
  firstPlus: Float32Array
  second: Float32Array
  secondPlus: Float32Array
  inner: number
  last: Float32Array
  lastPlus: Float32Array
  /** From which chance on an answer counts. */
  sure: Float32Array
}

/** A layer looks at the word itself and the ones so far to its left and right. */
const REACH = [1, 2] as const

/** `out[word]` = the largest of 0 and `weights` times the three words, plus `plus`. */
function layer(from: Float32Array, wide: number, words: number, weights: Float32Array, plus: Float32Array, inner: number, reach: number): Float32Array {
  const out = new Float32Array(words * inner)
  for (let word = 0; word < words; word++) {
    const at = word * inner
    for (let k = 0; k < inner; k++) out[at + k] = plus[k]!
    for (let part = 0; part < 3; part++) {
      const other = word + (part - 1) * reach
      if (other < 0 || other >= words) continue
      for (let j = 0; j < wide; j++) {
        const value = from[other * wide + j]!
        if (value === 0) continue
        const row = (part * wide + j) * inner
        for (let k = 0; k < inner; k++) out[at + k]! += value * weights[row + k]!
      }
    }
    for (let k = 0; k < inner; k++) if (out[at + k]! < 0) out[at + k] = 0
  }
  return out
}

/** The chance of each answer: `hate` low, medium, high, `threats` low and so on. */
export function chancesOfHarm({ rows, ends }: Features, weights: HarmWeights): Float32Array {
  const { wide, inner, scale } = weights
  const words = ends.length
  const chances = new Float32Array(ANSWERS)
  if (words === 0) return chances
  const own = new Float32Array(words * wide)
  for (let word = 0, at = 0; word < words; word++) {
    const end = ends[word]!
    const size = 1 / Math.sqrt(end - at)
    for (; at < end; at++) {
      const row = rows[at]! * wide
      for (let j = 0; j < wide; j++) own[word * wide + j]! += weights.rows[row + j]!
    }
    for (let j = 0; j < wide; j++) own[word * wide + j]! *= scale[j]! * size
  }
  const near = layer(own, wide, words, weights.first, weights.firstPlus, inner, REACH[0])
  const far = layer(near, inner, words, weights.second, weights.secondPlus, inner, REACH[1])
  const most = new Float32Array(inner * 2)
  for (let word = 0; word < words; word++) {
    for (let k = 0; k < inner; k++) {
      const value = far[word * inner + k]!
      if (value > most[k]!) most[k] = value
      most[inner + k]! += value / words
    }
  }
  for (let answer = 0; answer < ANSWERS; answer++) {
    let sum = weights.lastPlus[answer]!
    for (let k = 0; k < inner * 2; k++) sum += most[k]! * weights.last[k * ANSWERS + answer]!
    chances[answer] = 1 / (1 + Math.exp(-sum))
  }
  return chances
}

// ── the file ────────────────────────────────────────────────────────────────

const MAGIC = 'NXGHARM1'
const NUMBERS = ['scale', 'first', 'firstPlus', 'second', 'secondPlus', 'last', 'lastPlus', 'sure'] as const

/** Written by the training: a head in JSON with the size of each part, and the parts, packed together. */
export function readHarmWeights(file: Uint8Array): HarmWeights {
  const bytes = gunzipSync(file)
  const text = new TextDecoder()
  if (text.decode(bytes.subarray(0, 8)) !== MAGIC) throw new TypeError('This file is not the model for harmful content.')
  const headLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, true)
  const { wide, inner, sizes } = JSON.parse(text.decode(bytes.subarray(12, 12 + headLength))) as { wide: number; inner: number; sizes: Record<(typeof NUMBERS)[number], number> }
  let at = 12 + headLength
  // a copy: a Buffer gives a look at its own bytes from `slice`, and numbers have to begin at a multiple of four
  const part = (length: number) => new Uint8Array(bytes.subarray(at, (at += length)))
  const numbers = Object.fromEntries(NUMBERS.map((name) => [name, new Float32Array(part(sizes[name] * 4).buffer)])) as Record<(typeof NUMBERS)[number], Float32Array>
  // column by column, because the numbers of one column are more like each other and pack better
  const columns = part(ROWS * wide)
  const rows = new Int8Array(ROWS * wide)
  for (let j = 0; j < wide; j++) for (let row = 0; row < ROWS; row++) rows[row * wide + j] = (columns[j * ROWS + row]! << 24) >> 24
  return { rows, wide, inner, ...numbers }
}

export function writeHarmWeights({ rows, wide, inner, ...numbers }: HarmWeights): Uint8Array {
  const head = new TextEncoder().encode(JSON.stringify({ wide, inner, sizes: Object.fromEntries(NUMBERS.map((name) => [name, numbers[name].length])) }))
  const length = new Uint8Array(4)
  new DataView(length.buffer).setUint32(0, head.length, true)
  const columns = new Uint8Array(ROWS * wide)
  for (let j = 0; j < wide; j++) for (let row = 0; row < ROWS; row++) columns[j * ROWS + row] = rows[row * wide + j]! & 255
  const floats = NUMBERS.map((name) => new Uint8Array(numbers[name].buffer, numbers[name].byteOffset, numbers[name].byteLength))
  return gzipSync(Buffer.concat([new TextEncoder().encode(MAGIC), length, head, ...floats, columns]), { level: 9 })
}
