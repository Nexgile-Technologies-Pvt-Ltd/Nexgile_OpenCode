/**
 * Reads a tar file (RPO-17; POSIX pax, GNU's and the old format), plain or packed with gzip, from its start to its end: it
 * has no list, so its size is known when it was read. What gzip unpacks is counted while it does.
 */
import { createGunzip } from 'node:zlib'
import { type ArchiveEntry, LINK_BYTES } from './entry.ts'
import { ArchiveError, type ArchiveLimits } from './failure.ts'
import { shownName } from './paths.ts'
import { type ArchiveSource, Pieces, windows } from './source.ts'

const BLOCK = 512
/** Pax headers and GNU's long names are read whole. */
const META_BYTES = 1024 * 1024
/** Given to gzip at a time, so that how much one file took of it is known closely enough. */
const GZIP_PIECE = 16 * 1024

const text = (b: Buffer): string => {
  const end = b.indexOf(0)
  return new TextDecoder().decode(end < 0 ? b : b.subarray(0, end))
}

/** A number of a header: octal digits, or with its first bit set GNU's binary one. */
function numberOf(b: Buffer): number {
  if (b[0]! & 0x80) {
    // negative, or larger than any file
    if (b[0] !== 0x80) throw new ArchiveError('archive_damaged')
    let n = 0
    for (const byte of b.subarray(1)) n = n * 256 + byte
    if (!Number.isSafeInteger(n)) throw new ArchiveError('archive_damaged')
    return n
  }
  const digits = text(b).trim()
  if (digits === '') return 0
  if (!/^[0-7]+$/.test(digits)) throw new ArchiveError('archive_damaged')
  return Number.parseInt(digits, 8)
}

/** Whether a block is the header of an entry: its sum fits, with the sum's own place counted as blanks. */
export function isTarHeader(b: Uint8Array): boolean {
  if (b.byteLength < BLOCK) return false
  const said = /^[ \0]*([0-7]{1,8})/.exec(Buffer.from(b.buffer, b.byteOffset + 148, 8).toString('latin1'))
  if (!said) return false
  // some old programs summed signed bytes
  let [sum, signed] = [256, 256]
  for (let i = 0; i < BLOCK; i++) {
    if (i >= 148 && i < 156) continue
    sum += b[i]!
    signed += b[i]! > 127 ? b[i]! - 256 : b[i]!
  }
  const n = Number.parseInt(said[1]!, 8)
  return n === sum || n === signed
}

/** The records `<length> <key>=<value>\n` of a pax header. */
function paxRecords(b: Buffer): Map<string, string> {
  const out = new Map<string, string>()
  for (let at = 0; at < b.length && b[at] !== 0; ) {
    const blank = b.indexOf(0x20, at)
    const length = blank < 0 ? Number.NaN : Number(b.toString('latin1', at, blank))
    if (!Number.isInteger(length) || length < blank - at + 3 || at + length > b.length) throw new ArchiveError('archive_damaged')
    const record = new TextDecoder().decode(b.subarray(blank + 1, at + length - 1))
    const is = record.indexOf('=')
    if (is < 1) throw new ArchiveError('archive_damaged')
    out.set(record.slice(0, is), record.slice(is + 1))
    at += length
  }
  return out
}

/** Unpacked bytes of `source`, and how many packed ones were used for them so far. */
function gunzipped(source: ArchiveSource): { pieces: AsyncIterator<Uint8Array>; used: () => number } {
  const gzip = createGunzip({ chunkSize: 256 * 1024 })
  let given = 0
  async function* pieces(): AsyncGenerator<Uint8Array> {
    const feed = (async () => {
      for await (const window of windows(source)) {
        for (let at = 0; at < window.byteLength; at += GZIP_PIECE) {
          const piece = window.subarray(at, at + GZIP_PIECE)
          given += piece.byteLength
          if (!gzip.write(piece)) await new Promise<void>((resolve) => gzip.once('drain', resolve))
          if (gzip.destroyed) return
        }
      }
      gzip.end()
    })()
    // a failed read ends the unpacking with its own error
    feed.catch((error: unknown) => gzip.destroy(error as Error))
    try {
      for await (const piece of gzip) yield piece as Uint8Array
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === 'Z_BUF_ERROR') throw new ArchiveError('cut_off')
      if (typeof code === 'string' && code.startsWith('Z_')) throw new ArchiveError('archive_damaged')
      throw error
    } finally {
      gzip.destroy()
    }
  }
  return { pieces: pieces(), used: () => given }
}

export async function* tarEntries(source: ArchiveSource, gzip: boolean, limits: ArchiveLimits): AsyncGenerator<ArchiveEntry> {
  const unpacked = gzip ? gunzipped(source) : null
  const stream = new Pieces(unpacked?.pieces ?? windows(source))
  try {
    yield* entries(stream, limits, unpacked?.used ?? null)
  } finally {
    await unpacked?.pieces.return?.()
  }
}

