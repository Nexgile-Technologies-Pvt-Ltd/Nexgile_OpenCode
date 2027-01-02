/**
 * The parts of an Office file (a zip of XML files, OPC), for the converters of `packages/file-readers/` (DRD-2). Only the
 * XML parts are unpacked: pictures, fonts and embedded files stay packed, because no converter reads them. More than
 * `OFFICE_XML_MAX_BYTES` of XML is refused before it is unpacked, so a small file cannot unpack to a huge one. A part
 * that may be larger, such as an Excel sheet of a million rows, is read piece by piece instead (`readInPieces`).
 *
 * How large a part is stands in the zip's directory, and whoever packed the file wrote it there. So a part is unpacked
 * only up to that size: a file of 3 MB that says less than it holds would otherwise fill the memory with 3 GB.
 */
import { Inflate, strFromU8 } from 'fflate'
import { type FileBytes, partOf, tidier, viewOf, wholeOf } from './bytes.ts'
import { attribute, child, children, parseXml, type XmlElement } from './xml.ts'

/** Unpacked XML of one file. The converter's memory limit applies too (KNOWLEDGE_EXTRACT_MAX_RSS_MB). */
export const OFFICE_XML_MAX_BYTES = 256 * 1024 * 1024

export type Parts = Record<string, Uint8Array>

/** Some programs write a part's name with `\\`. */
const slashed = (name: string): string => name.replaceAll('\\', '/')

/** The XML parts, except those `wanted` answers false for. */
export function openPackage(bytes: FileBytes, wanted: (path: string) => boolean = () => true): Parts {
  let total = 0
  const parts: Array<[name: string, part: Uint8Array]> = []
  for (const entry of entriesOf(bytes)) {
    const name = nameOf(entry)
    if (!isXml(name) || !wanted(name)) continue
    total += entry.size
    if (total > OFFICE_XML_MAX_BYTES) throw new Error('the file unpacks to too much XML')
    parts.push([name, unpack(entry)])
  }
  return Object.fromEntries(parts)
}

const isXml = (name: string) => /\.(xml|rels)$/i.test(name)

/** The bytes of the XML parts once they are unpacked, as the zip's directory says; `wanted` as in `openPackage`. */
export function xmlSize(bytes: FileBytes, wanted: (path: string) => boolean = () => true): number {
  let total = 0
  for (const entry of entriesOf(bytes)) if (isXml(entry.path) && wanted(entry.path)) total += entry.size
  return total
}

/** The name as the package spells it: capital and small letters are the same in it (OPC, 9.1.1). */
function spelled(parts: Parts, path: string): string {
  if (Object.hasOwn(parts, path)) return path
  const small = path.toLowerCase()
  return Object.keys(parts).find((name) => name.toLowerCase() === small) ?? path
}

/** UTF-8, or UTF-16 when the part begins with that mark. */
/** For the text of a part, by the mark at its start. */
export const decoderOf = (bytes: Uint8Array) => new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8')

export function partText(parts: Parts, path: string): string | null {
  const name = spelled(parts, path)
  const bytes = Object.hasOwn(parts, name) ? parts[name]! : null
  return bytes && decoderOf(bytes).decode(bytes)
}

/** One part whatever it holds, such as a picture; null when it is not there or larger than `max`. */
export function readPart(bytes: FileBytes, path: string, max: number): Uint8Array | null {
  const part = findPart(bytes, path)
  if (!part || part.size > max) return null
  return part.method === 0 || part.method === 8 ? unpack(part) : null
}

/** Packed bytes that are unpacked at a time; they can unpack to about a thousand times as many. */
const PIECE = 16 * 1024
/** Of one that is not packed. */
const STORED_PIECE = 1024 * 1024

/**
 * Unpacks one part piece by piece and hands its text on, so that a part of any size takes little memory. Answers false
 * for a part that is not there.
 */
export function readInPieces(bytes: FileBytes, path: string, onText: (text: string) => void): boolean {
  const part = findPart(bytes, path)
  if (!part) return false
  let decoder: InstanceType<typeof TextDecoder> | null = null
  const unpacked = (piece: Uint8Array, last: boolean) => {
    if (piece.length > 0) decoder ??= decoderOf(piece)
    const text = decoder?.decode(piece, { stream: !last }) ?? ''
    if (text) onText(text)
  }
  inPieces(part, unpacked)
  return true
}

