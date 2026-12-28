import { describe, expect, test } from 'bun:test'
import { buildTestApp } from '../../../test/helpers/test-app.ts'

describe('security headers and CORS', () => {
  test('every response carries the API headers, and no HSTS outside production', async () => {
    const res = await buildTestApp().request('/healthz')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin')
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'")
    expect(res.headers.get('strict-transport-security')).toBeNull()
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })

  test('a test app built with NEXGILE_ENV=production sends HSTS', async () => {
    const t = buildTestApp({ config: { env: 'production' } })
    for (const path of ['/healthz', '/nope']) {
      expect((await t.request(path)).headers.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains')
    }
  })

  test('responses to requests with Cookie or Authorization have Cache-Control: no-store', async () => {
    const t = buildTestApp()
    for (const headers of [{ Cookie: 'a=b' }, { Authorization: 'Bearer x' }] as Record<string, string>[]) {
      for (const path of ['/healthz', '/readyz', '/missing']) {
        expect((await t.request(path, { headers })).headers.get('cache-control')).toBe('no-store')
      }
    }
  })

  test('a credentialed answer keeps a Cache-Control of its own only when it says no-store', async () => {
    const { applySecurityHeaders } = await import('./security-headers.ts')
    const config = buildTestApp().config
    const cases: Array<[string | null, boolean, string]> = [
      ['private, no-store', true, 'private, no-store'],
      ['No-Store', true, 'No-Store'],
      ['private, max-age=300', true, 'no-store'],
      ['no-storefront', true, 'no-store'],
      ['public, max-age=60', false, 'public, max-age=60'],
      [null, true, 'no-store'],
      [null, false, 'no-store'],
    ]
    for (const [given, credentialed, sent] of cases) {
      const headers = new Headers(given === null ? {} : { 'Cache-Control': given })
      applySecurityHeaders(headers, { config, origin: null, credentialed })
      expect({ given, credentialed, sent: headers.get('cache-control') }).toEqual({ given, credentialed, sent })
    }
  })

  test('only what every origin may read may stand in the page of another (CWK-5: the picture in a pull request)', async () => {
    const { applySecurityHeaders } = await import('./security-headers.ts')
    const config = buildTestApp().config
    for (const [corsAny, sent] of [[true, 'cross-origin'], [false, 'same-origin'], [undefined, 'same-origin']] as const) {
      const headers = new Headers()
      applySecurityHeaders(headers, { config, origin: null, credentialed: false, corsAny })
      expect([corsAny, headers.get('cross-origin-resource-policy')]).toEqual([corsAny, sent])
    }
  })

  test('an allowed origin other than the public one gets exact-origin CORS with credentials; evil.example gets none', async () => {
    const t = buildTestApp({ config: { allowedOrigins: ['http://localhost:8080', 'http://localhost:5180'] } })
    const ok = await t.request('/healthz', { headers: { Origin: 'http://localhost:5180' } })
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5180')
    expect(ok.headers.get('access-control-allow-credentials')).toBe('true')
    expect(ok.headers.get('vary')).toContain('Origin')
    const evil = await t.request('/healthz', { headers: { Origin: 'https://evil.example' } })
    expect([...evil.headers.keys()].filter((k) => k.startsWith('access-control-'))).toEqual([])
    const same = await t.request('/healthz', { headers: { Origin: 'http://localhost:8080' } })
    expect(same.headers.get('access-control-allow-origin')).toBeNull()
    const err = await t.request('/missing', { headers: { Origin: 'http://localhost:5180' } })
    expect(err.headers.get('access-control-allow-origin')).toBe('http://localhost:5180')
  })

  test('CORS preflight: allowed origins get methods and headers; others get none; unknown paths 404', async () => {
    const t = buildTestApp({ config: { allowedOrigins: ['http://localhost:8080', 'http://localhost:5180'] } })
    const pre = await t.request('/healthz', { method: 'OPTIONS', headers: { Origin: 'http://localhost:5180', 'Access-Control-Request-Method': 'GET' } })
    expect(pre.status).toBe(204)
    expect(pre.headers.get('access-control-allow-origin')).toBe('http://localhost:5180')
    expect(pre.headers.get('access-control-allow-methods')).toBe('GET')
    expect(pre.headers.get('access-control-allow-headers')).toContain('X-CSRF-Token')
    const evil = await t.request('/healthz', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'GET' } })
    expect(evil.headers.get('access-control-allow-origin')).toBeNull()
    expect(evil.headers.get('access-control-allow-methods')).toBeNull()
    expect((await t.request('/nope', { method: 'OPTIONS', headers: { Origin: 'http://localhost:5180' } })).status).toBe(404)
  })

  test("a cors 'any' route (HND-06's OAuth documents): every origin, the allowed ones too, gets * and never credentials", async () => {
    const t = buildTestApp({ config: { allowedOrigins: ['http://localhost:8080', 'http://localhost:5180'] } })
    for (const origin of ['http://localhost:5180', 'https://evil.example', 'null']) {
      const res = await t.request('/.well-known/oauth-authorization-server', { headers: { Origin: origin } })
      expect([origin, res.headers.get('access-control-allow-origin'), res.headers.get('access-control-allow-credentials')]).toEqual([origin, '*', null])
      expect(res.headers.get('access-control-expose-headers')).toContain('Retry-After')
      const pre = await t.request('/api/v1/oauth/register', { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' } })
      expect([origin, pre.headers.get('access-control-allow-origin'), pre.headers.get('access-control-allow-credentials')]).toEqual([origin, '*', null])
      expect(pre.headers.get('access-control-allow-headers')).not.toContain('X-CSRF-Token')
    }
  })
})
