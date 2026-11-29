/**
 * Request id: accept the client's `X-Request-Id` only when it matches `^[A-Za-z0-9-]{8,64}$`, else make a UUIDv7.
 * The id comes back in the `X-Request-Id` response header, in every log line of the request and in error bodies.
 */
import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../context.ts'

export const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/

export function resolveRequestId(header: string | null | undefined): string {
  if (header && REQUEST_ID_PATTERN.test(header)) return header
  return Bun.randomUUIDv7()
}

export function requestIdMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const requestId = resolveRequestId(c.req.header('x-request-id'))
    c.set('requestId', requestId)
    await next()
    c.res.headers.set('X-Request-Id', requestId)
  }
}
