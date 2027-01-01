/**
 * A `tar` file, plain or with gzip, of any program: GNU tar, the one of macOS and Windows (bsdtar), Python, or ours. The formats: POSIX.1-2017,
 * `pax`; GNU tar's manual, "Basic Tar Format". What goes out of the archive is counted while it is unpacked.
 */
import { join, textOf } from '../release/bytes.ts'
import { gunzip } from '../release/gunzip.ts'
import { MOST_ENTRIES, MOST_UNPACKED, NoArchive, type ArchiveEntry, type EntryKind } from './entries.ts'

const BLOCK = 512
/** A header of its own before an entry: the long name of GNU tar, and the fields of pax. Nothing real is longer. */
const MOST_WORDS = 1024 * 1024

export const isGzip = (file: Uint8Array): boolean => file.length > 18 && file[0] === 0x1f && file[1] === 0x8b && file[2] === 8
export const isTar = (file: Uint8Array): boolean => file.length >= BLOCK && textOf(file.subarray(257, 262)) === 'ustar'

/** Behind the fixed ten bytes there can be a field of any kind, the name of the file, a remark, and a sum of all this (RFC 1952, 2.3). */
function headOfGzip(file: Uint8Array): number {
  const flags = file[3]!
  let at = 10
  const pastZero = () => {
    const zero = file.indexOf(0, at)
    if (zero < 0) throw new NoArchive('damaged')
    at = zero + 1
  }
  if (flags & 4) at += 2 + file[at]! + file[at + 1]! * 256
  if (flags & 8) pastZero()
  if (flags & 16) pastZero()
  if (flags & 2) at += 2
  return at
}

function whole(file: Uint8Array): Uint8Array {
  if (!isGzip(file)) return file
  const parts: Uint8Array[] = []
  let count = 0
  try {
    for (const part of gunzip(file, headOfGzip(file))) {
      count += part.length
      if (count > MOST_UNPACKED) throw new NoArchive('too_much')
      parts.push(part)
    }
  } catch (error) {
    throw error instanceof NoArchive ? error : new NoArchive('damaged')
  }
  return join(parts)
}

const wordOf = (header: Uint8Array, from: number, length: number): string => {
  const field = header.subarray(from, from + length)
  const end = field.indexOf(0)
  const bytes = end < 0 ? field : field.subarray(0, end)
  return textOf(bytes) ?? new TextDecoder('windows-1252').decode(bytes)
}

/** In octal digits, or for what does not fit into them as bytes behind a mark. */
function numberOf(header: Uint8Array, from: number, length: number): number {
  if ((header[from]! & 0x80) !== 0) {
    let value = header[from]! & 0x7f
    for (let at = 1; at < length; at++) value = value * 256 + header[from + at]!
    return value
  }
  const said = wordOf(header, from, length).trim()
  if (!/^[0-7]*$/.test(said)) throw new NoArchive('damaged')
  return said === '' ? 0 : Number.parseInt(said, 8)
}

function checkSum(header: Uint8Array): void {
  let sum = 0
  for (let at = 0; at < BLOCK; at++) sum += at >= 148 && at < 156 ? 32 : header[at]!
  if (sum !== numberOf(header, 148, 8)) throw new NoArchive('damaged')
}

/** `<length> <name>=<value>\n`, one after the other. */
function fieldsOfPax(bytes: Uint8Array): Map<string, string> {
  const fields = new Map<string, string>()
  for (let at = 0; at < bytes.length;) {
    const blank = bytes.indexOf(32, at)
    const length = blank < 0 ? Number.NaN : Number(textOf(bytes.subarray(at, blank)))
    if (!Number.isInteger(length) || length <= blank - at || at + length > bytes.length) throw new NoArchive('damaged')
    const said = textOf(bytes.subarray(blank + 1, at + length - 1))
    const equals = said?.indexOf('=') ?? -1
    // A value that is no text belongs to another program
    if (said !== null && equals > 0) fields.set(said.slice(0, equals), said.slice(equals + 1))
    at += length
  }
  return fields
}

const KINDS: Readonly<Record<string, EntryKind>> = { '0': 'file', '\0': 'file', '7': 'file', '1': 'link', '2': 'link', '5': 'folder' }

export function entriesOfTar(file: Uint8Array, most = MOST_ENTRIES): ArchiveEntry[] {
  const tar = whole(file)
  const entries: ArchiveEntry[] = []
  /** What the headers before an entry say about it. */
  let said: { name?: string; size?: number } = {}
  for (let at = 0; ; ) {
    // Some programs leave out the two empty blocks of the end
    if (at === tar.length && entries.length > 0) return entries
    if (at + BLOCK > tar.length) throw new NoArchive('damaged')
    const header = tar.subarray(at, at + BLOCK)
    if (header.every((byte) => byte === 0)) return entries
    checkSum(header)
    const type = String.fromCharCode(header[156]!)
    const size = said.size !== undefined && type !== 'x' && type !== 'L' ? said.size : numberOf(header, 124, 12)
    const from = at + BLOCK
    const to = from + size
    if (!Number.isSafeInteger(size) || to > tar.length) throw new NoArchive('damaged')
    at = Math.min(tar.length, to + ((BLOCK - (size % BLOCK)) % BLOCK))
    const bytes = tar.subarray(from, to)
    if (type === 'x' || type === 'L' || type === 'g' || type === 'K') {
      if (size > MOST_WORDS) throw new NoArchive('damaged')
      if (type === 'L') said.name = wordOf(bytes, 0, size)
      if (type === 'x') {
        const fields = fieldsOfPax(bytes)
        const [name, length] = [fields.get('path'), fields.get('size')]
        said = { ...said, ...(name !== undefined && { name }), ...(length !== undefined && { size: Number(length) }) }
      }
      continue
    }
    const before = textOf(header.subarray(257, 263)) === 'ustar\0' ? wordOf(header, 345, 155) : ''
    const name = said.name ?? `${before === '' ? '' : `${before}/`}${wordOf(header, 0, 100)}`
    said = {}
    if (entries.length >= most) throw new NoArchive('too_many')
    entries.push({ name, kind: name.endsWith('/') ? 'folder' : (KINDS[type] ?? 'other'), size, read: () => bytes.slice() })
  }
}
