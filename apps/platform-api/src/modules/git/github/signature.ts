/**
 * The webhook signature (PLT-05 step 7; GitHub Docs, "Validating webhook deliveries"): `X-Hub-Signature-256` is
 * `sha256=<hex>` of HMAC-SHA256 over the raw body with the webhook secret. The digest is compared in constant time
 * on equal-length buffers; during a rotation the previous secret is accepted too.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

const HEADER = /^sha256=([0-9a-f]{64})$/

export type SignatureCheck = 'valid' | 'missing' | 'malformed' | 'invalid'

export function signatureOf(secret: string, body: Uint8Array | string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
}

/**
 * Checks `header` against every secret in `secrets` (the current one, then the previous one). Never throws, never
 * says which secret matched, and parses nothing of the body.
 */
export function checkSignature(body: Uint8Array, header: string | null | undefined, secrets: readonly string[]): SignatureCheck {
  if (header === null || header === undefined || header === '') return 'missing'
  const m = HEADER.exec(header.trim().toLowerCase())
  if (!m) return 'malformed'
  const given = Buffer.from(m[1]!, 'hex')
  let ok = false
  for (const secret of secrets) {
    if (!secret) continue
    const expected = createHmac('sha256', secret).update(body).digest()
    // Both are 32 bytes (the header pattern fixes the length), so timingSafeEqual never throws here.
    if (expected.length === given.length && timingSafeEqual(expected, given)) ok = true
  }
  return ok ? 'valid' : 'invalid'
}
