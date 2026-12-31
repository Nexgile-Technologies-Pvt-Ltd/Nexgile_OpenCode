/**
 * How a file of the code index lies in the storage and on the service's own disk (WIS-1): in segments of 64 KB, each sealed by itself with AES-256-GCM, so
 * that a search opens the few that it needs. The key is the file's own and seals nothing else, which is why the number of a segment can be its nonce. The
 * length of the whole file is part of what is sealed: a file that was cut, or put together from two, does not open.
 */
import { createCipheriv, createDecipheriv } from 'node:crypto'

export const SEGMENT_BYTES = 64 * 1024
export const TAG_BYTES = 16
export const KEY_BYTES = 32
const SEALED_SEGMENT = SEGMENT_BYTES + TAG_BYTES

export const segmentsOf = (size: number): number => Math.max(1, Math.ceil(size / SEGMENT_BYTES))
export const sealedSize = (size: number): number => size + segmentsOf(size) * TAG_BYTES

const nonceOf = (segment: number): Buffer => {
  const nonce = Buffer.alloc(12)
  nonce.writeUInt32BE(segment, 8)
  return nonce
}
const aadOf = (size: number): Buffer => Buffer.from(`nexgile-code-index:1:${size}`)

/** Seals a file that comes in pieces of any length. */
export class Sealer {
  private waiting: Uint8Array[] = []
  private held = 0
  private segment = 0
  private taken = 0

  constructor(
    private readonly key: Uint8Array,
    /** Of the whole file. */
    private readonly size: number,
  ) {
    if (key.length !== KEY_BYTES) throw new TypeError('code index: a key has 32 bytes')
  }

  push(piece: Uint8Array): Buffer {
    this.taken += piece.length
    if (this.taken > this.size) throw new RangeError('code index: more bytes than were announced')
    this.waiting.push(piece)
    this.held += piece.length
    if (this.held < SEGMENT_BYTES) return Buffer.alloc(0)
    const all = Buffer.concat(this.waiting)
    const whole = all.length - (all.length % SEGMENT_BYTES)
    const out: Buffer[] = []
    for (let at = 0; at < whole; at += SEGMENT_BYTES) out.push(this.seal(all.subarray(at, at + SEGMENT_BYTES)))
    this.waiting = whole < all.length ? [all.subarray(whole)] : []
    this.held = all.length - whole
    return Buffer.concat(out)
  }

  end(): Buffer {
    if (this.taken !== this.size) throw new RangeError('code index: fewer bytes than were announced')
    return this.held > 0 || this.segment === 0 ? this.seal(Buffer.concat(this.waiting)) : Buffer.alloc(0)
  }

  private seal(plain: Uint8Array): Buffer {
    const cipher = createCipheriv('aes-256-gcm', this.key, nonceOf(this.segment++), { authTagLength: TAG_BYTES })
    cipher.setAAD(aadOf(this.size))
    return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()])
  }
}

/** Where a segment lies in the sealed file. */
export function segmentAt(size: number, segment: number): { from: number; length: number } {
  const plain = Math.min(SEGMENT_BYTES, size - segment * SEGMENT_BYTES)
  return { from: segment * SEALED_SEGMENT, length: plain + TAG_BYTES }
}

/** The bytes of a segment; throws when they are not what was sealed. */
export function openSegment(key: Uint8Array, size: number, segment: number, sealed: Uint8Array): Buffer {
  const cut = sealed.length - TAG_BYTES
  if (cut < 0) throw new Error('code index: a segment is cut')
  const decipher = createDecipheriv('aes-256-gcm', key, nonceOf(segment), { authTagLength: TAG_BYTES })
  decipher.setAAD(aadOf(size))
  decipher.setAuthTag(sealed.subarray(cut))
  return Buffer.concat([decipher.update(sealed.subarray(0, cut)), decipher.final()])
}
