/**
 * A `fetch` for the web app's platform client in unit tests (WEB-03): it records every request
 * (method, path, headers, body) and answers from the test's handler, so a test drives the real
 * `createPlatformClient` (input checks, CSRF header, idempotency key, error bodies) without a server.
 */
import type { FetchLike } from '../platform'

export interface RecordedRequest {
  method: string
  path: string
  headers: Record<string, string>
  body: unknown
}

export type Answer = { status: number; body?: unknown; headers?: Record<string, string> }

export const IDS = {
  user: '00000000-0000-4000-8000-000000000001',
  session: '00000000-0000-4000-8000-00000000000f',
  otherSession: '00000000-0000-4000-8000-0000000000e1',
  acme: '00000000-0000-4000-8000-0000000000a1',
  beta: '00000000-0000-4000-8000-0000000000b2',
  created: '00000000-0000-4000-8000-0000000000c3',
} as const

export const ACME = { orgId: IDS.acme, slug: 'acme-dev', name: 'Acme Dev', role: 'owner' as const }
export const BETA = { orgId: IDS.beta, slug: 'beta', name: 'Beta', role: 'editor' as const }

/** A `GET /api/v1/me` body (PLT-03 and PLT-04). */
export function meBody(overrides: Record<string, unknown> = {}) {
  return {
    user: { id: IDS.user, email: 'owner@acme.test', emailVerified: true, displayName: 'Owner' },
    csrfToken: 'csrf-token-1',
    session: { id: IDS.session, createdAt: '2026-11-30T00:00:00.000Z', expiresAt: '2026-12-07T00:00:00.000Z' },
    memberships: [ACME, BETA],
    currentOrgId: IDS.acme,
    ...overrides,
  }
}

/** PLT-01's error body. */
export function errorAnswer(status: number, code: string, details?: unknown, headers?: Record<string, string>): Answer {
  return { status, body: { error: { code, message: `${code} (test)`, requestId: 'req_test_1', ...(details === undefined ? {} : { details }) } }, headers }
}

export function fakeFetch(handler: (request: RecordedRequest, index: number) => Answer | Promise<Answer>) {
  const requests: RecordedRequest[] = []
  const fetch: FetchLike = async (url, init) => {
    const headers: Record<string, string> = {}
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value
    })
    const parsed = new URL(url, 'http://localhost:5180')
    const text = typeof init.body === 'string' ? init.body : undefined
    const request: RecordedRequest = { method: (init.method ?? 'GET').toUpperCase(), path: `${parsed.pathname}${parsed.search}`, headers, body: text ? JSON.parse(text) : undefined }
    requests.push(request)
    const answer = await handler(request, requests.length - 1)
    const body = answer.body === undefined ? null : JSON.stringify(answer.body)
    return new Response(answer.status === 204 ? null : body, {
      status: answer.status,
      headers: { ...(body && answer.status !== 204 ? { 'content-type': 'application/json' } : {}), ...answer.headers },
    })
  }
  return { fetch, requests }
}
