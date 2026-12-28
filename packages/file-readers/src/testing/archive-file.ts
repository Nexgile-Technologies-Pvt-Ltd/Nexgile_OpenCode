/** Made-up archives for the tests, written byte by byte, so that they can say what no program writes: a wrong size, a way out of the folder, the same bytes a thousand times. */
import { crc32 } from 'node:zlib'
import { deflateSync } from 'fflate'

export interface MadeFile {
  name: string | Uint8Array
  bytes?: Uint8Array | string
  /** The name says that it is written in UTF-8. */
  isUnicode?: boolean
  hasPassword?: boolean
  /** `0` stores it as it is. Without it: 8, packed as every program does. */
  method?: number
  /** What the list says of it when that is not true. */
  says?: { size?: number; crc?: number; local?: number }
  /** Rights as a system writes them, such as `0xa1ff` for a pointer to another file. */
  mode?: number
  /** Fields behind the name in the list. */
  more?: Uint8Array
}

const bytesOf = (value: Uint8Array | string = ''): Uint8Array => (typeof value === 'string' ? new TextEncoder().encode(value) : value)
/** Numbers of two or four bytes, one after the other. */
const numbers = (...all: Array<[value: number, bytes: 2 | 4]>): Uint8Array => {
  const out = Buffer.alloc(all.reduce((sum, [, size]) => sum + size, 0))
  let at = 0
  for (const [value, size] of all) at = size === 2 ? out.writeUInt16LE(value, at) : out.writeUInt32LE(value >>> 0, at)
  return out
}
const joined = (...parts: Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(parts))

export function zipFile(files: readonly MadeFile[], { remark = '', before = '' }: { remark?: string; before?: string } = {}): Uint8Array {
  const bodies: Uint8Array[] = []
  const lines: Uint8Array[] = []
  let at = 0
  for (const { name, bytes, isUnicode = false, hasPassword = false, method = 8, says = {}, mode = 0, more = new Uint8Array() } of files) {
    const [title, content] = [bytesOf(name), bytesOf(bytes)]
    const packed = method === 8 ? deflateSync(content) : content
    const flags = (hasPassword ? 1 : 0) | (isUnicode ? 0x800 : 0)
    const [crc, size] = [says.crc ?? crc32(content), says.size ?? content.length]
    const facts = [[flags, 2], [method, 2], [0, 2], [0x21, 2], [crc, 4], [packed.length, 4], [size, 4], [title.length, 2]] as Array<[number, 2 | 4]>
    lines.push(joined(numbers([0x02014b50, 4], [mode ? 0x031e : 20, 2], [20, 2], ...facts, [more.length, 2], [0, 2], [0, 2], [0, 2], [mode * 0x10000, 4], [says.local ?? at, 4]), title, more))
    const body = joined(numbers([0x04034b50, 4], [20, 2], ...facts, [0, 2]), title, packed)
    bodies.push(body)
    at += body.length
  }
  const list = joined(...lines)
  return joined(bytesOf(before), ...bodies, list, numbers([0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [list.length, 4], [at, 4], [bytesOf(remark).length, 2]), bytesOf(remark))
}

/** An archive of a few kilobytes that says rightly that `count` files of `size` zeros come out of it: all of them are the same bytes. */
export function bombFile(count: number, size: number): Uint8Array {
  const content = new Uint8Array(size)
  const [first, ...others] = Array.from({ length: count }, (_, index): MadeFile => ({ name: `zeros-${index}.txt`, ...(index === 0 ? { bytes: content } : { bytes: '', says: { size, crc: crc32(content), local: 0 } }) }))
  return zipFile([first!, ...others])
}
