import { describe, expect, test } from 'bun:test'
import { unpackRich } from '../rich-text-packed.ts'
import { packedRich, unpackedRich } from '../testing/rich-text.ts'

const text = (bytes: Uint8Array): string => Buffer.from(bytes).toString('latin1')
const read = (hex: string) => {
  const found = unpackRich(new Uint8Array(Buffer.from(hex.replaceAll(' ', ''), 'hex')))
  return found && { text: text(found.bytes), isWhole: found.isWhole }
}

describe('packed rich text', () => {
  test('the two examples of the specification (MS-OXRTFCP 4)', () => {
    expect(read('2d 00 00 00 2b 00 00 00 4c 5a 46 75 f1 c5 c7 a7 03 00 0a 00 72 63 70 67 31 32 35 42 32 0a f3 20 68 65 6c 09 00 20 62 77 05 b0 6c 64 7d 0a 80 0f a0')).toEqual({
      text: '{\\rtf1\\ansi\\ansicpg1252\\pard hello world}\r\n',
      isWhole: true,
    })
    // here the last sign is said by its place while it is being written
    expect(read('1a 00 00 00 1c 00 00 00 4c 5a 46 75 e2 d4 4b 51 41 00 04 20 57 58 59 5a 0d 6e 7d 01 0e b0')).toEqual({ text: '{\\rtf1 WXYZWXYZWXYZWXYZWXYZ}', isWhole: true })
  })

  test('texts of every length, also those that go round the ring many times', () => {
    const words = ['price', 'lamp', '\\par ', '{\\b ', '}', '39,90 ', "\\'fc", '\u00ff', '\0', 'desk ']
    let seed = 7
    const next = () => (seed = (seed * 48271) % 2147483647)
    for (let length = 0; length < 400; length += 7) {
      const own = Array.from({ length }, () => words[next() % words.length]).join('')
      const packed = packedRich(own)
      expect(packed.length).toBeLessThan(own.length + 60)
      expect(text(unpackRich(packed)!.bytes)).toBe(own)
      expect(unpackRich(packed)!.isWhole).toBe(true)
    }
    const long = Array.from({ length: 20_000 }, () => words[next() % words.length]).join('')
    expect(text(unpackRich(packedRich(long))!.bytes) === long).toBe(true)
  }, 60_000)

  test('one that is not packed', () => {
    expect(text(unpackRich(unpackedRich('{\\rtf1 as it is}'))!.bytes)).toBe('{\\rtf1 as it is}')
    expect(unpackRich(unpackedRich('{\\rtf1 as it is}').subarray(0, 24))).toMatchObject({ isWhole: false })
  })

  test('cut off or changed: what can be read is there, and nobody takes it for the whole', () => {
    const own = '{\\rtf1 Desk lamp, desk lamp, desk lamp: 39.90 euros}'
    const packed = packedRich(own)
    for (let size = 0; size < packed.length; size++) {
      const found = unpackRich(packed.slice(0, size))
      if (size < 16) expect(found).toBeNull()
      else {
        expect(found!.isWhole).toBe(false)
        expect(own.startsWith(text(found!.bytes)) || text(found!.bytes).length === own.length).toBe(true)
      }
    }
    for (let at = 16; at < packed.length; at++) {
      const other = packed.slice()
      other[at]! ^= 0x10
      expect(unpackRich(other)!.isWhole).toBe(false)
    }
  })

  test('a file that promises four gigabytes gets no more room than its bytes can fill', () => {
    const packed = packedRich('{\\rtf1 small}')
    new DataView(packed.buffer).setUint32(4, 0xffffffff, true)
    const found = unpackRich(packed)!
    expect(found.isWhole).toBe(false)
    expect(found.bytes.buffer.byteLength).toBeLessThan(1_000)
  })

  test('other bytes are no packed text', () => {
    expect(read('')).toBeNull()
    expect(unpackRich(new TextEncoder().encode('{\\rtf1 nobody has packed it}'))).toBeNull()
  })
})
