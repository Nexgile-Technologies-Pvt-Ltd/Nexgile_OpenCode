/**
 * Webhooks of the fake GitHub (OPS-01 step 5): GitHub's headers and the HMAC-SHA256 signature
 * of the body with the webhook secret, and default payloads for the events the stack sends
 * (`bun run cloud:dev webhook <event>`).
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'

/** `sha256=<hex>`: the `X-Hub-Signature-256` header GitHub sends. */
export function signatureOf(secret: string, body: string | Uint8Array): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
}

/** Checks `X-Hub-Signature-256` the way a receiver must (constant time). */
export function verifySignature(secret: string, body: string | Uint8Array, header: string | null): boolean {
  if (!header) return false
  const expected = Buffer.from(signatureOf(secret, body))
  const got = Buffer.from(header)
  return expected.length === got.length && timingSafeEqual(expected, got)
}

/** `installation.created` → `{ event: 'installation', action: 'created' }`. */
export function splitEvent(name: string): { event: string; action?: string } {
  const [event, action] = name.split('.', 2)
  return action ? { event: event!, action } : { event: event! }
}

export interface WebhookDelivery {
  id: string
  event: string
  target: string
  status: number | null
  error?: string
  at: string
}

export function webhookHeaders(event: string, body: string, secret: string, app: { id: number }): Record<string, string> {
  return {
    'content-type': 'application/json',
    'user-agent': 'GitHub-Hookshot/nexgile-fake',
    'x-github-event': event,
    'x-github-delivery': randomUUID(),
    'x-github-hook-id': '1',
    'x-github-hook-installation-target-type': 'integration',
    'x-github-hook-installation-target-id': String(app.id),
    'x-hub-signature-256': signatureOf(secret, body),
  }
}
