/**
 * What the bytes of a knowledge image are (KB-1), read from their first bytes only, with no image library: the type the
 * signature names (PNG, JPEG, GIF or WebP) and the size in pixels its header gives. The ingest job refuses an image
 * whose bytes are not the type it was uploaded as (`convert_error`), and `view_knowledge_image` shows a model only
 * images within the size models take.
 */
import type { KnowledgeImageContentType } from '@nexgile/platform-client/schemas/specs-knowledge'

export interface ImageInfo {
  contentType: KnowledgeImageContentType
  /** Pixels, or null when the header does not say (a JPEG whose size marker comes late). */
  width: number | null
  height: number | null
}

const u16be = (b: Uint8Array, at: number) => ((b[at]! << 8) | b[at + 1]!) >>> 0
const u16le = (b: Uint8Array, at: number) => (b[at]! | (b[at + 1]! << 8)) >>> 0
const u24le = (b: Uint8Array, at: number) => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16)) >>> 0
const u32be = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0
const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n))

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function png(b: Uint8Array): ImageInfo | null {
  if (b.length < 8 || !PNG.every((v, i) => b[i] === v)) return null
  // The first chunk is IHDR: length (4), type (4), width (4), height (4)
  const sized = b.length >= 24 && ascii(b, 12, 4) === 'IHDR'
  return { contentType: 'image/png', width: sized ? u32be(b, 16) : null, height: sized ? u32be(b, 20) : null }
}

function gif(b: Uint8Array): ImageInfo | null {
  if (b.length < 6 || (ascii(b, 0, 6) !== 'GIF87a' && ascii(b, 0, 6) !== 'GIF89a')) return null
  const sized = b.length >= 10
  return { contentType: 'image/gif', width: sized ? u16le(b, 6) : null, height: sized ? u16le(b, 8) : null }
}

function webp(b: Uint8Array): ImageInfo | null {
  if (b.length < 12 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') return null
  const chunk = b.length >= 16 ? ascii(b, 12, 4) : ''
  if (chunk === 'VP8 ' && b.length >= 30) return { contentType: 'image/webp', width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff }
  if (chunk === 'VP8L' && b.length >= 25) {
    const bits = (b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24)) >>> 0
    return { contentType: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
  }
  if (chunk === 'VP8X' && b.length >= 30) return { contentType: 'image/webp', width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 }
  return { contentType: 'image/webp', width: null, height: null }
}

/** The start-of-frame markers that carry a JPEG's size (not DHT, JPG or DAC). */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

function jpeg(b: Uint8Array): ImageInfo | null {
  if (b.length < 3 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null
  let at = 2
  while (at + 9 < b.length) {
    if (b[at] !== 0xff) break
    const marker = b[at + 1]!
    // Fill bytes, and the markers that stand alone
    if (marker === 0xff) {
      at++
      continue
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2
      continue
    }
    if (marker === 0xd9 || marker === 0xda) break
    if (SOF.has(marker)) return { contentType: 'image/jpeg', width: u16be(b, at + 7), height: u16be(b, at + 5) }
    at += 2 + u16be(b, at + 2)
  }
  return { contentType: 'image/jpeg', width: null, height: null }
}

/** The image the bytes start with, or null when they are none of the four types. */
export function imageInfo(bytes: Uint8Array): ImageInfo | null {
  return png(bytes) ?? jpeg(bytes) ?? gif(bytes) ?? webp(bytes)
}

/** A size such as "1.2 MB" or "640 KB" for a person or a model. */
export function humanBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${n} bytes`
}
