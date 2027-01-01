/** What an app behind a preview address gets of a request, and the visitor of its answer (SHW-1). The way through both ends: test/previews.integration.ts. */
import { describe, expect, test } from 'bun:test'
import { PREVIEW_CALL_TOKEN_HEADER, PREVIEW_CALL_WITHOUT_HEADER } from '@nexgile/platform-client/internal'
import { addressesForVisitor, clearForVisitor, cookieForVisitor, cookiesForApp, isFromElsewhere, PREVIEW_HEADER, toApp, toVisitor, VISITOR_HEADER } from '../headers.ts'

const ORIGIN = 'https://brave-otter-41.previews.example.net'
const PASS = '__Host-nexgile_preview'
const of = { origin: ORIGIN, port: 5173, passCookie: PASS, token: 'the-token' }
const app = (headers: Record<string, string>, more: { visitor?: string; kind?: 'http' | 'socket' } = {}) => Object.fromEntries(toApp(new Headers(headers), { ...of, ...(more.visitor && { visitor: more.visitor }) }, more.kind ?? 'http'))
const visitor = (headers: Array<[string, string]>) => toVisitor(new Headers(headers), of)

describe('to the app', () => {
  test('its own headers arrive, and the address is told in the usual ones', () => {
    expect(app({ accept: 'text/html', 'accept-encoding': 'gzip', 'user-agent': 'Browser', 'x-my-app': '1', authorization: 'Basic abc' })).toEqual({
      accept: 'text/html', 'accept-encoding': 'gzip', 'user-agent': 'Browser', 'x-my-app': '1', authorization: 'Basic abc',
      'x-forwarded-proto': 'https', 'x-forwarded-host': 'brave-otter-41.previews.example.net', 'x-forwarded-port': '443',
      [PREVIEW_HEADER]: ORIGIN, [PREVIEW_CALL_TOKEN_HEADER]: 'the-token',
    })
  })

  test('nothing of the servers between, no network address and nothing under our own names', () => {
    const sent = {
      host: 'brave-otter-41.previews.example.net', connection: 'keep-alive', te: 'trailers', expect: '100-continue', upgrade: 'h2c', 'proxy-authorization': 'x', forwarded: 'for=203.0.113.7', via: '1.1 x', 'x-real-ip': '203.0.113.7',
      'x-forwarded-for': '203.0.113.7', 'x-forwarded-anything': '1', 'cf-connecting-ip': '203.0.113.7', 'cf-ipcountry': 'DE', 'true-client-ip': '203.0.113.7', 'fly-client-ip': '203.0.113.7', traceparent: '00-1', baggage: 'a=1',
      // the front doors of an installation in a customer's own cloud
      'x-azure-clientip': '203.0.113.7', 'x-azure-socketip': '203.0.113.7', 'x-azure-fdid': 'f', 'x-azure-ref': 'r', 'x-fd-healthprobe': '1', 'cloudfront-viewer-address': '203.0.113.7:443', 'cloudfront-viewer-country': 'DE', 'x-amz-cf-id': 'i', 'x-amzn-trace-id': 't',
      'x-nexgile-edge-secret': 'secret', 'x-nexgile-preview-host': 'other', 'x-nexgile-anything': '1', [PREVIEW_CALL_TOKEN_HEADER]: 'forged', [PREVIEW_CALL_WITHOUT_HEADER]: 'cookie',
    }
    const got = app({ ...sent, accept: '*/*', 'accept-encoding': 'br', 'user-agent': 'B' })
    expect(Object.keys(got).sort()).toEqual(['accept', 'accept-encoding', 'user-agent', 'x-forwarded-host', 'x-forwarded-port', 'x-forwarded-proto', PREVIEW_HEADER, PREVIEW_CALL_TOKEN_HEADER].sort())
    expect(JSON.stringify(got)).not.toContain('203.0.113.7')
    expect(got[PREVIEW_CALL_TOKEN_HEADER]).toBe('the-token')
  })

  test("a company's own front door says whom it let in, and from where: the app gets none of it", () => {
    const person = { 'x-forwarded-user': 'olivia', 'x-forwarded-access-token': 'tok', 'remote-user': 'olivia', 'x-remote-user': 'olivia', 'x-remote-groups': 'it', 'x-amzn-oidc-identity': 'olivia', 'x-amzn-oidc-accesstoken': 'tok', 'x-amzn-oidc-data': 'tok', 'x-ms-client-principal': 'olivia', 'x-ms-client-principal-name': 'olivia', 'x-ms-token-aad-access-token': 'tok', 'x-auth-request-email': 'olivia@acme.test', 'x-goog-authenticated-user-email': 'olivia@acme.test', 'x-goog-iap-jwt-assertion': 'tok' }
    const place = { 'x-remote-ip': '203.0.113.7', 'x-remote-addr': '203.0.113.7', 'x-envoy-external-address': '203.0.113.7', 'x-original-forwarded-for': '203.0.113.7', 'x-originating-ip': '203.0.113.7', 'fastly-client-ip': '203.0.113.7', 'incap-client-ip': '203.0.113.7', 'x-appgw-trace-id': 't' }
    const bare = Object.keys(app({ accept: '*/*' })).sort()
    for (const sent of [person, place]) expect(Object.keys(app({ accept: '*/*', ...sent })).sort()).toEqual(bare)
    // what the app's own pages send stays, also when it begins alike
    expect(app({ 'x-remote': '1', 'x-ms-version': '2', 'x-amz-date': 'd', 'x-auth-token': 'its own', 'x-goog-api-key': 'k', 'x-original-url': '/a' })).toMatchObject({ 'x-remote': '1', 'x-ms-version': '2', 'x-amz-date': 'd', 'x-auth-token': 'its own', 'x-goog-api-key': 'k', 'x-original-url': '/a' })
  })

  test("a visitor cannot say that they are somebody: only ours is there, and without the switch none", () => {
    expect(app({ [VISITOR_HEADER]: 'forged' })[VISITOR_HEADER]).toBeUndefined()
    expect(app({ [VISITOR_HEADER]: 'forged' }, { visitor: 'signed' })[VISITOR_HEADER]).toBe('signed')
  })

  test("the pass is taken out of the cookies, wherever it stands and however often, and the app's stay as they are", () => {
    expect(cookiesForApp(`a=1; ${PASS}=secret; b="x; y=2`, PASS)).toBe('a=1; b="x; y=2')
    expect(cookiesForApp(`${PASS}=secret`, PASS)).toBeNull()
    expect(cookiesForApp(`${PASS}=one;${PASS}=two; c=3`, PASS)).toBe('c=3')
    expect(cookiesForApp(` ${PASS} =secret; d=4`, PASS)).toBe('d=4')
    expect(cookiesForApp(`x=${PASS}=no; ${PASS}x=5`, PASS)).toBe(`x=${PASS}=no; ${PASS}x=5`)
    expect(cookiesForApp(null, PASS)).toBeNull()
    expect(app({ cookie: `${PASS}=secret` }).cookie).toBeUndefined()
  })

  test("its own origin is the app's, another one stays as it is, and with an origin no host is forwarded", () => {
    const own = app({ origin: ORIGIN, referer: `${ORIGIN}/a?b=1` })
    expect<unknown[]>([own.origin, own.referer, own['x-forwarded-host'], own['x-forwarded-proto']]).toEqual(['http://localhost:5173', 'http://localhost:5173/a?b=1', undefined, undefined])
    expect(app({ origin: 'https://elsewhere.test' }).origin).toBe('https://elsewhere.test')
    // the same letters at the beginning are another site
    expect(app({ referer: `${ORIGIN}.evil.test/` }).referer).toBeUndefined()
    expect(app({ referer: 'https://app.example.test/o/acme/agents' }).referer).toBeUndefined()
    expect(app({ referer: ORIGIN }).referer).toBe('http://localhost:5173')
  })

  test('the length of a body is told when it is a length', () => {
    expect(app({ 'content-length': '12' })['content-length']).toBe('12')
    for (const wrong of ['-1', '1e3', '1, 2', '0x10', '9'.repeat(16)]) expect(app({ 'content-length': wrong })['content-length']).toBeUndefined()
  })

  test('what the client between would add by itself is named, so that it is taken out again', () => {
    const got = app({})
    expect(got[PREVIEW_CALL_WITHOUT_HEADER]).toBe('accept, accept-encoding, user-agent')
    expect(got['accept-encoding']).toBe('identity')
    expect(app({ accept: '*/*', 'user-agent': 'B', 'accept-encoding': 'br' })[PREVIEW_CALL_WITHOUT_HEADER]).toBeUndefined()
  })

  test("a WebSocket's own handshake is written by our client", () => {
    const got = app({ 'sec-websocket-key': 'k', 'sec-websocket-version': '13', 'sec-websocket-extensions': 'permessage-deflate', 'sec-websocket-protocol': 'vite-hmr', 'content-length': '3', 'x-a': '1' }, { kind: 'socket' })
    expect(Object.keys(got).filter((name) => name.startsWith('sec-websocket') || name === 'content-length')).toEqual([])
    expect(got['x-a']).toBe('1')
  })
})

