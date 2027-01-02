/** The sum that archives, pictures and packed texts carry, so that damage is seen (CRC-32): also in a browser, where Node's own is not. */
export const SUMS = Uint32Array.from({ length: 256 }, (_, byte) => {
  let sum = byte
  for (let bit = 0; bit < 8; bit++) sum = sum & 1 ? (sum >>> 1) ^ 0xedb88320 : sum >>> 1
  return sum
})

/** As `PidTagRtfCompressed` has it: begun with 0, and not turned round at the end. */
export function plainSumOf(bytes: Uint8Array, from = 0): number {
  let sum = from
  for (let at = 0; at < bytes.length; at++) sum = SUMS[(sum ^ bytes[at]!) & 0xff]! ^ (sum >>> 8)
  return sum >>> 0
}
/** As a zip file has it of each of its files, and a PNG of each of its parts. */
export const crcOf = (bytes: Uint8Array): number => (plainSumOf(bytes, 0xffffffff) ^ 0xffffffff) >>> 0
