/**
 * WEB-11 step 3: the console and request guards, with stand-in pages (the e2e harness checks them
 * in the three browsers). A console error or uncaught exception fails with its text; an allowed one
 * passes; WebKit's viewport note is allowed everywhere; a request to another site fails naming the
 * origin and the address; allowed origins, the web app's WebSocket and data: or blob: addresses pass.
 */
import { describe, expect, it } from 'bun:test'
import { EventEmitter } from 'node:events'
import { ConsoleGuard, CSP_LISTENER_SCRIPT, CSP_VIOLATION_BINDING, CspGuard, DEFAULT_CONSOLE_ALLOW, defaultAllowedOrigins, NIGHTLY_GITHUB_ORIGINS, RequestGuard, type CspViolation } from '../guards.ts'
import { stackFromEnv } from '../stack.ts'

const message = (type: string, text: string, url?: string) => ({ type: () => type, text: () => text, location: () => ({ url }) })
const request = (url: string, method = 'GET') => ({ url: () => url, method: () => method })

function page(): EventEmitter & { on: any } {
  return new EventEmitter() as EventEmitter & { on: any }
}

describe('ConsoleGuard', () => {
  it('fails on a console.error and an uncaught exception, naming each', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('console', message('log', 'just a log'))
    p.emit('console', message('warning', 'a warning'))
    p.emit('console', message('error', 'Something broke', 'http://localhost:5180/src/app.tsx'))
    p.emit('pageerror', new TypeError('x is undefined'))
    p.emit('pageerror', new Error('Unhandled promise rejection: nope'))
    expect(guard.problems().map(x => `${x.kind}: ${x.text}`)).toEqual(['console.error: Something broke', 'uncaught: TypeError: x is undefined', 'uncaught: Unhandled promise rejection: nope'])
    expect(() => guard.check()).toThrow('consoleGuard: the page logged 3 errors this test does not allow')
    try {
      guard.check()
    } catch (error) {
      const text = (error as Error).message
      expect(text).toContain('console.error: Something broke (http://localhost:5180/src/app.tsx)')
      expect(text).toContain('uncaught: TypeError: x is undefined')
    }
  })

  it('passes what the test allows, by text, expression or the address it names', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('console', message('error', 'an expected failure: 409'))
    p.emit('console', message('error', 'Failed to load resource: net::ERR_FAILED', 'https://example.com/allowed'))
    p.emit('console', message('error', 'Code 42 happened'))
    guard.allow('expected failure')
    guard.allow('https://example.com/allowed')
    guard.allow(/^Code \d+ happened$/)
    expect(guard.problems()).toEqual([])
    expect(() => guard.check()).not.toThrow()
    expect(guard.seen).toHaveLength(3)
  })

  it('allows the browser\'s note about the signed-out 401 of GET /api/v1/me, and only that one', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    const note = 'Failed to load resource: the server responded with a status of 401 (Unauthorized)'
    p.emit('console', message('error', note, 'http://localhost:5180/api/v1/me'))
    expect(guard.problems()).toEqual([])
    // Another address, another status, or the app's own words about it still fail
    p.emit('console', message('error', note, 'http://localhost:5180/api/v1/me/sessions'))
    p.emit('console', message('error', 'Failed to load resource: the server responded with a status of 500 (Internal Server Error)', 'http://localhost:5180/api/v1/me'))
    p.emit('console', message('error', '401 from /api/v1/me'))
    expect(guard.problems()).toHaveLength(3)
  })

  it('allows the browser\'s note about the 403 of GET /api/v1/me before the acceptance screen (OPS-14), and only there', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    const note = 'Failed to load resource: the server responded with a status of 403 (Forbidden)'
    p.emit('console', message('error', note, 'http://localhost:5180/api/v1/me'))
    expect(guard.problems()).toEqual([])
    // A 403 of another route is still a problem
    p.emit('console', message('error', note, 'http://localhost:5180/api/v1/orgs'))
    expect(guard.problems()).toHaveLength(1)
  })

  it('allows WebKit\'s report of a cancelled same-origin platform call, not of another site', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('pageerror', new Error('Fetch API cannot load http://localhost:5180/api/v1/me due to access control checks.'))
    p.emit('pageerror', new Error('Fetch API cannot load http: /localhost:5180/api/v1/me/current-org due to access control checks.'))
    expect(guard.problems()).toEqual([])
    p.emit('pageerror', new Error('Fetch API cannot load https://evil.example/api/v1/me due to access control checks.'))
    p.emit('pageerror', new Error('Fetch API cannot load http://localhost:5180/assets/app.js due to access control checks.'))
    expect(guard.problems()).toHaveLength(2)
  })

  it('allows Firefox\'s report of a lazily loaded app module a navigation cancelled, not of another site\'s or another error', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    const cancelled = (url: string) => Object.assign(new TypeError(`error loading dynamically imported module: ${url}`), { name: 'TypeError' })
    p.emit('pageerror', cancelled('http://localhost:5180/pages/SignInPage.tsx'))
    p.emit('pageerror', cancelled('http://127.0.0.1:5180/settings/format.ts'))
    expect(guard.problems()).toEqual([])
    p.emit('pageerror', cancelled('https://evil.example/x.js'))
    // Chromium's words for an import that really failed
    p.emit('pageerror', Object.assign(new TypeError('Failed to fetch dynamically imported module: http://localhost:5180/pages/SignInPage.tsx'), { name: 'TypeError' }))
    p.emit('pageerror', new TypeError('error loading dynamically imported module: http://localhost:5180/x.ts and then the app threw'))
    expect(guard.problems()).toHaveLength(3)
  })

  it('allows WebKit\'s note about the viewport key interactive-widget in every test', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('console', message('error', 'Viewport argument key "interactive-widget" not recognized and ignored.'))
    expect(guard.problems()).toEqual([])
    expect(DEFAULT_CONSOLE_ALLOW.every(a => a.reason.length > 0)).toBe(true)
    // Only that exact note: another viewport error still fails
    p.emit('console', message('error', 'Viewport argument key "width" not recognized and ignored.'))
    expect(guard.problems()).toHaveLength(1)
  })

  it('allows the browser\'s ResizeObserver loop report, and only that one', () => {
    const p = page()
    const guard = new ConsoleGuard().attach(p)
    p.emit('pageerror', new Error('ResizeObserver loop completed with undelivered notifications.'))
    p.emit('pageerror', new Error('ResizeObserver loop limit exceeded'))
    expect(guard.problems()).toEqual([])
    p.emit('pageerror', new Error('ResizeObserver loop completed with undelivered notifications. And then the app threw'))
    expect(guard.problems()).toHaveLength(1)
  })
})

