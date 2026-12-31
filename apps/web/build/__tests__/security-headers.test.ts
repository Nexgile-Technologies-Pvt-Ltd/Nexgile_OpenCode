/**
 * The app page's policy and headers (WEB-10 steps 1 to 3, build/security-headers.ts).
 */
import { describe, expect, test } from 'bun:test'
import {
  ASSET_CACHE_CONTROL,
  devHeadersForPath,
  DICTATION_ENGINE_HEADERS,
  DICTATION_ENGINE_PAGE,
  headerPatternMatches,
  headersForPath,
  HSTS,
  sentryOriginOf,
  webContentSecurityPolicy,
  webHeadersTable,
  webPermissionsPolicy,
  webSecurityHeaders,
  type WebSecurityOptions,
} from '../security-headers'

const HASH = 'sha256-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789+/abcde='
const base: WebSecurityOptions = { framesOrigin: 'https://frames.example.com', inlineScriptHashes: [HASH], production: true }

/** The policy as directive → sources. */
function directives(csp: string): Map<string, string[]> {
  return new Map(csp.split('; ').map(part => {
    const [name, ...sources] = part.split(' ')
    return [name!, sources]
  }))
}

describe('webContentSecurityPolicy (production)', () => {
  const csp = directives(webContentSecurityPolicy(base))

  test('every directive of step 2, in its order', () => {
    expect([...csp.keys()]).toEqual([
      'default-src', 'script-src', 'style-src', 'img-src', 'font-src', 'connect-src', 'media-src', 'worker-src',
      'frame-src', 'object-src', 'base-uri', 'form-action', 'frame-ancestors', 'upgrade-insecure-requests',
    ])
    expect(csp.get('default-src')).toEqual(["'self'"])
    expect(csp.get('style-src')).toEqual(["'self'", "'unsafe-inline'", 'https://frames.example.com/kit/'])
    expect(csp.get('img-src')).toEqual(["'self'", 'data:', 'blob:', 'https:'])
    expect(csp.get('font-src')).toEqual(["'self'", 'data:', 'https://frames.example.com/kit/'])
    expect(csp.get('connect-src')).toEqual(["'self'", 'https://frames.example.com/kit/'])
    expect(csp.get('media-src')).toEqual(["'self'", 'data:', 'blob:'])
    expect(csp.get('worker-src')).toEqual(["'self'", 'blob:'])
    // 'self' is the page of the speech model; every other page of ours refuses to be framed (EVR-3)
    expect(csp.get('frame-src')).toEqual(['https://frames.example.com', "'self'"])
    expect(csp.get('object-src')).toEqual(["'none'"])
    expect(csp.get('base-uri')).toEqual(["'none'"])
    expect(csp.get('form-action')).toEqual(["'self'"])
    expect(csp.get('frame-ancestors')).toEqual(["'none'"])
  })

  test('script-src: self, WebAssembly and the hashes; no inline script, no eval', () => {
    expect(csp.get('script-src')).toEqual(["'self'", "'wasm-unsafe-eval'", `'${HASH}'`])
    expect(csp.get('script-src')).not.toContain("'unsafe-inline'")
    expect(csp.get('script-src')).not.toContain("'unsafe-eval'")
  })

  test('a quoted hash stays as it is; anything that is not a hash is refused', () => {
    expect(webContentSecurityPolicy({ ...base, inlineScriptHashes: [`'${HASH}'`] })).toContain(`'${HASH}'`)
    expect(() => webContentSecurityPolicy({ ...base, inlineScriptHashes: ["'unsafe-inline'"] })).toThrow('Not a CSP hash source')
    expect(() => webContentSecurityPolicy({ ...base, inlineScriptHashes: ['sha256-x; script-src *'] })).toThrow('Not a CSP hash source')
  })

  test('the Sentry origin is in connect-src only when set', () => {
    expect(webContentSecurityPolicy(base)).not.toContain('sentry')
    const withSentry = directives(webContentSecurityPolicy({ ...base, sentryOrigin: 'https://o1.ingest.sentry.io' }))
    expect(withSentry.get('connect-src')).toEqual(["'self'", 'https://frames.example.com/kit/', 'https://o1.ingest.sentry.io'])
  })

  test('object storage goes into img-src, media-src and connect-src only when set (WEB-14, EDT-3; http in the local stack)', () => {
    const withObjects = directives(webContentSecurityPolicy({ ...base, objectStorageOrigin: 'http://127.0.0.1:9500' }))
    expect(withObjects.get('img-src')).toEqual(["'self'", 'data:', 'blob:', 'https:', 'http://127.0.0.1:9500'])
    expect(withObjects.get('media-src')).toEqual(["'self'", 'data:', 'blob:', 'http://127.0.0.1:9500'])
    expect(withObjects.get('connect-src')).toContain('http://127.0.0.1:9500')
    expect(withObjects.get('frame-src')).not.toContain('http://127.0.0.1:9500')
  })

  test('upgrade-insecure-requests only in production', () => {
    expect(webContentSecurityPolicy({ ...base, production: false, framesOrigin: 'http://127.0.0.1:5181' })).not.toContain('upgrade-insecure-requests')
  })

  test('an origin with a path, a query or another scheme is refused', () => {
    for (const framesOrigin of ['https://frames.example.com/x', 'javascript:alert(1)', 'frames.example.com', "https://a.example; script-src 'unsafe-inline'"]) {
      expect(() => webContentSecurityPolicy({ ...base, framesOrigin })).toThrow('framesOrigin')
    }
    expect(() => webContentSecurityPolicy({ ...base, sentryOrigin: 'https://o1.ingest.sentry.io/api/2' })).toThrow('sentryOrigin')
    expect(webContentSecurityPolicy({ ...base, framesOrigin: 'https://frames.example.com/' })).toContain("frame-src https://frames.example.com 'self';")
  })
})

