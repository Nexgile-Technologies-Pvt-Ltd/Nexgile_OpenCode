/**
 * Origin check, the first half of the cross-site request checks. For POST, PUT, PATCH and DELETE on routes with
 * `auth` `session` or `session_or_token` when the request carries a cookie: `Origin` must be in
 * PLATFORM_ALLOWED_ORIGINS; without `Origin`, `Sec-Fetch-Site` must be `same-origin`; otherwise 403 `csrf_invalid`.
 */
import { UNSAFE_METHODS, type AnyRouteDef, type HttpMethod } from '@nexgile/platform-client'
import type { MiddlewareHandler } from 'hono'
import type { PlatformConfig } from '../../config.ts'
import type { AppEnv } from '../context.ts'
import { ApiError } from '../errors.ts'

/** True when the cross-site checks apply to this request. Webhook and runner routes are exempt by their `auth`. */
export function needsCsrfChecks(route: AnyRouteDef, method: string, headers: { get(name: string): string | null }): boolean {
  if (!UNSAFE_METHODS.includes(method.toUpperCase() as HttpMethod)) return false
  if (route.auth !== 'session' && route.auth !== 'session_or_token') return false
  return headers.get('cookie') !== null
}

export function originMiddleware(route: AnyRouteDef, config: PlatformConfig): MiddlewareHandler<AppEnv> {
  const allowed = new Set(config.allowedOrigins)
  return async (c, next) => {
    if (needsCsrfChecks(route, c.req.method, c.req.raw.headers)) {
      const origin = c.req.header('origin')
      let reason: string | null = null
      if (origin !== undefined) {
        if (!allowed.has(origin)) reason = 'origin_not_allowed'
      } else if (c.req.header('sec-fetch-site') !== 'same-origin') {
        reason = 'origin_missing'
      }
      if (reason) {
        c.get('log').warn('Cross-site request refused', { event: 'csrf_refused', reason, route: route.id })
        throw new ApiError('csrf_invalid')
      }
    }
    await next()
  }
}
