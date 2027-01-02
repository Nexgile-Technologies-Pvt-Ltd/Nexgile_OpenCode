/**
 * What `/mcp` checks before the route binder looks at the token (HND-01 step 2), registered in front of the binder by
 * `createPublicApp` (http/app.ts). In order:
 *
 * 1. `OPTIONS`: the CORS preflight. An origin of PLATFORM_ALLOWED_ORIGINS or MCP_ALLOWED_ORIGINS gets `POST` with the
 *    headers MCP clients send; any other origin gets no CORS headers, so the browser stops there.
 * 2. An `Origin` that is in neither list: 403 (DNS rebinding and pages on other sites). No `Origin` (command-line and
 *    desktop clients) passes.
 * 3. 600 requests a minute from one address, counted before any token lookup, so a flood of bad tokens never reaches
 *    the database: 429 with `Retry-After`.
 * 4. OPS-16's kill switches: while `specs.mcp` (or the whole Specs product, `specs.enabled`) is off, 503 `mcp_disabled` with
 *    `Retry-After: 60` for every method.
 * 5. `GET` and `DELETE` (server-sent event streams and sessions, which a stateless server does not keep): 405 with
 *    `Allow: POST`.
 *
 * An allowed browser origin gets `Access-Control-Allow-Origin` on every answer, with `WWW-Authenticate` readable, so a
 * browser-based client can follow the 401 challenge. Credentials are bearer tokens: no cookie is read on `/mcp`, so no
 * `Access-Control-Allow-Credentials`.
 */
import { SPECS_MCP_PATH } from '@nexgile/platform-client/mcp-tools'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError, toErrorResponse } from '../http/errors.ts'
import { CORS_EXPOSED_HEADERS } from '../http/middleware/security-headers.ts'
import { networkOf } from '../http/middleware/client-ip.ts'

export const MCP_ROUTE_ID = 'mcp.post'
/** Requests a minute from one address, before the token is looked at (step 2.3): of all the coding agents in an office. Each person and token has a limit of its own. */
export const MCP_REQUESTS_PER_IP_PER_MINUTE = 6_000
/** Seconds a client waits while the kill switch is off. */
export const MCP_DISABLED_RETRY_AFTER_SECONDS = 60
/** Headers a browser-based MCP client sends (MCP streamable HTTP transport). */
export const MCP_CORS_ALLOWED_HEADERS = 'authorization, content-type, mcp-protocol-version, last-event-id'
/** Headers such a client reads: the 401 and 403 challenges, and the rate limit answers. */
export const MCP_CORS_EXPOSED_HEADERS = `${CORS_EXPOSED_HEADERS}, WWW-Authenticate`

/** True when a browser on `origin` may call `/mcp`: PLATFORM_ALLOWED_ORIGINS (with the public origin) or MCP_ALLOWED_ORIGINS. */
export function isMcpOrigin(config: AppDeps['config'], origin: string): boolean {
  return config.allowedOrigins.includes(origin) || config.mcp.allowedOrigins.includes(origin)
}

export function mcpGate(deps: Pick<AppDeps, 'config' | 'rateLimitStore' | 'flags' | 'now'>): MiddlewareHandler<AppEnv> {
  const { config } = deps
  return async (c, next) => {
    if (c.req.path !== SPECS_MCP_PATH) return next()
    c.set('routeId', MCP_ROUTE_ID)
    const origin = c.req.header('origin')
    // The public origin is same-origin and needs no CORS headers (as isCorsOrigin in security-headers.ts).
    const cors = origin !== undefined && origin !== config.publicOrigin && isMcpOrigin(config, origin)
    if (c.req.method === 'OPTIONS') {
      const headers = new Headers({ Allow: 'POST, OPTIONS' })
      if (cors) {
        c.set('corsByModule', true)
        headers.set('Access-Control-Allow-Origin', origin)
        headers.set('Access-Control-Allow-Methods', 'POST')
        headers.set('Access-Control-Allow-Headers', MCP_CORS_ALLOWED_HEADERS)
        headers.set('Access-Control-Max-Age', '600')
      }
      return new Response(null, { status: 204, headers })
    }
    if (origin !== undefined && !isMcpOrigin(config, origin)) {
      c.get('log').warn('MCP request from an origin that is not allowed', { event: 'mcp_origin_refused', route: MCP_ROUTE_ID })
      throw new ApiError('forbidden', 'This origin may not call the MCP endpoint. Add it to MCP_ALLOWED_ORIGINS.', { details: { reason: 'origin_not_allowed' } })
    }
    if (cors) c.set('corsByModule', true)
    try {
      const ip = await deps.rateLimitStore.hit(`mcp|ip:${networkOf(c.get('clientIp'))}`, MCP_REQUESTS_PER_IP_PER_MINUTE, 60)
      if (!ip.allowed) {
        const retryAfter = Math.max(1, Math.ceil((ip.resetAt - deps.now()) / 1000))
        c.get('log').warn('Rate limit reached', { event: 'rate_limited', route: MCP_ROUTE_ID, reason: 'ip', retry_after_s: retryAfter })
        throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
      }
      if (!deps.flags.isEnabled('specs.mcp') || !deps.flags.isEnabled('specs.enabled')) {
        throw new ApiError('mcp_disabled', 'The MCP endpoint is turned off for now. Try again later.', {
          headers: { 'Retry-After': String(MCP_DISABLED_RETRY_AFTER_SECONDS) },
        })
      }
      if (c.req.method !== 'POST') throw new ApiError('method_not_allowed', 'The MCP endpoint takes POST only (no event streams or sessions).', { headers: { Allow: 'POST' } })
    } catch (err) {
      // Answered here rather than by the app's error handler, so a browser client gets the CORS headers with it.
      if (!(err instanceof ApiError)) throw err
      const res = toErrorResponse(err, c.get('requestId'))
      if (cors) allowOrigin(res.headers, origin)
      return res
    }
    await next()
    if (cors) {
      try {
        allowOrigin(c.res.headers, origin)
      } catch {
        // Immutable headers (a response passed through as it is): copy it so the headers can be set.
        c.res = new Response(c.res.body, c.res)
        allowOrigin(c.res.headers, origin)
      }
    }
  }
}

function allowOrigin(headers: Headers, origin: string): void {
  headers.set('Access-Control-Allow-Origin', origin)
  headers.set('Access-Control-Expose-Headers', MCP_CORS_EXPOSED_HEADERS)
}
