/**
 * RUN-06 milestone 3, on real Chromium: the runner's limits (pages open at once, browsers per chat,
 * bytes per download and per chat's downloads), the kill switch and the counters, each with limits
 * small enough for a test. The network is `loopbackOnlyNetwork`, against a fixture site on 127.0.0.1.
 *
 * As in manager.integration.test.ts, Chromium is started sandboxed when it can be (run as a non-root
 * user for that), else without the sandbox with the reason printed; without a Chromium for this
 * Playwright the file is skipped with the reason.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type LaunchOptions } from 'playwright-core'
import { keepBunChildPipes } from '../chromium'
import { BROWSER_SWITCHED_OFF, HeadlessBrowserPaneManager, SWITCH_CHECK_INTERVAL_MS, type HeadlessBrowserPaneManagerOptions } from '../manager'
import { BrowserMetrics } from '../metrics'
import { loopbackOnlyNetwork } from '../network'
import type { SitePolicySource } from '../site-policy'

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
if (!probe.available) console.log(`[browser-host] limit tests skipped: no Chromium for playwright-core here (${probe.reason})`)
else if (!probe.sandbox) console.log(`[browser-host] Chromium's sandbox cannot start for this user (${probe.reason}); the test's launcher starts it unsandboxed.`)

const browsers: Browser[] = []
const launch = async (options: LaunchOptions): Promise<Browser> => {
  const browser = await chromium.launch({ ...options, chromiumSandbox: probe.sandbox && options.chromiumSandbox })
  browsers.push(browser)
  return browser
}

const MiB = 1024 ** 2
/** What the fixture site sent of each streamed file, and whether the browser stopped reading it. */
const streamed = new Map<string, { sent: number; cancelled: boolean }>()
const blockList: string[] = []
let blockStamp = 0
const sitePolicy: SitePolicySource = {
  settings: () => ({ allowList: [], blockList: [...blockList] }),
  settingsStamp: () => String(blockStamp),
  projectRules: () => ({ allow: [], block: [] }),
  projectStamp: () => '',
}

let server: ReturnType<typeof Bun.serve>
let origin = ''
let configDir = ''
let sessionRoot = ''
const managers: HeadlessBrowserPaneManager[] = []

/** A manager on the fixture site with the given limits; each chat's folder is `<sessionRoot>/<chat>`. */
function hostWith(options: Partial<HeadlessBrowserPaneManagerOptions> = {}): HeadlessBrowserPaneManager {
  const manager = new HeadlessBrowserPaneManager({ configDir, network: loopbackOnlyNetwork(), sitePolicy, launch, sweep: false, ...options })
  manager.setSessionPathResolver(sessionId => join(sessionRoot, sessionId))
  managers.push(manager)
  return manager
}

/** Waits until the chat's download of `filename` is no longer under way, and returns it. */
async function downloadOf(manager: HeadlessBrowserPaneManager, id: string, filename: string, timeoutMs = 15_000) {
  const started = Date.now()
  for (;;) {
    const entry = (await manager.getDownloads(id, { limit: 50 })).find(item => item.filename === filename)
    if (entry && entry.state !== 'started') return entry
    if (Date.now() - started > timeoutMs) throw new Error(`the download of ${filename} did not end (${entry?.state ?? 'not started'})`)
    await Bun.sleep(50)
  }
}

async function startDownload(manager: HeadlessBrowserPaneManager, id: string, path: string): Promise<void> {
  await manager.evaluate(id, `(() => { const a = document.createElement('a'); a.href = ${JSON.stringify(path)}; document.body.append(a); a.click() })()`)
}

const describeChromium = probe.available ? describe : describe.skip

