/**
 * How a GitLab webhook proves it comes from the connection's GitLab (PLT-06 step 9), as GitLab's "Webhooks" page
 * describes it (read on 2026-11-28):
 *
 * - **Signing token** (GitLab 19.0 and later; preferred): GitLab shows `whsec_<base64 key>`. Each request carries
 *   `webhook-id`, `webhook-timestamp` (seconds) and `webhook-signature`: space-separated `v1,<base64>` entries, each an
 *   HMAC-SHA256 with the base64-decoded key of `{webhook-id}.{webhook-timestamp}.{raw body}`. One matching entry is
 *   enough (GitLab sends several while a key is rotated); a timestamp more than 5 minutes from now is refused.
 * - **Secret token** (older GitLab): Nexgile makes a 32-byte secret, shown once, that GitLab sends as `X-Gitlab-Token`;
 *   only its SHA-256 is stored.
 *
 * Every comparison is constant time over equal lengths.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/** How far `webhook-timestamp` may be from now. */
export const WEBHOOK_TOLERANCE_SECONDS = 300
/** The most `v1,` entries one header is read for. */
const MAX_SIGNATURES = 10

/** The key of a `whsec_…` signing token, or null when it is not one (16 to 128 bytes). */
export function parseSigningToken(text: string): Uint8Array | null {
  const m = /^whsec_([A-Za-z0-9+/]+={0,2})$/.exec(text.trim())
  if (!m) return null
  const key = Buffer.from(m[1]!, 'base64')
  if (key.length < 16 || key.length > 128 || key.toString('base64').replace(/=+$/, '') !== m[1]!.replace(/=+$/, '')) return null
  return new Uint8Array(key)
}

/** The `v1,<base64>` entry for these parts (what GitLab sends; the fakes use it). */
export function signatureEntry(key: Uint8Array, webhookId: string, timestamp: string, body: Uint8Array): string {
  const mac = createHmac('sha256', key)
  mac.update(`${webhookId}.${timestamp}.`)
  mac.update(body)
  return `v1,${mac.digest('base64')}`
}

export type SignatureCheck = 'valid' | 'missing' | 'stale' | 'mismatch'

/** Checks `webhook-signature` against the key; `nowMs` decides the window. */
export function checkSignature(input: { key: Uint8Array; webhookId: string | null; timestamp: string | null; signature: string | null; body: Uint8Array; nowMs: number }): SignatureCheck {
  const { webhookId, timestamp, signature } = input
  if (!webhookId || !timestamp || !signature) return 'missing'
  if (!/^\d{1,12}$/.test(timestamp)) return 'mismatch'
  if (Math.abs(input.nowMs / 1000 - Number(timestamp)) > WEBHOOK_TOLERANCE_SECONDS) return 'stale'
  const expected = Buffer.from(signatureEntry(input.key, webhookId, timestamp, input.body))
  let ok = false
  for (const entry of signature.split(' ').filter(Boolean).slice(0, MAX_SIGNATURES)) {
    const given = Buffer.from(entry)
    // every entry is compared, so the time does not say which one matched
    if (given.length === expected.length && timingSafeEqual(given, expected)) ok = true
  }
  return ok ? 'valid' : 'mismatch'
}

/** The SHA-256 of a secret token, as stored. */
export function secretTokenHash(token: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(token, 'utf8').digest())
}

/** Whether `X-Gitlab-Token` is the secret whose SHA-256 is `hash`. */
export function checkSecretToken(header: string | null, hash: Uint8Array): 'valid' | 'missing' | 'mismatch' {
  if (!header) return 'missing'
  return timingSafeEqual(Buffer.from(secretTokenHash(header)), Buffer.from(hash)) ? 'valid' : 'mismatch'
}

/** A new secret token for GitLab's "Secret token" field (32 random bytes, base64url). */
export function newSecretToken(): string {
  return randomBytes(32).toString('base64url')
}
