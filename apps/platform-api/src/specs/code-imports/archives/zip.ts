/**
 * Reads a zip file (RPO-17; PKWARE's APPNOTE.TXT 6.3.10) from its list at the end, which says of every file where it is and
 * how large it is packed and unpacked. So what an archive would grow to is known before anything is unpacked, and an
 * unpacked file that is larger than its entry says stops there.
 *
 * Read: stored and deflated files, zip64, names in UTF-8, in Info-ZIP's Unicode field and in the old code page 437, and
 * the links and executable files of Unix. Each entry must have its own bytes: archives whose entries share them only exist
 * to grow (https://www.bamsoftware.com/hacks/zipbomb/).
 */
import { crc32, inflateRawSync } from 'node:zlib'
import { type ArchiveEntry, type FileContent, LINK_BYTES } from './entry.ts'
import { ArchiveError, type ArchiveLimits } from './failure.ts'
import { shownName } from './paths.ts'
import type { Window } from './source.ts'

const END = 0x06054b50
const END_64 = 0x06064b50
const END_64_AT = 0x07064b50
const LISTED = 0x02014b50
const LOCAL = 0x04034b50
const END_BYTES = 22
const COMMENT_BYTES = 65_535

/** Code page 437 from 0x80 on, for names that do not say they are UTF-8. */
const CP437 =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0'

function decodeName(raw: Buffer, isUtf8: boolean): string {
  if (!isUtf8 && raw.some((b) => b >= 0x80)) {
    try {
      // most programs of today write UTF-8 and do not say so; a name in another code page is hardly ever valid in it
      return new TextDecoder('utf-8', { fatal: true }).decode(raw)
    } catch {
      return Array.from(raw, (b) => (b < 0x80 ? String.fromCharCode(b) : CP437[b - 0x80])).join('')
    }
  }
  return new TextDecoder().decode(raw)
}

interface Listed {
  name: string
  kind: 'file' | 'folder' | 'link' | 'special'
  executable: boolean
  stored: boolean
  at: number
  packed: number
  size: number
  crc: number
}

const bigNumber = (b: Buffer, at: number): number => {
  const n = Number(b.readBigUInt64LE(at))
  if (!Number.isSafeInteger(n)) throw new ArchiveError('archive_damaged')
  return n
}

/** Where the list is, how many entries it has, and what lies in front of the archive (a program that unpacks itself). */
async function findList(file: Window): Promise<{ at: number; length: number; entries: number; before: number }> {
  const tail = Math.min(file.size, END_BYTES + COMMENT_BYTES)
  const start = file.size - tail
  const bytes = await file.at(start, tail)
  let end = -1
  for (let i = tail - END_BYTES; i >= 0; i--) {
    if (bytes.readUInt32LE(i) === END && i + END_BYTES + bytes.readUInt16LE(i + 20) <= tail) {
      end = i
      break
    }
  }
  // the list is written last: a file without it was not sent whole
  if (end < 0) throw new ArchiveError('cut_off')
  const e = bytes.subarray(end, end + END_BYTES)
  let list = { entries: e.readUInt16LE(10), length: e.readUInt32LE(12), at: e.readUInt32LE(16) }
  let [disk, listDisk] = [e.readUInt16LE(4), e.readUInt16LE(6)]
  let endAt = start + end
  if (end >= 20 && bytes.readUInt32LE(end - 20) === END_64_AT) {
    const said = bigNumber(bytes, end - 20 + 8)
    // with something in front of the archive the place it says is too small: then it stands right before what points to it
    for (const at of [said, endAt - 20 - 56]) {
      if (at < 0 || at + 56 > file.size) continue
      const b = await file.at(at, 56)
      if (b.readUInt32LE(0) !== END_64) continue
      ;[disk, listDisk] = [b.readUInt32LE(16), b.readUInt32LE(20)]
      list = { entries: bigNumber(b, 32), length: bigNumber(b, 40), at: bigNumber(b, 48) }
      endAt = at
      break
    }
  }
  // one part of an archive that was split
  if (disk !== 0 || listDisk !== 0) throw new ArchiveError('cut_off')
  // the list ends where its end begins; something in front of the archive moved all of it
  for (const before of [endAt - list.length - list.at, 0]) {
    const at = list.at + before
    if (before < 0 || at + list.length > endAt) continue
    if (list.length === 0 || (list.length >= 46 && (await file.at(at, 4)).readUInt32LE(0) === LISTED)) return { ...list, at, before }
  }
  throw new ArchiveError('archive_damaged')
}

const UNIX_MADE = new Set([3, 19])

