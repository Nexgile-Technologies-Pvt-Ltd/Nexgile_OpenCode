/**
 * Client IP: the socket address; with PLATFORM_TRUST_PROXY_HOPS=n, the n-th address from the right of
 * `X-Forwarded-For` (each trusted proxy appends the address it saw). With 0 hops a forged header changes nothing.
 * The client IP is personal data: it appears only in the access line and audit rows, never in metrics labels.
 */
import { isIP } from 'node:net'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../context.ts'

/** `::ffff:10.0.0.1` → `10.0.0.1`; strips `[...]` and a port from `1.2.3.4:5678` or `[::1]:80`. */
export function normalizeIp(value: string | undefined | null): string | null {
  if (!value) return null
  let ip = value.trim()
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(ip)
  if (bracketed) ip = bracketed[1] as string
  else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)) ip = ip.slice(0, ip.lastIndexOf(':'))
  if (ip.toLowerCase().startsWith('::ffff:') && isIP(ip.slice(7)) === 4) ip = ip.slice(7)
  return isIP(ip) ? ip.toLowerCase() : null
}

export function resolveClientIp(socketIp: string | undefined, forwardedFor: string | null | undefined, trustProxyHops: number): string {
  const socket = normalizeIp(socketIp) ?? 'unknown'
  if (trustProxyHops <= 0 || !forwardedFor) return socket
  const entries = forwardedFor
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
  if (entries.length === 0) return socket
  const index = Math.max(0, entries.length - trustProxyHops)
  return normalizeIp(entries[index]) ?? socket
}

export function clientIpMiddleware(trustProxyHops: number): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set('clientIp', resolveClientIp(c.env?.socketIp, c.req.header('x-forwarded-for'), trustProxyHops))
    await next()
  }
}
