/**
 * WEB-15 on the real platform client against a recorded `fetch`: the inbox, the stream, the preferences, the
 * unsubscribe page and the API tokens tab call PLT-12's and PLT-14's route ids (method, path, query, body), every
 * unsafe method of a signed-in route carries `X-CSRF-Token` and no read does, token creation sends no
 * `Idempotency-Key`, and the unsubscribe token travels only in a POST body.
 */
import { describe, expect, test } from 'bun:test'
import { PreferencesStore } from '../../account/preferences'
import { createTokenBody, loadMyTokens, revokeMyToken } from '../../account/tokens/token-form'
import { fakeApiTokens } from '../../account/tokens/__fixtures__/fake-api-tokens'
import { createWebPlatformClient } from '../../shell/platform'
import { fakeFetch, IDS, type Answer, type RecordedRequest } from '../../shell/__tests__/fake-fetch'
import { InboxStore } from '../inbox-store'
import { describeToken, unsubscribeWithToken } from '../unsubscribe'
import { fakeCenter, item, itemId } from './fixtures'

const TOKEN = 'v1.eyJ1IjoiYWJjIn0.c2lnbmF0dXJl' // gitleaks:allow: a test value, not a secret (OPS-05)

function client(handler: (request: RecordedRequest) => Answer | null) {
  const { fetch, requests } = fakeFetch(request => handler(request) ?? { status: 404, body: { error: { code: 'not_found', message: 'no', requestId: 'req_1' } } })
  const c = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  c.setCsrfToken('csrf-token-1')
  return { c, requests }
}

function expectCsrfOnChanges(requests: RecordedRequest[]) {
  for (const r of requests) {
    if (r.method === 'GET') expect(r.headers['x-csrf-token']).toBeUndefined()
    else expect(r.headers['x-csrf-token']).toBe('csrf-token-1')
  }
}

describe('PLT-12: the inbox and the stream', () => {
  test('list, count, read, mark all and archive use their routes', async () => {
    const { c, requests } = client(r => {
      if (r.method === 'GET' && r.path.startsWith('/api/v1/me/notifications?')) return { status: 200, body: { items: [item(2), item(1)], nextCursor: null } }
      if (r.method === 'GET' && r.path.startsWith('/api/v1/me/notifications/unread-count')) return { status: 200, body: { count: 2 } }
      if (r.method === 'POST' && r.path === '/api/v1/me/notifications/read') return { status: 200, body: { updated: 1 } }
      if (r.method === 'POST' && r.path === `/api/v1/me/notifications/${itemId(2)}/archive`) return { status: 204 }
      return null
    })
    const inbox = new InboxStore({ orgId: IDS.acme, unreadOnly: true }, { client: c, center: fakeCenter(), failed: kind => expect(kind).toBeUndefined() })
    await inbox.ensureLoaded()
    await inbox.markRead([itemId(1)])
    await inbox.markAllRead()
    await inbox.reload()
    await inbox.archive(itemId(2))
    const seen = requests.map(r => `${r.method} ${r.path}`)
    expect(seen).toContain(`GET /api/v1/me/notifications?limit=25&orgId=${IDS.acme}&unreadOnly=true`)
    expect(seen).toContain(`GET /api/v1/me/notifications/unread-count?orgId=${IDS.acme}`)
    expect(requests.filter(r => r.path === '/api/v1/me/notifications/read').map(r => r.body)).toEqual([{ ids: [itemId(1)] }, { all: true, orgId: IDS.acme }])
    expect(seen).toContain(`POST /api/v1/me/notifications/${itemId(2)}/archive`)
    expectCsrfOnChanges(requests)
  })

  test('the stream: GET with Accept text/event-stream and Last-Event-ID, no CSRF token', async () => {
    const { c, requests } = client(r => (r.path === '/api/v1/me/notifications/stream' ? { status: 200, headers: { 'content-type': 'text/event-stream' } } : null))
    const response = await c.events('me.notifications.stream', {}, { lastEventId: itemId(4) })
    expect(response.status).toBe(200)
    expect(requests).toHaveLength(1)
    expect(requests[0]!.method).toBe('GET')
    expect(requests[0]!.headers.accept).toBe('text/event-stream')
    expect(requests[0]!.headers['last-event-id']).toBe(itemId(4))
    expect(requests[0]!.headers['x-csrf-token']).toBeUndefined()
  })
})

