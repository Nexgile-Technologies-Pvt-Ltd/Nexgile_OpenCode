/**
 * The signature under the lists of the record (RTM-8): Ed25519. The private key comes from the installation and is never in
 * the database. The public key is no secret: with it and a copy of the lists, an auditor checks the record without the
 * Runtime.
 */

import { createHash, createPrivateKey, createPublicKey, hkdfSync, type KeyObject, sign, verify } from 'node:crypto'
import type { RuntimeKeys } from './case-keys.ts'

/** What stands before the 32 bytes of a key in the usual form of a file (RFC 8410). */
const PRIVATE_FORM = Buffer.from('302e020100300506032b657004220420', 'hex')
const PUBLIC_FORM = Buffer.from('302a300506032b6570032100', 'hex')
export const SIGNING_KEY_BYTES = 32

export interface RecordSigner {
  keyId: string
  /** 32 bytes, for those who check. */
  publicKey: Uint8Array
  sign(text: string): Uint8Array
}

export interface RecordVerifier {
  /** `unknown_key`: nobody gave this verifier the public key of that name. */
  check(signed: { keyId: string; text: string; signature: Uint8Array }): 'right' | 'wrong' | 'unknown_key'
}

const keyIdOf = (publicKey: Uint8Array): string => createHash('sha256').update(publicKey).digest('hex').slice(0, 16)
const withLength = (key: Uint8Array): Uint8Array => {
  if (key.length !== SIGNING_KEY_BYTES) throw new TypeError(`A key of the record's signature has ${SIGNING_KEY_BYTES} bytes, not ${key.length}`)
  return key
}

export function createRecordSigner(privateKey: Uint8Array): RecordSigner {
  const key = createPrivateKey({ key: Buffer.concat([PRIVATE_FORM, withLength(privateKey)]), format: 'der', type: 'pkcs8' })
  const publicKey = new Uint8Array(createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(PUBLIC_FORM.length))
  return { keyId: keyIdOf(publicKey), publicKey, sign: (text) => new Uint8Array(sign(null, Buffer.from(text), key)) }
}

// a key of its own, so that a signature says nothing about the key that encrypts
const signerOf = (key: Uint8Array) => createRecordSigner(new Uint8Array(hkdfSync('sha256', key, new Uint8Array(0), 'record lists: sign', SIGNING_KEY_BYTES)))

/** The signers that belong to the keys of the installation, the current one first. The others only say what they signed before. */
export function signersOf({ current, keys }: RuntimeKeys): [RecordSigner, ...RecordSigner[]] {
  const older = [...keys].filter(([name]) => name !== current)
  return [signerOf(keys.get(current)!), ...older.map(([, key]) => signerOf(key))]
}

/** Signs with the key that encrypts at that moment. */
export function currentSigner(runtime: RuntimeKeys): RecordSigner {
  const signers = new Map([...runtime.keys].map(([name, key]) => [name, signerOf(key)]))
  const now = () => signers.get(runtime.current)!
  return {
    get keyId() { return now().keyId },
    get publicKey() { return now().publicKey },
    sign: (text) => now().sign(text),
  }
}

/** What only this key makes, by the name of each: the id of the public key of its signatures. It says whether a key is the same one, and nothing about it. */
export const marksOf = ({ keys }: RuntimeKeys): Map<string, string> => new Map([...keys].map(([name, key]) => [name, signerOf(key).keyId]))

/** `publicKeys`: of the current key and of those before it, because old lists keep their signature. */
export function createRecordVerifier(publicKeys: readonly Uint8Array[]): RecordVerifier {
  const keys = new Map<string, KeyObject>(
    publicKeys.map((key) => [keyIdOf(withLength(key)), createPublicKey({ key: Buffer.concat([PUBLIC_FORM, key]), format: 'der', type: 'spki' })]),
  )
  return {
    check({ keyId, text, signature }) {
      const key = keys.get(keyId)
      if (!key) return 'unknown_key'
      return verify(null, Buffer.from(text), key, signature) ? 'right' : 'wrong'
    },
  }
}
