// DRD-8: pixels of a PDF as a PNG file, read back by a decoder of its own.
import { crc32, inflateSync } from 'node:zlib'
import { describe, expect, test } from 'bun:test'
import { encodePng, type Pixels } from '../convert/png.ts'
import { imageInfo } from '../image-info.ts'

/** The size, the colour type and the samples of a PNG file as `encodePng` writes them: 8 bits, no filter, no interlace. */
function decoded(file: Uint8Array) {
  const bytes = Buffer.from(file)
  const parts: Record<string, Buffer> = {}
  for (let at = 8; at < bytes.length; ) {
    const length = bytes.readUInt32BE(at)
    const data = bytes.subarray(at + 8, at + 8 + length)
    expect(bytes.readUInt32BE(at + 8 + length)).toBe(crc32(bytes.subarray(at + 4, at + 8 + length)))
    parts[bytes.toString('latin1', at + 4, at + 8)] = data
    at += length + 12
  }
  const [width, height] = [parts.IHDR!.readUInt32BE(0), parts.IHDR!.readUInt32BE(4)]
  const samples = parts.IHDR![9] === 0 ? 1 : 3
  const raw = inflateSync(parts.IDAT!)
  const rows = Array.from({ length: height }, (_, y) => {
    const start = y * (width * samples + 1)
    expect(raw[start]).toBe(0)
    return [...raw.subarray(start + 1, start + 1 + width * samples)]
  })
  return { width, height, samples, rows }
}
const encoded = (pixels: Pixels, maxBytes = 1_000_000) => encodePng(pixels, maxBytes)!

describe('pixels as a PNG file', () => {
  test('one bit a pixel (1 is white), RGB, and RGBA on white', () => {
    // 10 pixels wide: a row takes two bytes
    expect(decoded(encoded({ width: 10, height: 2, kind: 1, data: new Uint8Array([0b10000000, 0b01000000, 0b01111111, 0b10000000]) }))).toEqual({
      width: 10, height: 2, samples: 1,
      rows: [[255, 0, 0, 0, 0, 0, 0, 0, 0, 255], [0, 255, 255, 255, 255, 255, 255, 255, 255, 0]],
    })
    expect(decoded(encoded({ width: 2, height: 1, kind: 2, data: new Uint8Array([1, 2, 3, 200, 100, 0]) }))).toEqual({ width: 2, height: 1, samples: 3, rows: [[1, 2, 3, 200, 100, 0]] })
    expect(decoded(encoded({ width: 3, height: 1, kind: 3, data: new Uint8ClampedArray([10, 20, 30, 255, 10, 20, 30, 0, 0, 0, 0, 51]) })).rows).toEqual([[10, 20, 30, 255, 255, 255, 204, 204, 204]])
  })

  test('a picture with a long side is made smaller, each pixel the average of those it stands for', () => {
    const [width, height] = [4800, 4]
    const data = new Uint8Array(width * height * 3)
    for (let i = 0; i < width * height; i++) data.fill(i % 2 === 0 ? 100 : 200, i * 3, i * 3 + 3)
    const small = decoded(encoded({ width, height, kind: 2, data }))
    expect([small.width, small.height]).toEqual([2400, 2])
    expect(new Set(small.rows.flat())).toEqual(new Set([150]))
  })

  test('it stays under the size asked for, whatever the picture', () => {
    const side = 300
    const noise = new Uint8Array(side * side * 3)
    let seed = 7
    for (let i = 0; i < noise.length; i++) noise[i] = (seed = (seed * 1103515245 + 12345) % 2147483648) >> 16
    const file = encoded({ width: side, height: side, kind: 2, data: noise }, 20_000)
    expect(file.length).toBeLessThanOrEqual(20_000)
    expect(imageInfo(file)).toMatchObject({ contentType: 'image/png' })
    expect(decoded(encoded({ width: 1, height: 1, kind: 2, data: new Uint8Array([1, 2, 3]) }, 1)).rows).toEqual([[1, 2, 3]])
  })

  test('pixels of a kind it does not know, or none, are no picture', () => {
    expect(encodePng({ width: 1, height: 1, kind: 9, data: new Uint8Array(4) }, 1000)).toBeNull()
    expect(encodePng({ width: 0, height: 5, kind: 2, data: new Uint8Array() }, 1000)).toBeNull()
  })
})
