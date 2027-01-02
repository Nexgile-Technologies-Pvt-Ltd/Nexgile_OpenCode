/** How many pixels a picture has, from its first bytes. */
import { sizeOfJpg } from './instagram.ts'

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const number = (bytes: Uint8Array, at: number): number => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at)

const signs = (bytes: Uint8Array, from: number, to: number): string => String.fromCharCode(...bytes.subarray(from, to))
const isJpg = (bytes: Uint8Array): boolean => bytes[0] === 0xff && bytes[1] === 0xd8
const isPng = (bytes: Uint8Array): boolean => PNG.every((one, index) => bytes[index] === one)
const isGif = (bytes: Uint8Array): boolean => signs(bytes, 0, 4) === 'GIF8'
const isWebp = (bytes: Uint8Array): boolean => signs(bytes, 0, 4) === 'RIFF' && signs(bytes, 8, 12) === 'WEBP'
/** Whatever its name says: its first bytes are those of a JPG, a PNG or a WebP picture. */
export const isPicture = (bytes: Uint8Array): boolean => isJpg(bytes) || isPng(bytes) || isWebp(bytes)

/** https://developers.google.com/speed/webp/docs/riff_container: three kinds of a first part, and each says it in another way. */
function sizeOfWebp(bytes: Uint8Array): { width: number; height: number } | null {
  const at = (index: number): number => bytes[index]!
  if (bytes.length < 30) return null
  switch (signs(bytes, 12, 16)) {
    case 'VP8 ': return { width: (at(26) | (at(27) << 8)) & 0x3fff, height: (at(28) | (at(29) << 8)) & 0x3fff }
    case 'VP8L': return { width: 1 + (at(21) | ((at(22) & 0x3f) << 8)), height: 1 + ((at(22) >> 6) | (at(23) << 2) | ((at(24) & 0x0f) << 10)) }
    case 'VP8X': return { width: 1 + (at(24) | (at(25) << 8) | (at(26) << 16)), height: 1 + (at(27) | (at(28) << 8) | (at(29) << 16)) }
    default: return null
  }
}

/** Null: the picture does not say it where we look, or it is of another kind. */
export function sizeOfPicture(bytes: Uint8Array): { width: number; height: number } | null {
  // behind the eight bytes of its signature, the first part of a PNG is "IHDR" with the width and the height: https://www.w3.org/TR/png-3/#11IHDR
  if (bytes.length >= 24 && isPng(bytes)) return { width: number(bytes, 16), height: number(bytes, 20) }
  // https://www.w3.org/Graphics/GIF/spec-gif89a.txt, 18
  if (bytes.length >= 10 && isGif(bytes)) return { width: bytes[6]! | (bytes[7]! << 8), height: bytes[8]! | (bytes[9]! << 8) }
  return isJpg(bytes) ? sizeOfJpg(bytes) : isWebp(bytes) ? sizeOfWebp(bytes) : null
}
