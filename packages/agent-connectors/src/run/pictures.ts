/** How many pixels a picture has, from its first bytes. */
import { sizeOfJpg } from './instagram.ts'

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const number = (bytes: Uint8Array, at: number): number => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at)

/** Null: the picture does not say it where we look, or it is of another kind. */
export function sizeOfPicture(bytes: Uint8Array): { width: number; height: number } | null {
  // behind the eight bytes of its signature, the first part of a PNG is "IHDR" with the width and the height: https://www.w3.org/TR/png-3/#11IHDR
  if (bytes.length >= 24 && PNG.every((one, index) => bytes[index] === one)) return { width: number(bytes, 16), height: number(bytes, 20) }
  return bytes[0] === 0xff && bytes[1] === 0xd8 ? sizeOfJpg(bytes) : null
}
