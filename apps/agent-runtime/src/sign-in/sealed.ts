/**
 * Small secrets that leave the program or lie in the database: the refresh token of a session, and what a sign-in has to remember in the
 * browser. Encrypted with a key made from the encryption keys of the settings, for the sign-in alone.
 */
import { hkdfSync } from 'node:crypto'
import { decrypt, encrypt, type RuntimeKeys } from '@nexgile/agent-runtime/record'

const derived = (keys: RuntimeKeys, id: string): Uint8Array | null => {
  const key = keys.keys.get(id)
  return key ? new Uint8Array(hkdfSync('sha256', key, new Uint8Array(0), 'sign-in', 32)) : null
}

/** `place` says what it is and whose. It does not open in another place. */
export function seal(keys: RuntimeKeys, place: string, text: string): Uint8Array {
  return Buffer.concat([Buffer.from(`${keys.current}\0`), encrypt(derived(keys, keys.current)!, place, new TextEncoder().encode(text))])
}

/** The text; null when the key is not in the settings any more, or the bytes were changed or belong somewhere else. */
export function open(keys: RuntimeKeys, place: string, sealed: Uint8Array): string | null {
  const bytes = Buffer.from(sealed)
  const end = bytes.indexOf(0)
  const key = end > 0 ? derived(keys, bytes.subarray(0, end).toString()) : null
  if (!key) return null
  try {
    return new TextDecoder().decode(decrypt(key, place, bytes.subarray(end + 1)))
  } catch {
    return null
  }
}
