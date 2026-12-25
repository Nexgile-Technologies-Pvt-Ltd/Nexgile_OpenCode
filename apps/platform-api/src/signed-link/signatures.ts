/**
 * Whether a request is from the program it says, and new. The relay (SRC-10, `packages/platform-client/src/schemas/relay.ts`) and the
 * Runtime of the business agents (STU-12, `packages/agent-spec/src/studio-link`) stand in the networks of customers and sign their
 * requests in the same way, each with its own names of headers and its own first line of the signed text, so that a request of the one is
 * never one of the other.
 *
 * Nothing here reads a row: the key comes from the pairing, and that a word was not used before is the database's to say.
 *
 * The body is not read before the signature was checked. The signature covers what the request says is the body's SHA-256; whoever reads
 * the body then compares it with what came (`isBody`, or while it is stored).
 */
import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto'

/** An Ed25519 key as SPKI is these bytes and then the key's own 32. */
const ED25519_SPKI = Buffer.from('302a300506032b6570032100', 'hex')

export function publicKeyOf(base64url: string): KeyObject {
  return createPublicKey({ key: Buffer.concat([ED25519_SPKI, Buffer.from(base64url, 'base64url')]), format: 'der', type: 'spki' })
}

/** Whether these 43 characters are a key at all. */
export function isPublicKey(base64url: string): boolean {
  try {
    return publicKeyOf(base64url).asymmetricKeyType === 'ed25519'
  } catch {
    return false
  }
}

/** The names of the five headers. */
export interface LinkHeaders {
  id: string
  time: string
  nonce: string
  digest: string
  signature: string
}

/** What a request says of itself. `id`: whose request it is. */
export type Signed = LinkHeaders

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Null when the request is not signed at all. */
export function signedBy(headers: Headers, names: LinkHeaders): Signed | null {
  const of = (name: keyof LinkHeaders) => headers.get(names[name]) ?? ''
  const signed: Signed = { id: of('id'), time: of('time'), nonce: of('nonce'), digest: of('digest'), signature: of('signature') }
  const good = UUID.test(signed.id) && /^\d{13}$/.test(signed.time) && /^[A-Za-z0-9_-]{16,64}$/.test(signed.nonce) && /^[0-9a-f]{64}$/.test(signed.digest) && /^[A-Za-z0-9_-]{86}$/.test(signed.signature)
  return good ? signed : null
}

/** `text`: what the signature is over, for the method and path of this request. */
export interface Signature {
  text: string
  signature: string
  publicKey: string
  time: string
  now: number
  /** How far the program's clock may be from ours. */
  clockMs: number
}

/** What is wrong with the request; null: the program with this key sent it, for this path, within the last minutes. */
export function problemOf(of: Signature): 'signature_invalid' | 'clock' | null {
  let good = false
  try {
    good = verify(null, Buffer.from(of.text), publicKeyOf(of.publicKey), Buffer.from(of.signature, 'base64url'))
  } catch {
    good = false
  }
  if (!good) return 'signature_invalid'
  // after the signature: who has not the key is not told how our clock and theirs differ
  return Math.abs(of.now - Number(of.time)) > of.clockMs ? 'clock' : null
}

export const digestOf = (body: Uint8Array | string): string => createHash('sha256').update(body).digest('hex')
export const isBody = (body: Uint8Array, digest: string): boolean => digestOf(body) === digest
