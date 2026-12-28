/**
 * The parts of an Office file (a zip of XML files, OPC), for the converters of `packages/file-readers/` (DRD-2). Only the
 * XML parts are unpacked: pictures, fonts and embedded files stay packed, because no converter reads them. More than
 * `OFFICE_XML_MAX_BYTES` of XML is refused before it is unpacked, so a small file cannot unpack to a huge one. A part
 * that may be larger, such as an Excel sheet of a million rows, is read piece by piece instead (`readInPieces`).
 */
import { posix } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { Inflate, inflateSync, strFromU8, unzipSync } from 'fflate'
import { attribute, child, children, parseXml, type XmlElement } from './xml.ts'

/** Unpacked XML of one file. The converter's memory limit applies too (KNOWLEDGE_EXTRACT_MAX_RSS_MB). */
export const OFFICE_XML_MAX_BYTES = 256 * 1024 * 1024

export type Parts = Record<string, Uint8Array>

/** Some programs write a part's name with `\\`. */
const slashed = (name: string): string => name.replaceAll('\\', '/')

/** The XML parts, except those `wanted` answers false for. */
export function openPackage(bytes: Uint8Array, wanted: (path: string) => boolean = () => true): Parts {
  let total = 0
  const unpacked = unzipSync(bytes, {
    filter: (file) => {
      if (!/\.(xml|rels)$/i.test(file.name) || !wanted(slashed(file.name))) return false
      total += file.originalSize
      if (total > OFFICE_XML_MAX_BYTES) throw new Error('the file unpacks to too much XML')
      return true
    },
  })
  return Object.fromEntries(Object.entries(unpacked).map(([name, part]) => [slashed(name), part]))
}

/** The name as the package spells it: capital and small letters are the same in it (OPC, 9.1.1). */
function spelled(parts: Parts, path: string): string {
  if (Object.hasOwn(parts, path)) return path
  const small = path.toLowerCase()
  return Object.keys(parts).find((name) => name.toLowerCase() === small) ?? path
}

/** UTF-8, or UTF-16 when the part begins with that mark. */
const decoderOf = (bytes: Uint8Array) => new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8')

export function partText(parts: Parts, path: string): string | null {
  const name = spelled(parts, path)
  const bytes = Object.hasOwn(parts, name) ? parts[name]! : null
  return bytes && decoderOf(bytes).decode(bytes)
}

/** One part whatever it holds, such as a picture; null when it is not there or larger than `max`. */
export function readPart(bytes: Uint8Array, path: string, max: number): Uint8Array | null {
  const part = findPart(bytes, path)
  if (!part || part.size > max) return null
  if (part.method === 0) return part.packed
  return part.method === 8 ? inflateSync(part.packed, { out: new Uint8Array(part.size) }) : null
}

/** Packed bytes that are unpacked at a time; they can unpack to about a thousand times as many. */
const PIECE = 16 * 1024

/**
 * Unpacks one part piece by piece and hands its text on, so that a part of any size takes little memory. Answers false
 * for a part that is not there.
 */
export function readInPieces(bytes: Uint8Array, path: string, onText: (text: string) => void): boolean {
  const part = findPart(bytes, path)
  if (!part) return false
  let decoder: InstanceType<typeof TextDecoder> | null = null
  const unpacked = (piece: Uint8Array, last: boolean) => {
    if (piece.length > 0) decoder ??= decoderOf(piece)
    const text = decoder?.decode(piece, { stream: !last }) ?? ''
    if (text) onText(text)
  }
  if (part.method === 0) {
    unpacked(part.packed, true)
    return true
  }
  if (part.method !== 8) throw new Error('the file is packed in an unknown way')
  let ended = false
  const inflate = new Inflate((piece, last) => {
    ended ||= last
    unpacked(piece, last)
  })
  for (let at = 0; at < part.packed.length && !ended; at += PIECE) inflate.push(part.packed.subarray(at, at + PIECE), at + PIECE >= part.packed.length)
  return true
}

/** A part in the zip's directory. */
interface Entry {
  /** Its name's bytes, and the name with `/` in small letters. */
  nameBytes: Uint8Array
  path: string
  /** From the version that packed it to the CRC of its content, as the directory has them. */
  head: Uint8Array
  flags: number
  method: number
  packed: Uint8Array
  size: number
  /** The extra field beside the part, and the one in the directory. */
  ownExtra: Uint8Array
  extra: Uint8Array
  note: Uint8Array
  attributes: Uint8Array
}

