/**
 * What is in an archive of the kind zip that comes from outside (FIL-3): the files with their ways, and the bytes of each. Nothing is written
 * to a disk. The list at the end of the archive says how large everything becomes, so an archive that is made to fill a machine is refused before
 * anything of it is unpacked, and a file that becomes larger than its line in the list says is damaged.
 *
 * `ZipParts` reads the files of an office, which are archives too, and refuses what no office writes. This one goes on where it can.
 */
import { Inflate } from 'fflate'
import { type FileBytes, viewOf } from './bytes.ts'
import { numberedName } from './names.ts'

/** Everything that comes out of one file from outside, together with the archives in it. */
export const ARCHIVE_LIMITS = {
  /** Lines of the list, folders too. */
  lines: 10_000,
  /** So much more than the archive itself all files together may have when they are unpacked. A film or a photo is hardly smaller in an archive, and 50 GB in one of 100 MB are there to do harm. */
  allBytes: 1024 * 1024 * 1024,
  /** One of them. A larger one is named, and the others are read. */
  fileBytes: 100 * 1024 * 1024,
  /** An archive in an archive is taken, and no third one in it. */
  depth: 2,
} as const

/**
 * - `archive_size`: too many files, or too large when they are unpacked
 * - `archive_depth`: an archive in an archive in an archive
 * - `archive_names`: a file in it wants to lie outside of the folder into which somebody unpacks it
 */
export type ArchiveRefusal = 'archive_size' | 'archive_depth' | 'archive_names'

/** Nothing of the archive is read. */
export class ArchiveRefused extends Error {
  override readonly name = 'ArchiveRefused'
  constructor(readonly code: ArchiveRefusal) {
    super(`the archive is refused: ${code}`)
  }
}

export interface ArchiveFile {
  /** Its way in the archive, with `/` between the folders. Each one is there once. */
  name: string
  /** So large it is when it is unpacked. */
  size: number
  /** Why nobody can unpack it here. Null: it can be. */
  why: 'password' | 'other_way' | null
  method: number
  /** Null: nobody wrote one. */
  crc: number | null
  /** Where its line says that it begins and ends. Null: what somebody has at hand is this file alone, without what stands before it. */
  local: number | null
  packed: number
  /** Of one with a password: what `archive-lock.ts` needs to take the lock off. */
  lock?: LockOfFile
}

/** `old`: the way of 1989, which most programs write. `aes`: the one of WinZip. */
export interface LockOfFile {
  way: 'old' | 'aes'
  /** How it is packed below the lock. */
  method: number
  /** Of `aes`: 1 to 3, for a key of 128, 192 or 256 bits. */
  strength: number
  /** Of `old`: what its first bytes have to end with. */
  check: number
  /** As its line has them. */
  flags: number
  time: number
  more: Uint8Array
}

const LINE = 0x02014b50
const END = 0x06054b50
const END_64 = 0x06064b50
const END_64_PLACE = 0x07064b50
const MORE_64 = 0x0001
const NAME_IN_UNICODE = 0x7075
/** What its line says behind the name of a file that is locked with AES, and how such a one is packed. */
const LOCK_OF_AES = 0x9901
const PACKED_IN_AES = 99
export const [STORED, DEFLATED] = [0, 8]
const MOST_NAME = 300
/** A comment of 65,535 bytes, the end, and what can stand before it. */
const MOST_BEHIND = 65_535 + 22 + 20 + 56
/** The signs from 128 on in the names of archives that do not say how they are written: the code page of the first PCs. */
const OLD_SIGNS = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0'
/** What a Mac or Windows puts beside the files of a person. */
const OF_THE_SYSTEM = /(?:^|\/)(?:__MACOSX\/|\.DS_Store$|\._[^/]*$|Thumbs\.db$|desktop\.ini$)/i
/** Bytes that are given to the unpacker at a time: they become a thousand times as many at most. */
const STEP = 16 * 1024

const damaged = (): Error => new TypeError('not a readable zip file')

interface ListPlace {
  count: number
  start: number
  end: number
  /** Something stands in front of the archive, such as a program that unpacks it. */
  before: number
}

