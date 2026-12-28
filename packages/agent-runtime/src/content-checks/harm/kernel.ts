/**
 * The two sums that take nearly all of the time of the small models: a row of numbers times a table. A few instructions of WebAssembly do four or
 * eight of them at a time. Where a machine has none of these instructions, plain JavaScript does the same sums with the very same results, only
 * several times slower.
 */

/** A row of whole numbers has a multiple of so many. */
export const STEP = 32
/** The largest whole number of a row that is multiplied: 768 products of it and 127 still fit into 32 bits. */
export const LARGEST = 16_383
/** Rows and tables of other numbers have a multiple of so many, both ways. */
export const FOUR = 4

/** All places are in the memory of the kernel, in bytes, and at a multiple of 16. */
export interface Sums {
  /** Whole numbers: `out[r]` = the sum of `row[i] * table[r * width + i]`, for `rows` rows. The row has 16 bits, the table 8, the sums 32. */
  multiply(row: number, table: number, width: number, rows: number, out: number): void
  /** Other numbers of 32 bits: `row[r] * table[r * width + i]` is added to `out[i]`, for one of the `rows` rows after the other. */
  add(row: number, table: number, width: number, rows: number, out: number): void
}
export interface Kernel extends Sums {
  memory: { readonly buffer: ArrayBuffer }
}

const PAGE = 65_536
const [I32, V128, FUNCTION, EMPTY] = [0x7f, 0x7b, 0x60, 0x40]

/** A whole number as WebAssembly writes it: seven bits in a byte, the lowest first. */
function leb(value: number): number[] {
  const out: number[] = []
  for (let rest = value; ; rest >>>= 7) {
    if (rest < 128) return [...out, rest]
    out.push((rest & 127) | 128)
  }
}
const section = (id: number, ...body: number[]): number[] => [id, ...leb(body.length), ...body]
const named = (name: string): number[] => [name.length, ...new TextEncoder().encode(name)]

const get = (local: number): number[] => [0x20, local]
const set = (local: number): number[] => [0x21, local]
const keep = (local: number): number[] => [0x22, local]
const number = (value: number): number[] => [0x41, ...leb(value)]
const [ADD, SUBTRACT, SHIFT, IS_LESS, STORE] = [0x6a, 0x6b, 0x74, 0x49, 0x36]
const [LOOP, END, AGAIN_IF] = [0x03, 0x0b, 0x0d]
const simd = (code: number, ...more: number[]): number[] => [0xfd, ...leb(code), ...more]
const LANES = { load: 0x00, loadWider: 0x01, loadOne: 0x09, store: 0x0b, constant: 0x0c, lane: 0x1b, addWhole: 0xae, dot: 0xba, add: 0xe4, times: 0xe6 }
/** The five that both functions are given. */
const [ROW, TABLE, WIDTH, ROWS, OUT] = [0, 1, 2, 3, 4]

function multiplyBody(): number[] {
  const [at, one, two] = [5, 6, 7]
  /** Eight numbers of the row times eight of the table, in pairs, on top of what `sum` has. `i`: which eight of the 32. */
  const eight = (sum: number, i: number): number[] => [
    ...get(sum),
    ...get(ROW), ...get(at), ...number(1), SHIFT, ADD, ...simd(LANES.load, 1, ...leb(i * 16)),
    ...get(TABLE), ...get(at), ADD, ...simd(LANES.loadWider, 0, ...leb(i * 8)),
    ...simd(LANES.dot), ...simd(LANES.addWhole), ...set(sum),
  ]
  const nothing = simd(LANES.constant, ...Array.from({ length: 16 }, () => 0))
  const lane = (i: number): number[] => [...get(one), ...simd(LANES.lane, i)]
  return [
    2, 1, I32, 2, V128, // `at`, then `one` and `two`
    LOOP, EMPTY, // for each row of the table
    ...nothing, ...set(one), ...nothing, ...set(two), ...number(0), ...set(at),
    LOOP, EMPTY, // for each 32 numbers
    ...eight(one, 0), ...eight(two, 1), ...eight(one, 2), ...eight(two, 3),
    ...get(at), ...number(STEP), ADD, ...keep(at), ...get(WIDTH), IS_LESS, AGAIN_IF, 0,
    END,
    ...get(one), ...get(two), ...simd(LANES.addWhole), ...set(one),
    ...get(OUT), ...lane(0), ...lane(1), ADD, ...lane(2), ADD, ...lane(3), ADD, STORE, 2, 0,
    ...get(OUT), ...number(4), ADD, ...set(OUT),
    ...get(TABLE), ...get(WIDTH), ADD, ...set(TABLE),
    ...get(ROWS), ...number(1), SUBTRACT, ...keep(ROWS), AGAIN_IF, 0,
    END,
    END,
  ]
}

