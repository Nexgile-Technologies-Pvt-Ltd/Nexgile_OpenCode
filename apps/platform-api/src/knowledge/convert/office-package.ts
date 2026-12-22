/**
 * The parts of an Office file (a zip of XML files, OPC), for the converters of `knowledge/convert/` (DRD-2). Only the
 * XML parts are unpacked: pictures, fonts and embedded files stay packed, because no converter reads them. More than
 * `OFFICE_XML_MAX_BYTES` of XML is refused before it is unpacked, so a small file cannot unpack to a huge one.
 */
import { posix } from 'node:path'
import { unzipSync } from 'fflate'
import { attribute, children, parseXml } from './xml.ts'

/** Unpacked XML of one file. The converter's memory limit applies too (KNOWLEDGE_EXTRACT_MAX_RSS_MB). */
export const OFFICE_XML_MAX_BYTES = 256 * 1024 * 1024

export type Parts = Record<string, Uint8Array>

export function openPackage(bytes: Uint8Array): Parts {
  let total = 0
  return unzipSync(bytes, {
    filter: (file) => {
      if (!/\.(xml|rels)$/i.test(file.name)) return false
      total += file.originalSize
      if (total > OFFICE_XML_MAX_BYTES) throw new Error('the file unpacks to too much XML')
      return true
    },
  })
}

/** A part as text: UTF-8, or UTF-16 when it begins with that mark. */
export function partText(parts: Parts, path: string): string | null {
  const bytes = Object.hasOwn(parts, path) ? parts[path]! : null
  if (!bytes) return null
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
  return new TextDecoder(encoding).decode(bytes)
}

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
      target: external ? target : target.startsWith('/') ? target.slice(1) : posix.join(dir, target),
      external,
    }
  })
}
