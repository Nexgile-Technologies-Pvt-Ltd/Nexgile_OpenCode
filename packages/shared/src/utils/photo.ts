/**
 * What a camera writes beside the dots of a photo, read from the bytes with no image library: which way up the photo is, and everything that is
 * nobody's business. A telephone saves the dots as its sensor saw them and notes by how much they have to be turned, and it notes where the photo was
 * taken, to within a few metres. Both the service and the browser use this file.
 */

/** The values of EXIF: 1 is upright, 2 to 4 are mirrored or upside down, 5 to 8 lie on their side. */
export type Turn = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8

const EXIF = [0x45, 0x78, 0x69, 0x66, 0, 0]
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const ORIENTATION = 0x0112
const CHANGED = 0x0132
const DETAILS = 0x8769
const TAKEN = 0x9003
/** How far that time is from UTC: "+01:00". */
const TAKEN_OFFSET = 0x9011

const startsWith = (bytes: Uint8Array, with_: readonly number[], at = 0): boolean => with_.every((byte, i) => bytes[at + i] === byte)
const ascii = (bytes: Uint8Array, at: number, length: number): string => String.fromCharCode(...bytes.subarray(at, at + length))
const viewOf = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

/** HEIC and HEIF, as iPhones and some others take photos. No model and few browsers open them. AVIF has the same box, and another name in it. */
const HEIC_BRANDS: ReadonlySet<string> = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs', 'mif1', 'msf1'])
export function isHeic(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || ascii(bytes, 4, 4) !== 'ftyp') return false
  const brand = ascii(bytes, 8, 4)
  if (brand !== 'mif1' && brand !== 'msf1') return HEIC_BRANDS.has(brand)
  // these two only say "a picture": what it is packed with stands among the others
  const end = Math.min(bytes.length, viewOf(bytes).getUint32(0), 256)
  for (let at = 16; at + 4 <= end; at += 4) if (ascii(bytes, at, 4).startsWith('avi')) return false
  return true
}

interface Noted {
  turn: Turn
  /** "2027:01:02 09:10:11", and how far that is from UTC. */
  taken: string | null
  offset: string | null
}
const NOTHING: Noted = { turn: 1, taken: null, offset: null }

/** What a block of EXIF says. A damaged one says nothing. */
function notedIn(tiff: Uint8Array): Noted {
  if (tiff.length < 14) return NOTHING
  const view = viewOf(tiff)
  const order = view.getUint16(0)
  if (order !== 0x4949 && order !== 0x4d4d) return NOTHING
  const little = order === 0x4949
  const noted: Noted = { ...NOTHING }
  const words = (entry: number): string | null => {
    const count = view.getUint32(entry + 4, little)
    const at = count <= 4 ? entry + 8 : view.getUint32(entry + 8, little)
    if (view.getUint16(entry + 2, little) !== 2 || count > 64 || at + count > tiff.length) return null
    return ascii(tiff, at, count).split('\0')[0]!
  }
  const read = (directory: number, isInside: boolean): void => {
    if (directory + 2 > tiff.length) return
    const entries = view.getUint16(directory, little)
    for (let i = 0, entry = directory + 2; i < entries && entry + 12 <= tiff.length; i++, entry += 12) {
      const tag = view.getUint16(entry, little)
      const value = view.getUint16(entry + 8, little)
      if (tag === ORIENTATION && !isInside && value >= 1 && value <= 8) noted.turn = value as Turn
      else if (tag === CHANGED && !isInside) noted.taken ??= words(entry)
      else if (tag === DETAILS && !isInside) read(view.getUint32(entry + 8, little), true)
      else if (tag === TAKEN && isInside) noted.taken = words(entry) ?? noted.taken
      else if (tag === TAKEN_OFFSET && isInside) noted.offset = words(entry)
    }
  }
  read(view.getUint32(4, little), false)
  if (!/^\d{4}:\d\d:\d\d \d\d:\d\d:\d\d$/.test(noted.taken ?? '')) noted.taken = null
  if (noted.taken === null || !/^[+-]\d\d:\d\d$/.test(noted.offset ?? '')) noted.offset = null
  return noted
}

