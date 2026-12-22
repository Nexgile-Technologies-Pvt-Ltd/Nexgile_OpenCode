/**
 * The parts of an Office file (a zip of XML files, OPC), for the converters of `knowledge/convert/` (DRD-2). Only the
 * XML parts are unpacked: pictures, fonts and embedded files stay packed, because no converter reads them. More than
 * `OFFICE_XML_MAX_BYTES` of XML is refused before it is unpacked, so a small file cannot unpack to a huge one. A part
 * that may be larger, such as an Excel sheet of a million rows, is read piece by piece instead (`readInPieces`).
 */
import { posix } from 'node:path'
import { Inflate, inflateSync, strFromU8, unzipSync } from 'fflate'
import { attribute, children, parseXml, type XmlElement } from './xml.ts'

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

/** A part as it is packed, from the zip's directory (its end record, with the 64-bit one before it if there is one). */
function findPart(bytes: Uint8Array, path: string): { method: number; packed: Uint8Array; size: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (at: number) => view.getUint16(at, true)
  const u32 = (at: number) => view.getUint32(at, true)
  const u64 = (at: number) => Number(view.getBigUint64(at, true))
  let end = bytes.length - 22
  while (end >= 0 && u32(end) !== 0x06054b50) end--
  if (end < 0) throw new Error('the file is not a zip package')
  const wanted = path.toLowerCase()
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
    if (nameLength === wanted.length && slashed(strFromU8(bytes.subarray(entry + 46, extra))).toLowerCase() === wanted) {
      let [size, start] = [u32(entry + 20), u32(entry + 42)]
      // the 64-bit values stand in an extra field, only those that are too large for their place
      for (let at = extra; at + 4 <= extra + extraLength; at += 4 + u16(at + 2)) {
        if (u16(at) !== 1) continue
        let value = at + 4 + (u32(entry + 24) === 0xffffffff ? 8 : 0)
        if (size === 0xffffffff) {
          size = u64(value)
          value += 8
        }
        if (start === 0xffffffff) start = u64(value)
      }
      const from = start + 30 + u16(start + 26) + u16(start + 28)
      return { method: u16(entry + 10), packed: bytes.subarray(from, from + size), size: u32(entry + 24) }
    }
    entry = extra + extraLength + noteLength
  }
  return null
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