describe('PLT-12: preferences', () => {
  test('GET, a PUT of the changed switch, and DELETE ?orgId for "Reset to my default"', async () => {
    let rows: unknown[] = []
    const { c, requests } = client(r => {
      if (r.path === '/api/v1/me/notification-preferences' && r.method === 'GET') return { status: 200, body: { items: rows } }
      if (r.path === '/api/v1/me/notification-preferences' && r.method === 'PUT') {
        rows = (r.body as { items: unknown[] }).items
        return { status: 200, body: { items: rows } }
      }
      if (r.path === `/api/v1/me/notification-preferences?orgId=${IDS.acme}` && r.method === 'DELETE') {
        rows = []
        return { status: 200, body: { items: [] } }
      }
      return null
    })
    const store = new PreferencesStore({ client: c, failed: kind => expect(kind).toBeUndefined() })
    await store.load()
    const info = { type: 'thread.failed', category: 'agents' as const, defaults: { inApp: true, email: true }, mandatory: false, titleKey: 'web.notifications.types.thread.failed.title' }
    store.set({ orgId: null, type: 'thread.failed', channel: 'email', enabled: false }, info)
    await Bun.sleep(5)
    await store.reset(IDS.acme)
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual([
      'GET /api/v1/me/notification-preferences',
      'PUT /api/v1/me/notification-preferences',
      `DELETE /api/v1/me/notification-preferences?orgId=${IDS.acme}`,
    ])
    expect(requests[1]!.body).toEqual({ items: [{ orgId: null, type: 'thread.failed', channel: 'email', enabled: false }] })
    expectCsrfOnChanges(requests)
  })
})

describe('PLT-12: unsubscribe', () => {
  test('describe and unsubscribe are POSTs with { t } in the body; the token is in no address', async () => {
    const { c, requests } = client(r => {
      if (r.path === '/api/v1/notifications/unsubscribe/describe') return { status: 200, body: { orgName: 'Acme Dev', type: 'thread.failed', typeTitleKey: 'web.notifications.types.thread.failed.title', scope: 'type', expired: false } }
      if (r.path === '/api/v1/notifications/unsubscribe') return { status: 200, body: { ok: true } }
      return null
    })
    const described = await describeToken(c, TOKEN)
    if (described.step !== 'confirm') throw new Error(`the page asks nothing: ${described.step}`)
    expect(await unsubscribeWithToken(c, TOKEN, described.description)).toEqual({ step: 'done' })
    expect(requests.map(r => [r.method, r.path, r.body])).toEqual([
      ['POST', '/api/v1/notifications/unsubscribe/describe', { t: TOKEN }],
      ['POST', '/api/v1/notifications/unsubscribe', { t: TOKEN }],
    ])
    expect(requests[1]!.headers['content-type']).toStartWith('application/json')
    for (const r of requests) expect(r.path).not.toContain(TOKEN)
  })
})

describe('PLT-14: API tokens', () => {
  test('list (every organisation), create without Idempotency-Key, revoke: their routes, with the CSRF token', async () => {
    const fake = fakeApiTokens({ userId: IDS.user, now: () => new Date('2026-12-01T12:00:00.000Z') })
    const { c, requests } = client(r => fake.handle(r))
    const body = createTokenBody({ name: ' CI ', scopes: ['org:read'], expiry: { kind: 'days', days: 30 } }, { role: 'owner' }, new Date('2026-12-01T12:00:00.000Z'))!
    const created = await c.call('me.apiTokens.create', { params: { orgId: IDS.acme }, body })
    expect(created.token).toMatch(/^ngp_[A-Za-z0-9_-]{49}$/)
    expect(created.token).toHaveLength(53)
    const list = await loadMyTokens(c)
    expect(list.map(t => t.displayPrefix)).toEqual([created.token.slice(0, 8)])
    await revokeMyToken(c, list[0]!)
    const create = requests.find(r => r.method === 'POST')!
    expect(create.path).toBe(`/api/v1/orgs/${IDS.acme}/me/api-tokens`)
    expect(create.body).toEqual({ name: 'CI', scopes: ['org:read'], expiresInDays: 30 })
    expect(create.headers['idempotency-key']).toBeUndefined()
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual([
      `POST /api/v1/orgs/${IDS.acme}/me/api-tokens`,
      'GET /api/v1/me/api-tokens?limit=100',
      `DELETE /api/v1/orgs/${IDS.acme}/me/api-tokens/${list[0]!.id}`,
    ])
    expectCsrfOnChanges(requests)
    // The secret is in no request and in the list only as its prefix
    expect(JSON.stringify(requests)).not.toContain(created.token)
    expect(fake.tokens[0]!.state).toBe('revoked')
  })

  test('the client refuses an Idempotency-Key on token creation before sending anything', async () => {
    const { c, requests } = client(() => null)
    await expect(c.call('me.apiTokens.create', { params: { orgId: IDS.acme }, body: { name: 'CI', scopes: ['org:read'], expiresInDays: 30 } }, { idempotencyKey: 'k-1' } as never)).rejects.toThrow()
    expect(requests).toHaveLength(0)
  })
})
