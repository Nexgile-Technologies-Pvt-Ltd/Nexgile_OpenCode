/**
 * The second look at a sentence of which the first model (`../model.ts`) is not sure. It reads the sentence as a whole, so it knows a threat from a
 * story about one, and takes some milliseconds for it: a small transformer, made out of an open model of many languages
 * (`scripts/harmful-content/README.md`). It needs nothing but this folder and its weights.
 */
import { gunzipSync, gzipSync } from 'node:zlib'
import { CONTENT_HARMS, HARM_LEVELS } from '../../../contracts/index.ts'
import { bestKernel, FOUR, type Kernel, type KernelOf, LARGEST, Places, STEP } from '../kernel.ts'
import { cutInPieces, type Pieces, PIECES_MOST, piecesOf } from './tokens.ts'

const ANSWERS = CONTENT_HARMS.length * HARM_LEVELS.length

/** A table of small whole numbers, row by row. A number is worth `scale` of its row. */
interface Table {
  rows: number
  width: number
  numbers: Int8Array
  scale: Float32Array
}
/** A table, and what is added to each row of the result. */
export interface Linear extends Table {
  plus: Float32Array
}
/** Brings numbers to the mean 0 and the size 1, then to `times` and `plus`. */
export interface Even {
  times: Float32Array
  plus: Float32Array
}
export interface SecondLayer {
  q: Linear
  k: Linear
  v: Linear
  o: Linear
  up: Linear
  down: Linear
  one: Even
  two: Even
}
export interface SecondWeights {
  /** The pieces that it knows, and how likely each is. */
  names: string[]
  worth: Float32Array
  heads: number
  rows: Table
  widen: Linear
  /** What the place in the sentence adds, for `PIECES_MOST` places. */
  places: Float32Array
  start: Even
  layers: SecondLayer[]
  last: Linear
  /** From which chance on an answer counts. */
  sure: Float32Array
  /** From which chance of the first model on a sentence is looked at. */
  doubt: number
}

const TINY = 1e-6
const HALF_UP = LARGEST + 1.5

/** A row of `x` as whole numbers in `large`. How much one of them is worth is the answer. */
function toWhole(x: Float32Array, from: number, width: number, large: Int16Array): number {
  let most = 0
  for (let i = 0; i < width; i++) {
    const size = Math.abs(x[from + i]!)
    if (size > most) most = size
  }
  const step = most / LARGEST || 1
  const times = 1 / step
  // `Math.round`, in a way that takes a third of the time
  for (let i = 0; i < width; i++) large[i] = ((x[from + i]! * times + HALF_UP) | 0) - (LARGEST + 1)
  return step
}
/** The sums of a row are numbers again. */
function toOthers(whole: Int32Array, step: number, scale: Float32Array, plus: Float32Array, y: Float32Array, to: number): void {
  const rows = scale.length
  for (let r = 0; r < rows; r++) y[to + r] = whole[r]! * scale[r]! * step + plus[r]!
}

function toEven(x: Float32Array, wide: number, { times, plus }: Even): void {
  for (let at = 0; at < x.length; at += wide) {
    let mean = 0
    for (let i = 0; i < wide; i++) mean += x[at + i]!
    mean /= wide
    let size = 0
    for (let i = 0; i < wide; i++) size += (x[at + i]! - mean) ** 2
    const by = 1 / Math.sqrt(size / wide + TINY)
    for (let i = 0; i < wide; i++) x[at + i] = (x[at + i]! - mean) * by * times[i]! + plus[i]!
  }
}

/** Lets through what is large and hardly anything of what is below 0 (GELU), read from a table: 256 steps for each 1 between -8 and 8. */
const [SOFT_TO, SOFT_STEPS] = [8, 256]
const SOFT = Float32Array.from({ length: 2 * SOFT_TO * SOFT_STEPS + 2 }, (_, i) => {
  const value = i / SOFT_STEPS - SOFT_TO
  return 0.5 * value * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (value + 0.044715 * value ** 3)))
})
function soften(x: Float32Array): void {
  for (let i = 0; i < x.length; i++) {
    const value = x[i]!
    if (value >= SOFT_TO) continue
    if (value <= -SOFT_TO) x[i] = 0
    else {
      const at = (value + SOFT_TO) * SOFT_STEPS
      const step = at | 0
      x[i] = SOFT[step]! + (SOFT[step + 1]! - SOFT[step]!) * (at - step)
    }
  }
}

export class SecondModel {
  private readonly pieces: Pieces
  private readonly kernel: Kernel
  /** Where each table lies in the memory of the kernel, and the places that are used again with each sum. */
  private readonly tables = new Map<Table, number>()
  private readonly at: { large: number; whole: number; row: number; table: number; out: number }
  private readonly large: Int16Array
  private readonly whole: Int32Array
  private readonly row: Float32Array
  private readonly table: Float32Array
  private readonly out: Float32Array

