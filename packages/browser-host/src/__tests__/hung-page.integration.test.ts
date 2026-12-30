/**
 * A page whose script never ends, on real Chromium: the click that started it ends with what happened, the same page can be used again, and a
 * script that only waits is left alone. Skipped with the reason without a Chromium for this Playwright.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser } from 'playwright-core'
import { keepBunChildPipes } from '../chromium'
import { HeadlessBrowserPaneManager } from '../manager'
import { loopbackOnlyNetwork } from '../network'

keepBunChildPipes()
const browsers: Browser[] = []
const starts = async (chromiumSandbox: boolean) => chromium.launch({ headless: true, chromiumSandbox }).then(browser => browser.close().then(() => true), () => false)
// off Linux a launch under Bun can wait out playwright-core's 3-minute timeout
const sandbox = process.platform === 'linux' && await starts(true)
const available = sandbox || (process.platform === 'linux' && await starts(false))
if (!available) console.log('[browser-host] hung page tests skipped: no Chromium for playwright-core here')

describe.skipIf(!available)('a page whose script never ends', () => {
  let server: ReturnType<typeof Bun.serve>
  let manager: HeadlessBrowserPaneManager
  let configDir: string

  beforeAll(() => {
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: request => new URL(request.url).pathname === '/begins'
        ? new Response('<!doctype html><title>Begins</title><p>Hello</p><script>for (;;);</script>', { headers: { 'content-type': 'text/html' } })
        : new Response('<!doctype html><title>Till</title><p id="sum">0</p><button onclick="for (;;);">Count</button><button onclick="sum.textContent = 1 + Number(sum.textContent)">Add</button>', { headers: { 'content-type': 'text/html' } }),
    })
    configDir = mkdtempSync(join(tmpdir(), 'browser-host-hung-'))
    manager = new HeadlessBrowserPaneManager({
      configDir,
      network: loopbackOnlyNetwork(),
      sweep: false,
      hungPage: { askAfterMs: 500, answerMs: 1_500 },
      sitePolicy: { settings: () => ({ allowList: [], blockList: [] }), settingsStamp: () => '', projectRules: () => ({ allow: [], block: [] }), projectStamp: () => '' },
      launch: async options => {
        const browser = await chromium.launch({ ...options, chromiumSandbox: sandbox && options.chromiumSandbox })
        browsers.push(browser)
        return browser
      },
    })
  })

  afterAll(async () => {
    await manager?.shutdown()
    for (const browser of browsers) await browser.close().catch(() => {})
    server?.stop(true)
    if (configDir) rmSync(configDir, { recursive: true, force: true })
  })

  const refOf = async (id: string, name: string) => (await manager.getAccessibilitySnapshot(id)).nodes.find(node => node.name === name)!.ref

  test('the click ends with what happened, and the same page goes on', async () => {
    const id = await manager.createForSessionAsync('chat-1')
    await manager.navigate(id, `http://127.0.0.1:${server.port}/`)
    const began = Date.now()
    // not with `rejects`: while Bun waits in there, an answer of the browser is read only when a timer rings
    const told = await (async () => {
      await manager.clickElement(id, await refOf(id, 'Count'))
      // the click may be told as done before the script holds the page: then the next look at it says so
      await manager.evaluate(id, 'document.title')
    })().then(() => 'nothing', String)
    expect(told).toContain('did not answer for 2 seconds: a script of it ran without an end, and was stopped')
    expect(Date.now() - began).toBeLessThan(10_000)
    await manager.clickElement(id, await refOf(id, 'Add'))
    expect(await manager.evaluate(id, 'document.getElementById("sum").textContent')).toBe('1')
  }, 30_000)

  test('a script that waits longer than that is left alone', async () => {
    const id = await manager.createForSessionAsync('chat-2')
    await manager.navigate(id, `http://127.0.0.1:${server.port}/`)
    expect(await manager.evaluate(id, 'new Promise(done => setTimeout(() => done("late"), 3500))')).toBe('late')
  }, 30_000)

  test('a page that never ends beginning does not hold the browser, and another page opens in it', async () => {
    const id = await manager.createForSessionAsync('chat-3')
    // the first thing that this browser opens: whatever stops the script has to be there before it. Not with `rejects`, as above
    const told = await manager.navigate(id, `http://127.0.0.1:${server.port}/begins`).then(() => 'nothing', String)
    expect(told).toContain('ran without an end')
    expect((await manager.navigate(id, `http://127.0.0.1:${server.port}/`)).title).toBe('Till')
  }, 30_000)
})

// Nobody asks this page for anything when its script begins to run for ever, so nothing stops it: whoever closes it must not wait for its answer.
describe.skipIf(!available)('a page that stops answering while nobody asks it for anything', () => {
  let server: ReturnType<typeof Bun.serve>
  let signedIn = false
  const over: Array<() => Promise<unknown> | void> = []

  beforeAll(() => {
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: request => {
        if (!request.url.endsWith('/signs-in')) return new Response('<!doctype html><title>Till</title>', { headers: { 'content-type': 'text/html' } })
        // only once: opened again, it says nothing of who was there
        const first = !signedIn
        signedIn = true
        return new Response(`<!doctype html><title>Signed in</title><script>${first ? 'localStorage.setItem("who", "Mia")' : ''}</script>`, {
          headers: { 'content-type': 'text/html', ...(first ? { 'set-cookie': 'till=7; Max-Age=3600; Path=/' } : {}) },
        })
      },
    })
  })
  beforeEach(() => { signedIn = false })
  afterEach(async () => { for (const end of over.splice(0)) await end() })
  afterAll(() => { server?.stop(true) })

  const address = (path: string) => `http://127.0.0.1:${server.port}${path}`
  const host = (options: { limits?: { livePages: number }; parkAfterMs?: number } = {}) => {
    const configDir = mkdtempSync(join(tmpdir(), 'browser-host-hung-'))
    let browser: Browser | undefined
    const manager = new HeadlessBrowserPaneManager({
      configDir,
      network: loopbackOnlyNetwork(),
      sweep: false,
      sitePolicy: { settings: () => ({ allowList: [], blockList: [] }), settingsStamp: () => '', projectRules: () => ({ allow: [], block: [] }), projectStamp: () => '' },
      launch: async launchOptions => {
        browser = await chromium.launch({ ...launchOptions, chromiumSandbox: sandbox && launchOptions.chromiumSandbox })
        browsers.push(browser)
        return browser
      },
      ...options,
    })
    over.push(async () => { await browser?.close().catch(() => {}); rmSync(configDir, { recursive: true, force: true }) })
    return { manager, contexts: () => browser!.contexts().length }
  }
  const hangsIn = async (manager: HeadlessBrowserPaneManager, chat: string) => {
    const id = await manager.createForSessionAsync(chat)
    await manager.navigate(id, address('/signs-in'))
    await manager.evaluate(id, 'void setTimeout(() => { for (;;); }, 300)')
    await Bun.sleep(600)
    return id
  }
  const keptBy = async (manager: HeadlessBrowserPaneManager, id: string) => {
    await manager.navigate(id, address('/'))
    return manager.evaluate(id, '`${localStorage.getItem("who")} ${document.cookie}`')
  }

  test('is closed all the same, and the sign-in that it kept is there in the next browser', async () => {
    const { manager, contexts } = host()
    manager.destroyInstance(await hangsIn(manager, 'chat-1'))
    for (const end = Date.now() + 15_000; contexts() > 0 && Date.now() < end;) await Bun.sleep(50)
    expect(contexts()).toBe(0)
    expect(await keptBy(manager, await manager.createForSessionAsync('chat-2'))).toBe('Mia till=7')
  }, 60_000)

  test('makes room for the page of another chat, and opens again with its sign-in', async () => {
    const { manager } = host({ limits: { livePages: 1 } })
    const first = await hangsIn(manager, 'chat-1')
    const other = await manager.createForSessionAsync('chat-2')
    expect((await manager.navigate(other, address('/'))).title).toBe('Till')
    expect(manager.inspect(first)).toMatchObject({ live: null })
    expect(await keptBy(manager, first)).toBe('Mia till=7')
  }, 60_000)

  test('closes when nobody has used it for a while; a call that comes meanwhile waits and gets the page opened again', async () => {
    const { manager } = host({ parkAfterMs: 1 })
    const id = await hangsIn(manager, 'chat-1')
    const swept = manager.sweep()
    await Bun.sleep(100)
    const title = manager.evaluate(id, 'document.title')
    await swept
    expect(await title).toBe('Signed in')
    expect(await keptBy(manager, id)).toBe('Mia till=7')
  }, 60_000)

  test('does not keep the program from ending', async () => {
    const { manager } = host()
    await hangsIn(manager, 'chat-1')
    await manager.shutdown()
    expect(manager.isChromiumRunning()).toBe(false)
  }, 60_000)
})
