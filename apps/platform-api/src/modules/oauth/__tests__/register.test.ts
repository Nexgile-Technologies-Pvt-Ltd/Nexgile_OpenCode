/**
 * HND-06 step 5 and acceptance criterion 4: the rules of a registration body (RFC 7591, public clients only) and of a
 * client ID metadata document, and the test-only document fetcher.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { checkRegistration, cleanClientName } from '../register.ts'
import { checkClientDocument, documentCacheSeconds, isClientIdUrl, setClientDocumentFetcherForTests } from '../metadata-document.ts'

const body = (extra: Record<string, unknown> = {}) => ({ client_name: 'Probe', redirect_uris: ['http://localhost:9999/cb'], ...extra })
const result = (b: unknown, extra: readonly string[] = []) => {
  const c = checkRegistration(b, extra)
  return c.ok ? 'ok' : c.error
}

describe('registration body', () => {
  test('acceptance criterion 4: refused and accepted redirect URIs and auth methods', () => {
    expect(result(body({ token_endpoint_auth_method: 'client_secret_basic' }))).toBe('invalid_client_metadata')
    expect(result(body({ redirect_uris: ['http://evil.example/cb'] }))).toBe('invalid_redirect_uri')
    expect(result(body({ redirect_uris: ['javascript:alert(1)'] }))).toBe('invalid_redirect_uri')
    expect(result(body({ redirect_uris: ['myapp:/cb'] }))).toBe('invalid_redirect_uri')
    expect(result(body({ redirect_uris: ['com.example.app:/cb'] }))).toBe('invalid_redirect_uri')
    expect(result(body({ redirect_uris: ['http://localhost:9999/cb'] }))).toBe('ok')
    expect(result(body({ redirect_uris: ['https://client.example.com/cb'] }))).toBe('ok')
    expect(result(body({ redirect_uris: ['com.example.app:/cb'] }), ['com.example.app'])).toBe('ok')
  })

  test('the description of a public-client refusal says so', () => {
    const c = checkRegistration(body({ token_endpoint_auth_method: 'private_key_jwt' }))
    expect(c.ok ? '' : c.description).toContain('Only public clients are supported')
  })

  test('grant and response types, 1 to 10 redirect URIs, a required client name', () => {
    expect(result(body({ grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }))).toBe('ok')
    expect(result(body({ grant_types: ['client_credentials'] }))).toBe('invalid_client_metadata')
    expect(result(body({ grant_types: ['implicit'] }))).toBe('invalid_client_metadata')
    expect(result(body({ grant_types: [] }))).toBe('invalid_client_metadata')
    expect(result(body({ response_types: ['token'] }))).toBe('invalid_client_metadata')
    expect(result(body({ redirect_uris: [] }))).toBe('invalid_redirect_uri')
    expect(result({ client_name: 'Probe' })).toBe('invalid_redirect_uri')
    expect(result(body({ redirect_uris: Array.from({ length: 11 }, (_, i) => `http://localhost/${i}`) }))).toBe('invalid_redirect_uri')
    expect(result(body({ client_name: undefined }))).toBe('invalid_client_metadata')
    expect(result(body({ client_name: '' }))).toBe('invalid_client_metadata')
    expect(result(body({ client_name: 'x'.repeat(101) }))).toBe('invalid_client_metadata')
    expect(result(body({ client_name: 42 }))).toBe('invalid_client_metadata')
    expect(result([])).toBe('invalid_client_metadata')
    expect(result('x')).toBe('invalid_client_metadata')
  })

  test('client_uri https only; logo_uri, scope and unknown metadata are ignored; repeated redirect URIs count once', () => {
    expect(result(body({ client_uri: 'http://client.example.com' }))).toBe('invalid_client_metadata')
    const c = checkRegistration(body({ client_uri: 'https://client.example.com', logo_uri: 'https://brand.example/logo.png', scope: 'openid', contacts: ['a@b.example'], software_id: 'probe', software_version: '1.0', redirect_uris: ['http://localhost/cb', 'http://localhost/cb'] }))
    expect(c).toEqual({ ok: true, client: { clientName: 'Probe', redirectUris: ['http://localhost/cb'], clientUri: 'https://client.example.com', softwareId: 'probe', softwareVersion: '1.0' } })
  })

  test('client_name: control and format characters removed (no right-to-left override), spaces collapsed', () => {
    expect(cleanClientName('  Nexgile\u0000 OAuth\tprobe\n')).toBe('Nexgile OAuth probe')
    expect(cleanClientName('Good‮ppa evil')).toBe('Goodppa evil')
    expect(cleanClientName('​‎')).toBeNull()
    expect(cleanClientName('ü'.repeat(100))).toBe('ü'.repeat(100))
  })
})

describe('client ID metadata documents', () => {
  const URL_ = 'https://client.example.com/oauth/client.json'
  const doc = (extra: Record<string, unknown> = {}) => JSON.stringify({ client_id: URL_, client_name: 'Example', redirect_uris: ['http://127.0.0.1:3000/cb'], ...extra })
  const res = (b: string | Uint8Array, status = 200, headers: Record<string, string> = { 'cache-control': 'max-age=600' }) => ({ status, headers: new Headers(headers), body: b })
  const reason = (r: ReturnType<typeof checkClientDocument>) => (r.ok ? 'ok' : r.reason)

  test('a client id is a document URL when it is https with a path, no fragment or user info, at most 200 characters', () => {
    expect(isClientIdUrl(URL_)).toBe(true)
    for (const id of ['https://client.example.com', 'https://client.example.com/', 'http://client.example.com/c.json', 'https://u@client.example.com/c.json', 'https://client.example.com/c.json#x', `https://client.example.com/${'a'.repeat(200)}`, 'ngc_abc', 'nexgile-desktop-cloud']) {
      expect([id.slice(0, 40), isClientIdUrl(id)]).toEqual([id.slice(0, 40), false])
    }
  })

  test('accepted: JSON object, client_id equal to the URL, redirect URIs by the rules; max-age clamped to 5 minutes .. 24 hours', () => {
    const ok = checkClientDocument(URL_, res(doc()))
    expect(ok).toEqual({ ok: true, client: { clientName: 'Example', redirectUris: ['http://127.0.0.1:3000/cb'], clientUri: null, softwareId: null, softwareVersion: null }, cacheSeconds: 600 })
    expect(documentCacheSeconds('public, max-age=10')).toBe(300)
    expect(documentCacheSeconds('max-age=999999')).toBe(86_400)
    expect(documentCacheSeconds(null)).toBe(300)
    expect(documentCacheSeconds('no-store')).toBe(300)
    const unnamed = checkClientDocument(URL_, res(doc({ client_name: undefined })))
    expect(unnamed.ok && unnamed.client.clientName).toBe('client.example.com')
  })

  test('refused: not 200, not JSON, not an object, another client_id, a confidential client, bad redirect URIs, larger than 64 KB', () => {
    expect(reason(checkClientDocument(URL_, res(doc(), 404)))).toContain('404')
    expect(reason(checkClientDocument(URL_, res('<html>')))).toContain('not JSON')
    expect(reason(checkClientDocument(URL_, res('[1]')))).toContain('not a JSON object')
    expect(reason(checkClientDocument(URL_, res(doc({ client_id: 'https://client.example.com/other.json' }))))).toContain('client_id')
    expect(reason(checkClientDocument(URL_, res(doc({ token_endpoint_auth_method: 'private_key_jwt' }))))).toContain('public clients')
    expect(reason(checkClientDocument(URL_, res(doc({ redirect_uris: ['http://evil.example/cb'] }))))).toContain('redirect URIs')
    expect(reason(checkClientDocument(URL_, res(doc({ client_name: '' }))))).toContain('client_name')
    expect(reason(checkClientDocument(URL_, res(`${doc()}${' '.repeat(65_536)}`)))).toContain('64 KB')
    expect(reason(checkClientDocument(URL_, res(new Uint8Array([0xff, 0xfe]))))).toContain('not JSON')
  })
})

describe('setClientDocumentFetcherForTests', () => {
  const env = process.env.NEXGILE_ENV
  afterEach(() => {
    if (env === undefined) delete process.env.NEXGILE_ENV
    else process.env.NEXGILE_ENV = env
  })

  test('throws unless NEXGILE_ENV is test', () => {
    for (const value of ['production', 'staging', 'development', undefined]) {
      if (value === undefined) delete process.env.NEXGILE_ENV
      else process.env.NEXGILE_ENV = value
      expect(() => setClientDocumentFetcherForTests(async () => ({ status: 200, headers: new Headers(), body: '{}' }))).toThrow('NEXGILE_ENV=test')
    }
    process.env.NEXGILE_ENV = 'test'
    expect(() => setClientDocumentFetcherForTests(null)).not.toThrow()
  })
})
