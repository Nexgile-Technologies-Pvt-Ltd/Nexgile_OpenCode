/**
 * What the inspection of an attachment checks in its bytes (SPC-17 step 4). Pure: `inspectAttachment(bytes, type)`
 * answers whether the file may stay, and the job (attachments.ts) deletes it when not.
 *
 * - The bytes must be the declared type: an image's signature (PNG, JPEG, GIF, WebP), `%PDF-` for a PDF, and for the
 *   text types (plain text, Markdown, CSV, JSON) UTF-8 text without NUL bytes, without a UTF-16 byte order mark, not
 *   starting like a binary (ELF, PE, ZIP, PDF, an image) or an HTML, SVG or XML document, and JSON that parses.
 *   Anything else is `type_not_allowed` (an HTML file declared as `image/png`, a ZIP declared as `application/pdf`,
 *   an empty file).
 * - An image's width and height come from its header only (the server never decodes pixels): PNG's IHDR, the first
 *   SOF marker of a JPEG, GIF's logical screen, WebP's VP8, VP8L or VP8X header. A header that ends early is
 *   `type_not_allowed`; wider or taller than 20,000 pixels, or more than 100 million pixels, is `image_too_large`.
 * - Text runs `findSecretsInContent`: a finding is `secret_in_attachment` with the rule's id, never the value.
 */
import { ATTACHMENT_LIMITS, isAttachmentImageType } from '@nexgile/platform-client'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'

export type InspectRefusal = 'type_not_allowed' | 'secret_in_attachment' | 'image_too_large'

export type InspectVerdict =
  | { ok: true; width: number | null; height: number | null }
  | { ok: false; reason: InspectRefusal; rule?: string; width?: number; height?: number }

const TEXT_TYPES = new Set(['text/plain', 'text/markdown', 'text/csv', 'application/json'])

const startsWith = (b: Uint8Array, sig: readonly number[], at = 0) => b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v)
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0))

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG = [0xff, 0xd8, 0xff]
const GIF87 = ascii('GIF87a')
const GIF89 = ascii('GIF89a')
const RIFF = ascii('RIFF')
const WEBP = ascii('WEBP')
const PDF = ascii('%PDF-')
/** Signatures of files that are never text: executables, archives, PDFs and images (a PE file has NUL bytes in its header). */
const BINARY = [ascii('\x7fELF'), [0x50, 0x4b, 0x03, 0x04], [0x50, 0x4b, 0x05, 0x06], [0x1f, 0x8b], [0xca, 0xfe, 0xba, 0xbe], [0xcf, 0xfa, 0xed, 0xfe], PDF, PNG, JPEG, GIF87, GIF89, RIFF]

/** The image type the bytes start like, or null. */
export function sniffImage(b: Uint8Array): 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | null {
  if (startsWith(b, PNG)) return 'image/png'
  if (startsWith(b, JPEG)) return 'image/jpeg'
  if (startsWith(b, GIF87) || startsWith(b, GIF89)) return 'image/gif'
  if (startsWith(b, RIFF) && startsWith(b, WEBP, 8)) return 'image/webp'
  return null
}

const be16 = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!
const le16 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8)
const be32 = (b: Uint8Array, i: number) => ((b[i]! << 24) >>> 0) + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!
const le24 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16)

/** SOF markers that carry the frame size (C4 DHT, C8 JPG and CC DAC are not frames). */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  let i = 2
  while (i < b.length) {
    if (b[i] !== 0xff) return null
    while (i < b.length && b[i] === 0xff) i++
    if (i >= b.length) return null
    const marker = b[i]!
    i++
    // markers without a length: RSTn, TEM, a second SOI
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xd8) continue
    // the end, or the scan, before any frame header: no size
    if (marker === 0xd9 || marker === 0xda) return null
    if (i + 2 > b.length) return null
    const length = be16(b, i)
    if (length < 2) return null
    if (SOF.has(marker)) {
      if (i + 7 > b.length || length < 7) return null
      return { height: be16(b, i + 3), width: be16(b, i + 5) }
    }
    i += length
  }
  return null
}

function webpSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 16) return null
  const chunk = String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!)
  if (chunk === 'VP8 ') {
    // frame tag (3 bytes) at 20, start code 9d 01 2a at 23, then 14-bit width and height
    if (b.length < 30 || !startsWith(b, [0x9d, 0x01, 0x2a], 23)) return null
    return { width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff }
  }
  if (chunk === 'VP8L') {
    if (b.length < 25 || b[20] !== 0x2f) return null
    const bits = (b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24)) >>> 0
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
  }
  if (chunk === 'VP8X') {
    if (b.length < 30) return null
    return { width: le24(b, 24) + 1, height: le24(b, 27) + 1 }
  }
  return null
}

/** Width and height from the header of an image of `type`, or null when the header is not there whole. */
export function imageSize(b: Uint8Array, type: string): { width: number; height: number } | null {
  switch (type) {
    case 'image/png':
      if (b.length < 24 || !startsWith(b, ascii('IHDR'), 12)) return null
      return { width: be32(b, 16), height: be32(b, 20) }
    case 'image/gif':
      if (b.length < 10) return null
      return { width: le16(b, 6), height: le16(b, 8) }
    case 'image/jpeg':
      return jpegSize(b)
    case 'image/webp':
      return webpSize(b)
    default:
      return null
  }
}

/** Whether an image of this size may be shown (the limits of `ATTACHMENT_LIMITS`). */
export function imageSizeAllowed(width: number, height: number): boolean {
  return width <= ATTACHMENT_LIMITS.maxImageSide && height <= ATTACHMENT_LIMITS.maxImageSide && width * height <= ATTACHMENT_LIMITS.maxImagePixels
}

const UTF8 = new TextDecoder('utf-8', { fatal: true })

/** Starts (after a byte order mark and white space) like an HTML, SVG or XML document. */
const MARKUP_DOCUMENT = /^\s*(?:<!doctype\s|<html[\s>]|<svg[\s>]|<\?xml\s|<script[\s>])/i

/** The text of a text type's bytes, or null when they are not text of that type. */
export function textOf(b: Uint8Array, type: string): string | null {
  if (b.length === 0) return null
  if (startsWith(b, [0xff, 0xfe]) || startsWith(b, [0xfe, 0xff])) return null
  if (b.includes(0)) return null
  if (BINARY.some((sig) => startsWith(b, sig))) return null
  let text: string
  try {
    text = UTF8.decode(b)
  } catch {
    return null
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  if (MARKUP_DOCUMENT.test(text.slice(0, 1024))) return null
  if (type === 'application/json') {
    try {
      JSON.parse(text)
    } catch {
      return null
    }
  }
  return text
}

/** The checks of the file comment on a whole file of the declared `type` (a type of `ATTACHMENT_CONTENT_TYPES`). */
export function inspectAttachment(bytes: Uint8Array, type: string): InspectVerdict {
  if (bytes.length === 0) return { ok: false, reason: 'type_not_allowed' }
  if (isAttachmentImageType(type)) {
    if (sniffImage(bytes) !== type) return { ok: false, reason: 'type_not_allowed' }
    const size = imageSize(bytes, type)
    if (!size || size.width < 1 || size.height < 1) return { ok: false, reason: 'type_not_allowed' }
    if (!imageSizeAllowed(size.width, size.height)) return { ok: false, reason: 'image_too_large', width: size.width, height: size.height }
    return { ok: true, width: size.width, height: size.height }
  }
  if (type === 'application/pdf') {
    return startsWith(bytes, PDF) ? { ok: true, width: null, height: null } : { ok: false, reason: 'type_not_allowed' }
  }
  if (TEXT_TYPES.has(type)) {
    const text = textOf(bytes, type)
    if (text === null) return { ok: false, reason: 'type_not_allowed' }
    const finding = findSecretsInContent(text)[0]
    if (finding) return { ok: false, reason: 'secret_in_attachment', rule: finding.rule }
    return { ok: true, width: null, height: null }
  }
  return { ok: false, reason: 'type_not_allowed' }
}