describe('to the visitor', () => {
  test("the app's own address becomes the preview's, on its port alone", () => {
    const all = (text: string) => addressesForVisitor(text, of)
    for (const host of ['localhost', '127.0.0.1', '0.0.0.0', '[::1]', '[::]', 'LOCALHOST']) expect(all(`http://${host}:5173/a`)).toBe(`${ORIGIN}/a`)
    expect(all('ws://localhost:5173/hmr')).toBe('wss://brave-otter-41.previews.example.net/hmr')
    for (const other of ['http://localhost:51730/', 'http://localhost:3000/', 'http://localhost/', 'https://localhost.evil.test:5173/', 'http://notlocalhost:5173/']) expect(all(other)).toBe(other)
    expect(all("default-src 'self' http://localhost:5173 ws://localhost:5173; img-src https://cdn.test")).toBe(`default-src 'self' ${ORIGIN} wss://brave-otter-41.previews.example.net; img-src https://cdn.test`)
  })

  test('a redirect with the wrong scheme of the address is put right, and one to elsewhere stays', () => {
    const to = (location: string) => visitor([['location', location]]).get('location')
    expect(to('http://brave-otter-41.previews.example.net/login')).toBe(`${ORIGIN}/login`)
    expect(to('http://brave-otter-41.previews.example.net')).toBe(ORIGIN)
    expect(to('http://brave-otter-41.previews.example.net.evil.test/')).toBe('http://brave-otter-41.previews.example.net.evil.test/')
    expect(to('http://brave-otter-41.previews.example.net:8080/')).toBe('http://brave-otter-41.previews.example.net:8080/')
    expect(to('/login?next=http://localhost:5173/a')).toBe(`/login?next=${ORIGIN}/a`)
    expect(to('https://idp.example.test/authorize')).toBe('https://idp.example.test/authorize')
  })

  test('a cookie counts for this address alone, and none replaces the pass', () => {
    const cookie = (line: string) => cookieForVisitor(line, PASS)
    expect(cookie('sid=1; Path=/; Domain=.previews.example.net; HttpOnly; SameSite=Lax')).toBe('sid=1; Path=/; HttpOnly; SameSite=Lax')
    expect(cookie('sid=1;DOMAIN=x;Secure')).toBe('sid=1;Secure')
    expect(cookie('sid=1; domain ; Path=/')).toBe('sid=1; Path=/')
    // a value that looks like an attribute stays
    expect(cookie('domain=shop; Path=/')).toBe('domain=shop; Path=/')
    for (const name of [PASS, 'nexgile_preview', '__Secure-nexgile_preview', '__secure-nexgile_preview', ` ${PASS} `]) expect(cookie(`${name}=x; Path=/`)).toBeNull()
    expect(cookie(`${PASS}`)).toBeNull()
    // without a name of its own, its value alone comes back
    for (const line of [`=${PASS}=x`, ` = ${PASS}=x; Path=/`, '==nexgile_preview=x']) expect([line, cookie(line)]).toEqual([line, null])
    expect(cookie('=plain; Path=/')).toBe('=plain; Path=/')
    const both = visitor([['set-cookie', 'a=1; Domain=x'], ['set-cookie', `${PASS}=forged`], ['set-cookie', 'b=2']])
    expect(both.getSetCookie()).toEqual(['a=1', 'b=2'])
  })

  test('an app empties its own address and not the cookies of the whole site', () => {
    expect(clearForVisitor('"cookies"')).toBeNull()
    expect(clearForVisitor('"*"')).toBe('"cache", "storage"')
    expect(clearForVisitor('"cache", "cookies", "storage", "executionContexts"')).toBe('"cache", "storage"')
    expect(clearForVisitor('nonsense')).toBeNull()
    expect(visitor([['clear-site-data', '"Cookies"']]).has('clear-site-data')).toBe(false)
  })

  test('what counts beyond the address is not given on', () => {
    const got = visitor([['alt-svc', 'h3=":443"'], ['strict-transport-security', 'max-age=1; includeSubDomains'], ['nel', '{}'], ['x-nexgile-anything', '1'], ['connection', 'close'], ['transfer-encoding', 'chunked'], ['cdn-cache-control', 'public, max-age=99'], ['x-frame-options', 'DENY'], ['content-type', 'text/html']])
    expect(Object.fromEntries(got)).toEqual({ 'x-frame-options': 'DENY', 'content-type': 'text/html', 'origin-agent-cluster': '?1', 'cdn-cache-control': 'no-store' })
  })
})

