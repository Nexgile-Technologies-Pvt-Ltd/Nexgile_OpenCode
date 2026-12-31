/** AES-256-GCM: a text that is locked with it cannot be changed by anybody without the key. Each text gets 12 new random bytes, its nonce. */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { LockedPart } from '@nexgile/agent-spec/protect'
import { joined } from './encode.ts'
import { cannotOpen } from './problem.ts'

export const NONCE_BYTES = 12
export const TAG_BYTES = 16

/** `beside`: what is not locked, and without which nobody opens it. */
export interface Aes {
  key: Uint8Array
  beside?: Uint8Array
}
export interface Locked {
  nonce: Uint8Array
  text: Uint8Array
  tag: Uint8Array
}

export function lockAes(clear: Uint8Array, { key, beside }: Aes): Locked {
  const nonce = randomBytes(NONCE_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  if (beside) cipher.setAAD(beside)
  const text = joined(cipher.update(clear), cipher.final())
  return { nonce, text, tag: cipher.getAuthTag() }
}

/** Null: another key has locked it, or something in it was changed. */
export function openAes({ nonce, text, tag }: Locked, { key, beside }: Aes): Uint8Array | null {
  // a shorter tag is easier to guess, so only a whole one counts
  if (nonce.length !== NONCE_BYTES || tag.length !== TAG_BYTES) return null
  const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES })
  if (beside) decipher.setAAD(beside)
  decipher.setAuthTag(tag)
  try {
    return joined(decipher.update(text), decipher.final())
  } catch {
    return null
  }
}

export const inOrder = (locked: Locked, order: readonly LockedPart[]): Uint8Array => joined(...order.map((part) => locked[part]))

/** Null: it is too short to hold all three. */
export function fromOrder(bytes: Uint8Array, order: readonly LockedPart[]): Locked | null {
  const size = { nonce: NONCE_BYTES, text: bytes.length - NONCE_BYTES - TAG_BYTES, tag: TAG_BYTES }
  if (size.text < 0) return null
  const found: Partial<Locked> = {}
  let at = 0
  for (const part of order) {
    found[part] = bytes.subarray(at, at + size[part])
    at += size[part]
  }
  return found as Locked
}

/** The bytes of a file, from a place on. `from` and `to` are its first byte and the one behind its last. */
export interface FileBytes {
  size: number
  read(from: number, to: number): AsyncIterable<Uint8Array>
}

/** Whether a file can be locked in this order while its bytes go by: its tag is known only when all of them are over. */
export const canBeWritten = (order: readonly LockedPart[]): boolean => order.indexOf('tag') > order.indexOf('text')

export async function* lockFileAes(clear: AsyncIterable<Uint8Array>, { key, beside }: Aes, order: readonly LockedPart[]): AsyncGenerator<Uint8Array> {
  const nonce = randomBytes(NONCE_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  if (beside) cipher.setAAD(beside)
  for (const part of order) {
    if (part === 'nonce') yield nonce
    else if (part === 'text') for await (const piece of clear) yield cipher.update(piece)
    else {
      cipher.final()
      yield cipher.getAuthTag()
    }
  }
}

/** What comes out is only right when it comes to its end without an error: until then nobody may use it. */
export async function* openFileAes(file: FileBytes, { key, beside }: Aes, order: readonly LockedPart[]): AsyncGenerator<Uint8Array> {
  const size = { nonce: NONCE_BYTES, text: file.size - NONCE_BYTES - TAG_BYTES, tag: TAG_BYTES }
  if (size.text < 0) throw cannotOpen('file')
  const from = { nonce: 0, text: 0, tag: 0 }
  let at = 0
  for (const part of order) {
    from[part] = at
    at += size[part]
  }
  const whole = async (part: 'nonce' | 'tag'): Promise<Uint8Array> => {
    const pieces: Uint8Array[] = []
    for await (const piece of file.read(from[part], from[part] + size[part])) pieces.push(piece)
    return joined(...pieces)
  }
  const decipher = createDecipheriv('aes-256-gcm', key, await whole('nonce'), { authTagLength: TAG_BYTES })
  if (beside) decipher.setAAD(beside)
  decipher.setAuthTag(await whole('tag'))
  for await (const piece of file.read(from.text, from.text + size.text)) yield decipher.update(piece)
  try {
    decipher.final()
  } catch {
    throw cannotOpen('file')
  }
}
