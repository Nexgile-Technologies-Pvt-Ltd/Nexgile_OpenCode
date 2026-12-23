/**
 * How a file's password goes to the converter (DRD-13): before the file's bytes, in the same input, so that it is in no
 * argument of a process, no environment and no header. The two are told apart by the password's length, in four bytes.
 */
import { KNOWLEDGE_PASSWORD_MAX_CHARS } from '@nexgile/platform-client/schemas/specs-knowledge'

const LENGTH_BYTES = 4
/** The most bytes that come before the file. */
export const PASSWORD_FRAME_BYTES = LENGTH_BYTES + KNOWLEDGE_PASSWORD_MAX_CHARS * 4

export function withPassword(password: string, bytes: Uint8Array): Uint8Array {
  const word = new TextEncoder().encode(password)
  const out = new Uint8Array(LENGTH_BYTES + word.byteLength + bytes.byteLength)
  new DataView(out.buffer).setUint32(0, word.byteLength)
  out.set(word, LENGTH_BYTES)
  out.set(bytes, LENGTH_BYTES + word.byteLength)
  return out
}

/** The password and the file, or null for bytes that `withPassword` did not write. */
export function splitPassword(input: Uint8Array): { password: string; bytes: Uint8Array } | null {
  if (input.byteLength < LENGTH_BYTES) return null
  const end = LENGTH_BYTES + new DataView(input.buffer, input.byteOffset).getUint32(0)
  if (end > Math.min(input.byteLength, PASSWORD_FRAME_BYTES)) return null
  return { password: new TextDecoder().decode(input.subarray(LENGTH_BYTES, end)), bytes: input.slice(end) }
}
