/**
 * Zip and tar files made byte by byte for tests (RPO-17): what no program writes too, such as a name that leads out of the
 * folder, an entry that says it is smaller than it is, or two entries that share their bytes.
 */
import { crc32, deflateRawSync, gzipSync } from 'node:zlib'

export interface ZipFile {
  name: string | Uint8Array
  content?: string | Uint8Array
  /** Unix's mode: `0o100755`, `0o120777` for a link (its content is where it leads). */
  mode?: number
  /** 0 stored, 8 deflated (default); another number writes the bytes stored and says that number. */
  method?: number
  /** Bits of the entry's flags besides UTF-8. */
  flags?: number
  utf8?: boolean
  /** Said instead of the truth. */
  size?: number
  packedSize?: number
  crc?: number
  /** The bytes of an earlier entry, by its index, instead of its own. */
  sharesWith?: number
  extra?: Uint8Array
  zip64?: boolean
}

const bytesOf = (v: string | Uint8Array | undefined): Buffer => (v === undefined ? Buffer.alloc(0) : typeof v === 'string' ? Buffer.from(v) : Buffer.from(v))

export function zipOf(files: readonly ZipFile[], opts: { before?: Uint8Array; comment?: string; zip64?: boolean; disk?: number; entries?: number } = {}): Uint8Array<ArrayBuffer> {
  const out: Buffer[] = []
  let at = 0
  const write = (b: Buffer) => {
    out.push(b)
    at += b.length
  }
  const list: Buffer[] = []
  const places: number[] = []
  for (const f of files) {
    const name = bytesOf(f.name)
    const content = bytesOf(f.content)
    const method = f.method ?? 8
    const packed = method === 8 ? deflateRawSync(content) : content
    const crc = f.crc ?? crc32(content)
    const size = f.size ?? content.length
    const packedSize = f.packedSize ?? packed.length
    const flags = (f.flags ?? 0) | (f.utf8 === false ? 0 : 0x800)
    const place = f.sharesWith === undefined ? at : places[f.sharesWith]!
    places.push(place)
    if (f.sharesWith === undefined) {
      const head = Buffer.alloc(30)
      head.writeUInt32LE(0x04034b50, 0)
      head.writeUInt16LE(20, 4)
      head.writeUInt16LE(flags, 6)
      head.writeUInt16LE(method, 8)
      head.writeUInt32LE(crc >>> 0, 14)
      head.writeUInt32LE(packedSize, 18)
      head.writeUInt32LE(size, 22)
      head.writeUInt16LE(name.length, 26)
      write(head)
      write(name)
      write(packed)
    }
    const extras = [bytesOf(f.extra)]
    if (f.zip64) {
      const x = Buffer.alloc(28)
      x.writeUInt16LE(1, 0)
      x.writeUInt16LE(24, 2)
      x.writeBigUInt64LE(BigInt(size), 4)
      x.writeBigUInt64LE(BigInt(packedSize), 12)
      x.writeBigUInt64LE(BigInt(place), 20)
      extras.push(x)
    }
    const extra = Buffer.concat(extras)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(((f.mode === undefined ? 0 : 3) << 8) | 20, 4)
    entry.writeUInt16LE(20, 6)
    entry.writeUInt16LE(flags, 8)
    entry.writeUInt16LE(method, 10)
    entry.writeUInt32LE(crc >>> 0, 16)
    entry.writeUInt32LE(f.zip64 ? 0xffffffff : packedSize, 20)
    entry.writeUInt32LE(f.zip64 ? 0xffffffff : size, 24)
    entry.writeUInt16LE(name.length, 28)
    entry.writeUInt16LE(extra.length, 30)
    entry.writeUInt32LE((((f.mode ?? 0) << 16) >>> 0), 38)
    entry.writeUInt32LE(f.zip64 ? 0xffffffff : place, 42)
    list.push(entry, name, extra)
  }
  const listAt = at
  for (const b of list) write(b)
  const listLength = at - listAt
  const entries = opts.entries ?? files.length
  if (opts.zip64) {
    const end = Buffer.alloc(56 + 20)
    end.writeUInt32LE(0x06064b50, 0)
    end.writeBigUInt64LE(44n, 4)
    end.writeBigUInt64LE(BigInt(entries), 24)
    end.writeBigUInt64LE(BigInt(entries), 32)
    end.writeBigUInt64LE(BigInt(listLength), 40)
    end.writeBigUInt64LE(BigInt(listAt), 48)
    end.writeUInt32LE(0x07064b50, 56)
    end.writeBigUInt64LE(BigInt(at), 64)
    end.writeUInt32LE(1, 72)
    write(end)
  }
  const comment = bytesOf(opts.comment)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(opts.disk ?? 0, 4)
  end.writeUInt16LE(opts.disk ?? 0, 6)
  end.writeUInt16LE(opts.zip64 ? 0xffff : entries % 65_536, 8)
  end.writeUInt16LE(opts.zip64 ? 0xffff : entries % 65_536, 10)
  end.writeUInt32LE(opts.zip64 ? 0xffffffff : listLength, 12)
  end.writeUInt32LE(opts.zip64 ? 0xffffffff : listAt, 16)
  end.writeUInt16LE(comment.length, 20)
  write(end)
  write(comment)
  return new Uint8Array(Buffer.concat([bytesOf(opts.before), ...out]))
}