describe('the development policy', () => {
  const dev = webContentSecurityPolicy({ ...base, framesOrigin: 'http://127.0.0.1:5181', production: false, dev: true })

  test("adds 'unsafe-inline' 'unsafe-eval' and ws:, and no hash (a hash would switch 'unsafe-inline' off)", () => {
    const parsed = directives(dev)
    expect(parsed.get('script-src')).toEqual(["'self'", "'unsafe-inline'", "'unsafe-eval'", "'wasm-unsafe-eval'"])
    expect(parsed.get('connect-src')).toEqual(["'self'", 'http://127.0.0.1:5181/kit/', 'ws:'])
    expect(dev).not.toContain(HASH)
  })

  test('differs from the production one, and never goes into _headers.json', () => {
    expect(dev).not.toBe(webContentSecurityPolicy({ ...base, framesOrigin: 'http://127.0.0.1:5181', production: false }))
    expect(() => webHeadersTable({ ...base, dev: true })).toThrow('never written')
  })

  test('has neither HSTS nor upgrade-insecure-requests even when asked for production', () => {
    const headers = webSecurityHeaders({ ...base, dev: true })
    expect(headers['Strict-Transport-Security']).toBeUndefined()
    expect(headers['Content-Security-Policy']).not.toContain('upgrade-insecure-requests')
  })
})