async function* entries(stream: Pieces, limits: ArchiveLimits, used: (() => number) | null): AsyncGenerator<ArchiveEntry> {
  let long: { name?: string; link?: string } = {}
  let pax = new Map<string, string>()
  let forAll = new Map<string, string>()
  let files = 0
  let others = 0
  let bytes = 0
  let whole = 0
  for (let first = true; ; first = false) {
    const head = await stream.take(BLOCK)
    // the end is a block of zeros
    if (!head) throw new ArchiveError(first ? 'not_an_archive' : 'cut_off')
    if (head.every((b) => b === 0)) break
    if (!isTarHeader(head)) throw new ArchiveError(first ? 'not_an_archive' : 'archive_damaged')
    const type = head[156] === 0 ? '0' : String.fromCharCode(head[156]!)
    const said = pax.get('size') ?? forAll.get('size')
    const size = said === undefined ? numberOf(head.subarray(124, 136)) : Number(said)
    if (!Number.isSafeInteger(size) || size < 0) throw new ArchiveError('archive_damaged')
    const padding = (BLOCK - (size % BLOCK)) % BLOCK
    whole += BLOCK + size + padding
    // what is left out is unpacked too
    if (whole > limits.bytes + (files + others + 1) * 4 * BLOCK) throw new ArchiveError('too_large')

    if (type === 'L' || type === 'K' || type === 'x' || type === 'g') {
      if (size > META_BYTES || ++others > limits.files * 3) throw new ArchiveError('archive_damaged')
      const meta = size === 0 ? Buffer.alloc(0) : await stream.take(size)
      if (!meta) throw new ArchiveError('cut_off')
      await stream.skip(padding)
      if (type === 'L') long.name = text(meta)
      else if (type === 'K') long.link = text(meta)
      else if (type === 'x') pax = paxRecords(meta)
      else forAll = new Map([...forAll, ...paxRecords(meta)])
      continue
    }
    const has = (key: string) => pax.get(key) ?? forAll.get(key)
    // the old GNU format has other things where POSIX has the first part of a long name
    const prefix = head.toString('latin1', 257, 263) === 'ustar\0' ? text(head.subarray(345, 500)) : ''
    const name = has('path') ?? long.name ?? (prefix ? `${prefix}/` : '') + text(head.subarray(0, 100))
    const link = has('linkpath') ?? long.link ?? text(head.subarray(157, 257))
    const sparse = type === 'S' || [...pax.keys()].some((k) => k.startsWith('GNU.sparse.'))
    const executable = (numberOf(head.subarray(100, 108)) & 0o111) !== 0
    long = {}
    pax = new Map()

    // a part of an archive that was split
    if (type === 'M') throw new ArchiveError('cut_off')
    if (type === '5' || type === 'D' || (type === '0' && name.endsWith('/'))) {
      if (++others > limits.files * 3) throw new ArchiveError('too_many_files')
      yield { kind: 'folder', name }
      await stream.skip(size + padding)
    } else if (type === '1' || type === '2') {
      if (++files > limits.files) throw new ArchiveError('too_many_files')
      if (Buffer.byteLength(link) > LINK_BYTES) throw new ArchiveError('archive_damaged', shownName(name))
      yield type === '2' ? { kind: 'link', name, target: link } : { kind: 'same', name, as: link, executable }
      // pax lets a hard link bring its content again
      await stream.skip(size + padding)
    } else if (!sparse && (type === '0' || type === '7')) {
      if (++files > limits.files) throw new ArchiveError('too_many_files')
      bytes += size
      if (bytes > limits.bytes) throw new ArchiveError('too_large')
      const before = used?.() ?? 0
      let taken = false
      // where the file starts in the packed bytes is known to a piece or two
      const grown = (unpacked: number) => {
        if (used && unpacked > limits.growthFromBytes && unpacked > (used() - before + 2 * GZIP_PIECE) * limits.growth) throw new ArchiveError('too_compressed', shownName(name))
      }
      yield {
        kind: 'file',
        name,
        size,
        executable,
        content: async () => {
          taken = true
          const content = size === 0 ? Buffer.alloc(0) : await stream.take(size)
          if (!content) throw new ArchiveError('cut_off')
          grown(size)
          return { bytes: content }
        },
      }
      if (!taken) await stream.skip(size, grown)
      await stream.skip(padding)
    } else {
      // a volume's label and what other programs note is no file
      if (++others > limits.files * 3) throw new ArchiveError('too_many_files')
      if (sparse || type === '3' || type === '4' || type === '6') yield { kind: 'special', name }
      await stream.skip(size + padding)
    }
  }
  // gzip's own sum is at the very end: a file that is damaged there, or was cut, is noticed too
  if (used) await stream.rest(64 * 1024 * 1024)
}
