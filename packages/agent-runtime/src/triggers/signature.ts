/**
 * The proof that an event comes from who has the secret, in the form of Standard Webhooks (https://www.standardwebhooks.com): HMAC with
 * SHA-256 over the id of the event, the time and the bytes of the body. Libraries for it exist in many languages.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

/** An older event may be a copy that somebody sends again. */
export const MOST_AGE_MS = 5 * 60_000
/** Whoever sees one event can try secrets at home, so a short one is no secret. */
export const LEAST_SECRET_BYTES = 24
/** A sender that changes its secret signs with two. */
const MOST_SIGNATURES = 10
/** No sign of these begins a JSON object, so nobody can move the border between the id, the time and the body. */
const EVENT_ID = /^[A-Za-z0-9._:~+/=@-]{1,255}$/
const SECONDS = /^\d{1,11}$/

/** An event as it came: the three headers `webhook-id`, `webhook-timestamp` and `webhook-signature`, and the bytes. */
export interface SignedEvent {
  id: string
  timestamp: string
  signature: string
  body: Uint8Array
}

/** `whsec_` with the bytes in base64, as the libraries give it, or any other text. Null: it is too short. */
export function keyOfSecret(secret: string): Uint8Array | null {
  const key = secret.startsWith('whsec_') ? Buffer.from(secret.slice('whsec_'.length), 'base64') : Buffer.from(secret, 'utf8')
  return key.byteLength < LEAST_SECRET_BYTES ? null : key
}

const digestOf = (key: Uint8Array, { id, timestamp, body }: Omit<SignedEvent, 'signature'>): Buffer => createHmac('sha256', key).update(`${id}.${timestamp}.`).update(body).digest()

/** What a sender writes into `webhook-signature`. */
export const signatureOf = (key: Uint8Array, event: Omit<SignedEvent, 'signature'>): string => `v1,${digestOf(key, event).toString('base64')}`

/** `old`: the signature is right, and the time in it is more than five minutes away from now. */
export function checkSignature(event: SignedEvent, keys: readonly Uint8Array[], now: Date): 'right' | 'wrong' | 'old' {
  if (!EVENT_ID.test(event.id) || !SECONDS.test(event.timestamp)) return 'wrong'
  const given = event.signature.split(' ').slice(0, MOST_SIGNATURES).filter((one) => one.startsWith('v1,')).map((one) => Buffer.from(one.slice(3), 'base64'))
  let isRight = false
  for (const key of keys) {
    const wanted = digestOf(key, event)
    for (const one of given) if (one.byteLength === wanted.byteLength && timingSafeEqual(one, wanted)) isRight = true
  }
  if (!isRight) return 'wrong'
  return Math.abs(now.getTime() - Number(event.timestamp) * 1000) > MOST_AGE_MS ? 'old' : 'right'
}