function listOf(bytes: FileBytes): ListPlace {
  // before the end can stand the way to the one for large archives, and that one itself
  const last = Math.max(0, bytes.length - MOST_BEHIND)
  const view = viewOf(bytes.subarray(last, bytes.length))
  let at = view.byteLength - 22
  const lowest = Math.max(0, at - 65_535)
  while (at >= lowest && view.getUint32(at, true) !== END) at--
  if (at < lowest) throw damaged()
  let [count, size, start, end] = [view.getUint16(at + 10, true), view.getUint32(at + 12, true), view.getUint32(at + 16, true), last + at]
  const large = at - 20 - 56
  if (large >= 0 && view.getUint32(at - 20, true) === END_64_PLACE && view.getUint32(large, true) === END_64) {
    // a program that writes while it reads puts this one there for a small archive too, and then both say the same
    end = last + large
    ;[count, size, start] = [Number(view.getBigUint64(large + 32, true)), Number(view.getBigUint64(large + 40, true)), Number(view.getBigUint64(large + 48, true))]
  } else if (count === 0xffff || size === 0xffffffff || start === 0xffffffff) throw damaged()
  const before = end - size - start
  if (before < 0) throw damaged()
  return { count, start: end - size, end, before }
}

/** The files in the archive, in the order of its list. Throws `ArchiveRefused`, or another error when it is damaged. `left`: bytes that may still come out. */
export function filesOfArchive(bytes: FileBytes, left: number = bytes.length + ARCHIVE_LIMITS.allBytes): ArchiveFile[] {
  const { count, start, end: behind, before } = listOf(bytes)
  if (count > ARCHIVE_LIMITS.lines) throw new ArchiveRefused('archive_size')
  const lines = bytes.subarray(start, behind)
  const view = viewOf(lines)
  const end = lines.length
  const files: ArchiveFile[] = []
  const names = new Set<string>()
  let all = 0
  for (let at = 0, line = 0; line < count; line++) {
    if (at + 46 > end || view.getUint32(at, true) !== LINE) throw damaged()
    const [flags, nameBytes, moreBytes, remarkBytes] = [view.getUint16(at + 8, true), view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true)]
    const more = moreOf(lines.subarray(at + 46 + nameBytes, Math.min(end, at + 46 + nameBytes + moreBytes)))
    const large = largeNumbers(more.get(MORE_64), [view.getUint32(at + 24, true), view.getUint32(at + 20, true), view.getUint32(at + 42, true)])
    const name = nameOf(lines.subarray(at + 46, at + 46 + nameBytes), (flags & 0x800) !== 0, more.get(NAME_IN_UNICODE))
    const [size, packed, local] = large
    all += size
    if (all > left) throw new ArchiveRefused('archive_size')
    const isLink = ((view.getUint32(at + 38, true) >>> 16) & 0xf000) === 0xa000
    if (!name.endsWith('/') && !OF_THE_SYSTEM.test(name)) {
      const method = view.getUint16(at + 10, true)
      const why = (flags & 1) !== 0 ? 'password' : isLink || (method !== STORED && method !== DEFLATED) ? 'other_way' : null
      const crc = view.getUint32(at + 16, true)
      const lock = why === 'password' ? lockOf({ flags, method, crc, time: view.getUint32(at + 12, true) }, more.get(LOCK_OF_AES)) : undefined
      files.push({ name: onlyOnce(names, shown(name)), size, why, method, crc, local: local + before, packed, ...(lock && { lock }) })
    }
    at += 46 + nameBytes + moreBytes + remarkBytes
  }
  return files
}

function lockOf({ flags, method, crc, time }: { flags: number; method: number; crc: number; time: number }, aes: Uint8Array | undefined): LockOfFile {
  const both = { flags, time }
  if (method === PACKED_IN_AES && aes && aes.byteLength >= 7) {
    const more = new Uint8Array(4 + 7)
    viewOf(more).setUint16(0, LOCK_OF_AES, true)
    viewOf(more).setUint16(2, 7, true)
    more.set(aes.subarray(0, 7), 4)
    return { ...both, way: 'aes', method: viewOf(aes).getUint16(5, true), strength: aes[4]!, check: 0, more }
  }
  // whoever did not know the sum before the file was packed takes the time of its last change
  return { ...both, way: 'old', method, strength: 0, check: (flags & SUM_COMES_LATER) !== 0 ? (time >>> 8) & 0xff : crc >>> 24, more: new Uint8Array(0) }
}
export const SUM_COMES_LATER = 0x8

