/** The co-editing routes (SPC-02): the ticket route and the documented socket path. */
import { describe, expect, test } from 'bun:test'
import { createPlatformClient, ROUTES, SPECS_COLLAB_CLOSE_CODES, SPECS_COLLAB_MESSAGE, SPECS_COLLAB_ROUTES, SpecsCollabTicket } from '@nexgile/platform-client'
import { mockFetch } from './helpers.ts'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'

describe('specs collab routes', () => {
  test('the ticket route and the socket are in ROUTES, organisation routes', () => {
    expect(Object.keys(SPECS_COLLAB_ROUTES)).toEqual(['specs.collab.ticket', 'specs.collab.socket'])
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

  test('the close codes and message types of step 3', () => {
    expect(Object.values(SPECS_COLLAB_CLOSE_CODES).sort()).toEqual([4401, 4403, 4404, 4408, 4409, 4413, 4422, 4429, 4503])
    expect(SPECS_COLLAB_MESSAGE).toEqual({ sync: 0, awareness: 1, access: 2, queryAwareness: 3 })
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
