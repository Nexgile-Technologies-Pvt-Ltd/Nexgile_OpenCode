/** What is sealed opens again, piece by piece, and nothing else does. */
import { randomBytes } from 'node:crypto'
import { expect, test } from 'bun:test'
import { openSegment, segmentAt, SEGMENT_BYTES, segmentsOf, sealedSize, Sealer } from '../seal.ts'

const sealed = (key: Uint8Array, plain: Uint8Array, piece: number): Buffer => {
  const sealer = new Sealer(key, plain.length)
  const out: Buffer[] = []
  for (let at = 0; at < plain.length; at += piece) out.push(sealer.push(plain.subarray(at, at + piece)))
  return Buffer.concat([...out, sealer.end()])
}
const opened = (key: Uint8Array, size: number, file: Uint8Array): Buffer =>
  Buffer.concat(Array.from({ length: segmentsOf(size) }, (_, i) => {
    const { from, length } = segmentAt(size, i)
    return openSegment(key, size, i, file.subarray(from, from + length))
  }))

test('a file of any length opens again, however it came', () => {
  const key = randomBytes(32)
  for (const size of [1, 15, SEGMENT_BYTES - 1, SEGMENT_BYTES, SEGMENT_BYTES + 1, 3 * SEGMENT_BYTES, 5 * SEGMENT_BYTES + 77]) {
    const plain = randomBytes(size)
    for (const piece of [1_000, SEGMENT_BYTES, 4 * 1024 * 1024]) {
      const file = sealed(key, plain, piece)
      expect(file.length).toBe(sealedSize(size))
      expect(opened(key, size, file).equals(plain)).toBe(true)
    }
  }
})

test('nothing opens that was changed, cut, moved, or sealed with another key', () => {
  const key = randomBytes(32)
  const size = 2 * SEGMENT_BYTES + 10
  const file = sealed(key, randomBytes(size), 1 << 20)
  const first = file.subarray(0, segmentAt(size, 0).length)
  const changed = Buffer.from(first)
  changed[100]! ^= 1
  expect(() => openSegment(key, size, 0, changed)).toThrow()
  expect(() => openSegment(randomBytes(32), size, 0, first)).toThrow()
  expect(() => openSegment(key, size, 1, first)).toThrow()
  expect(() => openSegment(key, size - 1, 0, first)).toThrow()
  expect(() => openSegment(key, size, 0, first.subarray(0, 8))).toThrow()
  const short = new Sealer(key, 10)
  short.push(randomBytes(9))
  expect(() => short.end()).toThrow('fewer')
  expect(() => new Sealer(key, 10).push(randomBytes(11))).toThrow('more')
})
