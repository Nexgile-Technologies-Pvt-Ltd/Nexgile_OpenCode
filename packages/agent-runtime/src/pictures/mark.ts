/**
 * The mark in the file of a picture that a model has made (FIL-6): whoever gets the file, and any program that reads it, can see where it comes from. It is
 * the property that the IPTC names for this, "Digital Source Type" with the value `trainedAlgorithmicMedia`, in the XMP packet of the file:
 * https://iptc.org/news/iptc-publishes-metadata-guidance-for-ai-generated-synthetic-media/ (read on 29 December 2026). The dots of the picture stay as the
 * vendor made them, and with them a watermark that is in them.
 *
 * A vendor can have signed its file (C2PA). Such a signature says the same and holds for each byte, so a file that has it stays as it is.
 */
import { crc32 } from 'node:zlib'
import { imageInfo } from '@nexgile/file-readers/image-info'

export type PictureType = 'image/png' | 'image/jpeg' | 'image/webp'
export const ENDINGS: Readonly<Record<PictureType, 'png' | 'jpg' | 'webp'>> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

export interface MarkedPicture {
  bytes: Uint8Array
  type: PictureType
  width: number
  height: number
}

const MADE_BY_MODEL = 'trainedAlgorithmicMedia'
const XMP_OF_PNG = 'XML:com.adobe.xmp'
const XMP_OF_JPEG = 'http://ns.adobe.com/xap/1.0/\0'
/** So much fits into one segment of a JPEG. */
const MOST_IN_SEGMENT = 65_533

/** Null: it is no picture that a browser shows, or its end is missing. `by`: the model, for a person who looks at the properties of the file. */
export function markPicture(bytes: Uint8Array, by: string): MarkedPicture | null {
  const info = imageInfo(bytes)
  const parts = info && partsOf(bytes, info.contentType)
  if (!info || !parts || info.width === null || info.height === null || info.width < 1 || info.height < 1) return null
  const type = info.contentType as PictureType
  return { bytes: parts.some(saysIt) ? bytes : WITH_MARK[type](bytes, parts, xmpOf(by), info as { width: number; height: number }), type, width: info.width, height: info.height }
}

/** Whether a program can read from the file that a model has made it. */
export function isMarked(bytes: Uint8Array): boolean {
  const info = imageInfo(bytes)
  return info !== null && (partsOf(bytes, info.contentType)?.some(saysIt) ?? false)
}

/** One chunk of a PNG or a WebP, or one segment of a JPEG, with where it begins and ends in the file. */
interface FilePart {
  name: string
  start: number
  end: number
  data: Uint8Array
  /** It holds dots, and no words. */
  isPicture: boolean
}

const saysIt = ({ data, isPicture }: FilePart): boolean => !isPicture && Buffer.from(data.buffer, data.byteOffset, data.byteLength).includes(MADE_BY_MODEL)

function partsOf(bytes: Uint8Array, type: string): FilePart[] | null {
  return type === 'image/png' ? ofPng(bytes) : type === 'image/jpeg' ? ofJpeg(bytes) : type === 'image/webp' ? ofWebp(bytes) : null
}

const viewOf = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
const nameAt = (bytes: Uint8Array, at: number): string => String.fromCharCode(...bytes.subarray(at, at + 4))
const ascii = (text: string): Uint8Array => new TextEncoder().encode(text)

function ofPng(bytes: Uint8Array): FilePart[] | null {
  const view = viewOf(bytes)
  const parts: FilePart[] = []
  for (let at = 8; at + 12 <= bytes.length; ) {
    const [end, name] = [at + 12 + view.getUint32(at), nameAt(bytes, at + 4)]
    if (end > bytes.length) return null
    parts.push({ name, start: at, end, data: bytes.subarray(at + 8, end - 4), isPicture: name === 'IDAT' })
    if (name === 'IEND') return parts.some(({ isPicture }) => isPicture) ? parts : null
    at = end
  }
  return null
}

function ofJpeg(bytes: Uint8Array): FilePart[] | null {
  const view = viewOf(bytes)
  const parts: FilePart[] = []
  for (let at = 2; at + 4 <= bytes.length; ) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1]!
    if (marker === 0xff) {
      at++
      continue
    }
    const end = at + 2 + view.getUint16(at + 2)
    if (end > bytes.length) return null
    parts.push({ name: marker.toString(16), start: at, end, data: bytes.subarray(at + 4, end), isPicture: marker < 0xe0 })
    // behind the head of the first scan, there are only dots until the end
    if (marker === 0xda) return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).lastIndexOf(Buffer.of(0xff, 0xd9)) > end ? parts : null
    at = end
  }
  return null
}

