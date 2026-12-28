/** Zip files as the programs of other people write them, without the code under test. */
import { crc32, deflateRawSync } from 'node:zlib'

export interface RawZipEntry {
  name: string | Uint8Array
  content?: string | Uint8Array
  /** 0: Windows. 3: Unix. 19: macOS. */
  madeBy?: number
  /** The rights as Unix writes them: 0o120777 is a link. */
  rights?: number
  /** 0: as it is. 8: deflated. */
  way?: number
  flags?: number
  /** What the entry says about itself, when it is not true. */
  size?: number
  packedSize?: number
  sum?: number
  /** The sizes stand behind the data, and the head before them says 0: what macOS and every program that writes as it goes does. */
  later?: boolean
}

const bytesOf = (value: string | Uint8Array): Buffer => Buffer.from(typeof value === 'string' ? new TextEncoder().encode(value) : value)

export function rawZip(entries: readonly RawZipEntry[], { remark = '', count = entries.length, before = '' }: { remark?: string; count?: number; before?: string } = {}): Uint8Array {
  const parts: Buffer[] = [Buffer.from(before)]
  const listed: Buffer[] = []
  let at = parts[0]!.length
  for (const { name, content = 'x', madeBy = 0, rights = 0, way = 8, flags = 0, size, packedSize, sum, later = false } of entries) {
    const [path, bytes] = [bytesOf(name), bytesOf(content)]
    const packed = way === 8 ? deflateRawSync(bytes) : bytes
    const says = { sum: sum ?? crc32(bytes), packed: packedSize ?? packed.length, size: size ?? bytes.length }
    const marks = flags | (later ? 8 : 0)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(marks, 6)
    local.writeUInt16LE(way, 8)
    if (!later) {
      local.writeUInt32LE(says.sum, 14)
      local.writeUInt32LE(says.packed, 18)
      local.writeUInt32LE(says.size, 22)
    }
    local.writeUInt16LE(path.length, 26)
    const behind = Buffer.alloc(later ? 16 : 0)
    if (later) {
      behind.writeUInt32LE(0x08074b50, 0)
      behind.writeUInt32LE(says.sum, 4)
      behind.writeUInt32LE(says.packed, 8)
      behind.writeUInt32LE(says.size, 12)
    }
    const head = Buffer.alloc(46)
    head.writeUInt32LE(0x02014b50, 0)
    head.writeUInt8(20, 4)
    head.writeUInt8(madeBy, 5)
    head.writeUInt16LE(20, 6)
    head.writeUInt16LE(marks, 8)
    head.writeUInt16LE(way, 10)
    head.writeUInt32LE(says.sum, 16)
    head.writeUInt32LE(says.packed, 20)
    head.writeUInt32LE(says.size, 24)
    head.writeUInt16LE(path.length, 28)
    head.writeUInt32LE((rights << 16) >>> 0, 38)
    head.writeUInt32LE(at, 42)
    parts.push(local, path, packed, behind)
    listed.push(head, path)
    at += local.length + path.length + packed.length + behind.length
  }
  const list = Buffer.concat(listed)
  const words = bytesOf(remark)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(count, 8)
  end.writeUInt16LE(count, 10)
  end.writeUInt32LE(list.length, 12)
  end.writeUInt32LE(at, 16)
  end.writeUInt16LE(words.length, 20)
  return new Uint8Array(Buffer.concat([...parts, list, end, words]))
}
