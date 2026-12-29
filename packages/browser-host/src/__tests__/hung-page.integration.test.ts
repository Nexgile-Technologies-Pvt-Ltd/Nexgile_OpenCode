/**
 * A page whose script never ends, on real Chromium: the click that started it ends with what happened, the same page can be used again, and a
 * script that only waits is left alone. Skipped with the reason without a Chromium for this Playwright.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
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
    await expect(manager.navigate(id, `http://127.0.0.1:${server.port}/begins`)).rejects.toThrow('ran without an end')
    expect((await manager.navigate(id, `http://127.0.0.1:${server.port}/`)).title).toBe('Till')
  }, 30_000)
})
