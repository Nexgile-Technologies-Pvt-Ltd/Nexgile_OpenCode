/** Archives of the kind zip, and the files of offices that are such archives. What is in one stands in the list at its end. */
import type { Readable } from './look.ts'
import { TYPES } from './types.ts'

const MOST_LIST = 8 * 1024 * 1024
/** The end of the list has 22 bytes, and a remark of 65,535 at the most. */
const END_BYTES = 22

export interface ZipEntry {
  name: string
  /** As the list says it. What comes out can be more. */
  size: number
  packed: number
  hasPassword: boolean
}

interface FoundZip {
  type: string
  /** False: something else stands in front of the archive. */
  isAtStart: boolean
  hasPassword: boolean
}

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
const isAt = (bytes: Uint8Array, at: number, third: number, fourth: number): boolean => bytes[at] === 0x50 && bytes[at + 1] === 0x4b && bytes[at + 2] === third && bytes[at + 3] === fourth

/** Where the list begins and how long it is, by the end of the file. Its remark has to go exactly to the last byte, so no text in a picture is taken for one. */
function listPlace(tail: Uint8Array): { size: number; count: number; end: number } | null {
  for (let at = tail.length - END_BYTES; at >= 0; at--) {
    if (!isAt(tail, at, 5, 6)) continue
    const data = view(tail.subarray(at))
    if (at + END_BYTES + data.getUint16(20, true) !== tail.length) continue
    return { count: data.getUint16(10, true), size: data.getUint32(12, true), end: tail.length - at }
  }
  return null
}

/** The names in the archive, with their sizes. Null: it has no list that can be read. */
export async function entriesOf(file: Readable, tail: Uint8Array): Promise<ZipEntry[] | null> {
  const place = listPlace(tail)
  if (!place) return null
  // In front of the end can stand another one for large archives; the list is in front of both. A program that writes while it reads puts it there for a small one too
  let [size, end] = [place.size, file.size - place.end]
  const more = await file.read(Math.max(0, end - 20 - 56), end)
  const at = more.length - 76
  if (at >= 0 && isAt(more, at, 6, 6) && isAt(more, at + 56, 6, 7)) {
    size = Number(view(more).getBigUint64(at + 40, true))
    end -= 76
  } else if (place.size === 0xffffffff || place.count === 0xffff) return null
  if (size > MOST_LIST || size > end) return null
  const list = await file.read(end - size, end)
  const data = view(list)
  const entries: ZipEntry[] = []
  for (let at = 0; at + 46 <= list.length && isAt(list, at, 1, 2); ) {
    const [nameBytes, moreBytes, remarkBytes] = [data.getUint16(at + 28, true), data.getUint16(at + 30, true), data.getUint16(at + 32, true)]
    entries.push({
      // some programs write `\\` between the folders, and readers of Office files take it
      name: new TextDecoder().decode(list.subarray(at + 46, at + 46 + nameBytes)).replaceAll('\\', '/'), packed: data.getUint32(at + 20, true), size: data.getUint32(at + 24, true), hasPassword: (data.getUint16(at + 8, true) & 1) === 1,
    })
    at += 46 + nameBytes + moreBytes + remarkBytes
  }
  // an empty archive has an empty list
  return entries.length === 0 && size > 0 ? null : entries
}

/** Null: this is no archive, neither at its beginning nor at its end. */
export async function zipType(file: Readable, head: Uint8Array, tail: Uint8Array): Promise<FoundZip | null> {
  const isAtStart = isAt(head, 0, 3, 4) || isAt(head, 0, 5, 6) || isAt(head, 0, 7, 8)
  const entries = await entriesOf(file, tail)
  if (!entries) return isAtStart ? { type: TYPES.zip, isAtStart, hasPassword: false } : null
  const names = entries.map(({ name }) => name)
  const has = (start: string): boolean => names.some((name) => name.toLowerCase().startsWith(start))
  const type = has('[content_types].xml') ? officeType(names) : names.includes('mimetype') ? openType(head) : has('meta-inf/manifest.mf') || has('androidmanifest.xml') ? TYPES.program : TYPES.zip
  return { type, isAtStart, hasPassword: entries.some((one) => one.hasPassword) }
}

/** The parts of an office file lie in a folder of its program. A macro lies in `vbaProject.bin`, whatever the name of the file says. */
function officeType(names: readonly string[]): string {
  const hasMacro = names.some((name) => /(?:^|\/)vbaproject\.bin$/i.test(name) || /(?:^|\/)macrosheets\//i.test(name))
  const has = (folder: string): boolean => names.some((name) => name.toLowerCase().startsWith(folder))
  if (has('word/')) return hasMacro ? TYPES.docm : TYPES.docx
  if (has('xl/')) return hasMacro ? TYPES.xlsm : TYPES.xlsx
  if (has('ppt/')) return hasMacro ? TYPES.pptm : TYPES.pptx
  return hasMacro ? TYPES.program : TYPES.zip
}

/** OpenDocument and e-books have their kind as the first file, not packed, so it can be read at the beginning. */
function openType(head: Uint8Array): string {
  const start = new TextDecoder('latin1').decode(head.subarray(30, 200))
  const type = /^mimetype(?:.*?)(application\/(?:vnd\.oasis\.opendocument\.[a-z]+|epub\+zip))/s.exec(start)?.[1]
  return type ?? TYPES.zip
}
