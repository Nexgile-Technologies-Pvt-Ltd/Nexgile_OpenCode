/**
 * The archive of a release: a `tar` file with gzip, in one form only. Time, owner, rights and order are fixed, so the same files give the
 * same bytes on every system, and an archive that says anything more about a file is refused.
 *
 * Reading goes entry by entry. It stops at the first one that is not allowed, before its content is unpacked.
 */
import { gzipSync, Inflate } from 'fflate'
import { PACKAGE_LIMITS } from '../schema/index.ts'
import { bytesOf, compareBytes, join, sameBytes, textOf } from './bytes.ts'

const BLOCK = 512
/** The longest path that a header holds. The paths of a package are shorter. */
const LONGEST_PATH = 100
/** How much of the archive is unpacked in one go: at most about 16 MB can come out of it. */
const PIECE = 16 * 1024
/** So many pieces can give nothing: data that cannot be made smaller stand in blocks of 64 KB, and the library gives such a block as a whole. */
const SILENT_PIECES = 4

export interface Entry {
  path: string
  bytes: Uint8Array
}

/** Why an archive cannot be read. It never leaves this folder: the functions that read archives give it back as a result. */
export class ArchiveError extends Error {
  readonly file: string

  constructor(message: string, file = '') {
    super(message)
    this.file = file
  }
}

const octal = (value: number, digits: number) => `${value.toString(8).padStart(digits, '0')}\0`