describeChromium('the cloud browser\'s limits, kill switch and counters (RUN-06)', () => {
  beforeAll(() => {
    configDir = mkdtempSync(join(tmpdir(), 'browser-host-limits-'))
    sessionRoot = join(configDir, 'sessions')
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request) {
        const url = new URL(request.url)
        if (url.pathname === '/stream') {
          // A file of `mb` MiB in 128 KiB parts, 25 ms apart, so a cancel lands while it is under way
          const name = url.searchParams.get('name') ?? 'big.bin'
          const total = Number(url.searchParams.get('mb') ?? '1') * MiB
          const record = { sent: 0, cancelled: false }
          streamed.set(name, record)
          const part = new Uint8Array(128 * 1024).fill(97)
          const body = new ReadableStream<Uint8Array>({
            async pull(controller) {
              if (record.sent >= total) return controller.close()
              await Bun.sleep(25)
              const piece = part.subarray(0, Math.min(part.length, total - record.sent))
              record.sent += piece.length
              controller.enqueue(piece)
            },
            cancel() {
              record.cancelled = true
            },
          })
          return new Response(body, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(total), 'content-disposition': `attachment; filename="${name}"` } })
        }
        if (url.pathname === '/file') {
          const name = url.searchParams.get('name') ?? 'small.bin'
          const bytes = Number(url.searchParams.get('kb') ?? '1') * 1024
          return new Response(new Uint8Array(bytes).fill(98), { headers: { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}"` } })
        }
        const title = url.pathname === '/' ? 'Home' : `Page ${url.pathname.slice(1)}`
        return new Response(`<!doctype html><title>${title}</title><h1>${title}</h1><p>${url.pathname}</p>`, { headers: { 'content-type': 'text/html; charset=utf-8' } })
      },
    })
    origin = `http://127.0.0.1:${server.port}`
  })

  afterAll(async () => {
    for (const manager of managers) await manager.shutdown().catch(() => {})
    for (const browser of browsers) await browser.close().catch(() => {})
    server?.stop(true)
    rmSync(configDir, { recursive: true, force: true })
  })

  test('at most `livePages` pages are open at once: the least recently used one closes for a while, and both chats are told', async () => {
    const metrics = new BrowserMetrics()
    const manager = hostWith({ limits: { livePages: 2 }, metrics })
    const a = await manager.createForSessionAsync('chat-a')
    const b = await manager.createForSessionAsync('chat-b')
    const c = await manager.createForSessionAsync('chat-c')
    await manager.navigate(a, `${origin}/a`)
    await manager.navigate(b, `${origin}/b`)
    expect(metrics.snapshot().liveSessions).toBe(2)
    // A third page: chat-a's, used longest ago, closes
    await manager.navigate(c, `${origin}/c`)
    expect(manager.inspect(a)!.live).toBeNull()
    expect(manager.inspect(b)!.live).not.toBeNull()
    expect(manager.inspect(c)!.live).not.toBeNull()
    expect(metrics.snapshot().liveSessions).toBe(2)
    expect(await manager.takePageHealthAsync('chat-c')).toContain(
      `The cloud browser keeps at most 2 pages open at once, so it closed the least recently used one (browser "main" on ${origin}); that page opens again where it was on its next use.`,
    )
    // chat-a's next call opens its page again where it was (and chat-b's, now the oldest, closes)
    const snapshot = await manager.getAccessibilitySnapshot(a)
    expect(snapshot.url).toBe(`${origin}/a`)
    expect(manager.inspect(b)!.live).toBeNull()
    expect(await manager.takePageHealthAsync('chat-a')).toContain('This page was closed for a while because the cloud browser keeps at most 2 pages open at once')
    // Never more than the limit, whatever the order of calls
    for (const id of [b, c, a, b]) {
      await manager.getAccessibilitySnapshot(id)
      expect([a, b, c].filter(other => manager.inspect(other)!.live).length).toBeLessThanOrEqual(2)
    }
    manager.destroyForSession('chat-a')
    manager.destroyForSession('chat-b')
    manager.destroyForSession('chat-c')
  }, 60_000)

  test('a chat has at most `browsersPerChat` browsers: one more closes its least recently used one and says which', async () => {
    const manager = hostWith({ limits: { browsersPerChat: 2 } })
    const one = await manager.createForSessionAsync('chat-n', { browserSession: 'one' })
    await manager.navigate(one, `${origin}/one`)
    const two = await manager.createForSessionAsync('chat-n', { browserSession: 'two' })
    await manager.navigate(two, `${origin}/two`)
    // Another chat's browsers do not count
    const other = await manager.createForSessionAsync('chat-other', { browserSession: 'one' })
    await manager.navigate(other, `${origin}/other`)
    const three = await manager.createForSessionAsync('chat-n', { browserSession: 'three' })
    expect(manager.getInstance(one)).toBeUndefined()
    expect(manager.getInstance(two)).toBeDefined()
    expect(manager.getInstance(other)).toBeDefined()
    await manager.navigate(three, `${origin}/three`)
    expect(await manager.takePageHealthAsync('chat-n', 'three')).toContain(
      `A chat has at most 2 browsers in the cloud, so the least recently used one, "one" (on ${origin}), was closed to open this one.`,
    )
    // The same name again is the same browser, not one more
    expect(await manager.createForSessionAsync('chat-n', { browserSession: 'three' })).toBe(three)
    expect(manager.getInstance(two)).toBeDefined()
    manager.destroyForSession('chat-n')
    manager.destroyForSession('chat-other')
  }, 60_000)

  test('a download over `downloadBytes` is cancelled near the limit, its partial file deleted, and the agent told "Download too large"', async () => {
    const manager = hostWith({ limits: { downloadBytes: 2 * MiB } })
    const id = await manager.createForSessionAsync('chat-dl')
    await manager.navigate(id, `${origin}/`)
    await startDownload(manager, id, '/stream?mb=8&name=big.bin')
    const entry = await downloadOf(manager, id, 'big.bin')
    expect(entry.state).toBe('cancelled')
    expect(entry.savePath).toBeUndefined()
    const downloads = join(sessionRoot, 'chat-dl', 'downloads')
    expect(readdirSync(downloads).filter(name => name.startsWith('big.bin'))).toEqual([])
    // Stopped while it was under way: the site never sent the whole file
    expect(streamed.get('big.bin')!.sent).toBeLessThan(8 * MiB)
    expect(streamed.get('big.bin')!.sent).toBeGreaterThan(2 * MiB)
    expect(await manager.takePageHealthAsync('chat-dl')).toContain('Download too large: big.bin passed 2 MiB, the most one download can be, so it was cancelled and the partial file deleted.')
    // A download under the limit is kept
    await startDownload(manager, id, '/file?kb=512&name=fine.bin')
    expect(await downloadOf(manager, id, 'fine.bin')).toMatchObject({ state: 'completed', bytesReceived: 512 * 1024, savePath: join(downloads, 'fine.bin') })
    manager.destroyForSession('chat-dl')
  }, 60_000)

  test('a chat\'s downloads stop at `sessionDownloadBytes`, counting what its folder already holds', async () => {
    const manager = hostWith({ limits: { sessionDownloadBytes: 5 * MiB } })
    const downloads = join(sessionRoot, 'chat-quota', 'downloads')
    mkdirSync(downloads, { recursive: true })
    writeFileSync(join(downloads, 'earlier.bin'), new Uint8Array(4 * MiB))
    const id = await manager.createForSessionAsync('chat-quota')
    await manager.navigate(id, `${origin}/`)
    // 1.5 MiB arrives faster than a look: it is measured once more when it ends, and taken away
    await startDownload(manager, id, '/file?kb=1536&name=over.bin')
    expect(await downloadOf(manager, id, 'over.bin')).toMatchObject({ state: 'cancelled' })
    expect(existsSync(join(downloads, 'over.bin'))).toBe(false)
    expect(await manager.takePageHealthAsync('chat-quota')).toContain('Download too large: over.bin would take this chat\'s downloads past 5 MiB, so it was cancelled and the partial file deleted.')
    // What still fits is kept, and the earlier file is never touched
    await startDownload(manager, id, '/file?kb=512&name=fits.bin')
    expect(await downloadOf(manager, id, 'fits.bin')).toMatchObject({ state: 'completed' })
    expect(readdirSync(downloads).sort()).toEqual(['earlier.bin', 'fits.bin'])
    manager.destroyForSession('chat-quota')
  }, 60_000)

  test('the kill switch: every call answers the switched-off message, open pages end as lost, Chromium closes; off again, the next call starts it', async () => {
    let off = false
    const manager = hostWith({ isSwitchedOff: () => off })
    const removed: unknown[][] = []
    manager.onRemoved((...told) => { removed.push(told) })
    const first = browsers.length
    const id = await manager.createForSessionAsync('chat-switch')
    await manager.navigate(id, `${origin}/`)
    expect(manager.isChromiumRunning()).toBe(true)
    const mine = browsers[first]!
    off = true
    await expect(manager.getAccessibilitySnapshot(id)).rejects.toThrow(BROWSER_SWITCHED_OFF)
    expect(manager.isChromiumRunning()).toBe(false)
    expect(mine.isConnected()).toBe(false)
    expect(removed, 'the panel is told that nobody closed it').toEqual([[id, 'lost']])
    expect(await manager.takeBrowserSessionEndAsync('chat-switch')).toEqual({ reason: 'lost', detail: 'the browser was switched off for this workspace' })
    expect(() => manager.createForSession('chat-switch')).toThrow(BROWSER_SWITCHED_OFF)
    await expect(manager.createForSessionAsync('chat-switch')).rejects.toThrow(BROWSER_SWITCHED_OFF)
    off = false
    const again = await manager.createForSessionAsync('chat-switch')
    expect((await manager.navigate(again, `${origin}/back`)).title).toBe('Page back')
    expect(manager.isChromiumRunning()).toBe(true)
    // A switch that throws is read as on-is-unknown: calls go ahead
    const throwing = hostWith({ isSwitchedOff: () => { throw new Error('heartbeat not read yet') } })
    const t = await throwing.createForSessionAsync('chat-throws')
    expect((await throwing.navigate(t, `${origin}/t`)).title).toBe('Page t')
    manager.destroyForSession('chat-switch')
    throwing.destroyForSession('chat-throws')
  }, 60_000)

  test(`the kill switch on its timer: with no call at all, Chromium closes within ${SWITCH_CHECK_INTERVAL_MS / 1000} s`, async () => {
    let off = false
    const manager = hostWith({ isSwitchedOff: () => off, sweep: true })
    const first = browsers.length
    const id = await manager.createForSessionAsync('chat-timer')
    await manager.navigate(id, `${origin}/`)
    off = true
    const started = Date.now()
    // The host lets go of Chromium as it starts closing it; the process is gone a moment later
    while ((manager.isChromiumRunning() || browsers[first]!.isConnected()) && Date.now() - started < SWITCH_CHECK_INTERVAL_MS + 3_000) await Bun.sleep(100)
    expect(manager.isChromiumRunning()).toBe(false)
    expect(browsers[first]!.isConnected()).toBe(false)
    expect(Date.now() - started).toBeLessThanOrEqual(SWITCH_CHECK_INTERVAL_MS + 3_000)
    expect(await manager.takeBrowserSessionEndAsync('chat-timer')).toMatchObject({ reason: 'lost' })
    await manager.shutdown()
  }, 30_000)

  test('the counters: refusals by reason (never a URL), pages open and crashes', async () => {
    const metrics = new BrowserMetrics()
    const manager = hostWith({ metrics })
    const first = browsers.length
    const id = await manager.createForSessionAsync('chat-metrics')
    await manager.navigate(id, `${origin}/`)
    expect(metrics.snapshot().liveSessions).toBe(1)
    await expect(manager.navigate(id, 'http://example.com/?secret=abc')).rejects.toThrow('example.com is not on this browser\'s allow-list')
    blockList.push('127.0.0.1/private')
    blockStamp++
    try {
      await expect(manager.navigate(id, `${origin}/private/page`)).rejects.toThrow('was refused')
    } finally {
      blockList.length = 0
      blockStamp++
    }
    // A page's own request to a refused host counts too
    await manager.evaluate(id, `fetch('http://example.org/collect?d=1').catch(() => {})`)
    await manager.waitFor(id, { kind: 'network-idle', idleMs: 200, timeoutMs: 5_000 })
    expect(metrics.snapshot().refused).toEqual({ not_allowed: 2, site_policy: 1 })
    expect(metrics.prometheusText()).not.toContain('example')
    // Neither the query nor the path (RUN-18's `runner_browser_secret_types_total` is only a name)
    expect(metrics.prometheusText()).not.toMatch(/secret=|abc|\?|collect|private/)
    // Chromium going away on its own is a crash; the host's own close is not
    await browsers[first]!.close()
    await Bun.sleep(300)
    expect(metrics.snapshot().crashes).toBe(1)
    expect(metrics.snapshot().liveSessions).toBe(0)
    const again = await manager.createForSessionAsync('chat-metrics')
    await manager.navigate(again, `${origin}/again`)
    expect(metrics.snapshot().liveSessions).toBe(1)
    await manager.shutdown()
    expect(metrics.snapshot().crashes).toBe(1)
  }, 60_000)

  test('Chromium starts again and again in one runner process (40 starts: Bun\'s pipes, keepBunChildPipes)', async () => {
    // Each idle close or crash means another start. Under Bun 1.3.10, without keepBunChildPipes, the 23rd start
    // in one process lost its pipe and hung until Playwright's launch timeout. Run as its own `bun` process, as the runner runs.
    // Not spawnSync: the fixture site is served by this process
    const run = Bun.spawn([process.execPath, join(import.meta.dir, 'fixtures', 'restart-loop.ts')], {
      env: { ...process.env, RESTARTS: '40', SANDBOX: probe.sandbox ? '1' : '0', PAGE: `${origin}/` },
      stdout: 'pipe',
      stderr: 'ignore',
      timeout: 110_000,
    })
    const [out, code] = await Promise.all([new Response(run.stdout).text(), run.exited])
    expect(out.trim().split('\n').at(-1)).toBe('started 40')
    expect(code).toBe(0)
  }, 120_000)
})
