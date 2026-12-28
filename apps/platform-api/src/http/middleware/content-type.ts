/**
 * Content type of request bodies: JSON routes take `application/json` only (415 otherwise); `rawBody` routes take only
 * their own content types; `form` routes take `multipart/form-data`; webhook routes are excepted (their handler verifies the raw bytes).
 */
import type { AnyRouteDef } from '@nexgile/platform-client'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../context.ts'
import { ApiError } from '../errors.ts'
import { hasRequestBody } from './body-limit.ts'

/** `application/json; charset=utf-8` → `application/json`. */
export function mediaType(header: string | null | undefined): string {
  return (header ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
}

export const FORM = 'multipart/form-data'

export function contentTypeMiddleware(route: AnyRouteDef): MiddlewareHandler<AppEnv> {
  const rawTypes = route.rawBody ? new Set(route.rawBody.contentTypes.map((t) => t.toLowerCase())) : null
  return async (c, next) => {
    if (route.auth !== 'webhook' && hasRequestBody(c.req.raw)) {
      const type = mediaType(c.req.header('content-type'))
      if (rawTypes) {
        if (!rawTypes.has(type)) throw new ApiError('unsupported_media_type', `Send one of: ${[...rawTypes].join(', ')}.`)
      } else if (route.form) {
        if (type !== FORM) throw new ApiError('unsupported_media_type', `Send the body as a form (${FORM}), with the file in its field "${route.form.file}".`)
      } else if (type !== 'application/json') {
        throw new ApiError('unsupported_media_type', 'Send the body as application/json.')
      }
    }
    await next()
  }
}
