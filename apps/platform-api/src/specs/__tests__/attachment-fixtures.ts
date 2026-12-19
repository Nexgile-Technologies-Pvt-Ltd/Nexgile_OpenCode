/**
 * Bytes of small images of every format attachments take (SPC-17), built from their headers, for the unit tests of
 * the inspection and the integration tests of the upload.
 */
export const enc = new TextEncoder()
export const bytes = (...parts: Array<number[] | Uint8Array | string>): Uint8Array => {
  const arrays = parts.map((p) => (typeof p === 'string' ? enc.encode(p) : p instanceof Uint8Array ? p : Uint8Array.from(p)))
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0))
  let at = 0
  for (const a of arrays) {
    out.set(a, at)
    at += a.length
  }
  return out
}
export const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
export const be16 = (n: number) => [(n >>> 8) & 255, n & 255]
export const le16 = (n: number) => [n & 255, (n >>> 8) & 255]
export const le24 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255]
export const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]
export const pad = (n: number) => new Uint8Array(n).fill(7)

export function png(width: number, height: number, extra = 64): Uint8Array {
  return bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], be32(13), 'IHDR', be32(width), be32(height), [8, 6, 0, 0, 0], [1, 2, 3, 4], pad(extra))
}

/** A JPEG with an APP0 and an APP1 segment, a quantisation table, then the frame header `sof`. */
export function jpeg(width: number, height: number, sof = 0xc0, opts: { fill?: boolean; app1Bytes?: number } = {}): Uint8Array {
  const app1 = opts.app1Bytes ?? 40
  return bytes(
    [0xff, 0xd8],
    [0xff, 0xe0], be16(16), 'JFIF\0', [1, 1, 0, 0, 1, 0, 1, 0, 0],
    [0xff, 0xe1], be16(app1 + 2), pad(app1),
    opts.fill ? [0xff, 0xff, 0xff] : [],
    [0xff, 0xdb], be16(67), [0], pad(64),
    [0xff, sof], be16(17), [8], be16(height), be16(width), [3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1],
    [0xff, 0xda], be16(12), pad(10),
    pad(32),
    [0xff, 0xd9],
  )
}

export function gif(width: number, height: number): Uint8Array {
  return bytes('GIF89a', le16(width), le16(height), [0xf7, 0, 0], pad(32), [0x3b])
}

function riff(chunk: string, payload: Uint8Array): Uint8Array {
  return bytes('RIFF', le32(4 + 8 + payload.length), 'WEBP', chunk, le32(payload.length), payload)
}
export const webpLossy = (w: number, h: number) => riff('VP8 ', bytes([0x10, 0x02, 0x00], [0x9d, 0x01, 0x2a], le16(w), le16(h), pad(20)))
export const webpLossless = (w: number, h: number) => {
  const bits = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14)
  return riff('VP8L', bytes([0x2f], le32(bits >>> 0), pad(20)))
}
export const webpExtended = (w: number, h: number) => riff('VP8X', bytes([0x10, 0, 0, 0], le24(w - 1), le24(h - 1), pad(20)))

/** EDT-3: an MP4's first box: size, `ftyp`, the major brand, a minor version and compatible brands; then `extra` bytes. */
export const mp4 = (brand = 'isom', extra = 64) => bytes([0, 0, 0, 0x20], 'ftyp', brand, [0, 0, 2, 0], 'isomiso2mp41', pad(extra))
/** EDT-3: a WebM's EBML header: the magic, a size, then EBMLVersion … and DocType (0x4282, length 4) `webm`; then `extra` bytes. */
export const webm = (docType = 'webm', extra = 64) =>
  bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0xf2, 0x81, 0x04, 0x42, 0xf3, 0x81, 0x08, 0x42, 0x82, 0x84], docType, pad(extra))