/** The parts of a zip in the order of its directory (its end record, with the 64-bit one before it if there is one). */
function* entriesOf(bytes: Uint8Array): Generator<Entry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (at: number) => view.getUint16(at, true)
  const u32 = (at: number) => view.getUint32(at, true)
  const u64 = (at: number) => Number(view.getBigUint64(at, true))
  let end = bytes.length - 22
  while (end >= 0 && u32(end) !== 0x06054b50) end--
  if (end < 0) throw new Error('the file is not a zip package')
  let count = u16(end + 10)
  let entry = u32(end + 16)
  if (end >= 20 && u32(end - 20) === 0x07064b50) {
    const wide = u64(end - 12)
    count = u64(wide + 32)
    entry = u64(wide + 48)
  }
  for (let i = 0; i < count; i++) {
    const [nameLength, extraLength, noteLength] = [u16(entry + 28), u16(entry + 30), u16(entry + 32)]
    const extra = entry + 46 + nameLength
    const note = extra + extraLength
    let [packedSize, size, start] = [u32(entry + 20), u32(entry + 24), u32(entry + 42)]
    // the 64-bit values stand in an extra field, only those that are too large for their place
    for (let at = extra; at + 4 <= note; at += 4 + u16(at + 2)) {
      if (u16(at) !== 1) continue
      let value = at + 4
      const wide = (narrow: number) => {
        if (narrow !== 0xffffffff) return narrow
        value += 8
        return u64(value - 8)
      }
      size = wide(size)
      packedSize = wide(packedSize)
      start = wide(start)
    }
    const own = start + 30 + u16(start + 26)
    const from = own + u16(start + 28)
    const nameBytes = bytes.subarray(entry + 46, extra)
    yield {
      nameBytes,
      path: slashed(strFromU8(nameBytes)).toLowerCase(),
      head: bytes.subarray(entry + 4, entry + 20),
      flags: u16(entry + 8),
      method: u16(entry + 10),
      packed: bytes.subarray(from, from + packedSize),
      size,
      ownExtra: bytes.subarray(own, from),
      extra: bytes.subarray(extra, note),
      note: bytes.subarray(note, note + noteLength),
      attributes: bytes.subarray(entry + 36, entry + 42),
    }
    entry = note + noteLength
  }
}

/** A part as it is packed. */
function findPart(bytes: Uint8Array, path: string): Entry | null {
  const wanted = path.toLowerCase()
  for (const entry of entriesOf(bytes)) if (entry.path === wanted) return entry
  return null
}

/** The size of a part once unpacked, as the zip's directory says; null when it is not there. */
export const partSize = (bytes: Uint8Array, path: string): number | null => findPart(bytes, path)?.size ?? null

/** A zip's extra field without its 64-bit sizes: they are written in their own place. */
function withoutWideSizes(extra: Uint8Array): Uint8Array {
  const view = new DataView(extra.buffer, extra.byteOffset, extra.byteLength)
  const kept: number[] = []
  for (let at = 0; at + 4 <= extra.length; at += 4 + view.getUint16(at + 2, true)) {
    if (view.getUint16(at, true) !== 1) kept.push(...extra.subarray(at, at + 4 + view.getUint16(at + 2, true)))
  }
  return Uint8Array.from(kept)
}

/**
 * A copy of the file with some parts replaced. Every other part is copied as it is packed, byte for byte, so nothing a
 * library does not know gets lost.
 */
