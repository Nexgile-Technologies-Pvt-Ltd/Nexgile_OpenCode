/**
 * OPS-04 step 7: an error report leaves platform-api with no cookie, authorization, request body, query string, client
 * address, email or token, and with the user as `{ id }` only.
 */
import { describe, expect, test } from 'bun:test'
import { findLeaks } from '@nexgile/shared/telemetry/log-schema'
import { beforeSend, pathOnly, withoutQuery, type ErrorEvent } from '../error-tracking.ts'

const j = (...parts: string[]) => parts.join('')
const EMAIL = j('jane.doe', '@', 'example.org')
const GHS = j('gh', 's_', 'A1b2C3d4E5'.repeat(3), 'abcdef')
const JWT = j('eyJhbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxMjM0In0', '.', 'c2lnbmF0dXJl')

function fullEvent(): ErrorEvent {
  return {
    event_id: 'e1',
    level: 'error',
    server_name: 'api-1',
    tags: { route: 'orgs.get' },
    message: `failed for ${EMAIL}`,
    request: {
      method: 'POST',
      url: `https://cloud.example/api/v1/users/${encodeURIComponent(EMAIL)}/x?token=${GHS}&email=${encodeURIComponent(EMAIL)}#frag`,
      headers: {
        Cookie: 'nexgile_session=cookie-secret-value',
        Authorization: `Bearer ${JWT}`,
        'X-Api-Key': 'api-key-secret-value',
        'X-Forwarded-For': '203.0.113.9',
        'User-Agent': 'Mozilla/5.0',
        Referer: `https://cloud.example/o/acme?invite=${EMAIL}`,
      },
      cookies: { nexgile_session: 'cookie-secret-value' },
      data: { password: 'p@ss-secret', note: 'request body text' },
      query_string: `token=${GHS}`,
      env: { REMOTE_ADDR: '203.0.113.9' },
    },
    user: { id: 'user-123', email: EMAIL, username: 'jane', ip_address: '203.0.113.9' },
    exception: { values: [{ type: 'Error', value: `cannot mail ${EMAIL} with ${GHS}`, stacktrace: { frames: [{ filename: 'app.ts' }] } }] },
    breadcrumbs: [
      { category: 'http', message: `GET /api/v1/orgs as ${EMAIL}`, data: { token: 'crumb-token-value', url: '/api/v1/orgs', to: EMAIL } },
      { category: 'console', message: 'plain' },
    ],
    extra: { apiKey: 'extra-key-value', detail: `bearer ${JWT}`, nested: { list: [EMAIL] } },
  }
}

