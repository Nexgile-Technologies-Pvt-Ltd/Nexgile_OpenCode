/**
 * Body limits: a request whose `Content-Length` is over the route's limit is refused (413) before anything reads it;
 * a chunked body without `Content-Length` is cut off as soon as it grows past the limit while it is read.
 */
import type { AnyRouteDef } from '@nexgile/platform-client'
import type { MiddlewareHandler } from 'hono'
import type { PlatformConfig } from '../../config.ts'
import type { AppEnv } from '../context.ts'
import { ApiError } from '../errors.ts'

export function routeBodyLimit(route: AnyRouteDef, config: PlatformConfig): number {
  return route.maxBodyBytes ?? config.maxBodyBytes
}

/** Refuse by `Content-Length` before reading. */
export function bodyLimitMiddleware(limit: number): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const length = c.req.header('content-length')
    if (length !== undefined) {
      if (!/^\d+$/.test(length.trim())) throw new ApiError('bad_request', 'The Content-Length header is not a number.')
      if (c.req.header('transfer-encoding') !== undefined) {
        throw new ApiError('bad_request', 'Content-Length and Transfer-Encoding cannot both be set.')
      }
      if (Number(length) > limit) throw tooLarge(limit)
    }
    await next()
  }
}

function tooLarge(limit: number): ApiError {
  return new ApiError('payload_too_large', `The request body is larger than ${limit} bytes.`, { details: { limitBytes: limit } })
}

/** True when the request has a body (a non-zero Content-Length, chunked, or a body stream). */
export function hasRequestBody(req: Request): boolean {
  const length = req.headers.get('content-length')
  if (length !== null) return Number(length) > 0
  if (req.headers.get('transfer-encoding') !== null) return true
  return req.body !== null
}

/** Read the whole body, refusing as soon as it passes `limit` bytes. */
export async function readBodyCapped(req: Request, limit: number): Promise<Uint8Array> {
  if (!req.body) return new Uint8Array(0)
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > limit) {
      await reader.cancel().catch(() => {})
      throw tooLarge(limit)
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

/** The body as a stream that errors with 413 once it passes `limit` bytes (for `rawBody` routes). */
export function cappedBodyStream(body: ReadableStream<Uint8Array> | null, limit: number): ReadableStream<Uint8Array> {
  const source = body ?? new ReadableStream<Uint8Array>({ start: (controller) => controller.close() })
  let total = 0
  return source.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength
        if (total > limit) controller.error(tooLarge(limit))
        else controller.enqueue(chunk)
      },
    }),
  )
}
