/**
 * RUN-17: the network's second look at requests (`BrowserNetwork.screen`) and each chat's own proxy user
 * (`BrowserNetwork.contextProxy`), on real Chromium.
 *
 * Two sites on 127.0.0.1 stand for a public page and a dev server: the screen in this file treats a request for the
 * dev server whose `Origin` or `Referer` is not the dev server itself as another origin's, which is the shape of the
 * runner's rule (apps/cloud-runner `dev-server-ports.ts`) without its names. Then a recording proxy shows which
 * user each chat's browser context gives it.
 *
 * Chromium's sandbox is asked for as in `manager.integration.test.ts`; without a Chromium for this Playwright the
 * file is skipped with the reason.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type LaunchOptions } from 'playwright-core'
import { setTryOutBrowsing } from '@nexgile/server-core/browser/try-out-sessions'
import { startEgressProxy, type EgressProxy } from '@nexgile/shared/sandbox/egress-proxy'
import { keepBunChildPipes } from '../chromium'
import { HeadlessBrowserPaneManager } from '../manager'
import { loopbackOnlyNetwork, proxiedNetwork, type BrowserNetwork, type BrowserRequestFacts } from '../network'
import type { SitePolicySource } from '../site-policy'

async function probeChromium(): Promise<{ available: boolean; sandbox: boolean; reason?: string }> {
  // browser-host serves the cloud runner, whose Chromium is the Linux image's; off Linux a launch under Bun can
  // wait out playwright-core's 3-minute timeout (twice for the sandbox fallback) before failing
  if (process.platform !== 'linux') return { available: false, sandbox: false, reason: 'Linux only (the cloud runner image)' }
  try {
    const browser = await chromium.launch({ headless: true, chromiumSandbox: true })
    await browser.close()
    return { available: true, sandbox: true }
  } catch {
    try {
      const browser = await chromium.launch({ headless: true, chromiumSandbox: false })
      await browser.close()
      return { available: true, sandbox: false }
    } catch (error) {
      return { available: false, sandbox: false, reason: String((error as Error).message).split('\n')[0] }
    }
  }
}

keepBunChildPipes()
const probe = await probeChromium()
if (!probe.available) console.log(`[browser-host] request screen tests skipped: no Chromium for playwright-core here (${probe.reason})`)

const browsers: Browser[] = []
const launch = async (options: LaunchOptions): Promise<Browser> => {
  const browser = await chromium.launch({ ...options, chromiumSandbox: probe.sandbox && options.chromiumSandbox })
  browsers.push(browser)
  return browser
}

const sitePolicy: SitePolicySource = {
  settings: () => ({ allowList: [], blockList: [] }),
  settingsStamp: () => '',
  projectRules: () => ({ allow: [], block: [] }),
  projectStamp: () => '',
}

const REFUSED_PAGE = '<!doctype html><title>Refused</title><p>Nothing listens here.</p>'

async function waitFor<T>(read: () => Promise<T | null | undefined> | T | null | undefined, ms = 5_000): Promise<T> {
  const until = Date.now() + ms
  for (;;) {
    const value = await read()
    if (value) return value
    if (Date.now() > until) throw new Error('waited too long')
    await Bun.sleep(25)
  }
}

function html(body: string): Response {
  return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })
}

const describeChromium = probe.available ? describe : describe.skip

describeChromium('the network\'s second look and each chat\'s proxy user (RUN-17)', () => {
  let dev: ReturnType<typeof Bun.serve>
  let site: ReturnType<typeof Bun.serve>
  let devOrigin = ''
  let siteOrigin = ''
  /** What the dev server was asked for (path), and the WebSockets it took. */
  const devHits: string[] = []
  let devSockets = 0
  /** Every request the screen was shown, and those it answered. */
  const seen: BrowserRequestFacts[] = []
  const answered: BrowserRequestFacts[] = []
  let configDir = ''
  let manager: HeadlessBrowserPaneManager

  const screenedNetwork = (): BrowserNetwork => ({
    ...loopbackOnlyNetwork(),
    screen: {
      applies: url => url.hostname === '127.0.0.1' && url.port === String(dev.port),
      answer: (facts) => {
        seen.push(facts)
        const from = facts.kind === 'websocket' ? facts.pageUrl : (facts.headers.origin ?? facts.headers.referer ?? null)
        if (from === null || from === undefined || from === '' || new URL(from).origin === devOrigin) return null
        answered.push(facts)
        return { status: 502, contentType: 'text/html; charset=utf-8', body: REFUSED_PAGE }
      },
    },
  })

  beforeAll(() => {
    dev = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request, srv) {
        const url = new URL(request.url)
        if (url.pathname === '/ws') {
          devSockets++
          return srv.upgrade(request, { data: {} }) ? undefined : new Response('no upgrade', { status: 400 })
        }
        devHits.push(url.pathname)
        switch (url.pathname) {
          case '/': return html(`<title>Dev app</title><p id="status">dev</p><script>
            fetch('/api').then(r => r.json()).then(j => { document.getElementById('status').textContent = 'api ' + j.ok })
            const ws = new WebSocket('ws://' + location.host + '/ws'); ws.onopen = () => ws.send('ping'); ws.onmessage = e => { window.socket = String(e.data) }
          </script>`)
          case '/api': return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } })
          case '/pixel.gif': return new Response(Buffer.from('R0lGODlhAQABAAAAACw=', 'base64'), { headers: { 'content-type': 'image/gif' } })
          default: return new Response('not found', { status: 404 })
        }
      },
      websocket: { message(ws, message) { ws.send(`echo ${message}`) } },
    })
    devOrigin = `http://127.0.0.1:${dev.port}`
    site = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request) {
        const url = new URL(request.url)
        if (url.pathname === '/probe') {
          return html(`<title>Public page</title><img id="img" src="${devOrigin}/pixel.gif"><script>
            window.results = {}
            fetch('${devOrigin}/api').then(r => r.text().then(t => { window.results.cors = r.status + ' ' + t }), e => { window.results.cors = 'failed' })
            fetch('${devOrigin}/api', { mode: 'no-cors' }).then(r => { window.results.noCors = r.type }, () => { window.results.noCors = 'failed' })
            fetch('${devOrigin}/api', { method: 'POST', body: 'x', mode: 'no-cors' }).then(r => { window.results.post = r.type }, () => { window.results.post = 'failed' })
            document.getElementById('img').onload = () => { window.results.img = 'loaded' }
            document.getElementById('img').onerror = () => { window.results.img = 'error' }
            const ws = new WebSocket('ws://127.0.0.1:${dev.port}/ws')
            ws.onmessage = e => { window.results.ws = String(e.data) }
            ws.onerror = () => { window.results.wsError = true }
            ws.onclose = e => { window.results.ws = window.results.ws ?? ('closed ' + e.code) }
          </script>`)
        }
        return new Response('not found', { status: 404 })
      },
    })
    siteOrigin = `http://127.0.0.1:${site.port}`
    configDir = mkdtempSync(join(tmpdir(), 'browser-host-screen-'))
    manager = new HeadlessBrowserPaneManager({ configDir, network: screenedNetwork(), launch, sweep: false, sitePolicy })
  })

  afterAll(async () => {
    await manager?.shutdown()
    for (const browser of browsers) await browser.close().catch(() => {})
    dev?.stop(true)
    site?.stop(true)
    if (configDir) rmSync(configDir, { recursive: true, force: true })
  })

  test('a page on another origin reaches nothing of the dev server: fetch, no-cors, POST, image and WebSocket', async () => {
    devHits.length = 0
    devSockets = 0
    const id = await manager.createForSessionAsync('chat-public')
    await manager.navigate(id, `${siteOrigin}/probe`)
    const results = await waitFor(async () => {
      const value = await manager.evaluate(id, 'JSON.stringify(window.results)') as string
      const parsed = JSON.parse(value) as Record<string, unknown>
      return parsed.cors && parsed.noCors && parsed.post && parsed.img && parsed.ws ? parsed : null
    })
    // The screen's page is readable by the dev server's own origin only: the page cannot read it, and an opaque
    // answer is all no-cors gets
    expect(results.cors).toBe('failed')
    expect(results.noCors).toBe('opaque')
    expect(results.post).toBe('opaque')
    expect(results.img).toBe('error')
    expect(String(results.ws)).toMatch(/^closed /)
    expect(devHits).toEqual([])
    expect(devSockets).toBe(0)
    const mine = answered.filter(facts => facts.ownerSessionId === 'chat-public')
    expect(mine.some(facts => facts.kind === 'request' && facts.headers.origin === siteOrigin)).toBe(true)
    // An image sends no Origin: its Referer is the page
    expect(mine.some(facts => facts.kind === 'request' && facts.url.pathname === '/pixel.gif' && facts.headers.origin === undefined && String(facts.headers.referer).startsWith(siteOrigin))).toBe(true)
    expect(mine.some(facts => facts.kind === 'websocket' && facts.pageUrl === `${siteOrigin}/probe`)).toBe(true)
    manager.destroyForSession('chat-public')
  })

  test('the dev server\'s own page loads, and its requests and WebSocket reach it', async () => {
    devHits.length = 0
    devSockets = 0
    const id = await manager.createForSessionAsync('chat-dev')
    expect(await manager.navigate(id, `${devOrigin}/`)).toEqual({ url: `${devOrigin}/`, title: 'Dev app' })
    expect(await waitFor(async () => (await manager.evaluate(id, 'document.getElementById("status").textContent')) === 'api true')).toBe(true)
    expect(await waitFor(async () => (await manager.evaluate(id, 'window.socket ?? null')) as string | null)).toBe('echo ping')
    expect(devHits).toEqual(['/', '/api'])
    expect(devSockets).toBe(1)
    expect(answered.some(facts => facts.ownerSessionId === 'chat-dev')).toBe(false)
    // The navigation itself had neither header to go by
    expect(seen.some(facts => facts.ownerSessionId === 'chat-dev' && facts.url.pathname === '/' && facts.headers.origin === undefined && facts.headers.referer === undefined)).toBe(true)
    manager.destroyForSession('chat-dev')
  })

  test('requests the screen does not apply to are never shown to it', async () => {
    const before = seen.length
    const id = await manager.createForSessionAsync('chat-other')
    await manager.navigate(id, `${siteOrigin}/missing`)
    expect(seen.slice(before).filter(facts => facts.url.port === String(site.port))).toEqual([])
    manager.destroyForSession('chat-other')
  })

  test('a screen that throws lets the request go (the proxy still applies its own rule below the page)', async () => {
    const throwing = new HeadlessBrowserPaneManager({
      configDir,
      network: { ...loopbackOnlyNetwork(), screen: { applies: () => true, answer: () => { throw new Error('screen broke') } } },
      launch,
      sweep: false,
      sitePolicy,
    })
    try {
      devHits.length = 0
      const id = await throwing.createForSessionAsync('chat-throw')
      expect(await throwing.navigate(id, `${devOrigin}/`)).toEqual({ url: `${devOrigin}/`, title: 'Dev app' })
      expect(devHits[0]).toBe('/')
    } finally {
      await throwing.shutdown()
    }
  })

  test('a chat that tries a change out: the page, its pictures, calls and WebSockets stay inside the workspace (CWK-4)', async () => {
    const asked: string[] = []
    // Names that resolve to nothing: the block answers before a name is looked up
    const outside = 'http://outside.test'
    const app = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request) {
        const url = new URL(request.url)
        asked.push(url.pathname)
        if (url.pathname === '/away') return new Response(null, { status: 302, headers: { location: `${outside}/landing` } })
        if (url.pathname !== '/') return new Response('ok', { headers: { 'access-control-allow-origin': '*' } })
        return html(`<title>Shop</title><img id="img" src="${outside}/pixel.gif"><script>
          window.results = {}
          fetch('/inside').then(r => r.text()).then(t => { window.results.inside = t })
          fetch('${outside}/api', { mode: 'no-cors' }).then(() => { window.results.call = 'went out' }, () => { window.results.call = 'failed' })
          fetch('http://fonts.test/a.css', { mode: 'no-cors' }).then(() => { window.results.font = 'went out' }, () => { window.results.font = 'failed' })
          document.getElementById('img').onerror = () => { window.results.img = 'error' }
          const ws = new WebSocket('ws://outside.test/live')
          ws.onclose = e => { window.results.ws = 'closed ' + e.code }
        </script>`)
      },
    })
    const address = `http://127.0.0.1:${app.port}`
    const refused: string[] = []
    setTryOutBrowsing('trying', { appOwner: 'app', folder: configDir, address, sites: ['fonts.test'], production: [], made: new Map(), refused: host => { refused.push(host) } })
    const free = new HeadlessBrowserPaneManager({ configDir, network: { ...loopbackOnlyNetwork(), check: () => ({ allowed: true }) }, launch, sweep: false, sitePolicy })
    try {
      const id = await free.createForSessionAsync('trying')
      expect(await free.navigate(id, `${address}/`)).toMatchObject({ title: 'Shop' })
      const results = await waitFor(async () => {
        const value = JSON.parse(await free.evaluate(id, 'JSON.stringify(window.results)') as string) as Record<string, string>
        return value.inside && value.call && value.img && value.ws && value.font ? value : null
      })
      expect(results).toMatchObject({ inside: 'ok', call: 'failed', img: 'error' })
      expect(results.ws).toMatch(/^closed /)
      expect(refused.sort()).toEqual(['outside.test', 'outside.test', 'outside.test'])
      // A page outside, and a page of the application that sends there
      await expect(free.navigate(id, `${outside}/`)).rejects.toThrow('outside this workspace')
      await free.navigate(id, `${address}/away`).then(at => { expect(at.url).not.toContain('outside.test') }, () => {})
      expect(asked).toContain('/away')
      expect(refused.length).toBeGreaterThan(4)
    } finally {
      setTryOutBrowsing('trying', undefined)
      await free.shutdown()
      app.stop(true)
    }
  })

  describe('each chat\'s own proxy user', () => {
    let proxy: EgressProxy
    /** The user of every request the proxy took, with what it asked for. */
    const users: Array<{ user: string; target: string }> = []
    const PASSWORD = 'one-password-for-all'

    const userOf = (header: string | string[] | undefined): string | null => {
      const value = Array.isArray(header) ? header[0] : header
      const match = /^Basic (.+)$/.exec(value ?? '')
      if (!match) return null
      const decoded = Buffer.from(match[1]!, 'base64').toString('utf8')
      const colon = decoded.indexOf(':')
      return colon > 0 && decoded.slice(colon + 1) === PASSWORD ? decoded.slice(0, colon) : null
    }

    beforeAll(async () => {
      proxy = await startEgressProxy({ host: '127.0.0.1', port: 0 }, {
        authorize: (req) => {
          const user = userOf(req.headers['proxy-authorization'])
          if (user) users.push({ user, target: req.url ?? '' })
          return user !== null
        },
        isAllowed: host => host === '127.0.0.1',
        upstream: null,
      })
    })

    afterAll(async () => {
      await proxy?.close()
    })

    test('the browser\'s requests carry their chat\'s user, never the browser\'s own', async () => {
      const network = proxiedNetwork({
        server: `http://${proxy.address}`,
        username: 'chromium',
        password: PASSWORD,
        check: url => (url.hostname === '127.0.0.1' ? { allowed: true } : { allowed: false, reason: 'not_allowed', message: 'only 127.0.0.1' }),
        describe: () => 'recording proxy (tests)',
        contextUser: sessionId => `s-${sessionId}`,
      })
      const proxied = new HeadlessBrowserPaneManager({ configDir, network, launch, sweep: false, sitePolicy })
      try {
        users.length = 0
        const first = await proxied.createForSessionAsync('first')
        const second = await proxied.createForSessionAsync('second')
        expect(await proxied.navigate(first, `${devOrigin}/`)).toEqual({ url: `${devOrigin}/`, title: 'Dev app' })
        expect(await proxied.navigate(second, `${siteOrigin}/missing`)).toMatchObject({ url: `${siteOrigin}/missing` })
        await waitFor(() => users.some(entry => entry.user === 's-first' && entry.target.endsWith('/api')))
        // The dev app's page, its fetch and its WebSocket (a CONNECT to host:port) all carry the first chat's user
        await waitFor(() => users.some(entry => entry.user === 's-first' && !entry.target.startsWith('http')))
        const firstTargets = users.filter(entry => entry.user === 's-first').map(entry => entry.target).sort()
        const secondTargets = users.filter(entry => entry.user === 's-second').map(entry => entry.target)
        expect(firstTargets).toEqual([`${devOrigin}/`, `${devOrigin}/api`, `127.0.0.1:${dev.port}`].sort())
        expect(secondTargets).toEqual([`${siteOrigin}/missing`])
        expect(users.filter(entry => entry.user === 'chromium').map(entry => entry.target)).toEqual([])
      } finally {
        await proxied.shutdown()
      }
    })

    // Playwright keeps the proxy's login as the page's own, and gave it to every server that asked for one
    // (#1267, patches/playwright-core@1.63.0.patch: only the proxy's own question gets it)
    test('a website that asks for a sign-in never gets the proxy\'s login', async () => {
      const given: Array<string | null> = []
      const site = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: (req) => {
          given.push(req.headers.get('authorization'))
          return new Response('<title>Sign in first</title>', {
            status: 401,
            headers: { 'content-type': 'text/html', 'www-authenticate': 'Basic realm="Shop"' },
          })
        },
      })
      const network = proxiedNetwork({
        server: `http://${proxy.address}`,
        username: 'chromium',
        password: PASSWORD,
        check: () => ({ allowed: true }),
        describe: () => 'recording proxy (tests)',
        contextUser: sessionId => `s-${sessionId}`,
      })
      const proxied = new HeadlessBrowserPaneManager({ configDir, network, launch, sweep: false, sitePolicy })
      try {
        users.length = 0
        const id = await proxied.createForSessionAsync('asked')
        // The first page signs in to the proxy: from the next one on, a question can only be the website's
        expect(await proxied.navigate(id, `${devOrigin}/`)).toMatchObject({ title: 'Dev app' })
        expect(await proxied.navigate(id, `http://127.0.0.1:${site.port}/`)).toMatchObject({ title: 'Sign in first' })
        expect(users.some(entry => entry.user === 's-asked')).toBe(true)
        expect(given.length).toBeGreaterThan(0)
        expect(given.filter(value => value !== null)).toEqual([])
        // One that a person writes into the address is the website's, and it alone reaches it
        given.length = 0
        await proxied.navigate(id, `http://anna:let-me-in@127.0.0.1:${site.port}/orders`)
        expect(new Set(given.filter(value => value !== null))).toEqual(new Set([`Basic ${btoa('anna:let-me-in')}`]))
      } finally {
        await proxied.shutdown()
        await site.stop(true)
      }
    })
  })
})
