/** Writes an Office file again with some of its parts replaced (DRD-2). Reading one is in `office-package.ts`, which a browser can load too. */
import { deflateRawSync } from 'node:zlib'
import { wholeOf } from './bytes.ts'
import { entriesOf } from './office-package.ts'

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
    let packed = wholeOf(entry.packed)
    let { size } = entry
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