describe('webSecurityHeaders', () => {
  test('the document headers of step 3', () => {
    const headers = webSecurityHeaders(base)
    expect(headers).toEqual({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Strict-Transport-Security': HSTS,
      'Content-Security-Policy': webContentSecurityPolicy(base),
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': webPermissionsPolicy(),
      'Cache-Control': 'no-cache',
    })
    expect(HSTS).toBe('max-age=31536000; includeSubDomains')
  })

  test('HSTS only in production; never a Set-Cookie', () => {
    expect(webSecurityHeaders({ ...base, production: false })['Strict-Transport-Security']).toBeUndefined()
    for (const headers of [webSecurityHeaders(base), ...Object.values(webHeadersTable(base))]) {
      expect(Object.keys(headers).map(name => name.toLowerCase())).not.toContain('set-cookie')
    }
  })

  test('Permissions-Policy: the powerful features off, the ones the app uses for itself', () => {
    const features = new Map(webPermissionsPolicy().split(', ').map(entry => entry.split('=') as [string, string]))
    for (const off of ['camera', 'geolocation', 'payment', 'usb', 'serial', 'hid', 'bluetooth', 'midi', 'display-capture']) expect(features.get(off)).toBe('()')
    for (const self of ['microphone', 'clipboard-read', 'clipboard-write', 'fullscreen']) expect(features.get(self)).toBe('(self)')
  })

  test('the editor of a workspace may be framed, copy, paste and fill the screen, below the address of the previews only (SHW-6)', () => {
    const headers = webSecurityHeaders({ ...base, previewsAddress: 'https://previews.example.net' })
    expect(directives(headers['Content-Security-Policy']!).get('frame-src')).toEqual(['https://frames.example.com', "'self'", 'https://*.previews.example.net'])
    const features = new Map(headers['Permissions-Policy']!.split(', ').map(entry => entry.split('=') as [string, string]))
    for (const both of ['clipboard-read', 'clipboard-write', 'fullscreen']) expect(features.get(both)).toBe('(self "https://*.previews.example.net")')
    for (const [feature, value] of features) if (!/^(clipboard|fullscreen)/.test(feature)) expect(value, feature).not.toContain('previews')
    // everything else stays as it is without previews
    expect(headers['Content-Security-Policy']!.replace(' https://*.previews.example.net', '')).toBe(webContentSecurityPolicy(base))
    expect(directives(webContentSecurityPolicy({ ...base, previewsAddress: 'http://previews.localhost:4100' })).get('frame-src')).toContain('http://*.previews.localhost:4100')
    for (const previewsAddress of ['previews.example.net', 'https://previews.example.net/x', "https://a.example; script-src 'unsafe-inline'"]) {
      expect(() => webSecurityHeaders({ ...base, previewsAddress })).toThrow('previewsAddress')
    }
  })
})