async function readList(file: Window, limits: ArchiveLimits): Promise<Listed[]> {
  const list = await findList(file)
  const out: Listed[] = []
  let files = 0
  let bytes = 0
  let at = list.at
  const end = list.at + list.length
  while (at < end) {
    if (at + 46 > end) throw new ArchiveError('archive_damaged')
    const head = await file.at(at, 46)
    if (head.readUInt32LE(0) !== LISTED) throw new ArchiveError('archive_damaged')
    const [nameLength, extraLength, commentLength] = [head.readUInt16LE(28), head.readUInt16LE(30), head.readUInt16LE(32)]
    const [madeBy, flags, method] = [head.readUInt16LE(4) >> 8, head.readUInt16LE(8), head.readUInt16LE(10)]
    const [crc, mode] = [head.readUInt32LE(16), head.readUInt32LE(38) >>> 16]
    let [packed, size, local] = [head.readUInt32LE(20), head.readUInt32LE(24), head.readUInt32LE(42)]
    const length = 46 + nameLength + extraLength + commentLength
    if (at + length > end) throw new ArchiveError('archive_damaged')
    const rest = await file.at(at + 46, nameLength + extraLength)
    const rawName = rest.subarray(0, nameLength)
    let name = decodeName(rawName, (flags & 0x800) !== 0)
    for (let x = nameLength; x + 4 <= rest.length; ) {
      const [id, n] = [rest.readUInt16LE(x), rest.readUInt16LE(x + 2)]
      const field = rest.subarray(x + 4, x + 4 + n)
      if (id === 0x0001) {
        // only what does not fit in the entry is here, in this order
        let f = 0
        const next = () => {
          if (f + 8 > field.length) throw new ArchiveError('archive_damaged')
          f += 8
          return bigNumber(field, f - 8)
        }
        if (size === 0xffffffff) size = next()
        if (packed === 0xffffffff) packed = next()
        if (local === 0xffffffff) local = next()
      } else if (id === 0x7075 && field.length > 5 && field[0] === 1 && field.readUInt32LE(1) === crc32(rawName)) name = new TextDecoder().decode(field.subarray(5))
      x += 4 + n
    }
    at += length
    const format = UNIX_MADE.has(madeBy) ? mode & 0o170000 : 0
    const kind = /[/\\]$/.test(name) || format === 0o040000 ? 'folder' : format === 0o120000 ? 'link' : format === 0 || format === 0o100000 ? 'file' : 'special'
    const entry: Listed = { name, kind, executable: UNIX_MADE.has(madeBy) && (mode & 0o111) !== 0, stored: method === 0, at: local + list.before, packed, size, crc }
    if (kind === 'file' || kind === 'link') {
      const path = shownName(name)
      if (flags & 0x2041) throw new ArchiveError('encrypted', path)
      if (method !== 0 && method !== 8) throw new ArchiveError('archive_method', path)
      if (method === 0 && packed !== size) throw new ArchiveError('archive_damaged', path)
      if (size > limits.growthFromBytes && size > packed * limits.growth) throw new ArchiveError('too_compressed', path)
      if (++files > limits.files) throw new ArchiveError('too_many_files')
      bytes += size
      if (bytes > limits.bytes) throw new ArchiveError('too_large')
      // more packed bytes than any program makes of so little: they would be read for nothing
      if (packed > size * 2 + 1024) throw new ArchiveError('archive_damaged', path)
    } else if (out.length > limits.files * 2) throw new ArchiveError('too_many_files')
    out.push(entry)
  }
  // some programs count to 65,535 and begin again
  if ((out.length - list.entries) % 65_536 !== 0) throw new ArchiveError('archive_damaged')
  return out
}

export async function* zipEntries(file: Window, limits: ArchiveLimits): AsyncGenerator<ArchiveEntry> {
  const listed = await readList(file, limits)
  // as they lie in the file, so that it is read once from its start to its end
  listed.sort((a, b) => a.at - b.at)
  let free = 0
  for (const e of listed) {
    if (e.kind === 'folder' || e.kind === 'special') {
      yield { kind: e.kind, name: e.name }
      continue
    }
    const path = shownName(e.name)
    if (e.at < free || e.at + 30 > file.size) throw new ArchiveError('archive_damaged', path)
    const head = await file.at(e.at, 30)
    if (head.readUInt32LE(0) !== LOCAL) throw new ArchiveError('archive_damaged', path)
    const data = e.at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28)
    free = data + e.packed
    if (free > file.size) throw new ArchiveError('archive_damaged', path)
    if (e.kind === 'link') {
      if (e.size > LINK_BYTES) throw new ArchiveError('archive_damaged', path)
      yield { kind: 'link', name: e.name, target: new TextDecoder().decode((await unpack(file, e, data)).bytes) }
      continue
    }
    yield { kind: 'file', name: e.name, size: e.size, executable: e.executable, content: () => unpack(file, e, data) }
  }
}

async function unpack(file: Window, e: Listed, data: number): Promise<FileContent> {
  const packed = await file.at(data, e.packed)
  const damaged = () => new ArchiveError('archive_damaged', shownName(e.name))
  let out: FileContent
  if (e.stored) out = { bytes: Uint8Array.from(packed) }
  else {
    try {
      // one byte more than it says, so that a longer one is noticed and not cut
      const { buffer, engine } = inflateRawSync(packed, { maxOutputLength: e.size + 1, info: true }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } }
      out = { bytes: buffer }
      // a zlib stream is the same deflated bytes with two in front and a sum behind: they need not be packed again
      if (engine.bytesWritten === e.packed && buffer.length === e.size) {
        const zlib = Buffer.allocUnsafe(e.packed + 6)
        zlib.writeUInt16BE(0x789c, 0)
        packed.copy(zlib, 2)
        zlib.writeUInt32BE(Bun.hash.adler32(buffer) as number, e.packed + 2)
        out.packed = zlib
      }
    } catch {
      throw damaged()
    }
  }
  if (out.bytes.byteLength !== e.size || crc32(out.bytes) !== e.crc) throw damaged()
  return out
}
