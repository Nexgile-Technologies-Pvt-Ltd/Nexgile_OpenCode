/**
 * The edge secret (ADR 0015): on a host whose service has a public address of its own (Fly.io's `<app>.fly.dev`), the
 * edge in front of it (Cloudflare) sends `X-Nexgile-Edge-Secret`, and the public listener refuses every request without
 * it. Otherwise anyone could call the service around the edge and write the `X-Forwarded-For` that
 * PLATFORM_TRUST_PROXY_HOPS trusts, taking any client address they like for the rate limits and the audit log.
 *
 * - No secret configured (PLATFORM_EDGE_SECRET unset): every request passes, as before.
 * - `/healthz` and `/readyz` pass without it: the host's own health checks call the listener directly, and the two
 *   answers say nothing but "alive" and "ready".
 * - PLATFORM_EDGE_SECRET_PREVIOUS is accepted too, so the edge and the service can be rotated one after the other.
 *
 * The comparison takes the same time whatever the header holds: both sides are hashed first, so neither the length
 * nor a matching prefix of the secret shows in the timing.
 */
import { createHash, timingSafeEqual } from 'node:crypto'

export const EDGE_SECRET_HEADER = 'x-nexgile-edge-secret'

/** Paths the host's own health checks call, which pass without the header. Exact matches only. */
export const EDGE_EXEMPT_PATHS: readonly string[] = ['/healthz', '/readyz']

const digest = (value: string) => createHash('sha256').update(value, 'utf-8').digest()

/** Whether the public listener serves this request: true when no secret is configured. */
export function edgeAllows(req: Request, secrets: readonly string[]): boolean {
  if (secrets.length === 0) return true
  if (req.method === 'GET' || req.method === 'HEAD') {
    let path: string | null = null
    try {
      path = new URL(req.url).pathname
    } catch {
      path = null
    }
    if (path !== null && EDGE_EXEMPT_PATHS.includes(path)) return true
  }
  return showsEdgeSecret(req, secrets)
}

/** Whether it came through the edge, so that what the edge writes (the caller's address, the host they asked for) is the edge's word. */
export function showsEdgeSecret(req: Pick<Request, 'headers'>, secrets: readonly string[]): boolean {
  const sent = req.headers.get(EDGE_SECRET_HEADER)
  if (sent === null || sent === '') return false
  const sentDigest = digest(sent)
  let allowed = false
  // every configured secret is compared, so the time does not say which one matched
  for (const secret of secrets) {
    if (timingSafeEqual(sentDigest, digest(secret))) allowed = true
  }
  return allowed
}