describe('_headers.json and how a path reads it', () => {
  const table = webHeadersTable(base)

  test('/* has the document headers, /assets/* replaces Cache-Control', () => {
    expect(Object.keys(table)).toEqual(['/*', '/assets/*', '/button/*', '/dictation-engine.html', '/assets/speech-model.worker-*', '/assets/ort-wasm-simd-threaded.asyncify-*'])
    // all that the CDNs of Azure and Google Cloud can match, which refuse to be set up with anything else
    for (const pattern of Object.keys(table)) expect(pattern.replace(/\*$/, ''), pattern).not.toContain('*')
    expect(table['/assets/*']).toEqual({ 'Cache-Control': ASSET_CACHE_CONTROL })
    expect(ASSET_CACHE_CONTROL).toBe('public, max-age=31536000, immutable')
  })

  test('a shell route and index.html get the document headers; an asset the same with its immutable cache', () => {
    for (const path of ['/', '/index.html', '/o/acme/agents/w/123', '/sign-in']) {
      expect(headersForPath(table, path)).toEqual(webSecurityHeaders(base))
    }
    const asset = headersForPath(table, '/assets/index-abc123.js')
    expect(asset['Cache-Control']).toBe(ASSET_CACHE_CONTROL)
    // A worker from /assets/ gets the policy from its own response
    expect(asset['Content-Security-Policy']).toBe(webContentSecurityPolicy(base))
    expect(asset['X-Content-Type-Options']).toBe('nosniff')
    expect(asset['Access-Control-Allow-Origin']).toBeUndefined()
  })

  test("the feedback button's files, and nothing else, are for any page (BTN-2)", () => {
    const button = headersForPath(table, '/button/feedback-1.0.0.js')
    expect(button).toMatchObject({ 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': ASSET_CACHE_CONTROL, 'X-Content-Type-Options': 'nosniff' })
    // no credentials with it: `*` and this one never go together
    expect(button['Access-Control-Allow-Credentials']).toBeUndefined()
    for (const path of ['/button', '/buttons/feedback-1.0.0.js', '/assets/button/x.js', '/index.html', '/o/acme/button/feedback-1.0.0.js']) {
      expect(headersForPath(table, path)['Access-Control-Allow-Origin'], path).toBeUndefined()
      expect(headersForPath(table, path)['Cross-Origin-Resource-Policy'], path).toBe('same-origin')
    }
  })

  test('the page of the speech model and its scripts are isolated from other sites; only this page can be framed, only by us, and it reaches nobody else (EVR-3)', () => {
    const page = headersForPath(table, DICTATION_ENGINE_PAGE)
    expect(page).toMatchObject({ 'Document-Isolation-Policy': 'isolate-and-require-corp', 'X-Frame-Options': 'SAMEORIGIN', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' })
    const csp = directives(page['Content-Security-Policy']!)
    expect(csp.get('default-src')).toEqual(["'none'"])
    expect(csp.get('connect-src')).toEqual(["'self'"])
    expect(csp.get('script-src')).toEqual(["'self'", "'wasm-unsafe-eval'"])
    expect(csp.get('frame-ancestors')).toEqual(["'self'"])
    for (const script of ['/assets/speech-model.worker-Ab1.js', '/assets/ort-wasm-simd-threaded.asyncify-Ab1.mjs']) {
      expect(headersForPath(table, script), script).toMatchObject({ 'Document-Isolation-Policy': 'isolate-and-require-corp', 'Cache-Control': ASSET_CACHE_CONTROL })
    }
    for (const path of ['/', '/index.html', '/sign-in', '/assets/index-abc123.js', '/dictation-engine.html/x']) {
      expect(headersForPath(table, path)['Document-Isolation-Policy'], path).toBeUndefined()
      expect(headersForPath(table, path)['X-Frame-Options'], path).toBe('DENY')
    }
    expect(devHeadersForPath(DICTATION_ENGINE_PAGE)).toEqual({ ...DICTATION_ENGINE_HEADERS })
    expect(devHeadersForPath('/@fs/app/speech-model.worker.ts')).toEqual({ 'Document-Isolation-Policy': 'isolate-and-require-corp' })
    expect(devHeadersForPath('/src/main.tsx')).toEqual({})
  })

  test('patterns: * matches any run of characters, the rest is literal, the whole path must match', () => {
    expect(headerPatternMatches('/assets/*', '/assets/a/b.js')).toBe(true)
    expect(headerPatternMatches('/assets/*', '/assetsx/a.js')).toBe(false)
    expect(headerPatternMatches('/kit/fonts.css', '/kit/fontsXcss')).toBe(false)
    expect(headerPatternMatches('/frame.html', '/frame.html/x')).toBe(false)
  })

  test('a later pattern replaces an earlier value whatever the case of its name', () => {
    expect(headersForPath({ '/*': { 'Cache-Control': 'no-cache', A: '1' }, '/x/*': { 'cache-control': 'immutable' } }, '/x/y')).toEqual({ 'cache-control': 'immutable', A: '1' })
  })
})

describe('sentryOriginOf', () => {
  test('the origin of a DSN, without its key; nothing when unset', () => {
    expect(sentryOriginOf('https://abc123@o42.ingest.sentry.io/7')).toBe('https://o42.ingest.sentry.io')
    expect(sentryOriginOf(undefined)).toBeUndefined()
    expect(sentryOriginOf('  ')).toBeUndefined()
  })

  test('refuses a value that is not an http(s) URL, without repeating it', () => {
    expect(() => sentryOriginOf('not a dsn')).toThrow('NEXGILE_WEB_PUBLIC_SENTRY_DSN is not a URL')
    expect(() => sentryOriginOf('javascript:alert(1)')).toThrow('not an http(s) URL')
  })
})
