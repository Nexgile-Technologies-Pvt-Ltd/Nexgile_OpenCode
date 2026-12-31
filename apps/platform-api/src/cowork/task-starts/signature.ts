/**
 * Whether a message to a task's address comes from who knows its secret (AUT-1). The person gives the address a secret; from then on only
 * messages with a right signature are taken, in any of the ways in which the usual tools send one, each an HMAC-SHA256 with the secret,
 * over the bytes as they came (documents read on 30 December 2026, linked in docs/cloud/start-a-task.md):
 *
 * - Standard Webhooks: `webhook-signature: v1,<base64>` over `{webhook-id}.{webhook-timestamp}.{body}`, at most five minutes old. The key of
 *   a secret `whsec_…` is what stands behind it in base64. GitLab (19.0 and later) and many services send it; `svix-…` is the same.
 * - Stripe: `Stripe-Signature: t=<seconds>,v1=<hex>` over `{t}.{body}`, at most five minutes old.
 * - Grafana: `X-Grafana-Alerting-Signature: <hex>` over the body, or over `{timestamp}:{body}` when it was given a name for the header of the
 *   time. That name is free there: our guide asks for `X-Grafana-Alerting-Timestamp`.
 * - All others sign the body alone, as `sha256=<hex>`, `v1=<hex>`, `<hex>` or `<base64>`: `OF_BODY`.
 *
 * One right signature is enough: tools send several while a secret is changed. SHA-1 is not taken.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { checkSignature, parseSigningToken, WEBHOOK_TOLERANCE_SECONDS } from '../../modules/git/gitlab-webhook-signature.ts'

export type SignatureProblem = 'signature_missing' | 'signature_wrong' | 'signature_old'

/** Headers with a signature over the body alone. */
export const OF_BODY = [
  'x-hub-signature-256', // GitHub, and what most other tools copy
  'x-hub-signature', // Jira, Bitbucket
  'x-gitea-signature',
  'x-forgejo-signature',
  'x-gogs-signature',
  'sentry-hook-signature',
  'linear-signature',
  'x-pagerduty-signature',
  'x-shopify-hmac-sha256',
  'typeform-signature',
  'x-signature-256',
  'x-signature',
  'x-webhook-signature',
  'x-hmac-signature',
] as const

/** Signatures that one header is read for. */
const MOST = 10
const SECONDS = /^\d{1,11}$/

const equal = (a: Uint8Array, b: Uint8Array): boolean => a.byteLength === b.byteLength && timingSafeEqual(a, b)

/** 32 bytes as hexadecimal digits or in base64; null for anything else. */
function digestOf(text: string): Buffer | null {
  if (/^[0-9a-f]{64}$/i.test(text)) return Buffer.from(text, 'hex')
  return /^[A-Za-z0-9+/_-]{43}=?$/.test(text) ? Buffer.from(text, 'base64') : null
}

const given = (header: string): Buffer[] =>
  header
    .split(',')
    .slice(0, MOST)
    .map((part) => digestOf(part.trim().replace(/^(?:sha256|v1)=/i, '')))
    .filter((found) => found !== null)

/** Null: it is right. */
export function signatureProblem(secret: string, headers: { get(name: string): string | null }, body: Uint8Array, nowMs: number): SignatureProblem | null {
  const hmac = (...before: string[]): Buffer => {
    const made = createHmac('sha256', secret)
    for (const part of before) made.update(part)
    return made.update(body).digest()
  }
  let said = false
  let old = false
  const isOld = (seconds: string): boolean => Math.abs(nowMs / 1000 - Number(seconds)) > WEBHOOK_TOLERANCE_SECONDS

  for (const name of ['webhook', 'svix']) {
    const signature = headers.get(`${name}-signature`)
    if (signature === null) continue
    said = true
    const key = parseSigningToken(secret) ?? new TextEncoder().encode(secret)
    const answer = checkSignature({ key, webhookId: headers.get(`${name}-id`), timestamp: headers.get(`${name}-timestamp`), signature, body, nowMs })
    if (answer === 'valid') return null
    if (answer === 'stale') old = true
  }

  const stripe = headers.get('stripe-signature')
  if (stripe !== null) {
    said = true
    const parts = stripe.split(',').slice(0, MOST).map((part) => part.trim())
    const at = parts.find((part) => part.startsWith('t='))?.slice(2) ?? ''
    if (SECONDS.test(at)) {
      const wanted = hmac(`${at}.`)
      if (given(parts.filter((part) => part.startsWith('v1=')).join(',')).some((found) => equal(found, wanted))) {
        if (!isOld(at)) return null
        old = true
      }
    }
  }

  const grafana = headers.get('x-grafana-alerting-signature')
  if (grafana !== null) {
    said = true
    const at = headers.get('x-grafana-alerting-timestamp')
    const wanted = at === null ? hmac() : hmac(`${at}:`)
    if (given(grafana).some((found) => equal(found, wanted))) {
      if (at === null || (SECONDS.test(at) && !isOld(at))) return null
      old = true
    }
  }

  let wanted: Buffer | undefined
  for (const name of OF_BODY) {
    const header = headers.get(name)
    if (header === null) continue
    said = true
    wanted ??= hmac()
    for (const found of given(header)) if (equal(found, wanted)) return null
  }
  return old ? 'signature_old' : said ? 'signature_wrong' : 'signature_missing'
}