export function replaceParts(bytes: Uint8Array, replaced: ReadonlyMap<string, string>): Uint8Array {
  const wanted = new Map([...replaced].map(([path, text]) => [path.toLowerCase(), text]))
  const files: Uint8Array[] = []
  const directory: Uint8Array[] = []
  let at = 0
  let count = 0
  for (const entry of entriesOf(bytes)) {
    // the lowest bit says that the part is encrypted
    if (entry.flags & 1) throw new Error('a part of the file is encrypted')
    const text = wanted.get(entry.path)
    const head = entry.head.slice()
    const view = new DataView(head.buffer)
    let { packed, size } = entry
    if (text !== undefined) {
      const content = new TextEncoder().encode(text)
      packed = deflateRawSync(content)
      size = content.length
      view.setUint16(6, 8, true)
      view.setUint32(12, Bun.hash.crc32(content), true)
    }
    // bit 3 says that the sizes follow the part: here they stand before it
    view.setUint16(4, entry.flags & ~8, true)
    const sizesWith = (extra: Uint8Array): Uint8Array => {
      const sizes = new Uint8Array(12)
      const sizesView = new DataView(sizes.buffer)
      sizesView.setUint32(0, packed.length, true)
      sizesView.setUint32(4, size, true)
      sizesView.setUint16(8, entry.nameBytes.length, true)
      sizesView.setUint16(10, extra.length, true)
      return sizes
    }
    const [own, extra] = [withoutWideSizes(entry.ownExtra), withoutWideSizes(entry.extra)]
    // the record beside a part does not say which version packed it
    const file = [Uint8Array.of(0x50, 0x4b, 3, 4), head.subarray(2), sizesWith(own), entry.nameBytes, own, packed]
    const [noteLength, place] = [new Uint8Array(4), new Uint8Array(4)]
    new DataView(noteLength.buffer).setUint16(0, entry.note.length, true)
    new DataView(place.buffer).setUint32(0, at, true)
    files.push(...file)
    directory.push(Uint8Array.of(0x50, 0x4b, 1, 2), head, sizesWith(extra), noteLength, entry.attributes, place, entry.nameBytes, extra, entry.note)
    at += file.reduce((n, part) => n + part.length, 0)
    count++
  }
  if (count > 0xffff) throw new Error('the file has too many parts')
  const end = new Uint8Array(22)
  const view = new DataView(end.buffer)
  view.setUint32(0, 0x06054b50, true)
  view.setUint16(8, count, true)
  view.setUint16(10, count, true)
  view.setUint32(12, directory.reduce((n, part) => n + part.length, 0), true)
  view.setUint32(16, at, true)
  return new Uint8Array(Buffer.concat([...files, ...directory, end]))
}

const RELATIONSHIPS = ['http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'http://purl.oclc.org/ooxml/officeDocument/relationships']

/** `r:id`, which names a relationship of the part; SmartArt names four of them, `r:dm` that of its words. */
export const relationshipId = (el: XmlElement, name = 'id'): string => RELATIONSHIPS.map((ns) => el.getAttributeNS(ns, name)).find((id) => id) ?? ''

export interface Relationship {
  id: string
  /** The last part of its type, such as `styles` or `header`. */
  kind: string
  /** The part it leads to, or an address outside the file (`external`). */
  target: string
  external: boolean
}

/** The relationships of a part (`word/document.xml`), or of the whole file (''). */
export function relationships(parts: Parts, part: string): Relationship[] {
  const { dir, base } = part ? posix.parse(part) : { dir: '', base: '' }
  const text = partText(parts, posix.join(dir, '_rels', `${base}.rels`))
  if (text === null) return []
  return children(parseXml(text).documentElement).map((r) => {
    const target = attribute(r, 'Target')
    const external = attribute(r, 'TargetMode') === 'External'
    return {
      id: attribute(r, 'Id'),
      kind: attribute(r, 'Type').split('/').at(-1)!,
      target: external ? target : spelled(parts, target.startsWith('/') ? target.slice(1) : posix.join(dir, slashed(target))),
      external,
    }
  })
}

const STATUS_MAX_CHARS = 100

/**
 * REG-3: the line with the status somebody gave the file in its properties (`cp:contentStatus`: "Draft", "Final"), which
 * stands before its text, or nothing.
 */
export function statusLine(bytes: Uint8Array): string[] {
  const parts = openPackage(bytes, (path) => /^(_rels\/\.rels|docProps\/[^/]+\.xml)$/i.test(path))
  const core = partText(parts, relationships(parts, '').find((r) => r.kind === 'core-properties' && !r.external)?.target ?? 'docProps/core.xml')
  if (core === null) return []
  const status = (child(parseXml(core).documentElement, 'contentStatus')?.textContent ?? '').replace(/[\p{Cc}\s]+/gu, ' ').trim()
  return status === '' ? [] : [`Document status: ${status.slice(0, STATUS_MAX_CHARS)}`]
}
