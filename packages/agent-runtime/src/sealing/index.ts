/**
 * Encrypts what must not lie open in the Runtime's database: hidden values (SHP-3). The key comes from the installation and is
 * never in the database, so a copy of the database alone shows nothing.
 *
 * AES-256-GCM with a new random nonce for each value. `about` says where the value belongs, such as its area and its case; it
 * is not kept with the bytes, and bytes that somebody moved to another row do not open there.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto'

export interface Sealed {
  bytes: Uint8Array
  /** Which key it was sealed with. It says nothing about the key itself. */
  keyId: string
}

export interface Sealer {
  seal(text: string, about: readonly string[]): Sealed
  /** The text again. Throws `SealError` when the key is not here, or when the bytes were changed or belong somewhere else. */
  open(sealed: Sealed, about: readonly string[]): string
  /**
   * What says whether two values are the same without showing them: one for each key, that of the current key first. Look for
   * all of them, and keep the first.
   */
  digests(text: string, about: readonly string[]): string[]
}

export class SealError extends Error {
  override readonly name = 'SealError'
  constructor(
    readonly code: 'key_missing' | 'not_readable',
    message: string,
  ) {
    super(message)
  }
}

export const SEALING_KEY_BYTES = 32
const FORMAT = 1
const NONCE_BYTES = 12
const TAG_BYTES = 16

interface Key {
  id: string
  sealing: Uint8Array
  digests: Uint8Array
}

function keyOf(secret: Uint8Array): Key {
  if (secret.length !== SEALING_KEY_BYTES) throw new TypeError(`a sealing key has ${SEALING_KEY_BYTES} bytes, not ${secret.length}`)
  const derive = (use: string) => new Uint8Array(hkdfSync('sha256', secret, new Uint8Array(0), `nexgile-agents/${use}`, 32))
  return { id: createHash('sha256').update(derive('id')).digest('hex').slice(0, 16), sealing: derive('seal'), digests: derive('digest') }
}

/** Lengths stand before the parts, so that `['a', 'bc']` is not `['ab', 'c']`. */
const joined = (parts: readonly string[]): Buffer => Buffer.from(parts.map((part) => `${part.length}:${part}`).join(''), 'utf8')

/** `older` are the keys from before a change of the key: what they sealed still opens, and new values take the current one. */
export function createSealer({ current, older = [] }: { current: Uint8Array; older?: readonly Uint8Array[] }): Sealer {
  const keys = [current, ...older].map(keyOf)
  const [newest] = keys
  return {
    seal(text, about) {
      const nonce = randomBytes(NONCE_BYTES)
      const cipher = createCipheriv('aes-256-gcm', newest!.sealing, nonce).setAAD(joined(about))
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
      return { bytes: new Uint8Array(Buffer.concat([Buffer.of(FORMAT), nonce, cipher.getAuthTag(), body])), keyId: newest!.id }
    },
    open({ bytes, keyId }, about) {
      const key = keys.find((k) => k.id === keyId)
      if (!key) throw new SealError('key_missing', `The key ${keyId} is not here. Add it to the older keys of the installation.`)
      const start = 1 + NONCE_BYTES + TAG_BYTES
      try {
        if (bytes[0] !== FORMAT || bytes.length < start) throw new Error('another format')
        const decipher = createDecipheriv('aes-256-gcm', key.sealing, bytes.subarray(1, 1 + NONCE_BYTES), { authTagLength: TAG_BYTES })
        decipher.setAAD(joined(about)).setAuthTag(bytes.subarray(1 + NONCE_BYTES, start))
        return Buffer.concat([decipher.update(bytes.subarray(start)), decipher.final()]).toString('utf8')
      } catch {
        throw new SealError('not_readable', 'An encrypted value cannot be read: its bytes were changed, or they belong to another row.')
      }
    },
    digests(text, about) {
      return keys.map((key) => createHmac('sha256', key.digests).update(joined([...about, text])).digest('hex'))
    },
  }
}
