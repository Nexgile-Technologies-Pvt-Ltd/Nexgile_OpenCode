/** The sum over the bytes of a file that gzip and zip write beside it (RFC 1952, 8). It finds damage, and proves nothing about who wrote the file. */
const TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1
  return value
})

/** For bytes that come in pieces: begin with `CRC_START`, give the sum of the piece before, and end with `crcEnd`. */
export const CRC_START = 0xffffffff
export function crcOn(sum: number, bytes: Uint8Array): number {
  // four times as fast in Bun as `for (const byte of bytes)`: these are 20 million bytes at most
  for (let index = 0; index < bytes.length; index++) sum = (sum >>> 8) ^ TABLE[(sum ^ bytes[index]!) & 0xff]!
  return sum
}
export const crcEnd = (sum: number): number => (sum ^ 0xffffffff) >>> 0
export const crcOf = (bytes: Uint8Array): number => crcEnd(crcOn(CRC_START, bytes))