/** The same with nothing else in it: no place, no name of the owner, no number of the camera, no small picture of how it looked before it was cut. */
function onlyNoted({ turn, taken, offset }: Noted): Uint8Array<ArrayBuffer> | null {
  if (turn === 1 && taken === null) return null
  // the first directory with the turn and where the second one is, the second one with the time, and then the two texts
  const inside = [...(taken ? [{ tag: TAKEN, text: taken }] : []), ...(offset ? [{ tag: TAKEN_OFFSET, text: offset }] : [])]
  const first = 8
  const second = first + 2 + 12 * (inside.length > 0 ? 2 : 1) + 4
  const textsAt = inside.length > 0 ? second + 2 + 12 * inside.length + 4 : second
  const out = new Uint8Array(textsAt + inside.reduce((sum, { text }) => sum + text.length + 1, 0))
  const view = viewOf(out)
  const entry = (at: number, tag: number, type: number, count: number): void => {
    view.setUint16(at, tag)
    view.setUint16(at + 2, type)
    view.setUint32(at + 4, count)
  }
  view.setUint32(0, 0x4d4d002a)
  view.setUint32(4, first)
  view.setUint16(first, inside.length > 0 ? 2 : 1)
  entry(first + 2, ORIENTATION, 3, 1)
  view.setUint16(first + 10, turn)
  if (inside.length === 0) return out
  entry(first + 14, DETAILS, 4, 1)
  view.setUint32(first + 22, second)
  view.setUint16(second, inside.length)
  let text = textsAt
  inside.forEach((one, i) => {
    entry(second + 2 + 12 * i, one.tag, 2, one.text.length + 1)
    view.setUint32(second + 10 + 12 * i, text)
    for (const sign of one.text) out[text++] = sign.charCodeAt(0)
    text++
  })
  return out
}

interface Segment {
  marker: number
  /** Where it starts, with its marker, and where the next one does. */
  from: number
  to: number
}

/** The parts of a JPEG before its dots; null when it is none, or a damaged one. The last one is the first scan, which ends nowhere. */
function segmentsOf(bytes: Uint8Array): Segment[] | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  const segments: Segment[] = []
  for (let at = 2; at + 4 <= bytes.length; ) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1]!
    // fill bytes, and a marker that stands alone
    if (marker === 0xff || marker === 0x01) {
      at += marker === 0xff ? 1 : 2
      continue
    }
    const to = at + 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!)
    if (to < at + 4 || to > bytes.length) return null
    segments.push({ marker, from: at, to })
    if (marker === 0xda) return segments
    at = to
  }
  return null
}

const isExif = (bytes: Uint8Array, { marker, from, to }: Segment): boolean => marker === 0xe1 && to - from >= 10 && startsWith(bytes, EXIF, from + 4)

/** Which way up a photo is, from its first bytes: JPEG, PNG or WebP. 1, upright, when it does not say. */
export function turnOf(bytes: Uint8Array): Turn {
  return notedBy(bytes).turn
}

function notedBy(bytes: Uint8Array): Noted {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    // the first bytes are enough: a file that is cut, or damaged later, is read as far as it goes
    for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda; ) {
      const to = at + 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!)
      if (to < at + 4) break
      if (isExif(bytes, { marker: bytes[at + 1]!, from: at, to })) return notedIn(bytes.subarray(at + 10, to))
      at = to
    }
    return NOTHING
  }
  const exif = (partsOf(bytes)?.parts ?? []).find(({ name }) => name === 'eXIf' || name === 'EXIF')
  if (!exif) return NOTHING
  const block = bytes.subarray(exif.dataFrom, exif.dataTo)
  // some programs write the sign of a JPEG in front of it here too
  return notedIn(startsWith(block, EXIF) ? block.subarray(6) : block)
}

interface Part {
  name: string
  from: number
  dataFrom: number
  dataTo: number
  to: number
}

