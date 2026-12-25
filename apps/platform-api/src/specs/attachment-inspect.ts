/**
 * What the inspection of an attachment checks in its bytes (SPC-17 step 4). Pure: `inspectAttachment(bytes, type)`
 * answers whether the file may stay, and the job (attachments.ts) deletes it when not.
 *
 * - The bytes must be the declared type: an image's signature (PNG, JPEG, GIF, WebP), `%PDF-` for a PDF, and for the
 *   text types (plain text, Markdown, CSV, JSON) text in UTF-8 (all but JSON also in Windows-1252, as spreadsheets
 *   write it) without NUL bytes, without a UTF-16 byte order mark, not starting like a binary (ELF, PE, ZIP, PDF, an
 *   image) or an HTML, SVG or XML document, and JSON that parses.
 *   Anything else is `type_not_allowed` (an HTML file declared as `image/png`, a ZIP declared as `application/pdf`,
 *   an empty file).
 * - An image's width and height come from its header only (the server never decodes pixels): PNG's IHDR, the first
 *   SOF marker of a JPEG, GIF's logical screen, WebP's VP8, VP8L or VP8X header. A header that ends early is
 *   `type_not_allowed`; wider or taller than 20,000 pixels, or more than 100 million pixels, is `image_too_large`.
 * - Text runs `findSecretsInContent`: a finding is `secret_in_attachment` with the rule's id, never the value.
 * - EDT-3: an HTML prototype is UTF-8 text without NUL bytes, not a UTF-16 file and not starting like a binary, and its
 *   text runs the same secret check. Its scripts are not refused: the frame it is drawn in runs them without the app's
 *   origin, cookies or network (`htmlNetworkReaches` names what they would reach, for the note under the prototype).
 *   A video is checked by its first bytes only (`VIDEO_HEAD_BYTES`): an ISO media file (`ftyp` first, not
 *   QuickTime's `qt  ` brand) for MP4, an EBML header whose doctype is `webm` for WebM.
 */
import { ATTACHMENT_HTML_TYPE, ATTACHMENT_LIMITS, HTML_REACHES_MAX, isAttachmentImageType, isAttachmentVideoType } from '@nexgile/platform-client'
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
const WINDOWS_1252 = new TextDecoder('windows-1252')

/** Control characters that no text holds, and the ones that stand for the bytes Windows-1252 leaves open. */
const NOT_IN_TEXT = /[\u0000-\u0008\u000b\u000e-\u001f\u007f-\u009f]/

function utf8Text(b: Uint8Array): string | null {
  try {
    return UTF8.decode(b)
  } catch {
    return null
  }
}

/**
 * The text of bytes that are not UTF-8: Windows-1252, which spreadsheets and older programs still write (a CSV file with
 * `Größe` in it). Null when it is none, such as a binary file with another name. The file keeps its bytes as they are:
 * this text is only what is checked.
 */
function olderText(b: Uint8Array): string | null {
  const text = WINDOWS_1252.decode(b)
  return NOT_IN_TEXT.test(text) ? null : text
}

/** Starts (after a byte order mark and white space) like an HTML, SVG or XML document. */
const MARKUP_DOCUMENT = /^\s*(?:<!doctype\s|<html[\s>]|<svg[\s>]|<\?xml\s|<script[\s>])/i