describe('beforeSend', () => {
  test('drops cookies, bodies, query strings, client addresses and personal data; redacts tokens and emails everywhere', () => {
    const out = beforeSend(fullEvent())!
    const text = JSON.stringify(out)
    for (const secret of [EMAIL, encodeURIComponent(EMAIL), GHS.slice(4), JWT.slice(0, 20), 'cookie-secret-value', 'api-key-secret-value', 'p@ss-secret', 'request body text', '203.0.113.9', 'crumb-token-value', 'extra-key-value', 'jane"', 'frag', 'token=']) {
      expect([secret, text.includes(secret)]).toEqual([secret, false])
    }
    expect(findLeaks(text)).toEqual([])
    expect(out.user).toEqual({ id: 'user-123' })
    expect(out.request).toEqual({
      method: 'POST',
      url: '/api/v1/users/[REDACTED_EMAIL]/x',
      headers: { Cookie: '[REDACTED]', Authorization: '[REDACTED]', 'X-Api-Key': '[REDACTED]', 'User-Agent': 'Mozilla/5.0', Referer: 'https://cloud.example/o/acme' },
    })
    expect(out.message).toBe('failed for [REDACTED_EMAIL]')
    expect(out.exception!.values![0]).toMatchObject({ type: 'Error', value: 'cannot mail [REDACTED_EMAIL] with ghs_[REDACTED]', stacktrace: { frames: [{ filename: 'app.ts' }] } })
    expect(out.breadcrumbs![0]).toMatchObject({ category: 'http', message: 'GET /api/v1/orgs as [REDACTED_EMAIL]', data: { token: '[REDACTED]', url: '/api/v1/orgs', to: '[REDACTED_EMAIL]' } })
    expect(out.extra).toEqual({ apiKey: '[REDACTED]', detail: 'bearer [REDACTED]', nested: { list: ['[REDACTED_EMAIL]'] } })
    // What it does not touch passes through
    expect(out).toMatchObject({ event_id: 'e1', level: 'error', server_name: 'api-1', tags: { route: 'orgs.get' } })
  })

  test('OPS-07 step 7: no query string in the Referer or a breadcrumb, and no local variables in any stack frame', () => {
    const out = beforeSend({
      request: { url: '/x', headers: { Referer: `https://cloud.example/o/acme/settings?invite=abc&token=${GHS}#top` } },
      exception: {
        values: [{ type: 'Error', value: 'boom', stacktrace: { frames: [{ filename: 'a.ts', lineno: 3, vars: { password: 'local-secret', email: EMAIL } }, { filename: 'b.ts' }] } }],
      },
      threads: { values: [{ id: 1, stacktrace: { frames: [{ filename: 'c.ts', vars: { token: 'thread-local' } }] } }] },
      breadcrumbs: [
        { category: 'fetch', data: { method: 'GET', url: '/api/v1/orgs?cursor=abc&email=x', 'http.query': 'cursor=abc', 'http.fragment': 'top', status_code: 200 } },
        { category: 'navigation', data: { from: '/o/acme?invite=abc', to: '/o/acme/settings#restore=1' } },
        { category: 'http', data: { url: 'https://api.example/v1?key=1', query: 'key=1', query_string: 'key=1' } },
      ],
    } as ErrorEvent)!
    const text = JSON.stringify(out)
    for (const gone of ['invite=', 'token=', 'cursor=', 'key=1', '#top', 'local-secret', 'thread-local', '"vars"', 'restore=1']) {
      expect([gone, text.includes(gone)]).toEqual([gone, false])
    }
    expect(out.request!.headers).toEqual({ Referer: 'https://cloud.example/o/acme/settings' })
    expect(out.exception!.values![0]!.stacktrace).toEqual({ frames: [{ filename: 'a.ts', lineno: 3 }, { filename: 'b.ts' }] })
    expect(out.threads).toEqual({ values: [{ id: 1, stacktrace: { frames: [{ filename: 'c.ts' }] } }] })
    expect(out.breadcrumbs!.map((b) => b.data)).toEqual([
      { method: 'GET', url: '/api/v1/orgs', status_code: 200 },
      { from: '/o/acme', to: '/o/acme/settings' },
      { url: 'https://api.example/v1' },
    ])
    expect(withoutQuery(`/a?x=1#y`)).toBe('/a')
    expect(withoutQuery(`/a/${EMAIL}`)).toBe('/a/[REDACTED_EMAIL]')
  })

  test('the original event is left as it was', () => {
    const event = fullEvent()
    const before = JSON.stringify(event)
    beforeSend(event)
    expect(JSON.stringify(event)).toBe(before)
  })

  test('events without a request, user, breadcrumbs or exception; a user without an id is removed', () => {
    expect(beforeSend({ message: 'plain' })).toEqual({ message: 'plain' })
    expect(beforeSend({ user: { email: EMAIL } } as ErrorEvent)).toEqual({})
    expect(beforeSend({ user: { id: 42 } } as ErrorEvent)).toEqual({ user: { id: '42' } })
    expect(beforeSend({ request: { url: 'not a url at all' } })!.request).toEqual({ url: '/not a url at all' })
    expect(beforeSend({ breadcrumbs: [] })).toEqual({ breadcrumbs: [] })
  })

  test('an event it cannot read is dropped, never sent as it is', () => {
    const hostile = { get message(): string { throw new Error('getter') } } as unknown as ErrorEvent
    expect(beforeSend(hostile)).toBeNull()
  })

  test('pathOnly keeps the path, decoded and redacted', () => {
    expect(pathOnly(`https://h/a/${encodeURIComponent(EMAIL)}?q=1#x`)).toBe('/a/[REDACTED_EMAIL]')
    expect(pathOnly('/relative/path?x=1')).toBe('/relative/path')
    expect(pathOnly('/bad%E0%A4%A')).toBe('/bad%E0%A4%A')
  })
})
