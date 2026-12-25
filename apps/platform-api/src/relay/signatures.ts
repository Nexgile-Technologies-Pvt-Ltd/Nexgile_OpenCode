/**
 * SRC-10 (#913): whether a request is from the relay it says, and new (`packages/platform-client/src/schemas/relay.ts` says how
 * one is signed). The checks are those of every program in a customer's network (signed-link/signatures.ts); the names are the
 * relay's.
 */
import { RELAY_HEADERS, RELAY_LIMITS, relaySignedText, type RelaySignInProblem } from '@nexgile/platform-client'
import { problemOf, signedBy } from '../signed-link/signatures.ts'

export { digestOf, isBody, isPublicKey, publicKeyOf } from '../signed-link/signatures.ts'

export interface SignedHeaders {
  relayId: string
  time: string
  nonce: string
  digest: string
  signature: string
}

const NAMES = { id: RELAY_HEADERS.relay, time: RELAY_HEADERS.time, nonce: RELAY_HEADERS.nonce, digest: RELAY_HEADERS.digest, signature: RELAY_HEADERS.signature }

/** What the request says of itself; null when it is not signed at all. */
export function signedHeaders(headers: Headers): SignedHeaders | null {
  const signed = signedBy(headers, NAMES)
  if (!signed) return null
  const { id, ...rest } = signed
  return { relayId: id, ...rest }
}

/** What is wrong with the request; null: the relay with this key sent it, for this path, within the last minutes. */
export function signatureProblem(of: SignedHeaders & { method: string; path: string; publicKey: string; now: number }): Exclude<RelaySignInProblem, 'relay_unknown' | 'replayed'> | null {
  return problemOf({ text: relaySignedText(of), signature: of.signature, publicKey: of.publicKey, time: of.time, now: of.now, clockMs: RELAY_LIMITS.clockMs })
}