/** The text of a text type's bytes, or null when they are not text of that type. */
export function textOf(b: Uint8Array, type: string): string | null {
  if (b.length === 0) return null
  if (startsWith(b, [0xff, 0xfe]) || startsWith(b, [0xfe, 0xff])) return null
  if (b.includes(0)) return null
  if (BINARY.some((sig) => startsWith(b, sig))) return null
  // JSON is UTF-8 by its own rule
  let text = utf8Text(b) ?? (type === 'application/json' ? null : olderText(b))
  if (text === null) return null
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

/** How much of a video the inspection reads: its container's header is at the start. */
export const VIDEO_HEAD_BYTES = 64 * 1024

const EBML = [0x1a, 0x45, 0xdf, 0xa3]
const FTYP = ascii('ftyp')
const QUICKTIME = ascii('qt  ')

/** The video type the first bytes are: MP4 (an ISO media file, `ftyp` box first), WebM (EBML, doctype `webm`), or null. */
export function sniffVideo(b: Uint8Array): 'video/mp4' | 'video/webm' | null {
  if (startsWith(b, FTYP, 4) && b.length >= 12) return startsWith(b, QUICKTIME, 8) ? null : 'video/mp4'
  if (startsWith(b, EBML)) {
    // the doctype element (0x4282) sits in the header's first few dozen bytes
    const head = b.subarray(0, Math.min(b.length, 64))
    for (let i = 0; i + 6 <= head.length; i++) {
      if (head[i] === 0x42 && head[i + 1] === 0x82 && head[i + 2] === 0x84 && startsWith(head, ascii('webm'), i + 3)) return 'video/webm'
    }
  }
  return null
}

/** The text of an HTML prototype's bytes: UTF-8 without NUL bytes, not UTF-16 and not a binary; null otherwise. */
export function htmlTextOf(b: Uint8Array): string | null {
  if (b.length === 0) return null
  if (startsWith(b, [0xff, 0xfe]) || startsWith(b, [0xfe, 0xff])) return null
  if (b.includes(0)) return null
  if (BINARY.some((sig) => startsWith(b, sig))) return null
  const text = utf8Text(b)
  return text?.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

/** The elements whose address attribute loads something (a link to click, `<a href>`, is not one). */
const LOADING_TAGS: ReadonlySet<string> = new Set(['script', 'link', 'img', 'iframe', 'frame', 'source', 'video', 'audio', 'track', 'embed', 'object', 'form', 'input', 'image', 'use'])
/** Their attributes that hold an address. */
const URL_ATTRS: ReadonlySet<string> = new Set(['src', 'href', 'srcset', 'poster', 'data', 'action', 'formaction', 'xlink:href'])
/** An attribute's name and what starts its value, in one tag (no nested quantifiers: linear). */
const ATTR = /\s([a-z][a-z:-]{0,19})\s*=\s*(?:["']\s*)?/g
/** An absolute address at the start of the text (`//host`, `http(s)://host`, `ws(s)://host`). */
const ABSOLUTE = /^(?:(?:https?|wss?):)?\/\/([^\s"'<>()\\]{1,2048})/
/** Script calls that reach the network. */
const NETWORK_APIS: ReadonlyArray<[string, RegExp]> = [
  ['fetch', /\bfetch\s*\(/],
  ['XMLHttpRequest', /\bXMLHttpRequest\b/],
  ['WebSocket', /\bWebSocket\s*\(/],
  ['EventSource', /\bEventSource\s*\(/],
  ['sendBeacon', /\bsendBeacon\s*\(/],
]
const isSpace = (c: string | undefined) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f'
const isWordChar = (c: string | undefined) => c !== undefined && /[\w$]/.test(c)

/** The index after the spaces at `i` (at most 64 of them: an address further away is not read). */
function skipSpaces(text: string, i: number): number {
  const stop = Math.min(text.length, i + 64)
  while (i < stop && isSpace(text[i])) i++
  return i
}

/** The host of the absolute address that starts at `i`, or null. */
function hostAt(text: string, i: number): string | null {
  const m = ABSOLUTE.exec(text.slice(i, i + 2060))
  if (!m) return null
  try {
    const raw = m[0]
    const host = new URL(raw.startsWith('//') ? `https:${raw}` : raw).hostname
    return host && host.length <= 255 ? host : null
  } catch {
    return null
  }
}

/**
 * What an HTML prototype tries to reach on the network (EDT-3 step 1): the hosts of the absolute addresses it loads
 * (scripts, styles, images, fonts, frames, forms; CSS `url()` and `@import`; module `import … from`, `import()`) in
 * the order they appear, then the network calls its scripts make, at most `HTML_REACHES_MAX` in all. The frame's
 * policy (`connect-src 'none'`, nothing but data and the kit) blocks every one; the web app names them so a prototype
 * that looks broken says why. Pure, and linear in the text (a scan, never a backtracking pattern over it: the route
 * answers it on every read); reads at most the first 5 MB.
 */
export function htmlNetworkReaches(html: string): string[] {
  const source = html.length > ATTACHMENT_LIMITS.maxHtmlBytes ? html.slice(0, ATTACHMENT_LIMITS.maxHtmlBytes) : html
  const text = source.toLowerCase()
  /** Each host with where it first appears. */
  const first = new Map<string, number>()
  const found = (host: string | null, at: number) => {
    if (host && !first.has(host)) first.set(host, at)
  }

  // the address attributes of loading elements: each tag ends at its `>` (or at the next `<`), and the scan goes on after it
  for (let i = text.indexOf('<'); i !== -1 && i < text.length; i = text.indexOf('<', i)) {
    let j = i + 1
    while (j < text.length && j - i <= 20 && /[a-z0-9:-]/.test(text[j]!)) j++
    if (!LOADING_TAGS.has(text.slice(i + 1, j))) {
      i += 1
      continue
    }
    let end = j
    while (end < text.length && text[end] !== '>' && text[end] !== '<') end++
    const tag = text.slice(i, end)
    for (const m of tag.matchAll(ATTR)) if (URL_ATTRS.has(m[1]!)) found(hostAt(tag, m.index + m[0].length), i + m.index)
    i = end
  }
  // CSS: url(…) and @import "…" / @import url(…)
  for (let i = text.indexOf('url('); i !== -1; i = text.indexOf('url(', i + 4)) {
    let j = skipSpaces(text, i + 4)
    if (text[j] === '"' || text[j] === "'") j = skipSpaces(text, j + 1)
    found(hostAt(text, j), i)
  }
  for (let i = text.indexOf('@import'); i !== -1; i = text.indexOf('@import', i + 7)) {
    let j = skipSpaces(text, i + 7)
    if (text[j] === '"' || text[j] === "'") found(hostAt(text, skipSpaces(text, j + 1)), i)
  }
  // modules: import "…", import("…"), and import … from "…" / export … from "…"
  for (let i = text.indexOf('import'); i !== -1; i = text.indexOf('import', i + 6)) {
    if (isWordChar(text[i - 1]) || isWordChar(text[i + 6])) continue
    let j = skipSpaces(text, i + 6)
    if (text[j] === '(') j = skipSpaces(text, j + 1)
    if (text[j] === '"' || text[j] === "'") found(hostAt(text, j + 1), i)
  }
  for (let i = text.indexOf('from'); i !== -1; i = text.indexOf('from', i + 4)) {
    if (isWordChar(text[i - 1]) || isWordChar(text[i + 4])) continue
    const before = text.slice(Math.max(0, i - 200), i)
    if (!before.includes('import') && !before.includes('export')) continue
    const j = skipSpaces(text, i + 4)
    if (text[j] === '"' || text[j] === "'") found(hostAt(text, j + 1), i)
  }

  const out = [...first].sort((a, b) => a[1] - b[1]).slice(0, HTML_REACHES_MAX).map(([host]) => host)
  for (const [name, pattern] of NETWORK_APIS) {
    if (out.length >= HTML_REACHES_MAX) break
    if (pattern.test(source)) out.push(`${name}()`)
  }
  return out
}

/** The checks of the file comment on a whole file of the declared `type` (a type of `ATTACHMENT_STORED_TYPES`); a video's first `VIDEO_HEAD_BYTES` are enough. */
export function inspectAttachment(bytes: Uint8Array, type: string): InspectVerdict {
  if (bytes.length === 0) return { ok: false, reason: 'type_not_allowed' }
  if (type === ATTACHMENT_HTML_TYPE) {
    const text = htmlTextOf(bytes)
    if (text === null) return { ok: false, reason: 'type_not_allowed' }
    const finding = findSecretsInContent(text)[0]
    if (finding) return { ok: false, reason: 'secret_in_attachment', rule: finding.rule }
    return { ok: true, width: null, height: null }
  }
  if (isAttachmentVideoType(type)) {
    return sniffVideo(bytes) === type ? { ok: true, width: null, height: null } : { ok: false, reason: 'type_not_allowed' }
  }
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
