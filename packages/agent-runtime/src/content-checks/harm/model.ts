/**
 * The small model that says how likely a sentence is hate, a threat, sexual or about self-harm, and how bad it is. Each word gets a short row of
 * numbers from its features (`features.ts`), two layers look at the words beside each other, and what stands out most in the sentence decides.
 * It takes a fraction of a millisecond for a sentence and needs nothing but this folder and its weights.
 */
import { gunzipSync, gzipSync } from 'node:zlib'
import { CONTENT_HARMS, HARM_LEVELS } from '../../contracts/index.ts'
import { type Features, ROWS } from './features.ts'
import { bestKernel, FOUR, type Kernel, type KernelOf, Places } from './kernel.ts'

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

const BYTES = Float32Array.BYTES_PER_ELEMENT

export class HarmModel {
  private readonly kernel: Kernel
  /** Where the numbers of the layers lie in the memory of the kernel, and the row and the sums of the word that is looked at. */
  private readonly at: { first: number; second: number; row: number; sums: number }
  private readonly row: Float32Array
  private readonly sums: Float32Array

  constructor(readonly weights: HarmWeights, kernelOf: KernelOf = bestKernel) {
    const { first, second, wide, inner } = weights
    if (wide % FOUR !== 0 || inner % FOUR !== 0) throw new RangeError(`A row of a layer has a multiple of ${FOUR} numbers.`)
    const places = new Places()
    const longest = Math.max(wide, inner)
    this.at = { first: places.of(first.length * BYTES), second: places.of(second.length * BYTES), row: places.of(longest * BYTES), sums: places.of(inner * BYTES) }
    this.kernel = kernelOf(places.end)
    const { buffer } = this.kernel.memory
    new Float32Array(buffer, this.at.first).set(first)
    new Float32Array(buffer, this.at.second).set(second)
    this.row = new Float32Array(buffer, this.at.row, longest)
    this.sums = new Float32Array(buffer, this.at.sums, inner)
  }

  /** For each word: the largest of 0 and `weights` times the three words, plus `plus`. */
  private layer(from: Float32Array, wide: number, weights: number, plus: Float32Array, reach: number): Float32Array {
    const { inner } = this.weights
    const { kernel, at, row, sums } = this
    const words = from.length / wide
    const out = new Float32Array(words * inner)
    for (let word = 0; word < words; word++) {
      sums.set(plus)
      for (let part = 0; part < 3; part++) {
        const other = word + (part - 1) * reach
        if (other < 0 || other >= words) continue
        for (let j = 0; j < wide; j++) row[j] = from[other * wide + j]!
        kernel.add(at.row, weights + part * wide * inner * BYTES, inner, wide, at.sums)
      }
      for (let k = 0; k < inner; k++) if (sums[k]! > 0) out[word * inner + k] = sums[k]!
    }
    return out
  }

  /** The chance of each answer: `hate` low, medium, high, `threats` low and so on. */
  chances({ rows, ends }: Features): Float32Array {
    const { weights } = this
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
    const near = this.layer(own, wide, this.at.first, weights.firstPlus, REACH[0])
    const far = this.layer(near, inner, this.at.second, weights.secondPlus, REACH[1])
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