function headerOf(path: string, size: number): Uint8Array {
  const header = new Uint8Array(BLOCK)
  const name = bytesOf(path)
  if (name.length > LONGEST_PATH) throw new ArchiveError(`This path has more than ${LONGEST_PATH} bytes.`, path)
  const put = (text: string, at: number) => header.set(bytesOf(text), at)
  header.set(name, 0)
  put(octal(0o644, 7), 100)
  put(octal(0, 7), 108)
  put(octal(0, 7), 116)
  put(octal(size, 11), 124)
  put(octal(0, 11), 136)
  // The sum of the header is made with spaces in its own place
  put('        0', 148)
  put('ustar\u000000', 257)
  put(`${header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148)
  return header
}

const padding = (size: number) => (BLOCK - (size % BLOCK)) % BLOCK

/** The entries as a `tar` file, in the order in which they come. */
export const tarOf = (entries: readonly Entry[]): Uint8Array =>
  join([...entries.flatMap(({ path, bytes }) => [headerOf(path, bytes.length), bytes, new Uint8Array(padding(bytes.length))]), new Uint8Array(2 * BLOCK)])

/** gzip in one form. The library is written in JavaScript and its version is fixed: the one of each browser would give other bytes. */
export const gzip = (bytes: Uint8Array): Uint8Array => gzipSync(bytes, { level: 6, mtime: 0 })

const KINDS: Record<string, string> = { 1: 'a link', 2: 'a link', 3: 'a device', 4: 'a device', 5: 'a folder', 6: 'a pipe' }
const NOT_OURS = 'Pack the folder again with this program.'

/** What a header says, or null for the block of zeros at the end. */
function readHeader(header: Uint8Array): { path: string; size: number } | null {
  if (header.every((byte) => byte === 0)) return null
  const end = header.indexOf(0)
  const path = textOf(header.subarray(0, end === -1 || end > LONGEST_PATH ? LONGEST_PATH : end))
  if (path === null || path === '') throw new ArchiveError('This archive has an entry without a name that can be read.')
  const kind = String.fromCharCode(header[156]!)
  if (kind !== '0' && kind !== '\0') throw new ArchiveError(`This is ${KINDS[kind] ?? 'no plain file'}. An archive of a package holds files only. ${NOT_OURS}`, path)
  const size = textOf(header.subarray(124, 135)) ?? ''
  // Everything else is fixed, so the header is right when it is the one that this program writes
  if (!/^[0-7]{11}$/.test(size) || !sameBytes(header, headerOf(path, Number.parseInt(size, 8)))) throw new ArchiveError(`This archive is damaged, or another program has made it. ${NOT_OURS}`, path)
  return { path, size: Number.parseInt(size, 8) }
}

const CRC = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1
  return value
})

/** The one that `gzip` writes: no name, no comment, no time, and the same system everywhere. */
const GZIP_HEAD = gzip(new Uint8Array(0)).slice(0, 10)
const GZIP_TAIL = 8

/**
 * The unpacked bytes, piece by piece. The next piece is made when somebody asks for it: `DecompressionStream` does not promise this, and in
 * Node.js 22 it reads the whole file at once.
 */
function* unzip(archive: Uint8Array): Generator<Uint8Array> {
  const damaged = () => new ArchiveError('This file is no archive of a package, or a part of it is missing or damaged.')
  const end = archive.length - GZIP_TAIL
  if (end <= GZIP_HEAD.length || !sameBytes(archive.subarray(0, GZIP_HEAD.length), GZIP_HEAD)) throw damaged()
  const made: Uint8Array[] = []
  const inflate = new Inflate((bytes) => made.push(bytes))
  let sum = 0xffffffff
  let size = 0
  let silent = 0
  for (let at = GZIP_HEAD.length; at < end; at += PIECE) {
    const isLast = at + PIECE >= end
    try {
      inflate.push(archive.subarray(at, Math.min(at + PIECE, end)), isLast)
    } catch {
      throw damaged()
    }
    const before = size
    for (const bytes of made.splice(0)) {
      // four times as fast in Bun as `for (const byte of bytes)`: these are 20 million bytes at most
      for (let index = 0; index < bytes.length; index++) sum = (sum >>> 8) ^ CRC[(sum ^ bytes[index]!) & 0xff]!
      size += bytes.length
      yield bytes
    }
    // What gives nothing for longer stands behind the end
    silent = size === before ? silent + 1 : 0
    if (silent > SILENT_PIECES) throw damaged()
  }
  const tail = new DataView(archive.buffer, archive.byteOffset + end, GZIP_TAIL)
  if (tail.getUint32(0, true) !== (sum ^ 0xffffffff) >>> 0 || tail.getUint32(4, true) !== size || !needsAll(archive.subarray(GZIP_HEAD.length, end))) throw damaged()
}

/**
 * Whether the packed data go up to their last byte. The library passes over what stands behind their end and does not say so. But without
 * its last byte, data that need it have no end. Only for data that were unpacked before: then their size is known.
 */
function needsAll(packed: Uint8Array): boolean {
  const inflate = new Inflate(() => {})
  const end = packed.length - 1
  try {
    for (let at = 0; at < end; at += PIECE) inflate.push(packed.subarray(at, Math.min(at + PIECE, end)), at + PIECE >= end)
    return false
  } catch {
    return true
  }
}

/** Gives exactly as many bytes as asked for. */
class Source {
  private readonly pieces: Generator<Uint8Array>
  private rest: Uint8Array = new Uint8Array(0)

  constructor(archive: Uint8Array) {
    this.pieces = unzip(archive)
  }

  /** The next bytes, or null when nothing is left at all. */
  take(count: number): Uint8Array | null {
    const parts: Uint8Array[] = []
    let open = count
    while (open > 0) {
      if (this.rest.length === 0) {
        const next = this.pieces.next()
        if (next.done) {
          if (open === count) return null
          throw new ArchiveError('The end of this archive is missing.')
        }
        this.rest = next.value
      }
      const part = this.rest.subarray(0, open)
      this.rest = this.rest.subarray(part.length)
      open -= part.length
      parts.push(part)
    }
    return join(parts)
  }

  isEmpty(): boolean {
    return this.take(1) === null
  }
}

export interface ReadLimits {
  /** Entries that are no files of the package, with the most bytes of each. They do not count for the package. */
  beside: Readonly<Record<string, number>>
}

/**
 * The entries of an archive, one after the other. It throws an `ArchiveError` at the first one that is too large, one too many, in the
 * wrong place or no plain file. Whether a path is one of a package is for the caller.
 */
export function* entriesOf(archive: Uint8Array, { beside }: ReadLimits): Generator<Entry> {
  const source = new Source(archive)
  let files = 0
  let total = 0
  let last: Uint8Array | undefined
  while (true) {
    const block = source.take(BLOCK)
    if (block === null) throw new ArchiveError('The end of this archive is missing.')
    const header = readHeader(block)
    if (header === null) break
    const { path, size } = header
    const name = bytesOf(path)
    const order = last === undefined ? 1 : compareBytes(name, last)
    if (order === 0) throw new ArchiveError(`This file is in the archive twice. ${NOT_OURS}`, path)
    if (order < 0) throw new ArchiveError(`The files of this archive are not in their order. ${NOT_OURS}`, path)
    last = name

    const allowed = Object.hasOwn(beside, path) ? beside[path]! : undefined
    if (size > (allowed ?? PACKAGE_LIMITS.fileBytes)) throw new ArchiveError(`This file has ${size} bytes. At most ${allowed ?? PACKAGE_LIMITS.fileBytes} are possible.`, path)
    if (allowed === undefined) {
      files++
      total += size
      if (files > PACKAGE_LIMITS.files) throw new ArchiveError(`A package has at most ${PACKAGE_LIMITS.files} files. This archive has more.`)
      if (total > PACKAGE_LIMITS.packageBytes) throw new ArchiveError(`A package has at most ${PACKAGE_LIMITS.packageBytes} bytes (20 MB). This archive has more.`)
    }
    const bytes = size === 0 ? new Uint8Array(0) : source.take(size)
    const zeros = padding(size) === 0 ? new Uint8Array(0) : source.take(padding(size))
    if (bytes === null || zeros === null) throw new ArchiveError('The end of this archive is missing.')
    if (zeros.some((byte) => byte !== 0)) throw new ArchiveError(`This archive is damaged, or another program has made it. ${NOT_OURS}`, path)
    yield { path, bytes }
  }
  const end = source.take(BLOCK)
  if (end === null || end.some((byte) => byte !== 0) || !source.isEmpty()) throw new ArchiveError(`This archive is damaged, or another program has made it. ${NOT_OURS}`)
}
