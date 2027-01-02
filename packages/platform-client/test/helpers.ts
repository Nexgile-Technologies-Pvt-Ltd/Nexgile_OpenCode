/** Shared helpers of the platform-client tests: a recording mock fetch and small route tables. */
import { z } from 'zod'
import { defineRoute } from '../src/define.ts'
import { Id, Page, PageQuery } from '../src/schemas/common.ts'

export interface RecordedCall {
  url: string
  method: string
  headers: Headers
  body: string | undefined
  credentials: RequestCredentials | undefined
  signal: AbortSignal | undefined
}

export type MockAnswer = Response | 'network' | 'hang'

/** A fetch that records every call and answers with `answer(call, n)` (n counts from 0). */
export function mockFetch(answer: (call: RecordedCall, n: number) => MockAnswer | Promise<MockAnswer>) {
  const calls: RecordedCall[] = []
  const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const call: RecordedCall = {
      url: String(input),
      method: init.method ?? 'GET',
      headers: new Headers(init.headers),
      body: typeof init.body === 'string' ? init.body : undefined,
      credentials: init.credentials,
      signal: init.signal ?? undefined,
    }
    calls.push(call)
    const a = await answer(call, calls.length - 1)
    if (a === 'network') throw new TypeError('fetch failed')
    if (a === 'hang') {
      return new Promise<Response>((_, reject) => {
        // Like the real fetch: an already aborted signal rejects at once.
        if (call.signal?.aborted) return reject(call.signal.reason)
        call.signal?.addEventListener('abort', () => reject(call.signal?.reason), { once: true })
      })
    }
    return a
  }) as typeof globalThis.fetch
  return { fetch, calls }
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
}

export function apiError(code: string, status: number, extra: { details?: unknown; headers?: Record<string, string> } = {}): Response {
  return json({ error: { code, message: `${code} message`, requestId: 'req-1', ...(extra.details !== undefined ? { details: extra.details } : {}) } }, status, extra.headers)
}

export const ORG = '01934f5e-7a1b-7c3d-8e9f-0a1b2c3d4e5f'
export const WS = '01934f5e-7a1b-7c3d-8e9f-0a1b2c3d4e60'

export const Thing = z.strictObject({ id: Id, name: z.string().min(1).max(40) })

export const TEST_ROUTES = {
  'things.get': defineRoute({
    id: 'things.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/things/:thingId',
    params: z.strictObject({ orgId: Id, thingId: z.string().min(1).max(64) }),
    response: Thing,
    auth: 'session',
    scope: 'org',
  }),
  'things.list': defineRoute({
    id: 'things.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/things',
    params: z.strictObject({ orgId: Id }),
    query: PageQuery.extend({ q: z.string().max(40).optional(), tag: z.array(z.string().max(20)).max(5).optional() }),
    response: Page(Thing),
    auth: 'session',
    scope: 'org',
  }),
  'things.create': defineRoute({
    id: 'things.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/things',
    params: z.strictObject({ orgId: Id }),
    body: z.strictObject({ name: z.string().min(1).max(40) }),
    response: Thing,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'things.delete': defineRoute({
    id: 'things.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/things/:thingId',
    params: z.strictObject({ orgId: Id, thingId: z.string().min(1).max(64) }),
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  /** Names the version that it was made on, so a second one is refused. */
  'things.change': defineRoute({
    id: 'things.change',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/things/:thingId',
    params: z.strictObject({ orgId: Id, thingId: z.string().min(1).max(64) }),
    body: z.strictObject({ name: z.string().min(1).max(40), version: z.number().int() }),
    response: Thing,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  /** Both know that they were done before. */
  'things.rename': defineRoute({
    id: 'things.rename',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/things/:thingId/name',
    params: z.strictObject({ orgId: Id, thingId: z.string().min(1).max(64) }),
    body: z.strictObject({ name: z.string().min(1).max(40), was: z.string().max(40) }),
    response: Thing,
    auth: 'session',
    scope: 'org',
    repeatable: true,
  }),
  'things.forget': defineRoute({
    id: 'things.forget',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/things/:thingId/for-good',
    params: z.strictObject({ orgId: Id, thingId: z.string().min(1).max(64) }),
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
    repeatable: true,
  }),
  /** Its answer is an empty object, as of some older deletions. */
  'things.unpin': defineRoute({
    id: 'things.unpin',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/things/:thingId/pin',
    params: z.strictObject({ orgId: Id, thingId: z.string().min(1).max(64) }),
    response: z.strictObject({}),
    auth: 'session',
    scope: 'org',
    repeatable: true,
  }),
  /** It answers with what was deleted, so it takes a key. */
  'things.detach': defineRoute({
    id: 'things.detach',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/things/:thingId/link',
    params: z.strictObject({ orgId: Id, thingId: z.string().min(1).max(64) }),
    response: Thing,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'tokens.create': defineRoute({
    id: 'tokens.create',
    method: 'POST',
    path: '/api/v1/me/tokens',
    body: z.strictObject({ name: z.string().max(40) }),
    response: z.strictObject({ token: z.string().max(200) }),
    status: 201,
    auth: 'session',
    scope: 'user',
    idempotency: { refuse: 'the response holds the new token' },
  }),
  'me.get': defineRoute({
    id: 'me.get',
    method: 'GET',
    path: '/api/v1/me',
    response: z.strictObject({ csrfToken: z.string().max(512) }),
    auth: 'session',
    scope: 'user',
  }),
  'files.download': defineRoute({
    id: 'files.download',
    method: 'GET',
    path: '/api/v1/files/download',
    response: { kind: 'stream', contentTypes: ['application/zip'] },
    auth: 'session',
    scope: 'user',
  }),
} as const

export const THING = { id: '01934f5e-7a1b-7c3d-8e9f-0a1b2c3d4e61', name: 'one' }