const placeOf = (bytes: FileBytes, { local, packed }: Pick<ArchiveFile, 'local' | 'packed'>): { start: number; end: number } => {
  if (local === null) return { start: 0, end: bytes.length }
  if (local + 30 > bytes.length) throw damaged()
  const head = viewOf(bytes.subarray(local, local + 30))
  const start = local + 30 + head.getUint16(26, true) + head.getUint16(28, true)
  if (start + packed > bytes.length) throw damaged()
  return { start, end: start + packed }
}
/** One of the files as it lies in the archive: packed, and with its lock when it has one. */
export function packedOf(bytes: FileBytes, file: Pick<ArchiveFile, 'local' | 'packed'>): Uint8Array {
  const { start, end } = placeOf(bytes, file)
  return bytes.subarray(start, end)
}

/** One of the files. Throws when it is damaged: what comes out is not what the list says. */
export function unpacked(bytes: FileBytes, { local, packed, size, method, crc }: Omit<ArchiveFile, 'name' | 'why'>): Uint8Array {
  const { start, end } = placeOf(bytes, { local, packed })
  let out: Uint8Array
  if (method === STORED) out = bytes.subarray(start, end).slice()
  else {
    out = new Uint8Array(size)
    let length = 0
    const inflate = new Inflate((piece) => {
      if (length + piece.byteLength > size) throw damaged()
      out.set(piece, length)
      length += piece.byteLength
    })
    for (let at = start; at < end; at += STEP) inflate.push(bytes.subarray(at, Math.min(at + STEP, end)), at + STEP >= end)
    if (length !== size) throw damaged()
  }
  // the second way of WinZip writes no sum: its seal says more
  if (out.byteLength !== size || (crc !== null && crcOf(out) !== crc)) throw damaged()
  return out
}

/** The fields behind a name, by their numbers. */
function moreOf(bytes: Uint8Array): Map<number, Uint8Array> {
  const view = viewOf(bytes)
  const more = new Map<number, Uint8Array>()
  for (let at = 0; at + 4 <= bytes.byteLength; ) {
    const size = view.getUint16(at + 2, true)
    more.set(view.getUint16(at, true), bytes.subarray(at + 4, at + 4 + size))
    at += 4 + size
  }
  return more
}

/** A number that has no room in a line stands behind it, in the same order. */
function largeNumbers(more: Uint8Array | undefined, numbers: readonly [size: number, packed: number, local: number]): [number, number, number] {
  let at = 0
  return numbers.map((number) => {
    if (number !== 0xffffffff || !more || at + 8 > more.byteLength) return number
    at += 8
    return Number(viewOf(more).getBigUint64(at - 8, true))
  }) as [number, number, number]
}

function nameOf(bytes: Uint8Array, isUnicode: boolean, inUnicode: Uint8Array | undefined): string {
  let name: string
  // its first five bytes are the version, and a sum of the name that it stands for
  if (inUnicode && inUnicode.byteLength > 5) name = new TextDecoder().decode(inUnicode.subarray(5))
  else if (isUnicode) name = new TextDecoder().decode(bytes)
  else {
    try {
      // a Mac does not say that it writes them so
      name = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      name = Array.from(bytes, (byte) => (byte < 128 ? String.fromCharCode(byte) : OLD_SIGNS[byte - 128]!)).join('')
    }
  }
  name = name.replaceAll('\\', '/')
  if (name.startsWith('/') || /^[a-z]:/i.test(name) || name.includes('\0') || name.split('/').some((folder) => folder.trim() === '..')) throw new ArchiveRefused('archive_names')
  return name.replace(/^(?:\.\/)+/, '')
}

/** On one line, without signs that change how the others are seen. */
function shown(name: string): string {
  const line = name.toWellFormed().replace(/[\p{Cc}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/ +/g, ' ').trim()
  return line.length <= MOST_NAME ? line : `…${line.slice(line.length - MOST_NAME).toWellFormed()}`
}

function onlyOnce(names: Set<string>, given: string): string {
  let name = given || 'file'
  for (let n = 2; names.has(name); n++) name = numberedName(given || 'file', n)
  names.add(name)
  return name
}

let table: Uint32Array | undefined
/** The sum that a zip file has of each of its files. */
export function crcOf(bytes: Uint8Array): number {
  table ??= Uint32Array.from({ length: 256 }, (_, byte) => {
    let sum = byte
    for (let bit = 0; bit < 8; bit++) sum = sum & 1 ? (sum >>> 1) ^ 0xedb88320 : sum >>> 1
    return sum
  })
  let sum = 0xffffffff
  for (const byte of bytes) sum = table[(sum ^ byte) & 0xff]! ^ (sum >>> 8)
  return (sum ^ 0xffffffff) >>> 0
}
