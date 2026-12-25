/**
 * Encrypts hidden values with the keys of the Runtime, which are never in the database (`../record/case-keys.ts`): a copy of
 * the database alone shows nothing. The case has no key of its own yet when its input is checked, so this is not the key of
 * the case. Whoever destroys that one deletes the hidden values with it (`destroyCaseKey`).
 */
import { createHmac, hkdfSync } from 'node:crypto'
import { canonicalJson } from '../ledger/key.ts'
import { CannotDecrypt, decrypt, encrypt, type RuntimeKeys } from '../record/case-keys.ts'

export interface Sealed {
  bytes: Uint8Array
  /** The name of the key it was sealed with. */
  keyId: string
}

/** `about` says where a value belongs, such as its area and its case. Bytes that somebody moved to another row do not open there. */
export interface Sealer {
  seal(text: string, about: readonly string[]): Sealed
  /** The text again. Throws `CannotDecrypt` when the key is not in the settings, or the bytes were changed or belong somewhere else. */
  open(sealed: Sealed, about: readonly string[]): string
  /**
   * What says whether two values are the same without showing them: one for each key, that of the current key first. Look for
   * all of them, and keep the first.
   */
  digests(text: string, about: readonly string[]): string[]
}

export function createSealer({ current, keys }: RuntimeKeys): Sealer {
  const names = [current, ...[...keys.keys()].filter((name) => name !== current)]
  // a key for each use, so that nothing of one says anything about another
  const derive = (name: string, use: string) => new Uint8Array(hkdfSync('sha256', keys.get(name)!, new Uint8Array(0), `hidden values: ${use}`, 32))
  if (!keys.has(current)) throw new TypeError('The current key of the Runtime is missing')
  const sealing = new Map(names.map((name) => [name, derive(name, 'encrypt')]))
  const digesting = names.map((name) => derive(name, 'digest'))
  return {
    seal: (text, about) => ({ bytes: encrypt(sealing.get(current)!, canonicalJson([...about]), new TextEncoder().encode(text)), keyId: current }),
    open({ bytes, keyId }, about) {
      const key = sealing.get(keyId)
      if (!key) throw new CannotDecrypt(`The settings lack the key ${JSON.stringify(keyId)}, which opens the hidden values of this case`)
      return new TextDecoder().decode(decrypt(key, canonicalJson([...about]), bytes))
    },
    digests: (text, about) => digesting.map((key) => createHmac('sha256', key).update(canonicalJson([...about, text])).digest('hex')),
  }
}
