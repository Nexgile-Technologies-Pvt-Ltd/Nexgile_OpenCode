/**
 * The personal data of a case is encrypted with a key of its own (RTM-8). To delete the data, the key is destroyed: the
 * events stay as they were written, and what a person was called or wrote is gone from them.
 *
 * The key of a case lies in the database, itself encrypted with a key of the Runtime that is never there. So a copy of
 * the database alone shows nothing personal.
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { canonicalJson } from '../ledger/key.ts'
import { giveBack } from '../bytes/index.ts'

const KEY_BYTES = 32
const NONCE_BYTES = 12
const TAG_BYTES = 16
/** The first byte of what is encrypted: AES-256-GCM with the nonce in front and the tag behind. */
const FORM = 1

/** The keys of the Runtime by name, in the order of the settings. */
export interface RuntimeKeys {
  /** What is new is encrypted with it; the others only open what is older. It changes while a program works, when every program has a new first key (`../keys/first.ts`): read it anew each time. */
  current: string
  keys: ReadonlyMap<string, Uint8Array>
  /** The names of those of which the settings say that nobody has them any more. */
  lost?: readonly string[]
}

/** A key of the Runtime that the settings do not have, or bytes that were changed or belong to another place. */
export class CannotDecrypt extends Error {
  override readonly name: string = 'CannotDecrypt'
}

/** This program does not have the key. `isLost`: nobody has it any more, and else somebody can put it into the settings. */
export class KeyNotHere extends CannotDecrypt {
  override readonly name = 'KeyNotHere'
  readonly isLost: boolean
  /** `opens`: what is encrypted with it. */
  constructor({ lost }: RuntimeKeys, readonly keyId: string, opens: string) {
    const isLost = lost?.includes(keyId) === true
    super(isLost ? `Nobody has the key ${JSON.stringify(keyId)} any more, which opens ${opens}` : `The settings lack the key ${JSON.stringify(keyId)}, which opens ${opens}`)
    this.isLost = isLost
  }
}

/** The names of all keys, the one that encrypts now first. */
export const currentFirst = ({ current, keys }: RuntimeKeys): string[] => [current, ...[...keys.keys()].filter((name) => name !== current)]

/** Keys as the settings hold them: a name and 32 bytes in Base64. The first one is the current one. */
export function readRuntimeKeys(entries: ReadonlyArray<{ id: string; key: string }>): RuntimeKeys {
  const [first] = entries
  if (!first) throw new TypeError('The Runtime needs a key for personal data: 32 random bytes in Base64')
  const keys = new Map<string, Uint8Array>()
  for (const { id, key } of entries) {
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(id)) throw new TypeError('The name of a key has lower-case letters, digits and hyphens')
    if (keys.has(id)) throw new TypeError(`The key ${JSON.stringify(id)} is there twice`)
    const bytes = Buffer.from(key, 'base64')
    // Never quote the value: it is the secret.
    if (bytes.length !== KEY_BYTES) throw new TypeError(`The key ${JSON.stringify(id)} does not hold 32 bytes in Base64`)
    keys.set(id, bytes)
  }
  return { current: first.id, keys }
}

type CasePlace = { areaId: string; caseId: string }
const placeOf = ({ areaId, caseId }: CasePlace): string => `case-key ${canonicalJson([areaId, caseId])}`

export const newCaseKey = (): Uint8Array => randomBytes(KEY_BYTES)

/** The key of a case as it is kept: the name of the Runtime's key, a zero byte, and the encrypted key. */
export function wrapCaseKey(runtime: RuntimeKeys, place: CasePlace, caseKey: Uint8Array): Uint8Array {
  const key = runtime.keys.get(runtime.current)
  if (!key) throw new TypeError('The current key of the Runtime is missing')
  return Buffer.concat([Buffer.from(runtime.current), Buffer.from([0]), encrypt(key, placeOf(place), caseKey)])
}

