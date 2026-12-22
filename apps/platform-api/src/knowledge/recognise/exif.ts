/** Which way up a JPEG photo is (its EXIF orientation, 1 to 8), read from its first bytes; 1, upright, when it does not say. */

const ORIENTATION_TAG = 0x0112
const ASCII_EXIF = [0x45, 0x78, 0x69, 0x66, 0, 0]

export function exifOrientation(bytes: Uint8Array): number {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // The segments before the picture: 0xff, a marker, and a length that counts itself
  for (let at = 2; at + 4 <= bytes.byteLength && bytes[at] === 0xff; ) {
    const marker = bytes[at + 1]!
    if (marker === 0xda) break
    const length = view.getUint16(at + 2)
    if (marker === 0xe1 && ASCII_EXIF.every((c, i) => bytes[at + 4 + i] === c)) return orientationOf(bytes.subarray(at + 10, at + 2 + length))
    at += 2 + length
  }
  return 1
}

/** The orientation in the TIFF block of an EXIF segment. */
function orientationOf(tiff: Uint8Array): number {
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength)
  if (view.byteLength < 14) return 1
  const little = view.getUint16(0) === 0x4949
  const first = view.getUint32(4, little)
  if (first + 2 > view.byteLength) return 1
  const entries = view.getUint16(first, little)
  for (let i = 0; i < entries; i++) {
    const at = first + 2 + i * 12
    if (at + 12 > view.byteLength) break
    if (view.getUint16(at, little) !== ORIENTATION_TAG) continue
    const value = view.getUint16(at + 8, little)
    return value >= 1 && value <= 8 ? value : 1
  }
  return 1
}
