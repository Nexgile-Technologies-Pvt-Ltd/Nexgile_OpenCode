/**
 * Security headers on every response, and exact-origin CORS for the allowed origins that differ from the public one.
 */
import type { MiddlewareHandler } from 'hono'
import type { PlatformConfig } from '../../config.ts'
import type { AppEnv } from '../context.ts'

export const API_CONTENT_SECURITY_POLICY = "default-src 'none'; frame-ancestors 'none'"
export const HSTS_VALUE = 'max-age=31536000; includeSubDomains'

/** Headers a browser on an allowed origin may read from a response. */
export const CORS_EXPOSED_HEADERS = 'X-Request-Id, Retry-After, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, Idempotent-Replayed'
/** Headers a browser on an allowed origin may send. */
export const CORS_ALLOWED_HEADERS = 'Content-Type, X-CSRF-Token, X-Request-Id, Idempotency-Key, If-None-Match, Authorization, traceparent, X-Nexgile-Client'

/** Headers any origin may send to a `cors: 'any'` route (OAuth clients send the MCP protocol version on discovery). */
export const CORS_ANY_ALLOWED_HEADERS = 'Content-Type, Authorization, MCP-Protocol-Version, X-Request-Id, traceparent'

/** True when the request's Origin gets CORS headers: listed in PLATFORM_ALLOWED_ORIGINS and not the public origin. */
export function isCorsOrigin(config: PlatformConfig, origin: string | null | undefined): origin is string {
  return !!origin && origin !== config.publicOrigin && config.allowedOrigins.includes(origin)
}

export interface SecurityHeaderInput {
  config: PlatformConfig
  /** The request's Origin header. */
  origin: string | null | undefined
  /** The request carried a Cookie or Authorization header. */
  credentialed: boolean
  /** The route is `cors: 'any'` (it reads no cookie): every origin gets `*`, without credentials. */
  corsAny?: boolean
  /** A module set the CORS headers of this answer itself (HND-01's `/mcp`): they are kept as they are. */
  corsByModule?: boolean
}

export function applySecurityHeaders(headers: Headers, input: SecurityHeaderInput): void {
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Referrer-Policy', 'no-referrer')
  // a page of another origin may show what every origin may read (the picture of a run in a pull request)
  headers.set('Cross-Origin-Resource-Policy', input.corsAny ? 'cross-origin' : 'same-origin')
  if (!headers.has('Content-Security-Policy')) headers.set('Content-Security-Policy', API_CONTENT_SECURITY_POLICY)
  // a credentialed answer is never stored; a route may say more (SPC-17's attachment redirect: `private, no-store`)
  const cacheControl = headers.get('Cache-Control')
  if (cacheControl === null || (input.credentialed && !/(^|,)\s*no-store\s*(,|$)/i.test(cacheControl))) headers.set('Cache-Control', 'no-store')
  if (input.config.env === 'production') headers.set('Strict-Transport-Security', HSTS_VALUE)
  if (input.origin) headers.append('Vary', 'Origin')
  if (input.corsAny) {
    headers.set('Access-Control-Allow-Origin', '*')
    headers.delete('Access-Control-Allow-Credentials')
    headers.set('Access-Control-Expose-Headers', CORS_EXPOSED_HEADERS)
  } else if (input.corsByModule) {
    // The module checked the origin against its own list and set the headers (HND-01: MCP_ALLOWED_ORIGINS).
  } else if (isCorsOrigin(input.config, input.origin)) {
    headers.set('Access-Control-Allow-Origin', input.origin)
    headers.set('Access-Control-Allow-Credentials', 'true')
    headers.set('Access-Control-Expose-Headers', CORS_EXPOSED_HEADERS)
  } else {
    for (const name of [...headers.keys()]) if (name.toLowerCase().startsWith('access-control-')) headers.delete(name)
  }
}

export function securityHeadersMiddleware(config: PlatformConfig): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const credentialed = c.req.header('cookie') !== undefined || c.req.header('authorization') !== undefined
    c.set('credentialed', credentialed)
    await next()
    try {
      c.res.headers.set('X-Content-Type-Options', 'nosniff')
    } catch {
      // Immutable headers (a fetched or redirect Response): copy it so the headers can be set.
      c.res = new Response(c.res.body, c.res)
    }
    applySecurityHeaders(c.res.headers, {
      config,
      origin: c.req.header('origin'),
      credentialed,
      corsAny: c.get('corsAny') === true || c.get('route')?.cors === 'any',
      corsByModule: c.get('corsByModule') === true,
    })
  }
}