function addBody(): number[] {
  const [at, line] = [5, 6]
  const times = [7, 8, 9, 10]
  // `line` is the number of bytes in a row of the table
  const next = [...get(TABLE), ...get(line), ADD, ...set(TABLE)]
  /** Where the four rows begin: `TABLE` and three behind it. */
  const begins = [11, 12, 13]
  return [
    3, 2, I32, 4, V128, 3, I32,
    ...get(WIDTH), ...number(2), SHIFT, ...set(line),
    LOOP, EMPTY, // for each four rows of the table
    ...times.flatMap((four, i) => [...get(ROW), ...simd(LANES.loadOne, 2, i * 4), ...set(four)]),
    ...begins.flatMap((begin, i) => [...get(i === 0 ? TABLE : begins[i - 1]!), ...get(line), ADD, ...set(begin)]),
    ...number(0), ...set(at),
    LOOP, EMPTY, // for each four numbers of them
    ...get(OUT), ...get(at), ADD,
    ...get(OUT), ...get(at), ADD, ...simd(LANES.load, 2, 0),
    ...times.flatMap((four, i) => [...get(four), ...get(i === 0 ? TABLE : begins[i - 1]!), ...get(at), ADD, ...simd(LANES.load, 2, 0), ...simd(LANES.times), ...simd(LANES.add)]),
    ...simd(LANES.store, 2, 0),
    ...get(at), ...number(16), ADD, ...keep(at), ...get(line), IS_LESS, AGAIN_IF, 0,
    END,
    ...get(ROW), ...number(16), ADD, ...set(ROW),
    ...next, ...next, ...next, ...next,
    ...get(ROWS), ...number(FOUR), SUBTRACT, ...keep(ROWS), AGAIN_IF, 0,
    END,
    END,
  ]
}

function moduleBytes(): Uint8Array<ArrayBuffer> {
  const bodies = [multiplyBody(), addBody()]
  return Uint8Array.from([
    0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, 1, FUNCTION, 5, I32, I32, I32, I32, I32, 0),
    ...section(2, 1, ...named('m'), ...named('memory'), 0x02, 0, 1),
    ...section(3, 2, 0, 0),
    ...section(7, 2, ...named('multiply'), 0, 0, ...named('add'), 0, 1),
    ...section(10, 2, ...bodies.flatMap((body) => [...leb(body.length), ...body])),
  ])
}

export function plainKernel(bytes: number): Kernel {
  const buffer = new ArrayBuffer(Math.ceil(bytes / PAGE) * PAGE)
  const [small, large, whole, other] = [new Int8Array(buffer), new Int16Array(buffer), new Int32Array(buffer), new Float32Array(buffer)]
  return {
    memory: { buffer },
    multiply(row, table, width, rows, out) {
      for (let r = 0; r < rows; r++) {
        const begin = table + r * width
        let sum = 0
        for (let i = 0; i < width; i++) sum += large[(row >> 1) + i]! * small[begin + i]!
        whole[(out >> 2) + r] = sum
      }
    },
    add(row, table, width, rows, out) {
      for (let r = 0; r < rows; r++) {
        const times = other[(row >> 2) + r]!
        const begin = (table >> 2) + r * width
        // to 32 bits after each step, as the instructions do it
        for (let i = 0; i < width; i++) other[(out >> 2) + i] = Math.fround(other[(out >> 2) + i]! + Math.fround(times * other[begin + i]!))
      }
    },
  }
}

/** Null: this machine has not the instructions, or not the memory in one piece. */
export function fastKernel(bytes: number): Kernel | null {
  try {
    const memory = new WebAssembly.Memory({ initial: Math.ceil(bytes / PAGE) })
    const { exports } = new WebAssembly.Instance(new WebAssembly.Module(moduleBytes()), { m: { memory } })
    return { ...(exports as unknown as Sums), memory }
  } catch {
    return null
  }
}

export type KernelOf = (bytes: number) => Kernel
export const bestKernel: KernelOf = (bytes) => fastKernel(bytes) ?? plainKernel(bytes)

/** Hands out places in the memory of a kernel before it is made: `places.of(bytes)`, then `kernelOf(places.end)`. */
export class Places {
  end = 0
  of(bytes: number): number {
    const at = this.end
    this.end = Math.ceil((at + bytes) / 16) * 16
    return at
  }
}