  constructor(readonly weights: SecondWeights, kernelOf: KernelOf = bestKernel) {
    this.pieces = piecesOf(weights.names, weights.worth)
    const { widen, layers, last, heads } = weights
    const tables = [widen, ...layers.flatMap(({ q, k, v, o, up, down }) => [q, k, v, o, up, down]), last]
    const widest = Math.max(...tables.map(({ width }) => width))
    const most = Math.max(...tables.map(({ rows }) => rows))
    /** What one head has of a piece, and the largest of the tables for `beside`. */
    const part = widen.rows / heads
    const longest = Math.max(part, PIECES_MOST)
    const places = new Places()
    this.at = { large: places.of(widest * 2), whole: places.of(most * 4), row: places.of(longest * 4), table: places.of(part * PIECES_MOST * 4), out: places.of(longest * 4) }
    for (const table of tables) this.tables.set(table, places.of(table.numbers.length))
    this.kernel = kernelOf(places.end)
    const { buffer } = this.kernel.memory
    const small = new Int8Array(buffer)
    for (const [table, at] of this.tables) small.set(table.numbers, at)
    this.large = new Int16Array(buffer, this.at.large, widest)
    this.whole = new Int32Array(buffer, this.at.whole, most)
    this.row = new Float32Array(buffer, this.at.row, longest)
    this.table = new Float32Array(buffer, this.at.table, part * PIECES_MOST)
    this.out = new Float32Array(buffer, this.at.out, longest)
  }

  /** Each row of `x` times each of the tables, which all have rows of the same length. */
  private through(x: Float32Array, ...tables: Linear[]): Float32Array[] {
    const { large, whole, kernel } = this
    const { width } = tables[0]!
    const words = x.length / width
    const out = tables.map(({ rows }) => new Float32Array(words * rows))
    for (let word = 0; word < words; word++) {
      const step = toWhole(x, word * width, width, large)
      for (let t = 0; t < tables.length; t++) {
        const { rows, scale, plus } = tables[t]!
        kernel.multiply(this.at.large, this.tables.get(tables[t]!)!, width, rows, this.at.whole)
        toOthers(whole, step, scale, plus, out[t]!, word * rows)
      }
    }
    return out
  }

  /** Each piece looks at all others and takes from each as much as fits to it. */
  private beside(x: Float32Array, { q, k, v, o }: SecondLayer, wide: number): Float32Array {
    const [asks, has, gives] = this.through(x, q, k, v) as [Float32Array, Float32Array, Float32Array]
    const { kernel, at, row, table, out } = this
    const words = x.length / wide
    const four = Math.ceil(words / FOUR) * FOUR
    const part = wide / this.weights.heads
    const near = 1 / Math.sqrt(part)
    const y = new Float32Array(x.length)
    const shares = new Float32Array(words * four)
    for (let head = 0; head < wide; head += part) {
      // how well each fits to each: a line of the table holds one number of all pieces
      for (let i = 0; i < part; i++) for (let other = 0; other < words; other++) table[i * four + other] = has[other * wide + head + i]!
      for (let word = 0; word < words; word++) {
        for (let i = 0; i < part; i++) row[i] = asks[word * wide + head + i]! * near
        out.fill(0, 0, four)
        kernel.add(at.row, at.table, four, part, at.out)
        let most = Number.NEGATIVE_INFINITY
        for (let other = 0; other < words; other++) if (out[other]! > most) most = out[other]!
        let all = 0
        for (let other = 0; other < words; other++) all += out[other] = Math.exp(out[other]! - most)
        for (let other = 0; other < words; other++) shares[word * four + other] = out[other]! / all
      }
      // and so much each takes
      for (let other = 0; other < words; other++) for (let i = 0; i < part; i++) table[other * part + i] = gives[other * wide + head + i]!
      for (let word = 0; word < words; word++) {
        for (let other = 0; other < four; other++) row[other] = shares[word * four + other]!
        out.fill(0, 0, part)
        kernel.add(at.row, at.table, part, four, at.out)
        for (let i = 0; i < part; i++) y[word * wide + head + i] = out[i]!
      }
    }
    return this.through(y, o)[0]!
  }

  /** The chance of each answer: `hate` low, medium, high, `threats` low and so on. */
  chances(sentence: string): Float32Array {
    const { rows, widen, places, start, layers, last } = this.weights
    const wide = widen.rows
    const pieces = cutInPieces(sentence, this.pieces)
    const thin = new Float32Array(pieces.length * rows.width)
    for (const [i, id] of pieces.entries()) for (let j = 0; j < rows.width; j++) thin[i * rows.width + j] = rows.numbers[id * rows.width + j]! * rows.scale[id]!
    const x = this.through(thin, widen)[0]!
    for (let i = 0; i < x.length; i++) x[i]! += places[i]!
    toEven(x, wide, start)
    for (const layer of layers) {
      const near = this.beside(x, layer, wide)
      for (let i = 0; i < x.length; i++) x[i]! += near[i]!
      toEven(x, wide, layer.one)
      const more = this.through(x, layer.up)[0]!
      soften(more)
      const added = this.through(more, layer.down)[0]!
      for (let i = 0; i < x.length; i++) x[i]! += added[i]!
      toEven(x, wide, layer.two)
    }
    const mean = new Float32Array(wide)
    for (let i = 0; i < x.length; i++) mean[i % wide]! += x[i]! / pieces.length
    return this.through(mean, last)[0]!.map((sum) => 1 / (1 + Math.exp(-sum)))
  }
}