/** Hands on what the part unpacks to, piece by piece; one that goes on after the size in the directory is refused there. */
function inPieces(part: Entry, onPiece: (piece: Uint8Array, last: boolean) => void): void {
  if (part.method === 0) {
    for (let at = 0; at < part.packed.length; at += STORED_PIECE) onPiece(part.packed.subarray(at, at + STORED_PIECE), at + STORED_PIECE >= part.packed.length)
    return
  }
  if (part.method !== 8) throw new Error('the file is packed in an unknown way')
  let [ended, size] = [false, 0]
  const tidy = tidier()
  const inflate = new Inflate((piece, last) => {
    ended ||= last
    size += piece.length
    if (size > part.size) throw new Error('the file unpacks to more than it says')
    onPiece(piece, last)
    tidy(piece.length)
  })
  for (let at = 0; at < part.packed.length && !ended; at += PIECE) inflate.push(part.packed.subarray(at, at + PIECE), at + PIECE >= part.packed.length)
}

/** The whole part. */
function unpack(part: Entry): Uint8Array {
  if (part.method === 0) return wholeOf(part.packed)
  const whole = new Uint8Array(part.size)
  let at = 0
  inPieces(part, (piece) => {
    whole.set(piece, at)
    at += piece.length
  })
  return whole.subarray(0, at)
}

/** A part in the zip's directory. */
export interface Entry {
  /** Its name's bytes, and the name with `/` in small letters. */
  nameBytes: Uint8Array
  path: string
  /** From the version that packed it to the CRC of its content, as the directory has them. */
  head: Uint8Array
  flags: number
  method: number
  packed: FileBytes
  size: number
  /** The extra field beside the part, and the one in the directory. */
  ownExtra: Uint8Array
  extra: Uint8Array
  note: Uint8Array
  attributes: Uint8Array
}

/** The name as the zip spells it, with `/`: UTF-8 when a flag says so, else the old signs of one byte. */
const nameOf = ({ nameBytes, flags }: Entry): string => slashed(strFromU8(nameBytes, (flags & 0x800) === 0))

/** A comment behind the end record has at most 65,535 bytes. */
const MOST_BEHIND = 65_535 + 22 + 20

/** The parts of a zip in the order of its directory (its end record, with the 64-bit one before it if there is one). */
export function* entriesOf(bytes: FileBytes): Generator<Entry> {
  // the end record is the last 22 bytes and a comment, and before it can stand the way to the 64-bit one
  const last = Math.max(0, bytes.length - MOST_BEHIND)
  const behind = bytes.subarray(last, bytes.length)
  const ending = viewOf(behind)
  let end = behind.length - 22
  while (end >= 0 && ending.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('the file is not a zip package')
  let count = ending.getUint16(end + 10, true)
  let first = ending.getUint32(end + 16, true)
  if (end >= 20 && ending.getUint32(end - 20, true) === 0x07064b50) {
    const wide = viewOf(bytes.subarray(Number(ending.getBigUint64(end - 12, true)), Number(ending.getBigUint64(end - 12, true)) + 56))
    count = Number(wide.getBigUint64(32, true))
    first = Number(wide.getBigUint64(48, true))
  }
  if (first > last + end) throw new Error('the directory of the zip package is not where it says')
  const directory = bytes.subarray(first, last + end)
  const view = viewOf(directory)
  const u16 = (at: number) => view.getUint16(at, true)
  const u32 = (at: number) => view.getUint32(at, true)
  const u64 = (at: number) => Number(view.getBigUint64(at, true))
  let entry = 0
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
    const nameBytes = directory.subarray(entry + 46, extra)
    const packedBytes = packedSize
    let place: { own: number; from: number } | null = null
    // where a part begins stands beside it, which nobody needs to know of a part that is not read
    const placeOf = () => {
      if (place) return place
      const head = viewOf(bytes.subarray(start, start + 30))
      const own = start + 30 + head.getUint16(26, true)
      return (place = { own, from: own + head.getUint16(28, true) })
    }
    yield {
      nameBytes,
      path: slashed(strFromU8(nameBytes)).toLowerCase(),
      head: directory.subarray(entry + 4, entry + 20),
      flags: u16(entry + 8),
      method: u16(entry + 10),
      get packed() {
        const { from } = placeOf()
        return partOf(bytes, from, from + packedBytes)
      },
      size,
      get ownExtra() {
        const { own, from } = placeOf()
        return bytes.subarray(own, from)
      },
      extra: directory.subarray(extra, note),
      note: directory.subarray(note, note + noteLength),
      attributes: directory.subarray(entry + 36, entry + 42),
    }
    entry = note + noteLength
  }
}