function ofWebp(bytes: Uint8Array): FilePart[] | null {
  const view = viewOf(bytes)
  if (view.getUint32(4, true) + 8 > bytes.length) return null
  const parts: FilePart[] = []
  for (let at = 12; at + 8 <= bytes.length; ) {
    const [size, name] = [view.getUint32(at + 4, true), nameAt(bytes, at)]
    if (at + 8 + size > bytes.length) return null
    const end = Math.min(at + 8 + size + (size % 2), bytes.length)
    parts.push({ name, start: at, end, data: bytes.subarray(at + 8, at + 8 + size), isPicture: ['VP8 ', 'VP8L', 'ALPH', 'ANMF'].includes(name) })
    at = end
  }
  return parts.some(({ isPicture }) => isPicture) ? parts : null
}

const WITH_MARK: Readonly<Record<PictureType, (bytes: Uint8Array, parts: readonly FilePart[], xmp: Uint8Array, size: { width: number; height: number }) => Uint8Array>> = {
  'image/png': (bytes, parts, xmp) => {
    // keyword, no compression, no language, no other keyword (https://www.w3.org/TR/png-3/#11iTXt)
    const data = Buffer.concat([ascii(`${XMP_OF_PNG}\0\0\0\0\0`), xmp])
    const chunk = Buffer.alloc(data.length + 12)
    chunk.writeUInt32BE(data.length, 0)
    chunk.set(ascii('iTXt'), 4)
    chunk.set(data, 8)
    chunk.writeUInt32BE(crc32(chunk.subarray(4, data.length + 8)), data.length + 8)
    // a file has one packet
    const kept = parts.filter(({ name, data: words }) => !(name === 'iTXt' && startsWith(words, XMP_OF_PNG)))
    return joined([bytes.subarray(0, 8), ...kept.slice(0, 1).map(whole(bytes)), chunk, ...kept.slice(1).map(whole(bytes))])
  },
  'image/jpeg': (bytes, parts, xmp) => {
    const data = Buffer.concat([ascii(XMP_OF_JPEG), xmp])
    const segment = Buffer.alloc(data.length + 4)
    segment.set([0xff, 0xe1], 0)
    segment.writeUInt16BE(data.length + 2, 2)
    segment.set(data, 4)
    const kept = parts.filter(({ name, data: words }) => !(name === 'e1' && startsWith(words, XMP_OF_JPEG)))
    // the one of JFIF has to be the first, and the one of Exif stands before all others
    const first = kept.findIndex(({ name, data: words }) => name !== 'e0' && !(name === 'e1' && startsWith(words, 'Exif')))
    return joined([bytes.subarray(0, 2), ...kept.slice(0, first).map(whole(bytes)), segment, ...kept.slice(first).map(whole(bytes)), bytes.subarray(parts.at(-1)!.end)])
  },
  'image/webp': (_bytes, parts, xmp, { width, height }) => {
    // only a file with this head can hold words (https://developers.google.com/speed/webp/docs/riff_container)
    const head = parts.find(({ name }) => name === 'VP8X')
    const flags = Buffer.alloc(10)
    if (head) flags.set(head.data.subarray(0, 10))
    else {
      const lossless = parts.find(({ name }) => name === 'VP8L')
      flags[0] = lossless && (lossless.data[4]! & 0x10) !== 0 ? 0x10 : 0
      flags.writeUIntLE(width - 1, 4, 3)
      flags.writeUIntLE(height - 1, 7, 3)
    }
    flags[0]! |= 0x04
    const kept = parts.filter(({ name }) => name !== 'VP8X' && name !== 'XMP ')
    const body = joined([ascii('WEBP'), chunkOf('VP8X', flags), ...kept.map(({ name, data }) => chunkOf(name, data)), chunkOf('XMP ', xmp)])
    const size = Buffer.alloc(4)
    size.writeUInt32LE(body.length)
    return joined([ascii('RIFF'), size, body])
  },
}

const joined = (pieces: readonly Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(pieces))
const whole = (bytes: Uint8Array) => ({ start, end }: FilePart): Uint8Array => bytes.subarray(start, end)
const startsWith = (bytes: Uint8Array, words: string): boolean => Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, words.length)).toString('latin1') === words

function chunkOf(name: string, data: Uint8Array): Uint8Array {
  const chunk = Buffer.alloc(8 + data.length + (data.length % 2))
  chunk.set(ascii(name), 0)
  chunk.writeUInt32LE(data.length, 4)
  chunk.set(data, 8)
  return chunk
}

/** `CreatorTool` is what most programs show. `AISystemUsed` is the field of the IPTC for the name of the model. */
function xmpOf(by: string): Uint8Array {
  const model = [...by.replace(/[<>&"'\p{Cc}]/gu, ' ')].slice(0, 200).join('').trim()
  const xmp = ascii(
    '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>' +
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
      '<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"' +
      ` Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/${MADE_BY_MODEL}" Iptc4xmpExt:AISystemUsed="${model}" xmp:CreatorTool="Nexgile Agent Runtime, ${model}"/>` +
      '</rdf:RDF></x:xmpmeta><?xpacket end="r"?>',
  )
  if (xmp.length + XMP_OF_JPEG.length > MOST_IN_SEGMENT) throw new Error('The mark of a picture is too long')
  return xmp
}