describe('who sent it', () => {
  const from = (headers: Record<string, string>, method = 'GET') => isFromElsewhere({ method, headers: new Headers(headers) }, ORIGIN)
  test('its own pages, a typed address and a followed link are let through', () => {
    expect(from({})).toBe(false)
    expect(from({ 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })).toBe(false)
    expect(from({ origin: ORIGIN, 'sec-fetch-site': 'same-origin' }, 'POST')).toBe(false)
    expect(from({ 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })).toBe(false)
    expect(from({ 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })).toBe(false)
  })
  test('another page of the same site or any other cannot ask, send, frame or connect', () => {
    expect(from({ origin: 'https://calm-fox-12.previews.example.net' }, 'POST')).toBe(true)
    expect(from({ origin: 'null' })).toBe(true)
    expect(from({ origin: ORIGIN.toUpperCase() })).toBe(true)
    for (const site of ['same-site', 'cross-site']) {
      expect(from({ 'sec-fetch-site': site, 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' })).toBe(true)
      expect(from({ 'sec-fetch-site': site, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' })).toBe(true)
      expect(from({ 'sec-fetch-site': site, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }, 'POST')).toBe(true)
      expect(from({ 'sec-fetch-site': site, 'sec-fetch-mode': 'websocket' })).toBe(true)
    }
  })
})
