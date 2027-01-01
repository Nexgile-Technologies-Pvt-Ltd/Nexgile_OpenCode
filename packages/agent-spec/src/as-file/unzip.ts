/**
 * A zip file of any program: Windows, macOS, Linux, or a browser. It reads the list at the end of the file and unpacks only what is asked for,
 * piece by piece, and stops as soon as more comes out than the list says. The format: PKWARE's APPNOTE.TXT, 4.3.
 */
import { Inflate } from 'fflate'
import { crcOf } from '../release/crc.ts'
import { join } from '../release/bytes.ts'
import { MOST_ENTRIES, NoArchive, type ArchiveEntry, type EntryKind } from './entries.ts'

const END = 0x06054b50
const LISTED = 0x02014b50
const LOCAL = 0x04034b50
const END_BYTES = 22
const LISTED_BYTES = 46
const LOCAL_BYTES = 30
/** The longest remark that can stand behind the end. */
const MOST_REMARK = 0xffff
const PIECE = 16 * 1024
/** Bits of the flags of an entry. */
const LOCKED = 1
const UTF8 = 1 << 11
/** Who made the entry says how its rights are written: 3 is Unix, 19 is macOS. */
const UNIX = new Set([3, 19])
const FORMAT = 0o170000
const LINK = 0o120000
const FOLDER = 0o040000
const PLAIN = 0o100000

/** A name without the mark for UTF-8 is UTF-8 all the same on macOS and Linux. Windows writes others in the letters of its country: nobody knows which. */
function nameOf(bytes: Uint8Array, isUtf8: boolean): string {
  try {
    return new TextDecoder('utf-8', { fatal: !isUtf8 }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

export function isZip(file: Uint8Array): boolean {
  if (file.length < END_BYTES) return false
  const first = new DataView(file.buffer, file.byteOffset, 4).getUint32(0, true)
  return first === LOCAL || first === END
}

/** Where the end of the list stands: behind it there can be a remark of any length. */
function endOf(view: DataView): number {
  const from = view.byteLength - END_BYTES
  for (let at = from; at >= Math.max(0, from - MOST_REMARK); at--) {
    if (view.getUint32(at, true) === END && at + END_BYTES + view.getUint16(at + 20, true) <= view.byteLength) return at
  }
  throw new NoArchive('damaged')
}

function inflated(packed: Uint8Array, size: number): Uint8Array {
  const parts: Uint8Array[] = []
  let count = 0
  const inflate = new Inflate((bytes) => {
    count += bytes.length
    if (count <= size) parts.push(bytes)
  })
  try {
    for (let at = 0; at < packed.length && count <= size; at += PIECE) inflate.push(packed.subarray(at, at + PIECE), at + PIECE >= packed.length)
  } catch {
    throw new NoArchive('damaged')
  }
  if (count > size) throw new NoArchive('too_much')
  if (count < size) throw new NoArchive('damaged')
  return join(parts)
}

export function entriesOfZip(file: Uint8Array, most = MOST_ENTRIES): ArchiveEntry[] {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  const end = endOf(view)
  const [disk, count, listAt] = [view.getUint16(end + 4, true), view.getUint16(end + 10, true), view.getUint32(end + 16, true)]
  // Zip64 stands for files over 4 GB or more than 65,535 entries, and a file in several parts is one of many
  if (count > most || count === 0xffff) throw new NoArchive('too_many')
  if (disk !== 0 || view.getUint16(end + 8, true) !== count) throw new NoArchive('damaged')
  const entries: ArchiveEntry[] = []
  let at = listAt
  for (let nth = 0; nth < count; nth++) {
    if (at + LISTED_BYTES > end || view.getUint32(at, true) !== LISTED) throw new NoArchive('damaged')
    const madeBy = view.getUint8(at + 5)
    const flags = view.getUint16(at + 8, true)
    const way = view.getUint16(at + 10, true)
    const sum = view.getUint32(at + 16, true)
    const [packedSize, size] = [view.getUint32(at + 20, true), view.getUint32(at + 24, true)]
    const [nameBytes, extraBytes, remarkBytes] = [view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true)]
    const rights = view.getUint32(at + 38, true) >>> 16
    const localAt = view.getUint32(at + 42, true)
    const nameAt = at + LISTED_BYTES
    at = nameAt + nameBytes + extraBytes + remarkBytes
    if (at > end) throw new NoArchive('damaged')
    // Some programs of Windows write "\" between the folders
    const name = nameOf(file.subarray(nameAt, nameAt + nameBytes), (flags & UTF8) !== 0).replaceAll('\\', '/')
    const format = UNIX.has(madeBy) ? rights & FORMAT : 0
    const kind: EntryKind = name.endsWith('/') || format === FOLDER ? 'folder' : format === LINK ? 'link' : format === 0 || format === PLAIN ? 'file' : 'other'
    const read = (): Uint8Array => {
      if ((flags & LOCKED) !== 0) throw new NoArchive('locked')
      if (way !== 0 && way !== 8) throw new NoArchive('other_way')
      if (localAt + LOCAL_BYTES > listAt || view.getUint32(localAt, true) !== LOCAL) throw new NoArchive('damaged')
      const from = localAt + LOCAL_BYTES + view.getUint16(localAt + 26, true) + view.getUint16(localAt + 28, true)
      if (from + packedSize > listAt) throw new NoArchive('damaged')
      const packed = file.subarray(from, from + packedSize)
      if (way === 0 && packedSize !== size) throw new NoArchive('damaged')
      const bytes = size === 0 ? new Uint8Array(0) : way === 0 ? packed.slice() : inflated(packed, size)
      if (crcOf(bytes) !== sum) throw new NoArchive('damaged')
      return bytes
    }
    entries.push({ name, kind, size, read })
  }
  return entries
}
