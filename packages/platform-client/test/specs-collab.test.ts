/** The co-editing routes (SPC-02): the ticket route, the documented socket path and the project event stream. */
import { describe, expect, test } from 'bun:test'
import {
  createPlatformClient,
  ROUTES,
  SPECS_COLLAB_CLOSE_CODES,
  SPECS_COLLAB_MESSAGE,
  SPECS_COLLAB_ROUTES,
  SPECS_EVENT_OBJECT_TYPES,
  SpecsCollabTicket,
  SpecsProjectEvent,
} from '@nexgile/platform-client'
import { mockFetch } from './helpers.ts'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'

describe('specs collab routes', () => {
  test('the ticket route and the socket are in ROUTES, organisation routes', () => {
    expect(Object.keys(SPECS_COLLAB_ROUTES)).toEqual(['specs.collab.ticket', 'specs.collab.socket', 'specs.events.stream'])
    const ticket = ROUTES['specs.collab.ticket']
    expect({ method: ticket.method, path: ticket.path, auth: ticket.auth, scope: ticket.scope, status: ticket.status, idempotency: ticket.idempotency }).toEqual({
      method: 'POST',
      path: '/api/v1/orgs/:orgId/documents/:documentId/collab-ticket',
      auth: 'session',
      scope: 'org',
      status: 201,
      idempotency: { refuse: 'the response is a single-use credential' },
    })
    const socket = ROUTES['specs.collab.socket']
    expect({ method: socket.method, path: socket.path, scope: socket.scope, response: socket.response }).toEqual({ method: 'GET', path: '/api/v1/orgs/:orgId/collab', scope: 'org', response: { kind: 'websocket' } })
  })

  test('the event stream: a session GET of the project, Server-Sent Events, resumable from ?lastEventId=', () => {
    const r = ROUTES['specs.events.stream']
    expect({ method: r.method, path: r.path, auth: r.auth, scope: r.scope, response: r.response }).toEqual({
      method: 'GET',
      path: '/api/v1/orgs/:orgId/spec-projects/:projectId/events',
      auth: 'session',
      scope: 'org',
      response: { kind: 'sse' },
    })
    expect(r.query.safeParse({ lastEventId: '42' }).success).toBe(true)
    expect(r.query.safeParse({}).success).toBe(true)
    expect(r.query.safeParse({ lastEventId: '-1' }).success).toBe(false)
  })

  test('an event: id, type, verb, object, an optional document and its time', () => {
    const ok = { id: '42', type: 'document.changed', verb: 'specs.document.changed', objectType: 'document', objectId: DOC, documentId: DOC, at: '2026-11-29T08:34:00.000Z' }
    expect(SpecsProjectEvent.safeParse(ok).success).toBe(true)
    expect(SpecsProjectEvent.safeParse({ ...ok, documentId: undefined }).success).toBe(true)
    expect(SpecsProjectEvent.safeParse({ ...ok, id: '0' }).success).toBe(false)
    expect(SpecsProjectEvent.safeParse({ ...ok, pages: 50 }).success).toBe(true)
    for (const pages of [0, 1.5, '50', null]) expect(SpecsProjectEvent.safeParse({ ...ok, pages }).success).toBe(false)
    expect(SpecsProjectEvent.safeParse({ ...ok, text: 'never' }).success).toBe(false)
    expect(SPECS_EVENT_OBJECT_TYPES).toContain('work_item')
  })

  test('the close codes and message types of step 3', () => {
    expect(Object.values(SPECS_COLLAB_CLOSE_CODES).sort()).toEqual([4401, 4403, 4404, 4408, 4409, 4413, 4422, 4429, 4500, 4503])
    expect(SPECS_COLLAB_MESSAGE).toEqual({ sync: 0, awareness: 1, access: 2, queryAwareness: 3, stored: 4 })
  })

  test('a ticket answer is checked: access is write or read, the ticket at least 43 characters', () => {
    const ok = { ticket: 'a'.repeat(43), url: 'ws://localhost:5180/api/v1/orgs/x/collab', expiresAt: '2026-11-29T08:34:00.000Z', access: 'write', offlineMaxDays: 14 }
    expect(SpecsCollabTicket.safeParse(ok).success).toBe(true)
    expect(SpecsCollabTicket.safeParse({ ...ok, access: 'suggest' }).success).toBe(false)
    expect(SpecsCollabTicket.safeParse({ ...ok, ticket: 'short' }).success).toBe(false)
    expect(SpecsCollabTicket.safeParse({ ...ok, extra: 1 }).success).toBe(false)
  })

  test('the typed client asks for a ticket with a POST and no body', async () => {
    const answer = { ticket: 'b'.repeat(43), url: 'ws://x/api/v1/orgs/o/collab', expiresAt: '2026-11-29T08:34:00.000Z', access: 'read', offlineMaxDays: 14 }
    const { fetch, calls } = mockFetch(() => new Response(JSON.stringify(answer), { status: 201, headers: { 'content-type': 'application/json' } }))
    const client = createPlatformClient({ baseUrl: 'http://api.test', auth: { type: 'token', token: 'tok_1' }, fetch, retryDelaysMs: [] })
    const out = await client.call('specs.collab.ticket', { params: { orgId: ORG, documentId: DOC } })
    expect(out.access).toBe('read')
    expect(calls[0]?.method).toBe('POST')
    expect(calls[0]?.url).toBe(`http://api.test/api/v1/orgs/${ORG}/documents/${DOC}/collab-ticket`)
  })
})