describe('RequestGuard', () => {
  const allowed = ['http://localhost:5180', 'http://127.0.0.1:5181', 'http://127.0.0.1:9400/']

  it('fails on a request to another site, naming the origin and the address', () => {
    const c = page()
    const guard = new RequestGuard(allowed).attach(c)
    c.emit('request', request('http://localhost:5180/api/v1/me'))
    c.emit('request', request('https://example.com/ping?x=1', 'POST'))
    c.emit('request', request('https://example.com/other'))
    c.emit('request', request('https://fonts.example.net/a.woff2'))
    expect(guard.refused()).toEqual(['https://example.com/ping?x=1', 'https://example.com/other', 'https://fonts.example.net/a.woff2'])
    expect(() => guard.check()).toThrow('requestGuard: the page requested https://example.com, https://fonts.example.net, which are not the web app')
    expect(guard.requests).toContain('POST https://example.com/ping?x=1')
  })

  it('passes the allowed origins, the web app\'s WebSocket, data:, blob: and about: addresses', () => {
    const c = page()
    const guard = new RequestGuard(allowed).attach(c)
    for (const url of ['http://localhost:5180/', 'ws://localhost:5180/?token=abc', 'http://127.0.0.1:5181/frame.html#id=1', 'http://127.0.0.1:9400/authorize?x', 'data:image/png;base64,AA', 'blob:http://localhost:5180/1-2', 'about:blank']) c.emit('request', request(url))
    expect(guard.refused()).toEqual([])
    expect(() => guard.check()).not.toThrow()
  })

  it('an origin the test allows later still passes, and only that origin', () => {
    const c = page()
    const guard = new RequestGuard(allowed).attach(c)
    c.emit('request', request('http://127.0.0.1:4110/apps/nexgile-dev/installations/new'))
    c.emit('request', request('http://127.0.0.1:4111/x'))
    guard.allow('http://127.0.0.1:4110/anything')
    expect(guard.refused()).toEqual(['http://127.0.0.1:4111/x'])
    // 127.0.0.1 and localhost are different origins
    expect(guard.isAllowed('http://127.0.0.1:5180/')).toBe(false)
  })

  it('names at most 20 addresses and counts the rest', () => {
    const c = page()
    const guard = new RequestGuard(allowed).attach(c)
    for (let i = 0; i < 25; i++) c.emit('request', request(`https://example.com/${i}`))
    expect(() => guard.check()).toThrow('… and 5 more')
  })
})

