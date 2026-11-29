/**
 * AES-256-GCM with associated data (PLT-09): the one cipher of the key hierarchy. A random 12-byte IV per seal and a
 * 16-byte tag; `aeadOpen` throws when any byte of the ciphertext, IV, tag or associated data differs. The associated
 * data names the row a value belongs to, so a value copied elsewhere fails to open.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export const AEAD_KEY_BYTES = 32
export const AEAD_IV_BYTES = 12
export const AEAD_TAG_BYTES = 16

export interface Sealed {
  ciphertext: Uint8Array
  iv: Uint8Array
  tag: Uint8Array
}

function checkKey(key: Uint8Array): void {
  if (key.length !== AEAD_KEY_BYTES) throw new TypeError('aead: the key must be 32 bytes')
}

export function aeadSeal(key: Uint8Array, plaintext: Uint8Array, aad: string): Sealed {
  checkKey(key)
  const iv = randomBytes(AEAD_IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: AEAD_TAG_BYTES })
  cipher.setAAD(Buffer.from(aad, 'utf8'))
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  return { ciphertext: new Uint8Array(ciphertext), iv: new Uint8Array(iv), tag: new Uint8Array(cipher.getAuthTag()) }
}

/** The plaintext; throws (with a message that holds no data) when authentication fails. */
export function aeadOpen(key: Uint8Array, sealed: Sealed, aad: string): Uint8Array {
  checkKey(key)
  if (sealed.iv.length !== AEAD_IV_BYTES || sealed.tag.length !== AEAD_TAG_BYTES) throw new Error('aead: authentication failed')
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, sealed.iv, { authTagLength: AEAD_TAG_BYTES })
    decipher.setAAD(Buffer.from(aad, 'utf8'))
    decipher.setAuthTag(sealed.tag)
    return new Uint8Array(Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]))
  } catch {
    throw new Error('aead: authentication failed')
  }
}