/** The parts of a PNG or a WebP file; null for another kind, and for one that is cut. */
function partsOf(bytes: Uint8Array): { kind: 'png' | 'webp'; parts: Part[] } | null {
  const isPng = bytes.length >= 8 && startsWith(bytes, PNG)
  if (!isPng && (bytes.length < 12 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP')) return null
  const view = viewOf(bytes)
  const parts: Part[] = []
  for (let at = isPng ? 8 : 12; at + 8 <= bytes.length; ) {
    const length = view.getUint32(isPng ? at : at + 4, !isPng)
    const dataTo = at + 8 + length
    // behind the data of a PNG stands its check sum, and a part of WebP has an even length
    const to = isPng ? dataTo + 4 : dataTo + (length % 2)
    if (to > bytes.length + (isPng ? 0 : 1)) return null
    parts.push({ name: ascii(bytes, isPng ? at + 4 : at, 4), from: at, dataFrom: at + 8, dataTo, to: Math.min(to, bytes.length) })
    at = to
    if (isPng && parts.at(-1)!.name === 'IEND') break
  }
  return { kind: isPng ? 'png' : 'webp', parts }
}

/** Where the dots of a JPEG end. A telephone puts a short film with sound, or a second photo, behind them. */
function endOfDots(bytes: Uint8Array, from: number): number {
  for (let at = bytes.indexOf(0xff, from); at !== -1 && at + 1 < bytes.length; at = bytes.indexOf(0xff, at)) {
    const marker = bytes[at + 1]!
    if (marker === 0xd9) return at + 2
    // a dot of this value, a place to start again, or a fill byte. All others have a length: a photo that gets clearer step by step has tables between
    if (marker === 0xff) at += 1
    else at += marker === 0 || (marker >= 0xd0 && marker <= 0xd7) ? 2 : 2 + Math.max(2, (bytes[at + 2]! << 8) | bytes[at + 3]!)
  }
  return bytes.length
}

const joined = (pieces: readonly Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(pieces.reduce((sum, { length }) => sum + length, 0))
  let at = 0
  for (const piece of pieces) {
    out.set(piece, at)
    at += piece.length
  }
  return out
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => Array.from({ length: 8 }).reduce<number>((c) => (c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1), n))
function pngPart(name: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = viewOf(out)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = name.charCodeAt(i)
  out.set(data, 8)
  let crc = 0xffffffff
  for (const byte of out.subarray(4, 8 + data.length)) crc = CRC[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0)
  return out
}

/**
 * The photo without what it says about the person who took it: the place, the names, the numbers of the camera, the film that a telephone puts behind
 * it. The dots stay as they are, byte for byte, and so do its colours, which way up it is and when it was taken. The same bytes when there is nothing
 * to take out, and for a file that is no JPEG, PNG or WebP, or a damaged one.
 */
export function withoutPlace(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  const plain = bytes[0] === 0xff && bytes[1] === 0xd8 ? plainJpeg(bytes) : plainParts(bytes)
  return plain.length === bytes.length && plain.every((byte, i) => byte === bytes[i]) ? bytes : plain
}

function plainJpeg(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  const segments = segmentsOf(bytes)
  if (!segments) return bytes
  // the colours (ICC), and how they are written (Adobe, JFIF). All the others are for programs of their own
  const isPlain = (one: Segment): boolean =>
    one.marker < 0xe0 || one.marker === 0xe0 || one.marker === 0xee || one.marker > 0xef || (one.marker === 0xe2 && ascii(bytes, one.from + 4, 11) === 'ICC_PROFILE')
  const end = endOfDots(bytes, segments.at(-1)!.to)
  if (segments.every(isPlain) && end === bytes.length) return bytes
  const exif = onlyNoted(notedBy(bytes))
  const pieces: Uint8Array[] = [bytes.subarray(0, 2)]
  if (exif) pieces.push(Uint8Array.of(0xff, 0xe1, (exif.length + 8) >> 8, (exif.length + 8) & 0xff, ...EXIF), exif)
  for (const one of segments) if (isPlain(one)) pieces.push(bytes.subarray(one.from, one.to))
  pieces.push(bytes.subarray(segments.at(-1)!.to, end))
  return joined(pieces)
}

const XMP = 'XML:com.adobe.xmp'

function plainParts(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  const file = partsOf(bytes)
  if (!file) return bytes
  // the other texts of a PNG stay: a drawing keeps its source there
  const isPlain = ({ name, dataFrom }: Part): boolean => name !== 'eXIf' && name !== 'EXIF' && name !== 'XMP ' && !(name === 'iTXt' && ascii(bytes, dataFrom, XMP.length) === XMP)
  if (file.parts.every(isPlain)) return bytes
  const exif = onlyNoted(notedBy(bytes))
  const kept = file.parts.filter(isPlain).map(({ from, to }) => bytes.subarray(from, to))
  if (file.kind === 'png') return joined([bytes.subarray(0, 8), kept[0]!, ...(exif ? [pngPart('eXIf', exif)] : []), ...kept.slice(1)])
  const out = joined([bytes.subarray(0, 12), ...kept, ...(exif ? [Uint8Array.of(0x45, 0x58, 0x49, 0x46, exif.length, 0, 0, 0), exif, new Uint8Array(exif.length % 2)] : [])])
  viewOf(out).setUint32(4, out.length - 8, true)
  // the first part of a file with such parts says which ones there are: 8 is EXIF, 4 is XMP
  if (ascii(out, 12, 4) === 'VP8X') out[20] = (out[20]! & ~0x0c) | (exif ? 0x08 : 0)
  return out
}

/** Dots as a program without a picture library has them: four bytes each, line by line. */
export interface FourByteDots {
  data: Uint8Array
  width: number
  height: number
}

/** The same dots, for whoever looks at them upright. `turn` is what the photo says (`turnOf`). */
export function uprightDots({ data, width, height }: FourByteDots, turn: Turn): FourByteDots {
  if (turn === 1) return { data, width, height }
  // the bytes of a file may begin anywhere, and four at once may not
  const from = new Uint32Array(data.byteOffset % 4 === 0 ? data.buffer : data.slice().buffer, data.byteOffset % 4 === 0 ? data.byteOffset : 0, width * height)
  const to = new Uint32Array(from.length)
  const [w, h] = turn > 4 ? [height, width] : [width, height]
  // where the first dot goes, and by how much one dot to the right and one line down move it
  const [start, right, down] = ([
    [0, 1, w], [w - 1, -1, w], [w * h - 1, -1, -w], [w * (h - 1), 1, -w],
    [0, w, 1], [w - 1, w, -1], [w * h - 1, -w, -1], [w * (h - 1), -w, 1],
  ] as const)[turn - 1]!
  for (let y = 0, i = 0; y < height; y++) for (let x = 0, at = start + y * down; x < width; x++, at += right) to[at] = from[i++]!
  return { data: new Uint8Array(to.buffer), width: w, height: h }
}
