/**
 * The keys of a release: Ed25519, as the text files that `openssl` and key services write ("-----BEGIN PUBLIC KEY-----"). The base64 text
 * alone, without the two lines around it, is the same key.
 */
import { z } from 'zod'
import { fromBase64, join, own, sameBytes, sha256, toBase64 } from './bytes.ts'

/** What stands before the 32 bytes of a key in its file (RFC 8410). */
const PUBLIC_START = Uint8Array.from([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00])
const KEY_BYTES = 32

export interface PublicKey {
  /** The SHA-256 of the key's file without its text form (`openssl pkey -pubin -outform DER`). It stands beside a signature. */
  id: string
  bytes: Uint8Array
}

const pem = (kind: string, bytes: Uint8Array) => `-----BEGIN ${kind}-----\n${toBase64(bytes).replace(/.{64}(?=.)/g, '$&\n')}\n-----END ${kind}-----\n`

function unpem(kind: string, text: string): Uint8Array | null {
  const inner = new RegExp(`^\\s*-----BEGIN ${kind}-----([\\s\\S]*)-----END ${kind}-----\\s*$`).exec(text)?.[1] ?? text
  return fromBase64(inner.replace(/\s/g, ''))
}

function publicFile(text: string): Uint8Array | null {
  const file = unpem('PUBLIC KEY', text)
  return file && file.length === PUBLIC_START.length + KEY_BYTES && sameBytes(file.subarray(0, PUBLIC_START.length), PUBLIC_START) ? file : null
}

/** Whether `readPublicKey` can read this text, for a check that cannot wait. */
export const isPublicKey = (text: string): boolean => publicFile(text) !== null

/** A public key, or null when the text is none. */
export async function readPublicKey(text: string): Promise<PublicKey | null> {
  const file = publicFile(text)
  if (!file) return null
  return { id: await sha256(file), bytes: file.slice(PUBLIC_START.length) }
}

/** True when this key has signed these bytes. */
export async function isSignedBy({ bytes: key }: PublicKey, signature: Uint8Array, bytes: Uint8Array): Promise<boolean> {
  try {
    return await crypto.subtle.verify('Ed25519', await crypto.subtle.importKey('raw', own(key), 'Ed25519', false, ['verify']), own(signature), own(bytes))
  } catch {
    // 32 bytes that are no point of the curve are a key that has signed nothing
    return false
  }
}

/** Something that signs: a key in a file, or a function that asks a key service. The private key stays where it is. */
export interface Signer {
  public_key: string
  /** The Ed25519 signature of the bytes, 64 bytes. */
  sign(bytes: Uint8Array): Uint8Array | Promise<Uint8Array>
}

/** A new pair of keys. The private one is not protected by a password: who has it can sign. */
export async function generateKeys(): Promise<{ public_key: string; private_key: string }> {
  const { publicKey, privateKey } = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', publicKey))
  return { public_key: pem('PUBLIC KEY', join([PUBLIC_START, raw])), private_key: pem('PRIVATE KEY', new Uint8Array(await crypto.subtle.exportKey('pkcs8', privateKey))) }
}

export type KeyResult = { ok: true; signer: Signer } | { ok: false; message: string }

/** Signs with a private key from a file ("-----BEGIN PRIVATE KEY-----"). */
export async function keySigner(privateKey: string): Promise<KeyResult> {
  if (privateKey.includes('BEGIN ENCRYPTED PRIVATE KEY')) return { ok: false, message: 'This private key is protected by a password. Take the protection off first, for example with "openssl pkey", or sign with a key service.' }
  const refused: KeyResult = { ok: false, message: 'This is no private Ed25519 key. Its file begins with "-----BEGIN PRIVATE KEY-----".' }
  const file = unpem('PRIVATE KEY', privateKey)
  if (!file) return refused
  try {
    const key = await crypto.subtle.importKey('pkcs8', own(file), 'Ed25519', true, ['sign'])
    // Web Crypto gives the public key of a private one in this form only
    const { x } = await crypto.subtle.exportKey('jwk', key)
    const raw = fromBase64(x!)!
    return { ok: true, signer: { public_key: pem('PUBLIC KEY', join([PUBLIC_START, raw])), sign: async (bytes) => new Uint8Array(await crypto.subtle.sign('Ed25519', key, own(bytes))) } }
  } catch {
    return refused
  }
}

const Moment = z.iso.datetime({ offset: true, error: 'Write a day and a time with its zone, such as "2027-01-31T00:00:00Z".' })

/** A public key whose releases may be installed. It stands in the settings of the Runtime, never in a release. */
export const TrustedKeySchema = z.strictObject({
  name: z.string().min(1).max(200).describe('Whose key it is, for people.'),
  public_key: z.string().max(1_000).describe('The text of the public key.'),
  state: z.enum(['active', 'revoked']).describe('"revoked": nothing that this key has signed is trusted any more.'),
  valid_from: Moment.optional(),
  valid_until: Moment.optional().describe('From this time on nothing new is installed with this key.'),
})
export type TrustedKey = z.infer<typeof TrustedKeySchema>