/** A part as it is packed. */
function findPart(bytes: FileBytes, path: string): Entry | null {
  const wanted = path.toLowerCase()
  for (const entry of entriesOf(bytes)) if (entry.path === wanted) return entry
  return null
}

/** The size of a part once unpacked, as the zip's directory says; null when it is not there. */
export const partSize = (bytes: FileBytes, path: string): number | null => findPart(bytes, path)?.size ?? null

/** The sizes of all parts, by their path in small letters. */
export function partSizes(bytes: FileBytes): Map<string, number> {
  const sizes = new Map<string, number>()
  // of two parts with one name the first is read (`findPart`)
  for (const { path, size } of entriesOf(bytes)) if (!sizes.has(path)) sizes.set(path, size)
  return sizes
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

/** Which one each id names, the first of two with the same: a file can have tens of thousands, and each of its parts asks for one. */
export const byId = (related: readonly Relationship[]): ReadonlyMap<string, Relationship> => new Map(related.toReversed().map((r) => [r.id, r]))

/** The part that `../media/image1.png` names in the folder `word/charts/`. */
function fromFolder(folder: string, target: string): string {
  const way: string[] = []
  for (const name of `${folder}${target}`.split('/')) {
    if (name === '..' && way.length > 0 && way.at(-1) !== '..') way.pop()
    else if (name !== '' && name !== '.') way.push(name)
  }
  return way.join('/')
}

/** The relationships of a part (`word/document.xml`), or of the whole file (''). */
export function relationships(parts: Parts, part: string): Relationship[] {
  const [dir, base] = [part.slice(0, part.lastIndexOf('/') + 1), part.slice(part.lastIndexOf('/') + 1)]
  const text = partText(parts, `${dir}_rels/${base}.rels`)
  if (text === null) return []
  return children(parseXml(text).documentElement).map((r) => {
    const target = attribute(r, 'Target')
    const external = attribute(r, 'TargetMode') === 'External'
    return {
      id: attribute(r, 'Id'),
      kind: attribute(r, 'Type').split('/').at(-1)!,
      target: external ? target : spelled(parts, target.startsWith('/') ? target.slice(1) : fromFolder(dir, slashed(target))),
      external,
    }
  })
}

/** Whether each part that another one names is there. */
export function hasAllParts(bytes: FileBytes): boolean {
  const rels = openPackage(bytes, (path) => /\.rels$/i.test(path))
  const names = new Set([...partSizes(bytes).keys()].map((path) => path.toLowerCase()))
  const owners = Object.keys(rels).map((path) => slashed(path).replace(/_rels\/([^/]*)\.rels$/i, '$1'))
  return owners.length > 0 && owners.every((part) => relationships(rels, part).every(({ target, external }) => external || names.has(target.toLowerCase())))
}

const STATUS_MAX_CHARS = 100

/**
 * REG-3: the line with the status somebody gave the file in its properties (`cp:contentStatus`: "Draft", "Final"), which
 * stands before its text, or nothing.
 */
export function statusLine(bytes: FileBytes): string[] {
  const status = propertyOf(coreOf(bytes), 'contentStatus').replace(/[\p{Cc}\s]+/gu, ' ').trim()
  return status === '' ? [] : [`Document status: ${status.slice(0, STATUS_MAX_CHARS).replace(/[\ud800-\udbff]$/, '')}`]
}

type Core = ReturnType<typeof parseXml>['documentElement'] | null
/** What an Office file says about itself (`docProps/core.xml`). */
function coreOf(bytes: FileBytes): Core {
  const parts = openPackage(bytes, (path) => /^(_rels\/\.rels|docProps\/[^/]+\.xml)$/i.test(path))
  const core = partText(parts, relationships(parts, '').find((r) => r.kind === 'core-properties' && !r.external)?.target ?? 'docProps/core.xml')
  return core === null ? null : parseXml(core).documentElement
}
const propertyOf = (core: Core, name: string): string => (core && child(core, name)?.textContent) ?? ''

/** When it says that it was made and changed last, as it is written there. Empty: it says nothing. */
export function timesOf(bytes: FileBytes): { made: string; changed: string } {
  const core = coreOf(bytes)
  return { made: propertyOf(core, 'created'), changed: propertyOf(core, 'modified') }
}
