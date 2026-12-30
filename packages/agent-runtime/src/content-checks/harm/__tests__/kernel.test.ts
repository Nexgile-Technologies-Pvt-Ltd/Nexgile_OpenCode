/** SAF-4: the instructions of the machine and plain JavaScript give the very same numbers, so a text is judged the same on every machine. */
import { describe, expect, test } from 'bun:test'
import { randomFrom } from '../../../testing/random.ts'
import { bestKernel, fastKernel, type Kernel, LARGEST, Places, plainKernel } from '../kernel.ts'

const PAGE = 65_536
/** What both kernels have in the first bytes after the same sum with the same numbers. */
function both(bytes: number, fill: (buffer: ArrayBuffer) => void, sum: (kernel: Kernel) => void): [Uint8Array, Uint8Array] {
  return [fastKernel(bytes)!, plainKernel(bytes)].map((kernel) => {
    fill(kernel.memory.buffer)
    sum(kernel)
    return new Uint8Array(kernel.memory.buffer).slice()
  }) as [Uint8Array, Uint8Array]
}

describe('the sums', () => {
  test('this machine has the instructions, else nothing here would be compared', () => {
    expect(fastKernel(1)).not.toBeNull()
    expect(bestKernel(1).memory).toBeInstanceOf(WebAssembly.Memory)
  })

  test('without enough memory in one piece there is no fast one', () => {
    expect(fastKernel(2 ** 33)).toBeNull()
  })

  test('a row of whole numbers times a table, in every size', () => {
    for (const width of [32, 64, 128, 384, 768]) {
      for (const rows of [1, 3, 12, 50]) {
        const { below } = randomFrom(width + rows)
        const [row, whole] = [Array.from({ length: width }, () => below(2 * LARGEST + 1) - LARGEST), Array.from({ length: width * rows }, () => below(255) - 127)]
        const places = new Places()
        const [at, table, out] = [places.of(width * 2), places.of(whole.length), places.of(rows * 4)]
        const [fast, plain] = both(places.end, (buffer) => {
          new Int16Array(buffer, at).set(row)
          new Int8Array(buffer, table).set(whole)
        }, (kernel) => kernel.multiply(at, table, width, rows, out))
        expect(fast).toEqual(plain)
        const sums = new Int32Array(fast.buffer, out, rows)
        expect([...sums]).toEqual(Array.from({ length: rows }, (_, r) => row.reduce((sum, value, i) => sum + value * whole[r * width + i]!, 0)))
      }
    }
  }, 30_000)

  test('the largest sum there can be does not run over', () => {
    const [fast] = both(PAGE, (buffer) => {
      new Int16Array(buffer, 0, 768).fill(LARGEST)
      new Int8Array(buffer, 2_048, 768).fill(127)
    }, (kernel) => kernel.multiply(0, 2_048, 768, 1, 4_096))
    expect(new Int32Array(fast.buffer, 4_096, 1)[0]).toBe(768 * LARGEST * 127)
  })

  test('rows of other numbers, each times a number, on top of what is there', () => {
    for (const width of [4, 32, 96]) {
      for (const rows of [4, 12, 32, 96]) {
        const { below } = randomFrom(width * rows)
        const some = (length: number) => Array.from({ length }, () => Math.fround((below(2_000_001) / 1_000_000 - 1) * 10 ** (below(9) - 4)))
        const [row, table, before] = [some(rows), some(rows * width), some(width)]
        const places = new Places()
        const [at, begin, out] = [places.of(rows * 4), places.of(table.length * 4), places.of(width * 4)]
        const [fast, plain] = both(places.end, (buffer) => {
          new Float32Array(buffer, at).set(row)
          new Float32Array(buffer, begin).set(table)
          new Float32Array(buffer, out).set(before)
        }, (kernel) => kernel.add(at, begin, width, rows, out))
        expect(fast).toEqual(plain)
        const sums = new Float32Array(fast.buffer, out, width)
        for (const [i, sum] of sums.entries()) {
          const parts = row.map((times, r) => times * table[r * width + i]!)
          expect(Math.abs(sum - parts.reduce((all, one) => all + one, before[i]!))).toBeLessThan(1e-5 * parts.reduce((all, one) => all + Math.abs(one), 1 + Math.abs(before[i]!)))
        }
      }
    }
  }, 30_000)

  test('places do not lie over each other and begin at a multiple of 16', () => {
    const places = new Places()
    expect([places.of(1), places.of(16), places.of(17), places.of(4), places.end]).toEqual([0, 16, 32, 64, 80])
  })
})
