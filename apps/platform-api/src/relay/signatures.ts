/**
 * SRC-10 (#913): whether a request is from the relay it says, and new (`packages/platform-client/src/schemas/relay.ts` says how
 * one is signed). Nothing here reads a row: the key comes from the pairing, and that a word was not used before is the
 * database's to say (store.ts).
 *
 * The body is not read before the signature was checked. The signature covers what the request says is the body's SHA-256;
 * whoever reads the body then compares it with what came (`isBody`, or while it is stored).
 */
import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto'
import { RELAY_HEADERS, RELAY_LIMITS, relaySignedText, type RelaySignInProblem } from '@nexgile/platform-client'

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

export interface SignedHeaders {
  relayId: string
  time: string
  nonce: string
  digest: string
  signature: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** What the request says of itself; null when it is not signed at all. */
export function signedHeaders(headers: Headers): SignedHeaders | null {
  const [relayId, time, nonce, digest, signature] = (['relay', 'time', 'nonce', 'digest', 'signature'] as const).map((name) => headers.get(RELAY_HEADERS[name]) ?? '') as [string, string, string, string, string]
  const good = UUID.test(relayId) && /^\d{13}$/.test(time) && /^[A-Za-z0-9_-]{16,64}$/.test(nonce) && /^[0-9a-f]{64}$/.test(digest) && /^[A-Za-z0-9_-]{86}$/.test(signature)
  return good ? { relayId, time, nonce, digest, signature } : null
}

/** What is wrong with the request; null: the relay with this key sent it, for this path, within the last minutes. */
export function signatureProblem(of: SignedHeaders & { method: string; path: string; publicKey: string; now: number }): Exclude<RelaySignInProblem, 'relay_unknown' | 'replayed'> | null {
  let good = false
  try {
    good = verify(null, Buffer.from(relaySignedText(of)), publicKeyOf(of.publicKey), Buffer.from(of.signature, 'base64url'))
  } catch {
    good = false
  }
  if (!good) return 'signature_invalid'
  // after the signature: who has not the key is not told how our clock and theirs differ
  return Math.abs(of.now - Number(of.time)) > RELAY_LIMITS.clockMs ? 'clock' : null
}

export const digestOf = (body: Uint8Array | string): string => createHash('sha256').update(body).digest('hex')
export const isBody = (body: Uint8Array, digest: string): boolean => digestOf(body) === digest