export interface TarFile {
  name: string
  content?: string | Uint8Array
  /** `0` a file (default), `1` a second name, `2` a link, `3` a device, `5` a folder, `L`, `x`, `g`, `S`… */
  type?: string
  link?: string
  mode?: number
  /** Said instead of the truth. */
  size?: number
  prefix?: string
  /** `old` has no `ustar` in it, `gnu` GNU's. */
  format?: 'ustar' | 'gnu' | 'old'
}

function tarHead(f: TarFile, size: number): Buffer {
  const b = Buffer.alloc(512)
  const put = (text: string, at: number, length: number) => void Buffer.from(text).copy(b, at, 0, length)
  put(f.name, 0, 100)
  put(`${(f.mode ?? 0o644).toString(8).padStart(7, '0')}\0`, 100, 8)
  put('0000000\0', 108, 8)
  put('0000000\0', 116, 8)
  if (size < 0o77777777777) put(`${size.toString(8).padStart(11, '0')}\0`, 124, 12)
  else {
    b.writeBigUInt64BE(BigInt(size), 128)
    b[124] = 0x80
  }
  put('00000000000\0', 136, 12)
  put(f.type ?? '0', 156, 1)
  put(f.link ?? '', 157, 100)
  if (f.format !== 'old') put(f.format === 'gnu' ? 'ustar  \0' : 'ustar\u000000', 257, 8)
  if (f.prefix) put(f.prefix, 345, 155)
  put('        ', 148, 8)
  put(`${b.reduce((sum, x) => sum + x, 0).toString(8).padStart(6, '0')}\0 `, 148, 8)
  return b
}

export function tarOf(files: readonly TarFile[], opts: { end?: boolean } = {}): Uint8Array<ArrayBuffer> {
  const out: Buffer[] = []
  for (const f of files) {
    const content = bytesOf(f.content)
    out.push(tarHead(f, f.size ?? content.length), content, Buffer.alloc((512 - (content.length % 512)) % 512))
  }
  if (opts.end !== false) out.push(Buffer.alloc(1024))
  return new Uint8Array(Buffer.concat(out))
}

/** A pax header with these records, in front of the entry it is about. */
export const pax = (records: Record<string, string>, type = 'x'): TarFile => ({
  name: 'PaxHeaders/x',
  type,
  content: Object.entries(records)
    .map(([key, value]) => {
      const rest = Buffer.byteLength(` ${key}=${value}\n`)
      let length = rest + 1
      while (String(length).length + rest !== length) length = String(length).length + rest
      return `${length} ${key}=${value}\n`
    })
    .join(''),
})

export const gzipped = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(gzipSync(bytes))
