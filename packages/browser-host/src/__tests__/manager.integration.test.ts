/**
 * RUN-06 milestone 2: the headless browser host end to end, on real Chromium, against a fixture
 * site this test serves on 127.0.0.1. The network is `loopbackOnlyNetwork`: only 127.0.0.1 may be
 * reached, so a refused request is every other address (localhost, example.com) and nothing leaves
 * the machine.
 *
 * Chromium's sandbox needs a user it can drop to: as root it cannot start. The test asks Chromium to
 * start sandboxed first; when that fails it starts it without the sandbox and says why (the test's
 * own launcher, never the host's: the host always asks for the sandbox, which the first test checks).
 * Without a Chromium for this Playwright the whole file is skipped with the reason.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { chromium, type Browser, type LaunchOptions } from 'playwright-core'
import { BrowserCDP, type CdpTarget } from '@nexgile/server-core/browser'
import recordedFixture from '../../../server-core/src/browser/__tests__/fixtures/fixture-page.axtree.json'
import { keepBunChildPipes } from '../chromium'
import { HeadlessBrowserPaneManager } from '../manager'
import { loopbackOnlyNetwork } from '../network'
import { mainProfileFile } from '../profiles'
import type { SitePolicySource } from '../site-policy'

// -- Chromium: sandboxed if it can be, else the reason --------------------------

async function probeChromium(): Promise<{ available: boolean; sandbox: boolean; reason?: string }> {
  // browser-host serves the cloud runner, whose Chromium is the Linux image's; off Linux a launch under Bun can
  // wait out playwright-core's 3-minute timeout (twice for the sandbox fallback) before failing
  if (process.platform !== 'linux') return { available: false, sandbox: false, reason: 'Linux only (the cloud runner image)' }
  try {
    const browser = await chromium.launch({ headless: true, chromiumSandbox: true })
    await browser.close()
    return { available: true, sandbox: true }
  } catch (sandboxed) {
    try {
      const browser = await chromium.launch({ headless: true, chromiumSandbox: false })
      await browser.close()
      return { available: true, sandbox: false, reason: String((sandboxed as Error).message).split('\n').find(line => /sandbox|root/i.test(line)) ?? 'the sandbox did not start' }
    } catch (error) {
      return { available: false, sandbox: false, reason: String((error as Error).message).split('\n')[0] }
    }
  }
}

// The probe's own Chromiums, like every one the host starts, keep their pipes (Bun's second close, keepBunChildPipes)
keepBunChildPipes()
const probe = await probeChromium()
if (!probe.available) console.log(`[browser-host] integration tests skipped: no Chromium for playwright-core here (${probe.reason})`)
else if (!probe.sandbox) console.log(`[browser-host] Chromium's sandbox cannot start for this user (${probe.reason}); the test's launcher starts it unsandboxed. Run as a non-root user for the sandboxed run.`)

const launches: LaunchOptions[] = []
const browsers: Browser[] = []
const launch = async (options: LaunchOptions): Promise<Browser> => {
  launches.push(options)
  const browser = await chromium.launch({ ...options, chromiumSandbox: probe.sandbox && options.chromiumSandbox })
  browsers.push(browser)
  return browser
}

// -- The fixture site ------------------------------------------------------------

const PAGE = `<!doctype html><html><head><title>Fixture shop</title></head><body>
<h1>Fixture shop</h1>
<p id="status">ready</p>
<button id="go" onclick="document.getElementById('status').textContent='clicked'">Press me</button>
<label>Name <input id="name"></label>
<label>Colour <select id="colour"><option>red</option><option>blue</option></select></label>
<label>File <input id="file" type="file"></label>
<textarea id="notes" aria-label="Notes"></textarea>
<p id="copyme">copy this text</p>
<a href="/second">Second page</a>
<img src="/missing.png" alt="missing">
<script>
console.log('plain log'); console.debug('a debug line'); console.warn('a warning'); console.error('an error');
fetch('/api/items').then(r => r.json()).then(j => { document.getElementById('status').dataset.items = j.items.length })
</script>
</body></html>`

const SECOND = '<!doctype html><title>Second</title><h1>Second page</h1>'

/** The page whose tree milestone 1 recorded for the desktop's tests (server-core's fixtures). */
const RECORDED_PAGE = readFileSync(join(import.meta.dir, '../../../server-core/src/browser/__tests__/fixtures/fixture-page.html'), 'utf8')

let server: ReturnType<typeof Bun.serve>
let origin = ''
let configDir = ''
let sessionDir = ''
let workspace = ''
let manager: HeadlessBrowserPaneManager
/** What the site at `/blocked…` was asked for: a refused page or frame must never reach it. */
const blockedHits: string[] = []
/** Settings' site lists, changed by the tests (the stamp tells the host to read them again). */
const siteLists = { allowList: [] as string[], blockList: [] as string[], stamp: 0 }
const sitePolicy: SitePolicySource = {
  settings: () => ({ allowList: [...siteLists.allowList], blockList: [...siteLists.blockList] }),
  settingsStamp: () => String(siteLists.stamp),
  projectRules: () => ({ allow: [], block: [] }),
  projectStamp: () => '',
}
function setSiteLists(lists: { allowList?: string[]; blockList?: string[] }): void {
  siteLists.allowList = lists.allowList ?? []
  siteLists.blockList = lists.blockList ?? []
  siteLists.stamp++
}

/** Polls until `read` gives something, or fails after `ms`. */
async function waitFor<T>(read: () => Promise<T | null | undefined> | T | null | undefined, ms = 5_000): Promise<T> {
  const until = Date.now() + ms
  for (;;) {
    const value = await read()
    if (value) return value
    if (Date.now() > until) throw new Error('waited too long')
    await Bun.sleep(25)
  }
}

function html(body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', ...headers } })
}

const describeChromium = probe.available ? describe : describe.skip