// ── the file ────────────────────────────────────────────────────────────────

const MAGIC = 'NXGHARM2'
const TABLES = ['q', 'k', 'v', 'o', 'up', 'down'] as const

/** All parts of the model in the order in which they stand in the file, each through `table` or `numbers`. */
function each(weights: SecondWeights, table: (one: Table) => Table, numbers: (some: Float32Array) => Float32Array): SecondWeights {
  const linear = (one: Linear): Linear => ({ ...table(one), plus: numbers(one.plus) })
  const even = ({ times, plus }: Even): Even => ({ times: numbers(times), plus: numbers(plus) })
  return {
    ...weights,
    sure: numbers(weights.sure), worth: numbers(weights.worth), places: numbers(weights.places), start: even(weights.start),
    rows: table(weights.rows), widen: linear(weights.widen), last: linear(weights.last),
    layers: weights.layers.map((layer) => ({ ...(Object.fromEntries(TABLES.map((name) => [name, linear(layer[name])])) as Pick<SecondLayer, (typeof TABLES)[number]>), one: even(layer.one), two: even(layer.two) })),
  }
}

interface Head {
  heads: number
  doubt: number
  names: string[]
  thin: number
  wide: number
  /** Numbers between the two tables `up` and `down` of a layer. */
  between: number
  layers: number
}

function emptyOf({ heads, doubt, names, thin, wide, between, layers }: Head): SecondWeights {
  const table = (rows: number, width: number): Table => ({ rows, width, numbers: new Int8Array(rows * width), scale: new Float32Array(rows) })
  const linear = (rows: number, width: number): Linear => ({ ...table(rows, width), plus: new Float32Array(rows) })
  const even = (): Even => ({ times: new Float32Array(wide), plus: new Float32Array(wide) })
  return {
    names, heads, doubt, worth: new Float32Array(names.length), sure: new Float32Array(ANSWERS), places: new Float32Array(PIECES_MOST * wide), start: even(),
    rows: table(names.length, thin), widen: linear(wide, thin), last: linear(ANSWERS, wide),
    layers: Array.from({ length: layers }, () => ({ q: linear(wide, wide), k: linear(wide, wide), v: linear(wide, wide), o: linear(wide, wide), up: linear(between, wide), down: linear(wide, between), one: even(), two: even() })),
  }
}

export function readSecondWeights(file: Uint8Array): SecondWeights {
  const bytes = gunzipSync(file)
  const text = new TextDecoder()
  if (text.decode(bytes.subarray(0, 8)) !== MAGIC) throw new TypeError('This file is not the second model for harmful content.')
  const headLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, true)
  const head = JSON.parse(text.decode(bytes.subarray(12, 12 + headLength))) as Head
  let at = 12 + headLength
  const part = (length: number): Uint8Array<ArrayBuffer> => {
    if (at + length > bytes.length) throw new TypeError('The second model for harmful content was cut off.')
    return new Uint8Array(bytes.subarray(at, (at += length)))
  }
  const numbers = (some: Float32Array): Float32Array => new Float32Array(part(some.byteLength).buffer)
  return each(emptyOf(head), (one) => ({ ...one, scale: numbers(one.scale), numbers: new Int8Array(part(one.numbers.length).buffer) }), numbers)
}

export function writeSecondWeights(weights: SecondWeights): Uint8Array {
  const { names, heads, doubt, rows, widen, layers } = weights
  const head = new TextEncoder().encode(JSON.stringify({ heads, doubt, names, thin: rows.width, wide: widen.rows, between: layers[0]!.up.rows, layers: layers.length } satisfies Head))
  const length = new Uint8Array(4)
  new DataView(length.buffer).setUint32(0, head.length, true)
  const parts: Uint8Array[] = [new TextEncoder().encode(MAGIC), length, head]
  const add = <T extends Float32Array | Int8Array>(some: T): T => {
    parts.push(new Uint8Array(some.buffer, some.byteOffset, some.byteLength))
    return some
  }
  each(weights, (one) => {
    if (one !== rows && one.width % STEP !== 0) throw new RangeError(`A row of a table has a multiple of ${STEP} numbers.`)
    return { ...one, scale: add(one.scale), numbers: add(one.numbers) }
  }, add)
  return gzipSync(Buffer.concat(parts), { level: 9 })
}

/** A table of numbers as small whole ones, each row with a scale of its own. */
export function smallNumbers(from: Float32Array, rows: number, width: number): Table {
  const [numbers, scale] = [new Int8Array(rows * width), new Float32Array(rows)]
  for (let r = 0; r < rows; r++) {
    let largest = 0
    for (let i = 0; i < width; i++) largest = Math.max(largest, Math.abs(from[r * width + i]!))
    scale[r] = largest === 0 ? 1 : largest / 127
    for (let i = 0; i < width; i++) numbers[r * width + i] = Math.round(from[r * width + i]! / scale[r]!)
  }
  return { rows, width, numbers, scale }
}