describe('defaultAllowedOrigins', () => {
  const stack = stackFromEnv({})

  it('allows the web app, frames, sign-in and the stack origins journeys open on purpose, as origins', () => {
    const origins = defaultAllowedOrigins(stack, {})
    expect(origins).toEqual(['http://localhost:5180', 'http://127.0.0.1:5181', 'http://127.0.0.1:9400', 'http://127.0.0.1:4110', 'http://127.0.0.1:9500', 'http://127.0.0.1:4130'])
    // The fake model is the runner's, never the page's
    expect(origins).not.toContain('http://127.0.0.1:4120')
    for (const origin of NIGHTLY_GITHUB_ORIGINS) expect(origins).not.toContain(origin)
  })

  it('adds GitHub\'s pages in a nightly run only, and NEXGILE_E2E_ALLOWED_ORIGINS once each', () => {
    const nightly = defaultAllowedOrigins(stack, { NEXGILE_E2E_NIGHTLY: '1', NEXGILE_E2E_ALLOWED_ORIGINS: ' https://cdn.example.test/x , ,http://localhost:5180' })
    expect(nightly).toContain('https://github.com')
    expect(nightly).toContain('https://github.githubassets.com')
    expect(nightly).toContain('https://cdn.example.test')
    expect(nightly.filter(o => o === 'http://localhost:5180')).toHaveLength(1)
    expect(defaultAllowedOrigins(stack, { NEXGILE_E2E_NIGHTLY: 'true' })).not.toContain('https://github.com')
  })

  it('a RequestGuard with them passes a signed object-store download and refuses github.com outside nightly runs', () => {
    const c = page()
    const guard = new RequestGuard(defaultAllowedOrigins(stack, {})).attach(c)
    c.emit('request', request('http://127.0.0.1:9500/nexgile-dev/uploads/a.png?X-Amz-Signature=abc'))
    c.emit('request', request('https://github.com/login'))
    expect(guard.refused()).toEqual(['https://github.com/login'])
  })
})

describe('CspGuard (WEB-10)', () => {
  function fakeContext() {
    let report: ((source: unknown, violation: CspViolation) => void) | null = null
    const scripts: string[] = []
    return {
      scripts,
      report: (violation: CspViolation) => report!(null, violation),
      source: {
        exposeBinding: async (name: string, callback: (source: unknown, violation: CspViolation) => void) => {
          expect(name).toBe(CSP_VIOLATION_BINDING)
          report = callback
        },
        addInitScript: async (script: string) => {
          scripts.push(script)
        },
      },
    }
  }
  const at = (page: string, directive: string, blocked: string): CspViolation => ({ directive, blocked, page })

  it('installs the listener in every document and records what it reports', async () => {
    const context = fakeContext()
    const guard = await new CspGuard('http://localhost:5180').attach(context.source)
    expect(context.scripts).toEqual([CSP_LISTENER_SCRIPT])
    expect(CSP_LISTENER_SCRIPT).toContain("addEventListener('securitypolicyviolation'")
    context.report(at('http://localhost:5180/sign-in', 'connect-src', 'https://example.com'))
    expect(guard.seen).toHaveLength(1)
    expect(() => guard.check()).toThrow(/cspGuard: the web app broke its own Content-Security-Policy once[\s\S]*connect-src blocked https:\/\/example\.com/)
  })

  it("counts only the app's own documents: an artifact frame's policy is the frame's", async () => {
    const context = fakeContext()
    const guard = await new CspGuard('http://localhost:5180').attach(context.source)
    context.report(at('http://127.0.0.1:5181/frame.html', 'connect-src', 'https://example.com'))
    context.report(at('about:blank', 'img-src', 'https://x'))
    expect(guard.problems()).toEqual([])
    expect(() => guard.check()).not.toThrow()
  })

  it('lets through what a test allows, matched on directive and address', async () => {
    const context = fakeContext()
    const guard = await new CspGuard('http://localhost:5180').attach(context.source)
    context.report(at('http://localhost:5180/sign-in', 'script-src', 'eval'))
    context.report(at('http://localhost:5180/sign-in', 'connect-src', 'https://example.com/x'))
    guard.allow(/^script-src\S* eval$/)
    expect(guard.problems().map(v => v.directive)).toEqual(['connect-src'])
    guard.allow('connect-src https://example.com')
    expect(() => guard.check()).not.toThrow()
  })
})