describeChromium('the headless browser host on Chromium (RUN-06)', () => {
  beforeAll(() => {
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request, srv) {
        const url = new URL(request.url)
        if (url.pathname === '/limits') return html('<title>Limits</title><input aria-label="Code" maxlength="4"><textarea aria-label="Reason" maxlength="5"></textarea><input aria-label="Amount" type="number" maxlength="2">')
        if (url.pathname.startsWith('/blocked')) {
          blockedHits.push(url.pathname)
          return html('<title>Blocked area</title><p>inside</p>')
        }
        switch (url.pathname) {
          case '/': return html(PAGE)
          case '/second': return html(SECOND)
          case '/recorded': return html(RECORDED_PAGE)
          case '/api/items': return Response.json({ items: [1, 2, 3] })
          case '/cookie': return html('<meta name="viewport" content="width=device-width, initial-scale=1"><title>Cookie</title><p>set</p>', { 'set-cookie': 'shop=kept; Path=/; Max-Age=3600' })
          case '/download': return new Response('a,b\n1,2\n', { headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="report.csv"' } })
          case '/popup': return html(`<title>Popup</title><button onclick="window.open('/second')">Open window</button>`)
          case '/dialog': return html(`<title>Dialog</title><button onclick="document.title = String(confirm('Delete everything?'))">Ask</button>`)
          case '/throws': return html(`<title>Throws</title><script>setTimeout(() => { throw new Error('boom') }, 0)</script>`)
          case '/redirect-out': return new Response(null, { status: 302, headers: { location: 'http://example.com/' } })
          case '/to-blocked': return new Response(null, { status: 302, headers: { location: '/blocked/redirected' } })
          case '/links': return html(`<title>Links</title><a href="/blocked/linked">Blocked area</a><iframe id="frame" src="/blocked/framed"></iframe><p id="ok">framed page loaded</p>`)
          case '/fetch-out': return html(`<title>Out</title><script>fetch('http://localhost:${url.port}/api/items').catch(() => { document.title = 'refused' })</script>`)
          case '/socket': return html(`<title>Socket</title><script>
            const results = {}
            const open = (name, address) => { const ws = new WebSocket(address); ws.onopen = () => ws.send('ping'); ws.onmessage = e => { results[name] = String(e.data); ws.close() }; ws.onerror = () => { results[name] = 'error' }; ws.onclose = e => { if (!results[name]) results[name] = 'closed ' + e.code } }
            open('allowed', 'ws://127.0.0.1:${url.port}/ws'); open('refused', 'ws://localhost:${url.port}/ws'); window.results = results
          </script>`)
          case '/ws': return srv.upgrade(request, { data: {} }) ? undefined : new Response('no upgrade', { status: 400 })
          case '/worker': return html(`<title>Worker</title><script>navigator.serviceWorker ? navigator.serviceWorker.register('/sw.js').then(() => { document.title = 'registered' }, () => { document.title = 'refused' }) : (document.title = 'no service workers')</script>`)
          case '/sw.js': return new Response('self.addEventListener("fetch", () => {})', { headers: { 'content-type': 'text/javascript' } })
          case '/drag': return html(`<title>Drag</title><div id="pad" style="position:absolute;left:0;top:0;width:600px;height:400px;background:#eee"></div><script>
            window.moves = []
            const pad = document.getElementById('pad')
            pad.addEventListener('mousedown', e => { window.moves.push('down ' + e.clientX + ',' + e.clientY) })
            pad.addEventListener('mouseup', e => { window.moves.push('up ' + e.clientX + ',' + e.clientY) })
          </script>`)
          case '/tall': return html(`<title>Tall</title><style>body{margin:0}</style><div style="width:1280px;height:10000px;background:linear-gradient(red,blue)">tall</div>`)
          case '/long': return html(`<title>Long</title><div style="height:3000px;background:linear-gradient(red,blue)">tall</div>`)
          case '/spa': return html(`<title>Records</title><a id="dead" href="http://127.0.0.1:${url.searchParams.get('to')}/late">Late</a><button id="next" onclick="history.pushState(null, '', '/late'); setTimeout(() => { document.title = 'Late registrations' }, 50)">Next</button>`)
          case '/a11y': return html(`<title>A11y</title><main><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><button></button></main>`)
          case '/nothing': return new Response(null, { status: 204 })
          case '/silent': return Bun.sleep(8_000).then(() => new Response('too late'))
          case '/begun': return new Response(new ReadableStream({
            async start(controller) {
              controller.enqueue(new TextEncoder().encode(`<!doctype html><title>Begun</title><h1>Begun</h1>${' '.repeat(4_000)}`))
              await Bun.sleep(8_000)
              controller.close()
            },
          }), { headers: { 'content-type': 'text/html' } })
          case '/file-escape': return html(`<title>Escape</title><a id="out" href="file:///etc/hostname">file</a>`)
          default: return new Response('not found', { status: 404 })
        }
      },
      websocket: { message(ws, message) { ws.send(`echo ${message}`) } },
    })
    origin = `http://127.0.0.1:${server.port}`
    configDir = mkdtempSync(join(tmpdir(), 'browser-host-config-'))
    sessionDir = mkdtempSync(join(tmpdir(), 'browser-host-session-'))
    workspace = mkdtempSync(join(tmpdir(), 'browser-host-workspace-'))
    mkdirSync(join(workspace, '.nexgile'), { recursive: true })
    writeFileSync(join(workspace, '.nexgile', 'browser.json'), JSON.stringify({
      environments: { local: { kind: 'local', url: origin, accounts: { admin: { email: 'admin@shop.example', password: 'env:NX_TEST_PASSWORD' } } } },
    }))
    writeFileSync(join(workspace, 'upload.txt'), 'hello upload')
    manager = new HeadlessBrowserPaneManager({
      configDir,
      network: loopbackOnlyNetwork(),
      launch,
      sweep: false,
      memberOf: sessionId => (sessionId.startsWith('member-b') ? 'member-b' : 'member-a'),
      projectFolderOf: () => workspace,
      sitePolicy,
      uploadRules: () => ({ allowedDirs: [workspace], configDir, workspaceRoot: workspace }),
    })
    manager.setSessionPathResolver(() => sessionDir)
  })

  afterAll(async () => {
    await manager?.shutdown()
    for (const browser of browsers) await browser.close().catch(() => {})
    server?.stop(true)
    for (const dir of [configDir, sessionDir, workspace]) if (dir) rmSync(dir, { recursive: true, force: true })
  })

  test('Chromium is always asked for its sandbox, with the runner in charge of shutdown and WebRTC kept to the proxy', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/`)
    const options = launches[0]!
    expect(options.chromiumSandbox).toBe(true)
    expect(options.headless).toBe(true)
    expect(options.handleSIGTERM).toBe(false)
    expect(options.args).toContain('--force-webrtc-ip-handling-policy=disable_non_proxied_udp')
    expect(options.args?.some(arg => /no-sandbox/.test(arg))).toBe(false)
  })

  test('no Chromium process of this user runs without the sandbox', async () => {
    if (!probe.sandbox) {
      console.log('[browser-host] process check skipped: this user cannot run the sandbox, so the test launched Chromium without it')
      return
    }
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/`)
    const uid = process.getuid?.()
    const commandLines: string[] = []
    for (const pid of readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
      try {
        if (statSync(`/proc/${pid}`).uid !== uid) continue
        const cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ')
        if (/chrom/i.test(cmdline)) commandLines.push(cmdline)
      } catch {
        // The process ended
      }
    }
    expect(commandLines.length).toBeGreaterThan(0)
    expect(commandLines.filter(line => /--no-sandbox/.test(line))).toEqual([])
  })

  test('a navigation right after one that failed goes through (Chromium\'s error page committed first)', async () => {
    const closed = await new Promise<number>((resolve) => {
      const server = createServer()
      server.listen(0, '127.0.0.1', () => {
        const port = (server.address() as { port: number }).port
        server.close(() => resolve(port))
      })
    })
    const id = await manager.createForSessionAsync('chat-error-page')
    for (let round = 0; round < 3; round++) {
      // Not `expect(…).rejects`: while Bun 1.4.4 waits on it, Playwright's calls to Chromium (the first navigation
      // opens the page) answer only about once a second, and the test runs out of time
      const failed = await manager.navigate(id, `http://127.0.0.1:${closed}/`).then(() => null, (error: Error) => error)
      expect(failed?.message).toBe(`127.0.0.1:${closed} refused the connection: nothing answers at this address now (net::ERR_CONNECTION_REFUSED).`)
      // The address bar keeps the address that was tried, not chrome-error://chromewebdata/
      expect(manager.getInstance(id)?.currentUrl).toBe(`http://127.0.0.1:${closed}/`)
      expect(await manager.navigate(id, `${origin}/second`)).toEqual({ url: `${origin}/second`, title: 'Second' })
    }
    manager.destroyForSession('chat-error-page')
  })

  test('a link to an address that does not answer: the panel keeps that address, stops loading and says it in words', async () => {
    const closed = await new Promise<number>((resolve) => {
      const server = createServer()
      server.listen(0, '127.0.0.1', () => {
        const port = (server.address() as { port: number }).port
        server.close(() => resolve(port))
      })
    })
    const id = await manager.createForSessionAsync('chat-dead-link')
    const shown = () => manager.listInstances().find(info => info.id === id)!
    await manager.navigate(id, `${origin}/spa?to=${closed}`)
    await manager.evaluate(id, 'document.getElementById("dead").click()')
    expect(await waitFor(() => (shown().url === `http://127.0.0.1:${closed}/late` && !shown().isLoading ? shown() : null))).toMatchObject({ url: `http://127.0.0.1:${closed}/late`, isLoading: false })
    const failed = await manager.navigate(id, `http://127.0.0.1:${closed}/`).then(() => null, (error: Error) => error)
    expect(failed?.message).toBe(`127.0.0.1:${closed} refused the connection: nothing answers at this address now (net::ERR_CONNECTION_REFUSED).`)
    // Chromium tries the address again by itself, a second later: that try fails too, and the panel is not left loading
    await Bun.sleep(1_800)
    expect(shown().isLoading).toBe(false)
    // An app that changes its page without a load: the tab takes the new page's name
    await manager.navigate(id, `${origin}/spa?to=${closed}`)
    expect(shown().url).toBe(`${origin}/spa?to=${closed}`)
    await manager.evaluate(id, 'document.getElementById("next").click()')
    expect(await waitFor(() => (shown().title === 'Late registrations' ? shown().url : null))).toBe(`${origin}/late`)
    manager.destroyForSession('chat-dead-link')
  })

  // On the whole Chromium, as the runner's image has it: the headless shell has no error page and asks once
  test('Stop on a page that began to show and does not end: the panel stops loading, and what came stays (#1116)', async () => {
    const slow = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.write('<title>Slow</title><h1>Slow</h1>')
    })
    await new Promise<void>(resolve => { slow.listen(0, '127.0.0.1', () => resolve()) })
    const address = `http://127.0.0.1:${(slow.address() as { port: number }).port}/`
    const id = await manager.createForSessionAsync('chat-stop')
    const shown = () => manager.listInstances().find(info => info.id === id)!
    try {
      await manager.navigate(id, `${origin}/second`)
      await manager.evaluate(id, `location.href = ${JSON.stringify(address)}`)
      await waitFor(() => (shown().url === address ? true : null))
      expect(shown().isLoading).toBe(true)
      // The address is there before the first words: on a busy machine nothing had come yet that could stay
      expect(await manager.evaluate(id, 'new Promise(done => { const look = () => document.querySelector("h1") ? done(true) : setTimeout(look, 20); look() })')).toBe(true)
      manager.stop(id)
      expect(await waitFor(() => (shown().isLoading ? null : shown().url))).toBe(address)
      expect(await manager.evaluate(id, 'document.querySelector("h1").textContent')).toBe('Slow')
      // The next page loads as before
      expect(await manager.navigate(id, `${origin}/second`)).toEqual({ url: `${origin}/second`, title: 'Second' })
      await waitFor(() => (shown().isLoading ? null : true))
    } finally {
      manager.destroyForSession('chat-stop')
      slow.closeAllConnections()
      slow.close()
    }
  })

  test('a link that ends in no page: the panel stops loading for good, and the error page says why', async () => {
    const whole = (options: LaunchOptions) => chromium.launch({ ...options, channel: 'chromium', chromiumSandbox: probe.sandbox && options.chromiumSandbox })
    const there = await whole({ headless: true }).then(browser => browser.close().then(() => true), () => false)
    if (!there) return console.log('[browser-host] skipped: only the headless shell is installed')
    const manager = new HeadlessBrowserPaneManager({ configDir, network: loopbackOnlyNetwork(), launch: whole, sweep: false, projectFolderOf: () => workspace, sitePolicy })
    const closed = await new Promise<number>((resolve) => {
      const server = createServer()
      server.listen(0, '127.0.0.1', () => {
        const port = (server.address() as { port: number }).port
        server.close(() => resolve(port))
      })
    })
    const id = await manager.createForSessionAsync('chat-no-page')
    const shown = () => manager.listInstances().find(info => info.id === id)!
    await manager.navigate(id, `${origin}/spa?to=${closed}`)
    await manager.evaluate(id, 'document.getElementById("dead").click()')
    await waitFor(() => shown().url === `http://127.0.0.1:${closed}/late` && !shown().isLoading)
    // Chromium asks for a failed page again by itself, a second later: the page stays as it is
    await Bun.sleep(2_500)
    expect(shown()).toMatchObject({ url: `http://127.0.0.1:${closed}/late`, isLoading: false })
    expect(await manager.evaluate(id, 'document.body.innerText')).toContain(`127.0.0.1:${closed} refused the connection: nothing answers at this address now`)
    // A file and an answer without a page leave the page that was there
    for (const [link, address] of [['file', '/download'], ['nothing', '/nothing']]) {
      await manager.navigate(id, `${origin}/spa?to=${closed}`)
      await manager.evaluate(id, `document.getElementById('dead').href = '${address}'; document.getElementById('dead').click()`)
      await Bun.sleep(700)
      expect({ link, url: shown().url, loading: shown().isLoading }).toEqual({ link, url: `${origin}/spa?to=${closed}`, loading: false })
    }
    await manager.shutdown()
  // The waits alone are 4 s, so a busy machine went over bun's 5 s, and the Chromium of the tests after it was gone
  }, 20_000)

  test('a load that is stopped, replaced or answered without a page is a note, not an error', async () => {
    const id = await manager.createForSessionAsync('chat-stopped')
    const host = origin.slice('http://'.length)
    await manager.navigate(id, `${origin}/`)
    const stopped = [`Loading ${host} was stopped before it was done.`]
    // Nothing had arrived: the page before it stays
    const silent = manager.navigate(id, `${origin}/silent`)
    await Bun.sleep(500)
    manager.stop(id)
    expect(await silent).toEqual({ url: `${origin}/`, title: 'Fixture shop', notes: stopped })
    // A page that had begun stays as far as it came, and the answer does not wait for the end of it
    const began = Date.now()
    const begun = manager.navigate(id, `${origin}/begun`)
    await waitFor(() => manager.listInstances().find(info => info.id === id)?.title === 'Begun')
    manager.stop(id)
    expect(await begun).toEqual({ url: `${origin}/begun`, title: 'Begun', notes: stopped })
    expect(Date.now() - began).toBeLessThan(4_000)
    expect(manager.listInstances().find(info => info.id === id)!.isLoading).toBe(false)
    // An answer without a page, and an address that another one replaced
    const notShown = [`The page of ${host} is not shown: it was stopped, another address was opened before it had loaded, or its answer was no page.`]
    await manager.navigate(id, `${origin}/`)
    expect(await manager.navigate(id, `${origin}/nothing`)).toEqual({ url: `${origin}/`, title: 'Fixture shop', notes: notShown })
    const first = manager.navigate(id, `${origin}/silent`)
    await Bun.sleep(300)
    expect(await manager.navigate(id, `${origin}/recorded`)).toMatchObject({ url: `${origin}/recorded` })
    expect((await first).notes).toEqual(notShown)
    manager.destroyForSession('chat-stopped')
  })

  test('navigate, snapshot and the desktop\'s address rules', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    expect(await manager.createForSessionAsync('chat-1')).toBe(id)
    const result = await manager.navigate(id, `${origin}/`)
    expect(result).toEqual({ url: `${origin}/`, title: 'Fixture shop' })
    const snapshot = await manager.getAccessibilitySnapshot(id)
    expect(snapshot.title).toBe('Fixture shop')
    expect(snapshot.nodes.some(node => node.role === 'heading' && node.name === 'Fixture shop')).toBe(true)
    expect(snapshot.nodes.some(node => node.role === 'button' && node.name === 'Press me')).toBe(true)
    expect(manager.getInstance(id)).toMatchObject({ ownerType: 'session', ownerSessionId: 'chat-1', isVisible: false, currentUrl: `${origin}/` })
  })

  test('the snapshot of a live page equals the desktop\'s snapshot of the same page\'s recorded tree', async () => {
    // A browser of its own: refs keep their numbers across a browser's snapshots, as on desktop.
    const id = await manager.createForSessionAsync('chat-recorded')
    await manager.navigate(id, `${origin}/recorded`)
    const live = await manager.getAccessibilitySnapshot(id)
    manager.destroyForSession('chat-recorded')
    const recordedTarget: CdpTarget = {
      attach() {},
      detach() {},
      send: async (method) => (method === 'Accessibility.getFullAXTree' ? recordedFixture.tree : {}),
      onEvent: () => () => {},
      onDetach: () => () => {},
      isDestroyed: () => false,
      url: () => `${origin}/recorded`,
      title: () => 'Fixture shop',
    }
    const recorded = await new BrowserCDP(recordedTarget).getAccessibilitySnapshot()
    const shape = (nodes: typeof live.nodes) => nodes.map(node => `${node.ref} ${node.role} ${node.name}`)
    expect(recorded.nodes.length).toBe(15)
    expect(shape(live.nodes)).toEqual(shape(recorded.nodes))
    expect(live.nodes).toEqual(recorded.nodes)
  })

  test('click, fill, type, select and keys reach the page', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/`)
    const snapshot = await manager.getAccessibilitySnapshot(id)
    const ref = (role: string, name: string) => snapshot.nodes.find(node => node.role === role && node.name === name)!.ref
    const click = await manager.clickElement(id, ref('button', 'Press me'))
    expect(click.via).toBe('mouse')
    expect(await manager.evaluate(id, `document.getElementById('status').textContent`)).toBe('clicked')
    await manager.fillElement(id, ref('textbox', 'Name'), 'Ada')
    expect(await manager.evaluate(id, `document.getElementById('name').value`)).toBe('Ada')
    await manager.typeText(id, ' Lovelace')
    expect(await manager.evaluate(id, `document.getElementById('name').value`)).toBe('Ada Lovelace')
    await manager.sendKey(id, { key: 'Backspace' })
    expect(await manager.evaluate(id, `document.getElementById('name').value`)).toBe('Ada Lovelac')
    await manager.selectOption(id, ref('combobox', 'Colour'), 'blue')
    expect(await manager.evaluate(id, `document.getElementById('colour').value`)).toBe('blue')
    await manager.clickElement(id, ref('link', 'Second page'), { waitFor: 'navigation' })
    expect(manager.getInstance(id)?.currentUrl).toBe(`${origin}/second`)
    await manager.goBack(id)
    await manager.waitFor(id, { kind: 'url', value: `${origin}/`, timeoutMs: 5_000 })
    expect(manager.listInstances().find(info => info.id === id)?.canGoForward).toBe(true)
  })

  test('fill gets no more into a field than it takes, as a person at a keyboard, and says how much that is', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/limits`)
    const { nodes } = await manager.getAccessibilitySnapshot(id)
    const fill = async (name: string, value: string) => {
      const answer = await manager.fillElement(id, nodes.find(node => node.name === name)!.ref, value)
      return [answer, await manager.evaluate(id, `document.querySelector('[aria-label="${name}"]').value`)]
    }
    expect(await fill('Code', 'ABC123')).toEqual([{ maxLength: 4 }, 'ABC1'])
    expect(await fill('Code', 'ABC')).toEqual([{}, 'ABC'])
    expect(await fill('Code', '客户号客户')).toEqual([{ maxLength: 4 }, '客户号客'])
    // no half of an emoji, which takes two of the field's characters
    expect(await fill('Code', 'abc😀')).toEqual([{ maxLength: 4 }, 'abc'])
    expect(await fill('Reason', 'far too long')).toEqual([{ maxLength: 5 }, 'far t'])
    // browsers look at maxlength only where text is typed
    expect(await fill('Amount', '123456')).toEqual([{}, '123456'])
  })

  test('scroll, drag, back and forward, and secrets left as they are', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/long`)
    expect(await manager.evaluate(id, 'scrollY')).toBe(0)
    await manager.scroll(id, 'down', 500)
    expect(Number(await manager.evaluate(id, 'scrollY'))).toBeGreaterThan(0)
    await manager.scroll(id, 'up', 500)
    expect(await manager.evaluate(id, 'scrollY')).toBe(0)
    await manager.navigate(id, `${origin}/drag`)
    await manager.drag(id, 50, 60, 300, 200)
    expect(await manager.evaluate(id, 'window.moves')).toEqual(['down 50,60', 'up 300,200'])
    await manager.goBack(id)
    await manager.waitFor(id, { kind: 'url', value: `${origin}/long`, timeoutMs: 5_000 })
    await manager.goForward(id)
    await manager.waitFor(id, { kind: 'url', value: `${origin}/drag`, timeoutMs: 5_000 })
    expect(manager.getInstance(id)?.currentUrl).toBe(`${origin}/drag`)
    // No saved value can be typed in the cloud yet, so there is nothing to take out of a text.
    expect(await manager.redactBrowserSecretsAsync('chat-1', 'password hunter2 and token abc')).toBe('password hunter2 and token abc')
  })

  test('console and network logs read as on desktop, and a request can be read in full', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/`)
    await manager.waitFor(id, { kind: 'network-idle', idleMs: 200, timeoutMs: 5_000 })
    const consoleLogs = manager.getConsoleLogs(id, { limit: 50 })
    expect(consoleLogs.map(entry => [entry.level, entry.message])).toEqual(expect.arrayContaining([
      ['info', 'plain log'], ['log', 'a debug line'], ['warn', 'a warning'], ['error', 'an error'],
    ]))
    expect(manager.getConsoleLogs(id, { level: 'error' }).every(entry => entry.level === 'error')).toBe(true)
    const network = manager.getNetworkLogs(id, { limit: 50 })
    // This page's own request: the chat's log also holds the ones of earlier tests on it (a mocked 500 among them, DSK-13)
    const items = [...network].reverse().find(entry => entry.url === `${origin}/api/items`)!
    expect(items).toMatchObject({ method: 'GET', status: 200, resourceType: 'xhr', ok: true })
    expect('details' in items).toBe(false)
    expect(network.find(entry => entry.url.endsWith('/missing.png'))).toMatchObject({ status: 404, ok: false, resourceType: 'image' })
    expect(manager.getNetworkLogs(id, { status: 'failed' }).every(entry => !entry.ok)).toBe(true)
    const detail = await manager.browserPageToolAsync('chat-1', undefined, { op: 'network-request', index: items.index! })
    expect(detail.text).toContain(`Request #${items.index}: GET ${origin}/api/items`)
    expect(detail.text).toContain('Status: 200 OK')
    expect(detail.text).toContain('{"items":[1,2,3]}')
    const health = await manager.takePageHealthAsync('chat-1')
    expect(health).toContain('Page health since the last step')
    expect(health).toContain('missing.png')
  })

  test('an uncaught exception is a console error the desktop way', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/throws`)
    await manager.waitFor(id, { kind: 'network-idle', idleMs: 150, timeoutMs: 5_000 })
    await Bun.sleep(100)
    expect(manager.getConsoleLogs(id, { level: 'error' }).some(entry => entry.message === 'Uncaught Error: boom')).toBe(true)
  })

  test('the network refuses every address but the allowed ones: pages, redirects, requests and WebSockets', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await expect(manager.navigate(id, 'http://example.com/')).rejects.toThrow(/example\.com is not on this browser's allow-list/)
    await expect(manager.navigate(id, `${origin}/redirect-out`)).rejects.toThrow(/example\.com is not on this browser's allow-list/)
    expect(String(await manager.evaluate(id, 'location.href'))).not.toContain('example.com')
    await expect(manager.navigate(id, 'file:///etc/passwd')).rejects.toThrow(/file:\/\/ pages cannot be opened/)
    await expect(manager.navigate(id, 'chrome://version')).rejects.toThrow(/cannot be opened/)
    await manager.navigate(id, `${origin}/fetch-out`)
    await manager.waitFor(id, { kind: 'text', value: '', timeoutMs: 200 }).catch(() => {})
    await Bun.sleep(300)
    expect(await manager.evaluate(id, 'document.title')).toBe('refused')
    const health = await manager.takePageHealthAsync('chat-1')
    expect(health).toMatch(/blocked/i)
    await manager.navigate(id, `${origin}/socket`)
    await Bun.sleep(800)
    const results = await manager.evaluate(id, 'window.results') as Record<string, string>
    expect(results.allowed).toBe('echo ping')
    expect(results.refused).not.toBe('echo ping')
  })

  test('the site rules: a refused site is never asked, its page says "Site blocked", a frame of it stays empty', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    setSiteLists({ blockList: ['127.0.0.1/blocked'] })
    try {
      blockedHits.length = 0
      // navigate refuses first, with the desktop's words
      await expect(manager.navigate(id, `${origin}/blocked/page`)).rejects.toThrow(
        `Navigation to ${origin}/blocked/page was refused: 127.0.0.1 is blocked by the browser's site block-list (entry "127.0.0.1/blocked"). Change the list in Settings > Browser > Sites.`,
      )
      // A link and a frame: the page answers "Site blocked", the frame is refused, the site hears nothing
      await manager.navigate(id, `${origin}/links`)
      await manager.waitFor(id, { kind: 'network-idle', idleMs: 200, timeoutMs: 5_000 })
      expect(await manager.evaluate(id, `document.getElementById('ok').textContent`)).toBe('framed page loaded')
      const snapshot = await manager.getAccessibilitySnapshot(id)
      await manager.clickElement(id, snapshot.nodes.find(node => node.role === 'link' && node.name === 'Blocked area')!.ref, { waitFor: 'navigation' })
      expect(manager.getInstance(id)).toMatchObject({ currentUrl: `${origin}/blocked/linked`, title: 'Site blocked' })
      expect(await manager.evaluate(id, 'document.body.innerText')).toContain('127.0.0.1 is blocked')
      expect(blockedHits).toEqual([])
      const logged = manager.getNetworkLogs(id, { limit: 50 }).filter(entry => entry.url.includes('/blocked/'))
      expect(logged.map(entry => [entry.url.replace(origin, ''), entry.status, entry.ok])).toEqual(expect.arrayContaining([
        ['/blocked/framed', 0, false],
        ['/blocked/linked', 0, false],
      ]))
      // A redirect: Chromium follows it before any check can stop it, so the site is asked, but the
      // page is replaced with "Site blocked" as it commits, and navigate gives the refusal
      await expect(manager.navigate(id, `${origin}/to-blocked`)).rejects.toThrow(`Navigation to ${origin}/blocked/redirected was refused`)
      await manager.waitFor(id, { kind: 'text', value: 'is blocked', timeoutMs: 5_000 })
      expect(await manager.evaluate(id, 'document.title')).toBe('Site blocked')
      expect(await manager.evaluate(id, 'document.body.innerText')).not.toContain('inside')
    } finally {
      setSiteLists({})
    }
    // Lists changed while a page of the site is open: the next call shows "Site blocked", as on desktop
    await manager.navigate(id, `${origin}/blocked/open`)
    expect(manager.getInstance(id)?.title).toBe('Blocked area')
    setSiteLists({ blockList: ['127.0.0.1/blocked'] })
    try {
      await manager.getAccessibilitySnapshot(id)
      expect(manager.getInstance(id)?.title).toBe('Site blocked')
      expect(await manager.evaluate(id, 'document.body.innerText')).toContain('127.0.0.1 is blocked')
      // An allow-list without the site: "not on the allow-list"; loopback is never refused by it (desktop's rule)
      setSiteLists({ allowList: ['example.com'] })
      await manager.navigate(id, `${origin}/blocked/open`)
      expect(manager.getInstance(id)?.title).toBe('Blocked area')
      // It is the page itself again, also after the look that the host takes at the title a moment later, and refusing it once more shows
      await Bun.sleep(600)
      expect(manager.getInstance(id)?.title).toBe('Blocked area')
      setSiteLists({ blockList: ['127.0.0.1/blocked'] })
      await manager.getAccessibilitySnapshot(id)
      expect(manager.getInstance(id)?.title).toBe('Site blocked')
      expect(await manager.evaluate(id, 'document.body.innerText')).not.toContain('inside')
    } finally {
      setSiteLists({})
    }
  })

  test('a page cannot leave the web: a file: link goes nowhere', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/file-escape`)
    await manager.evaluate(id, `document.getElementById('out').click()`)
    await Bun.sleep(300)
    await manager.evaluate(id, `location.href = 'file:///etc/hostname'`).catch(() => {})
    await Bun.sleep(300)
    const url = String(await manager.evaluate(id, 'location.href'))
    expect(url.startsWith('file:')).toBe(false)
  })

  test('service workers are off', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/worker`)
    await Bun.sleep(300)
    // Playwright's block answers the page's register() and registers nothing
    expect(await manager.evaluate(id, 'navigator.serviceWorker.getRegistrations().then(list => list.length)')).toBe(0)
    expect(manager.getNetworkLogs(id).some(entry => entry.url.endsWith('/sw.js'))).toBe(false)
  })

  test('routes answer the page\'s requests and are listed, then removed', async () => {
    // A pattern with no site is for the page's site, so the chat's page is on it first: a test that closes every
    // browser may have run before this one (DSK-13)
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/second`)
    const added = await manager.browserPageToolAsync('chat-1', undefined, { op: 'route', pattern: '**/api/items', status: 500, body: '{"error":"down"}', contentType: 'application/json' })
    expect(added.text).toContain('**/api/items')
    await manager.navigate(id, `${origin}/`)
    await manager.waitFor(id, { kind: 'network-idle', idleMs: 200, timeoutMs: 5_000 })
    const items = manager.getNetworkLogs(id).filter(entry => entry.url === `${origin}/api/items`).at(-1)!
    expect(items).toMatchObject({ status: 500, answeredBy: 'mock' })
    const body = await manager.browserPageToolAsync('chat-1', undefined, { op: 'network-request', index: items.index!, part: 'response-body' })
    expect(body.text).toBe('{"error":"down"}')
    expect((await manager.browserPageToolAsync('chat-1', undefined, { op: 'route-list' })).text).toContain('**/api/items')
    await expect(manager.browserPageToolAsync('chat-1', undefined, { op: 'route', pattern: 'http://example.com/**', status: 200 })).rejects.toThrow(/do not allow http:\/\/example\.com/)
    expect((await manager.browserPageToolAsync('chat-1', undefined, { op: 'unroute' })).text).toMatch(/1 route/i)
    expect(manager.listInstances().find(info => info.id === id)?.mocked).toBeUndefined()
  })

  test('each browser has its own clipboard: a copy in one is never pasted in another', async () => {
    const a = await manager.createForSessionAsync('chat-1')
    const b = await manager.createForSessionAsync('member-b-chat')
    expect(b).not.toBe(a)
    await manager.navigate(a, `${origin}/`)
    await manager.navigate(b, `${origin}/`)
    // A copy of the selection in A
    await manager.evaluate(a, `getSelection().selectAllChildren(document.getElementById('copyme'))`)
    await manager.sendKey(a, { key: 'c', modifiers: ['control'] })
    await Bun.sleep(50)
    expect(await manager.getClipboard(a)).toBe('copy this text')
    expect(await manager.getClipboard(b)).toBe('')
    // The page's own clipboard API reads the browser's clipboard only
    expect(await manager.evaluate(b, 'navigator.clipboard.readText()')).toBe('')
    await manager.evaluate(b, `navigator.clipboard.writeText('from b')`)
    expect(await manager.getClipboard(b)).toBe('from b')
    expect(await manager.getClipboard(a)).toBe('copy this text')
    // Paste types A's clipboard into A's page
    await manager.evaluate(a, `document.getElementById('notes').focus()`)
    await manager.sendKey(a, { key: 'v', modifiers: ['control'] })
    expect(await manager.evaluate(a, `document.getElementById('notes').value`)).toBe('copy this text')
    // No context was granted clipboard-read
    expect(await manager.evaluate(a, `navigator.permissions.query({ name: 'clipboard-read' }).then(s => s.state)`)).not.toBe('granted')
    await manager.setClipboard(a, 'set by the agent')
    expect(await manager.evaluate(a, 'navigator.clipboard.readText()')).toBe('set by the agent')
  })

  test('a popup is closed and the click says so; a dialog waits as a card until it is answered (RUN-14)', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/popup`)
    const snapshot = await manager.getAccessibilitySnapshot(id)
    const click = await manager.clickElement(id, snapshot.nodes.find(node => node.name === 'Open window')!.ref)
    expect(click.popup).toContain(`The page opened a new window (${origin}/second)`)
    await Bun.sleep(200)
    expect(manager.inspect(id)!.live!.context.pages()).toHaveLength(1)
    await manager.navigate(id, `${origin}/dialog`)
    const dialog = await manager.getAccessibilitySnapshot(id)
    // The page waits for the answer, as it waits for the browser's own dialog: so does the click
    let clicked = false
    const asking = manager.clickElement(id, dialog.nodes.find(node => node.name === 'Ask')!.ref).then((result) => { clicked = true; return result })
    const card = await waitFor(async () => (await manager.pageCardsAsync('chat-1', undefined, { op: 'status' })).card)
    expect(card).toMatchObject({ type: 'dialog', kind: 'confirm', message: 'Delete everything?', origin })
    expect(manager.listInstances().find(info => info.id === id)!.pageCard).toMatchObject({ type: 'dialog', id: card.id })
    await Bun.sleep(200)
    expect(clicked).toBe(false)
    expect(await manager.pageCardsAsync('chat-1', undefined, { op: 'dialog', accept: false })).toEqual({ exists: true, card: null, result: 'Dismissed the confirm dialog (Cancel).' })
    await asking
    expect(await manager.evaluate(id, 'document.title')).toBe('false')
    expect(manager.listInstances().find(info => info.id === id)!.pageCard).toBeUndefined()
    // Answered once: a second answer says what the first did
    await expect(manager.pageCardsAsync('chat-1', undefined, { op: 'dialog', accept: true })).rejects.toThrow('The last one: Dismissed the confirm dialog (Cancel).')
  })

  test('a download is saved in the session\'s folder and listed', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/`)
    await manager.evaluate(id, `(() => { const a = document.createElement('a'); a.href = '/download'; document.body.append(a); a.click() })()`)
    const downloads = await manager.getDownloads(id, { action: 'wait', timeoutMs: 5_000 })
    const entry = downloads.at(-1)!
    expect(entry).toMatchObject({ filename: 'report.csv', state: 'completed', bytesReceived: 8 })
    expect(entry.savePath).toBe(join(sessionDir, 'downloads', 'report.csv'))
    expect(readFileSync(entry.savePath!, 'utf8')).toBe('a,b\n1,2\n')
  })

  test('screenshots: the viewport, a region, the whole page in parts, a named file', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/long`)
    const shot = await manager.screenshot(id, { mode: 'raw' })
    expect(shot.imageFormat).toBe('png')
    expect(shot.imageBuffer.subarray(1, 4).toString()).toBe('PNG')
    expect(shot.imageBuffer.readUInt32BE(16)).toBe(1280)
    const region = await manager.screenshotRegion(id, { selector: 'div', padding: 0 })
    expect(region.imageBuffer.length).toBeGreaterThan(100)
    const full = await manager.screenshot(id, { fullPage: true })
    expect(full.pageSize?.height).toBeGreaterThanOrEqual(3000)
    expect(full.parts!.length).toBeGreaterThanOrEqual(2)
    const named = await manager.screenshot(id, { name: 'home page' })
    expect(named.savedPaths?.length).toBe(1)
    expect(existsSync(named.savedPaths![0]!)).toBe(true)
    expect(named.savedPaths![0]!.startsWith(join(configDir, 'browser', 'artifacts'))).toBe(true)
    // A 1280 x 10000 page: the parts cover 1280 x 4000 CSS pixels at most, and the result says so.
    await manager.navigate(id, `${origin}/tall`)
    const tall = await manager.screenshot(id, { fullPage: true })
    expect(tall.pageSize).toEqual({ width: 1280, height: 10000 })
    const bottom = Math.max(...tall.parts!.map(part => part.area.y + part.area.height))
    const right = Math.max(...tall.parts!.map(part => part.area.x + part.area.width))
    expect([right, bottom]).toEqual([1280, 4000])
    expect((tall.metadata as { warnings?: string[] } | undefined)?.warnings?.join(' ')).toContain('covers at most 1280x4000 px')
  })

  test('a phone is the whole screen, cookies stay, and desktop puts it back; window-resize sizes the page', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/cookie`)
    const phone = await manager.browserEmulationAsync('chat-1', undefined, { op: 'device', device: 'phone', reload: true })
    expect(phone.text).toContain('cookies')
    expect(await manager.evaluate(id, 'innerWidth')).toBe(412)
    expect(await manager.evaluate(id, 'screen.width')).toBe(412)
    expect(await manager.evaluate(id, 'devicePixelRatio')).toBe(2.625)
    expect(await manager.evaluate(id, "matchMedia('(pointer: coarse)').matches")).toBe(true)
    expect(String(await manager.evaluate(id, 'navigator.userAgent'))).toContain('Android')
    expect(await manager.evaluate(id, 'document.cookie')).toContain('shop=kept')
    expect(() => manager.windowResize(id, 800, 600)).toThrow(/This session is a phone/)
    await manager.browserEmulationAsync('chat-1', undefined, { op: 'device', device: 'desktop', reload: true })
    expect(await manager.evaluate(id, 'innerWidth')).toBe(1280)
    expect(manager.windowResize(id, 800, 600)).toEqual({ width: 800, height: 600 })
    expect(await manager.evaluate(id, 'innerWidth')).toBe(800)
    expect(manager.windowResize(id, 5000, 100)).toEqual({ width: 1280, height: 240 })
    manager.windowResize(id, 1280, 800)
    const offline = await manager.browserEmulationAsync('chat-1', undefined, { op: 'network', state: 'offline' })
    expect(offline.text).toContain('offline')
    expect(await manager.evaluate(id, 'navigator.onLine')).toBe(false)
    await manager.browserEmulationAsync('chat-1', undefined, { op: 'network', state: 'online' })
    expect(await manager.evaluate(id, 'navigator.onLine')).toBe(true)
  })

  test('waits: selector, text, url and their timeout', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/`)
    expect((await manager.waitFor(id, { kind: 'selector', value: '#go' })).detail).toBe('selector matched: #go')
    expect((await manager.waitFor(id, { kind: 'text', value: 'Fixture shop' })).ok).toBe(true)
    await expect(manager.waitFor(id, { kind: 'selector', value: '#nothing', timeoutMs: 200 })).rejects.toThrow('Wait timed out after 200ms (selector)')
  })

  test('evaluate says why a script did not run or what it threw', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/`)
    expect(await manager.evaluate(id, '1 + 1')).toBe(2)
    expect(await manager.evaluate(id, 'Promise.resolve({ a: 1 })')).toEqual({ a: 1 })
    await expect(manager.evaluate(id, 'function (')).rejects.toThrow(/^The script did not run: SyntaxError/)
    await expect(manager.evaluate(id, 'throw new TypeError("nope")')).rejects.toThrow('The script threw: TypeError: nope')
  })

  test('uploads: a workspace file is given to the page; the runner\'s own files never are', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/`)
    const snapshot = await manager.getAccessibilitySnapshot(id)
    const file = snapshot.nodes.find(node => node.name === 'File')!.ref
    await manager.uploadFile(id, file, [join(workspace, 'upload.txt')])
    expect(await manager.evaluate(id, `document.getElementById('file').files[0].name`)).toBe('upload.txt')
    await expect(manager.uploadFile(id, file, ['/proc/self/environ'])).rejects.toThrow(/runner's own files/)
    await expect(manager.uploadFile(id, file, [join(workspace, '.env')])).rejects.toThrow(/Access denied|not found/)
    await expect(manager.browserPageToolAsync('chat-1', undefined, { op: 'drop', ref: file, paths: ['/etc/shadow'] })).rejects.toThrow(/Access denied/)
  })

  test('a test account\'s name is refused while the project file is not approved, never typed (RUN-18: the desktop\'s check)', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/`)
    const snapshot = await manager.getAccessibilitySnapshot(id)
    const name = snapshot.nodes.find(node => node.role === 'textbox' && node.name === 'Name')!.ref
    await manager.fillElement(id, name, '')
    await expect(manager.fillElement(id, name, 'LOCAL_ADMIN_PASSWORD')).rejects.toThrow('LOCAL_ADMIN_PASSWORD is a test account of this project\'s .nexgile/browser.json, which the user has not approved (or which changed since they did). Nothing was typed. The user approves it in Settings > Browser.')
    await expect(manager.typeText(id, 'LOCAL_ADMIN_EMAIL')).rejects.toThrow(/Nothing was typed/)
    expect(await manager.evaluate(id, `document.getElementById('name').value`)).toBe('')
  })

  test('the accessibility check runs axe-core in its own world', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/a11y`)
    const result = await manager.browserPageToolAsync('chat-1', undefined, { op: 'accessibility' })
    expect(result.problems).toBeGreaterThanOrEqual(1)
    expect(result.text).toMatch(/image-alt|button-name/)
    expect(await manager.evaluate(id, 'typeof window.axe')).toBe('undefined')
  })

  test('steps: a command is a step with a thumbnail, a screenshot is kept as its file', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/`)
    const start = await manager.browserStepAsync('chat-1', undefined, { op: 'start', command: ['screenshot'] })
    await manager.screenshot(id)
    await manager.browserStepAsync('chat-1', undefined, { op: 'finish', id: start!.id, command: ['screenshot'], startedAt: Date.now(), ok: true })
    const step = manager.inspect(id)!.steps.find(start!.id)!
    expect(step.artifact?.kind).toBe('screenshot')
    expect(existsSync(step.artifact!.path)).toBe(true)
    const click = await manager.browserStepAsync('chat-1', undefined, { op: 'start', command: ['click', '@e1'] })
    await manager.browserStepAsync('chat-1', undefined, { op: 'finish', id: click!.id, command: ['click', '@e1'], startedAt: Date.now(), ok: false, error: 'Element @e1 not found' })
    await Bun.sleep(300)
    const failed = manager.inspect(id)!.steps.find(click!.id)!
    expect(failed.status).toBe('error')
    expect(failed.summary).toContain('@e1')
    expect(failed.thumbnail?.data.length).toBeGreaterThan(100)
  })

  test('the cloud has no window; a security check waits for a member (RUN-14)', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    expect(() => manager.focus(id)).toThrow(/no window to show/)
    expect(await manager.browserTakeoverAsync('chat-1', undefined, { op: 'gate', call: { command: 'click' } })).toEqual({ exists: true, takeover: null, ended: null, pause: { paused: false, held: null }, gate: { pass: true } })
    const challenge = await manager.browserTakeoverAsync('chat-1', undefined, { op: 'challenge', reason: 'captcha' })
    expect(challenge.takeover).toMatchObject({ kind: 'challenge', reason: 'captcha' })
    expect(challenge.takeover!.holder).toBeUndefined()
    manager.takeoverPanelAction(id, 'skip', { clientId: 'c1', sub: 'member-a', name: 'Member A', role: 'editor' })
    expect((await manager.browserTakeoverAsync('chat-1', undefined, { op: 'status' })).takeover).toBeNull()
    expect(await manager.browserTakeoverAsync('nobody', undefined, { op: 'gate', call: { command: 'click' } })).toMatchObject({ exists: false, gate: { pass: true } })
    expect(await manager.pageCardsAsync('chat-1', undefined, { op: 'status' })).toEqual({ exists: true, card: null })
    // Recordings are RUN-18's (browser-features.integration.test.ts)
  })

  test('named sessions keep their own cookies; main\'s profile is saved for the member, owner only', async () => {
    const main = await manager.createForSessionAsync('chat-1')
    await manager.navigate(main, `${origin}/cookie`)
    const other = await manager.createForSessionAsync('chat-1', { browserSession: 'buyer' })
    expect(other).not.toBe(main)
    await manager.navigate(other, `${origin}/`)
    expect(await manager.evaluate(other, 'document.cookie')).toBe('')
    // Another member's main session never has the first member's cookie.
    expect(await manager.evaluate(main, 'document.cookie')).toBe('shop=kept')
    const otherMember = await manager.createForSessionAsync('member-b-cookies')
    await manager.navigate(otherMember, `${origin}/`)
    expect(await manager.evaluate(otherMember, 'document.cookie')).toBe('')
    manager.destroyForSession('member-b-cookies')
    await manager.park(manager.inspect(main)!, 'test')
    const file = mainProfileFile(configDir, 'member-a')
    expect(existsSync(file)).toBe(true)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readFileSync(file, 'utf8')).toContain('"shop"')
  })

  test('a parked page opens again where it was, signed in', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `${origin}/cookie`)
    const record = manager.inspect(id)!
    record.lastUsedAt = 0
    await manager.sweep()
    expect(record.live).toBeNull()
    const snapshot = await manager.getAccessibilitySnapshot(id)
    expect(snapshot.url).toBe(`${origin}/cookie`)
    expect(await manager.evaluate(id, 'document.cookie')).toContain('shop=kept')
  })

  test('when Chromium goes away the session ends as lost, and the next call starts it again', async () => {
    const id = await manager.createForSessionAsync('chat-lost')
    await manager.navigate(id, `${origin}/`)
    const running = browsers.filter(browser => browser.isConnected())
    expect(running).toHaveLength(1)
    // Not the host's own close: as a crash
    await running[0]!.close()
    await Bun.sleep(200)
    expect(await manager.takeBrowserSessionEndAsync('chat-lost', undefined, { consume: false })).toEqual({ reason: 'lost', detail: 'the browser process ended' })
    expect(await manager.takeBrowserSessionEndAsync('chat-lost')).toMatchObject({ reason: 'lost' })
    expect(await manager.takeBrowserSessionEndAsync('chat-lost')).toBeNull()
    const again = await manager.createForSessionAsync('chat-lost')
    expect(again).not.toBe(id)
    expect((await manager.navigate(again, `${origin}/second`)).title).toBe('Second')
  })

  test('the session\'s browser closes with it; an idle Chromium closes', async () => {
    const id = await manager.createForSessionAsync('chat-close')
    await manager.navigate(id, `${origin}/`)
    manager.destroyForSession('chat-close')
    expect(manager.getInstance(id)).toBeUndefined()
    for (const instance of manager.listInstances()) manager.destroyInstance(instance.id)
    expect(manager.isChromiumRunning()).toBe(true)
    const idle = new HeadlessBrowserPaneManager({ configDir, network: loopbackOnlyNetwork(), sitePolicy, launch, sweep: false, chromiumIdleCloseMs: 0 })
    const idleId = await idle.createForSessionAsync('chat-idle')
    await idle.navigate(idleId, `${origin}/`)
    idle.destroyInstance(idleId)
    await Bun.sleep(100)
    await idle.sweep()
    expect(idle.isChromiumRunning()).toBe(false)
    await idle.shutdown()
  })
})
