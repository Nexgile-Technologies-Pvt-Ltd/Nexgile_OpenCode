/**
 * The links to files that only the platform can open (CTL-9, sealed.ts): `GET` and `PUT /api/v1/sealed-files/:token`. They stand where a link of the object
 * storage stands for every other file, and behave as one: the token is the whole permission, for one file and for some minutes, a range can be asked for, and the
 * browser only ever saves what comes. What is behind it opens with the organisation's own key alone, so with the key taken away the link opens nothing.
 */
import type { Hono } from 'hono'
import type { BoundRoute } from '../../http/bind-routes.ts'
import type { AppEnv } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { askedRange } from './local-stores.ts'
import { contentDisposition } from './object-store.ts'
import { SEALED_FILES_PATH } from './sealed.ts'

export const SEALED_FILES_ROUTE_ID = 'storage.sealed_files'
const mediaType = (value: string | null | undefined) => (value ?? '').split(';')[0]!.trim().toLowerCase()
/** A link that is over, one for something else and one that never was are the same to whoever has it. */
const over = () => new ApiError('not_found', 'This link does not work any more. Open the file again where you found it.')

export function addSealedFiles(app: Hono<AppEnv>, deps: Pick<AppDeps, 'objects' | 'addressLists'>): void {
  app.on(['GET', 'PUT'], `${SEALED_FILES_PATH}:token`, async (c) => {
    c.set('routeId', SEALED_FILES_ROUTE_ID)
    const method = c.req.method === 'PUT' ? 'PUT' : 'GET'
    const object = await deps.objects.sealedLink(c.req.param('token'), method)
    if (!object?.orgId) throw over()
    deps.addressLists.requireKey(object.orgId)
    if (method === 'PUT') {
      const body = c.req.raw.body
      const length = c.req.header('content-length')
      if (mediaType(c.req.header('content-type')) !== mediaType(object.contentType)) throw new ApiError('bad_request', `This link takes a file of the kind ${object.contentType}.`, { details: { reason: 'content_type' } })
      if (length !== undefined && Number(length) !== object.sizeBytes) throw new ApiError('bad_request', `This link takes a file of ${object.sizeBytes} bytes.`, { details: { reason: 'size', expectedBytes: object.sizeBytes } })
      await deps.objects.putSealed(object, body ?? new Blob([]).stream())
      return new Response(null, { status: 200 })
    }
    const headers = {
      'Content-Type': object.contentType,
      'Content-Disposition': contentDisposition(object.fileName),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Accept-Ranges': 'bytes',
    }
    const range = askedRange(c.req.header('range') ?? null, object.sizeBytes)
    if (range === 'none') return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${object.sizeBytes}` } })
    const body = await deps.objects.read(object.orgId, object.id, range ? { range } : {})
    return range
      ? new Response(body, { status: 206, headers: { ...headers, 'Content-Length': String(range.length), 'Content-Range': `bytes ${range.offset}-${range.offset + range.length - 1}/${object.sizeBytes}` } })
      : new Response(body, { status: 200, headers: { ...headers, 'Content-Length': String(object.sizeBytes) } })
  })
}

/** What the two are called in the list of routes that answer. */
export const SEALED_FILES_ROUTES: readonly BoundRoute[] = (['GET', 'PUT'] as const).map((method) => ({ id: SEALED_FILES_ROUTE_ID, method, path: `${SEALED_FILES_PATH}:token`, pattern: /^\/api\/v1\/sealed-files\/[^/]+$/ }))
