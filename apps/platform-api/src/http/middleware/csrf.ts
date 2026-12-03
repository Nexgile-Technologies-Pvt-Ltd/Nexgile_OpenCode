/**
 * CSRF token check, the second half of the cross-site request checks: on the same requests as the Origin check, the
 * `X-CSRF-Token` header must match the session's token. PLT-03's `sessionCsrfVerifier` (modules/identity/sessions.ts,
 * wired in main.ts) checks it against the session; the default of `createDeps` (unit tests) accepts no token.
 * Requests authenticated by `Authorization: Bearer` (PLT-14 API tokens, HND-06 OAuth tokens) skip the token check.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import type { AnyRouteDef } from '@nexgile/platform-client'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv, Principal } from '../context.ts'
import { ApiError } from '../errors.ts'
import { needsCsrfChecks } from './origin.ts'

export interface CsrfVerifyInput {
  principal: Principal
  /** The X-CSRF-Token header value. */
  token: string
  request: Request
}

export interface CsrfVerifier {
  /** True when `token` is the session's CSRF token. Compare with `constantTimeEqual`. */
  verify(input: CsrfVerifyInput): Promise<boolean>
}

/** The default of `createDeps` (unit tests without sessions): no token is valid. */
export const refuseAllCsrfVerifier: CsrfVerifier = {
  async verify() {
    return false
  },
}

/** Constant-time string comparison (both sides hashed first, so the length is not leaked either). */
export function constantTimeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a, 'utf8').digest()
  const hb = createHash('sha256').update(b, 'utf8').digest()
  return timingSafeEqual(ha, hb) && a.length === b.length
}

export function csrfMiddleware(route: AnyRouteDef, verifier: CsrfVerifier): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (needsCsrfChecks(route, c.req.method, c.req.raw.headers)) {
      const principal = c.get('principal')
      const bearerOnly = principal.kind === 'api_token' || principal.kind === 'oauth'
      if (!bearerOnly) {
        const token = c.req.header('x-csrf-token')
        const valid = token !== undefined && token.length > 0 && token.length <= 512 && (await verifier.verify({ principal, token, request: c.req.raw }))
        if (!valid) {
          c.get('log').warn('Cross-site request refused', {
            event: 'csrf_refused',
            reason: token === undefined ? 'token_missing' : 'token_mismatch',
            route: route.id,
          })
          throw new ApiError('csrf_invalid')
        }
      }
    }
    await next()
  }
}
