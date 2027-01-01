/**
 * A large ZIP file on the disk, read entry by entry (SCN-4): the list at its end says what is there and the sum of each, so only the entries that changed are
 * opened. Everything in it comes from outside: an entry is never larger than it says and than is allowed, and its sum is checked.
 */
import type { FileHandle } from 'node:fs/promises'
import { promisify } from 'node:util'
import { crc32, deflateRaw, inflateRawSync } from 'node:zlib'

export interface ZipEntry {
  name: string
  crc: number
  packed: number
  size: number
  offset: number
  isPacked: boolean
}
/** It ends early, or is none. */
export class BrokenZip extends Error {
  override name = 'BrokenZip'
}

const END = 0x06054b50
const END_64 = 0x06064b50
const END_64_AT = 0x07064b50
const LISTED = 0x02014b50
const LOCAL = 0x04034b50
const ALL = 0xffffffff

async function part(file: FileHandle, at: number, length: number): Promise<Buffer> {
  const bytes = Buffer.alloc(length)
  const { bytesRead } = await file.read(bytes, 0, length, at)
  if (bytesRead !== length) throw new BrokenZip('the file ends early')
  return bytes
}

/** What the list at the end names, in parts, so that the list of a few hundred thousand entries is never one object. */
export async function* entriesOf(file: FileHandle, size: number): AsyncGenerator<ZipEntry[]> {
  const tail = await part(file, Math.max(0, size - 65_557), Math.min(size, 65_557))
  let end = tail.length - 22
  while (end >= 0 && !(tail.readUInt32LE(end) === END && end + 22 + tail.readUInt16LE(end + 20) === tail.length)) end--
  if (end < 0) throw new BrokenZip('the list at the end is missing')
  let [count, length, at] = [tail.readUInt16LE(end + 10), tail.readUInt32LE(end + 12), tail.readUInt32LE(end + 16)]
  if (count === 0xffff || length === ALL || at === ALL) {
    if (end < 20 || tail.readUInt32LE(end - 20) !== END_64_AT) throw new BrokenZip('the long list at the end is missing')
    const long = await part(file, Number(tail.readBigUInt64LE(end - 12)), 56)
    if (long.readUInt32LE(0) !== END_64) throw new BrokenZip('the long list at the end is missing')
    ;[count, length, at] = [Number(long.readBigUInt64LE(32)), Number(long.readBigUInt64LE(40)), Number(long.readBigUInt64LE(48))]
  }
  if (at + length > size || count > 20_000_000) throw new BrokenZip('the list at the end is none')
  let [rest, found, read]: [Buffer, ZipEntry[], number] = [Buffer.alloc(0), [], 0]
  for (let from = at; from < at + length; from += 4_000_000) {
    rest = Buffer.concat([rest, await part(file, from, Math.min(4_000_000, at + length - from))])
    let next = 0
    while (next + 46 <= rest.length) {
      if (rest.readUInt32LE(next) !== LISTED) throw new BrokenZip('the list at the end is none')
      const [named, more, said] = [rest.readUInt16LE(next + 28), rest.readUInt16LE(next + 30), rest.readUInt16LE(next + 32)]
      if (next + 46 + named + more + said > rest.length) break
      found.push(entryOf(rest, next, named, more))
      next += 46 + named + more + said
      read++
    }
    rest = rest.subarray(next)
    yield found
    found = []
  }
  if (read !== count || rest.length > 0) throw new BrokenZip('the list at the end is not whole')
}

function entryOf(list: Buffer, at: number, named: number, more: number): ZipEntry {
  const entry: ZipEntry = {
    name: list.toString('utf8', at + 46, at + 46 + named), crc: list.readUInt32LE(at + 16), packed: list.readUInt32LE(at + 20), size: list.readUInt32LE(at + 24), offset: list.readUInt32LE(at + 42), isPacked: list.readUInt16LE(at + 10) === 8,
  }
  if (entry.size !== ALL && entry.packed !== ALL && entry.offset !== ALL) return entry
  // Large numbers stand behind the name, in this order, those that did not fit
  for (let i = at + 46 + named, end = i + more; i + 4 <= end; i += 4 + list.readUInt16LE(i + 2)) {
    if (list.readUInt16LE(i) !== 1) continue
    let from = i + 4
    for (const what of ['size', 'packed', 'offset'] as const) {
      if (entry[what] !== ALL || from + 8 > end) continue
      entry[what] = Number(list.readBigUInt64LE(from))
      from += 8
    }
  }
  return entry
}

/** The bytes of one entry. Null: it is larger than `most`. */
export async function readEntry(file: FileHandle, entry: ZipEntry, most: number): Promise<Buffer | null> {
  if (entry.size > most || entry.packed > most) return null
  const head = await part(file, entry.offset, 30)
  if (head.readUInt32LE(0) !== LOCAL) throw new BrokenZip('an entry is not where the list says')
  const packed = await part(file, entry.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), entry.packed)
  let bytes: Buffer
  try {
    bytes = entry.isPacked ? inflateRawSync(packed, { maxOutputLength: Math.max(1, entry.size) }) : packed
  } catch {
    throw new BrokenZip('an entry cannot be opened')
  }
  if (bytes.length !== entry.size || crc32(bytes) !== entry.crc) throw new BrokenZip('the sum of an entry is another one')
  return bytes
}

const pack = promisify(deflateRaw) as (bytes: Uint8Array, options: { level: number }) => Promise<Buffer>
/** 1980-01-01, as a ZIP file writes it: the same files give the same bytes. */
const DAY_ONE = 0x0021

/** A ZIP file made while it is sent, file after file, so that the lists of hundreds of repositories are never in memory together. */
export async function* zipOf(files: AsyncIterable<{ name: string; text: string }>): AsyncGenerator<Uint8Array> {
  const listed: Buffer[] = []
  let [at, count] = [0, 0]
  for await (const { name, text } of files) {
    const bytes = Buffer.from(text, 'utf8')
    const packed = await pack(bytes, { level: 6 })
    const named = Buffer.from(name, 'utf8')
    // version 2.0, names in UTF-8, packed, and then the time, the sum and both sizes
    const about = Buffer.alloc(26)
    about.writeUInt16LE(20, 0)
    about.writeUInt16LE(0x0800, 2)
    about.writeUInt16LE(8, 4)
    about.writeUInt16LE(DAY_ONE, 8)
    about.writeUInt32LE(crc32(bytes), 10)
    about.writeUInt32LE(packed.length, 14)
    about.writeUInt32LE(bytes.length, 18)
    about.writeUInt16LE(named.length, 22)
    const head = Buffer.alloc(4)
    head.writeUInt32LE(LOCAL)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(LISTED)
    entry.writeUInt16LE(20, 4)
    about.copy(entry, 6)
    entry.writeUInt32LE(at, 42)
    listed.push(entry, named)
    yield Buffer.concat([head, about, named, packed])
    at += 30 + named.length + packed.length
    count++
    if (at > 0xfffffffe || count > 0xfffe) throw new RangeError('a ZIP file of this form holds no more')
  }
  const list = Buffer.concat(listed)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(END)
  end.writeUInt16LE(count, 8)
  end.writeUInt16LE(count, 10)
  end.writeUInt32LE(list.length, 12)
  end.writeUInt32LE(at, 16)
  yield Buffer.concat([list, end])
}