export function unwrapCaseKey(runtime: RuntimeKeys, place: CasePlace, wrapped: Uint8Array): Uint8Array {
  const bytes = Buffer.from(wrapped)
  const end = bytes.indexOf(0)
  const id = bytes.subarray(0, Math.max(0, end)).toString()
  const key = runtime.keys.get(id)
  if (!key) throw new KeyNotHere(runtime, id, 'the personal data of this case')
  return decrypt(key, placeOf(place), bytes.subarray(end + 1))
}

/** `place` is no secret. It binds the bytes to where they belong: copied into another event, they do not open. */
export function encrypt(key: Uint8Array, place: string, clear: Uint8Array): Uint8Array {
  const nonce = randomBytes(NONCE_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(place))
  // only once more in the memory: parts of files are large, and there are many of them
  const all = Buffer.allocUnsafeSlow(1 + NONCE_BYTES + clear.length + TAG_BYTES)
  all[0] = FORM
  all.set(nonce, 1)
  all.set(cipher.update(clear), 1 + NONCE_BYTES)
  cipher.final()
  all.set(cipher.getAuthTag(), all.length - TAG_BYTES)
  return all
}

export function decrypt(key: Uint8Array, place: string, bytes: Uint8Array): Uint8Array {
  const all = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (all.length < 1 + NONCE_BYTES + TAG_BYTES || all[0] !== FORM) throw new CannotDecrypt('These bytes are not in a form that this version can open')
  const decipher = createDecipheriv('aes-256-gcm', key, all.subarray(1, 1 + NONCE_BYTES), { authTagLength: TAG_BYTES })
  decipher.setAAD(Buffer.from(place))
  decipher.setAuthTag(all.subarray(all.length - TAG_BYTES))
  try {
    const clear = decipher.update(all.subarray(1 + NONCE_BYTES, all.length - TAG_BYTES))
    // it holds nothing with this cipher, and throws when somebody changed something
    decipher.final()
    return clear
  } catch {
    throw new CannotDecrypt('These bytes were changed, or belong to another place or another key')
  }
}

/**
 * The same bytes as `encrypt` and `decrypt`, made and opened beside the program: for a part of a file. While 1 MB is encrypted, nobody else gets an
 * answer, and with many files at once that is what everybody waits for. For a few bytes the way there and back takes longer than the work.
 */
export async function encryptLarge(key: Uint8Array, place: string, clear: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const nonce = new Uint8Array(randomBytes(NONCE_BYTES))
  // the tag stands at its end
  const sealed = await crypto.subtle.encrypt(aboutLarge(place, nonce), await keyForLarge(key, 'encrypt'), clear as Uint8Array<ArrayBuffer>)
  const all = new Uint8Array(1 + NONCE_BYTES + sealed.byteLength)
  all[0] = FORM
  all.set(nonce, 1)
  const there = new Uint8Array(sealed)
  all.set(there, 1 + NONCE_BYTES)
  giveBack(there)
  return all
}

export async function decryptLarge(key: Uint8Array, place: string, bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes.length < 1 + NONCE_BYTES + TAG_BYTES || bytes[0] !== FORM) throw new CannotDecrypt('These bytes are not in a form that this version can open')
  const opening = await keyForLarge(key, 'decrypt')
  try {
    return new Uint8Array(await crypto.subtle.decrypt(aboutLarge(place, bytes.slice(1, 1 + NONCE_BYTES)), opening, bytes.subarray(1 + NONCE_BYTES) as Uint8Array<ArrayBuffer>))
  } catch {
    throw new CannotDecrypt('These bytes were changed, or belong to another place or another key')
  }
}

const keyForLarge = (key: Uint8Array, use: 'encrypt' | 'decrypt') => crypto.subtle.importKey('raw', new Uint8Array(key), 'AES-GCM', false, [use])
const aboutLarge = (place: string, iv: Uint8Array<ArrayBuffer>) => ({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(place), tagLength: TAG_BYTES * 8 })
