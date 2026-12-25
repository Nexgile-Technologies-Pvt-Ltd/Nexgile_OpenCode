/**
 * RUN-14 (E6): the live view on real Chromium, against a fixture page served on 127.0.0.1: watch and
 * frames (A1), input into a field (A3a's typing, A3e), a text that is too long (A5d), a new view
 * size (A3f, C14), a page that is watched stays open (C35), a browser that closes while
 * watched (C7), Chromium lost while watched (C8), and sign-in privacy: only the member who took
 * over after a security check sees it (A5c). Without a Chromium for this Playwright the file is
 * skipped with the reason; as root Chromium's sandbox cannot start, so the test's launcher starts it
 * without (as RUN-06's tests do).
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type LaunchOptions } from 'playwright-core'
import type { BrowserPanelFrame, BrowserPanelInput } from '@nexgile/shared/protocol'
import { keepBunChildPipes } from '../chromium'
import { jpegSize, STALLED_PAUSE_MS } from '../live-view'
import { HeadlessBrowserPaneManager } from '../manager'
import { BrowserMetrics } from '../metrics'
import { loopbackOnlyNetwork } from '../network'
import { NO_SITE_RULES } from '../site-policy'

/**
 * The runner's image runs full Chromium in its new headless mode, which paints differently from the
 * headless shell Playwright picks by default (the first frame after a resize was stale there and not
 * here), so the tests take full Chromium (`channel: 'chromium'`) when it is installed.
 */
async function probeChromium(): Promise<{ available: boolean; sandbox: boolean; channel?: 'chromium'; reason?: string }> {
  // browser-host serves the cloud runner, whose Chromium is the Linux image's; off Linux a launch under Bun can
  // wait out playwright-core's 3-minute timeout (twice for the sandbox fallback) before failing
  if (process.platform !== 'linux') return { available: false, sandbox: false, reason: 'Linux only (the cloud runner image)' }
  let reason = ''
  for (const channel of ['chromium', undefined] as const) {
    for (const sandbox of [true, false]) {
      try {
        const browser = await chromium.launch({ headless: true, chromiumSandbox: sandbox, ...(channel ? { channel } : {}) })
        await browser.close()
        return { available: true, sandbox, ...(channel ? { channel } : {}) }
      } catch (error) {
        reason = String((error as Error).message).split('\n')[0] ?? ''
      }
    }
  }
  return { available: false, sandbox: false, reason }
}

keepBunChildPipes()
const probe = await probeChromium()
if (!probe.available) console.log(`[browser-host] live view integration tests skipped: no Chromium for playwright-core here (${probe.reason})`)
else if (!probe.channel) console.log('[browser-host] live view integration tests run on the headless shell: full Chromium is not installed for this Playwright')

const browsers: Browser[] = []
const launch = async (options: LaunchOptions): Promise<Browser> => {
  const browser = await chromium.launch({ ...options, ...(probe.channel ? { channel: probe.channel } : {}), chromiumSandbox: probe.sandbox && options.chromiumSandbox })
  browsers.push(browser)
  return browser
}

const PAGE = `<!doctype html><html><head><title>Live view</title><style>body{margin:0;font:16px sans-serif} #name{position:absolute;left:100px;top:100px;width:300px;height:30px}</style></head><body>
<input id="name" aria-label="Name">
<p id="tick" style="position:absolute;top:200px;left:100px">0</p>
<script>let n = 0; setInterval(() => { document.getElementById('tick').textContent = String(++n) }, 30)</script>
</body></html>`

/** A page that paints once: green to its last pixel, so a frame that shows less than the whole page is not green in its corner. */
const STILL_PAGE = `<!doctype html><html><head><title>Still</title><style>body{margin:0;background:#fff} main{width:100vw;height:100vh;background:#00a000}</style></head><body><main><a href="/still/next">Next</a></main></body></html>`

let server: ReturnType<typeof Bun.serve>
let origin = ''
let manager: HeadlessBrowserPaneManager
const metrics = new BrowserMetrics()
const frames: Array<{ clientId: string; instanceId: string; frame: BrowserPanelFrame; receivedAt: number }> = []

const caller = (clientId: string) => ({ clientId, sub: `member-${clientId}`, name: `Member ${clientId}`, role: 'editor' as const })
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const framesOf = (clientId: string, instanceId: string) => frames.filter(f => f.clientId === clientId && f.instanceId === instanceId)

async function waitFor(check: () => boolean, ms = 5_000): Promise<void> {
  const until = Date.now() + ms
  while (!check()) {
    if (Date.now() > until) throw new Error('timed out')
    await sleep(20)
  }
}

/** A watcher that acknowledges each frame as it comes, for `ms`. */
async function watchFor(clientId: string, instanceId: string, ms: number): Promise<void> {
  const until = Date.now() + ms
  let acked = 0
  while (Date.now() < until) {
    const last = framesOf(clientId, instanceId).at(-1)
    if (last && last.frame.seq !== acked) {
      acked = last.frame.seq
      manager.frameAck(instanceId, acked, caller(clientId))
    }
    await sleep(5)
  }
}

/**
 * Acknowledges each frame as it comes until one sent after the call matches `match`. An ack can send
 * the newest frame at once, so the count is taken before the first ack.
 */
async function nextFrameWhere(clientId: string, instanceId: string, match: (frame: BrowserPanelFrame) => boolean, ms = 10_000): Promise<BrowserPanelFrame> {
  const from = framesOf(clientId, instanceId).length
  const until = Date.now() + ms
  let acked = -1
  for (;;) {
    const found = framesOf(clientId, instanceId).slice(from).find(f => match(f.frame))
    if (found) return found.frame
    if (Date.now() > until) throw new Error('timed out waiting for a frame')
    const last = framesOf(clientId, instanceId).at(-1)
    if (last && last.frame.seq !== acked) {
      acked = last.frame.seq
      manager.frameAck(instanceId, acked, caller(clientId))
    }
    await sleep(10)
  }
}

async function openPage(session: string): Promise<string> {
  const id = manager.createForSession(session)
  await manager.navigate(id, `${origin}/`)
  return id
}

const describeChromium = probe.available ? describe : describe.skip

describeChromium('the live view on Chromium (RUN-14)', () => {
  beforeAll(() => {
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: request => new Response(new URL(request.url).pathname.startsWith('/still') ? STILL_PAGE : PAGE, { headers: { 'content-type': 'text/html; charset=utf-8' } }),
    })
    origin = `http://127.0.0.1:${server.port}`
    manager = new HeadlessBrowserPaneManager({
      configDir: mkdtempSync(join(tmpdir(), 'browser-host-live-')),
      network: loopbackOnlyNetwork(),
      sitePolicy: NO_SITE_RULES,
      launch,
      sweep: false,
      parkAfterMs: 50,
      metrics,
    })
    manager.onFrame((clientId, instanceId, frame) => { frames.push({ clientId, instanceId, frame, receivedAt: Date.now() }) })
  }, 30_000)

  afterAll(async () => {
    await manager?.shutdown()
    for (const browser of browsers) await browser.close().catch(() => {})
    server?.stop(true)
  }, 30_000)

  test('frames are JPEGs of at most 1280 x 800, at most 10 a second, none before the last one was acknowledged (A1)', async () => {
    const id = await openPage('chat-frames')
    expect(await manager.watch(id, {}, caller('a'))).toEqual({ ok: true, width: 1280, height: 800 })
    await waitFor(() => framesOf('a', id).length >= 1)
    // Not acknowledged: the page keeps painting, and nothing more comes
    await sleep(600)
    expect(framesOf('a', id).length).toBe(1)
    const first = framesOf('a', id)[0]!.frame
    const bytes = Buffer.from(first.data, 'base64')
    expect([bytes[0], bytes[1], bytes.at(-2), bytes.at(-1)]).toEqual([0xff, 0xd8, 0xff, 0xd9])
    expect(jpegSize(first.data)).toEqual({ width: first.width, height: first.height })
    expect(first.width).toBeLessThanOrEqual(1280)
    expect(first.height).toBeLessThanOrEqual(800)
    expect(Math.abs(Date.now() - first.at)).toBeLessThan(10_000)
    // Acknowledging each frame for 2 s: at most 10 a second, each sent only after the ack of the one before
    const before = framesOf('a', id).length
    manager.frameAck(id, first.seq, caller('a'))
    await watchFor('a', id, 2_000)
    const got = framesOf('a', id).slice(before)
    expect(got.length).toBeGreaterThan(5)
    expect(got.length).toBeLessThanOrEqual(21)
    for (let i = 1; i < got.length; i++) expect(got[i]!.receivedAt - got[i - 1]!.receivedAt).toBeGreaterThanOrEqual(95)
    expect(metrics.snapshot().framesDropped).toBeGreaterThan(0)
    manager.unwatch(id, caller('a'))
  }, 30_000)

  test('a watcher that stops acknowledging: the painting page\'s screencast stops after 2 s; its ack brings the newest frame at once, and frames again (A2)', async () => {
    const id = await openPage('chat-stall')
    await manager.watch(id, {}, caller('a'))
    await waitFor(() => framesOf('a', id).length >= 1)
    const first = framesOf('a', id)[0]!.frame
    // The page paints all along: frames come and are dropped for the waiting watcher, then stop coming
    await sleep(1_000)
    const dropping = metrics.snapshot().framesDropped
    await sleep(STALLED_PAUSE_MS + 1_000)
    const stopped = metrics.snapshot().framesDropped
    expect(stopped).toBeGreaterThan(dropping)
    await sleep(1_500)
    expect(metrics.snapshot().framesDropped).toBe(stopped)
    expect(framesOf('a', id).length).toBe(1)
    // The ack: the newest frame kept at the stop, at once, then the screencast's new frames
    const acked = Date.now()
    manager.frameAck(id, first.seq, caller('a'))
    await waitFor(() => framesOf('a', id).length >= 2, 1_000)
    expect(framesOf('a', id)[1]!.receivedAt - acked).toBeLessThan(200)
    await watchFor('a', id, 1_500)
    expect(framesOf('a', id).length).toBeGreaterThan(5)
    manager.unwatch(id, caller('a'))
  }, 30_000)

  test('typing into a field: a click, then 30 key events in one call, in order; 51 is rate (A3a, A3e)', async () => {
    const id = await openPage('chat-typing')
    const watch = await manager.watch(id, { maxWidth: 640, maxHeight: 400 }, caller('a'))
    expect(watch).toEqual({ ok: true, width: 640, height: 400 })
    await waitFor(() => framesOf('a', id).length >= 1)
    const frame = framesOf('a', id).at(-1)!.frame
    // The field is at (100..400, 100..130) in page pixels: half that in the frame's
    const click: BrowserPanelInput[] = [
      { kind: 'mouse', action: 'move', x: 100, y: 57 },
      { kind: 'mouse', action: 'down', x: 100, y: 57 },
      { kind: 'mouse', action: 'up', x: 100, y: 57 },
    ]
    expect([frame.width, frame.height]).toEqual([640, 400])
    // The agent's browser: input waits for Take over (RUN-14 step 5)
    expect(await manager.panelInput(id, click, caller('a'))).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })
    manager.takeoverPanelAction(id, 'take-over', caller('a'))
    expect(await manager.panelInput(id, click, caller('a'))).toEqual({ accepted: true, applied: 3 })
    const text = 'the quick brown fox jumps over'.slice(0, 30)
    expect(text.length).toBe(30)
    const keys: BrowserPanelInput[] = [...text].map(char => ({ kind: 'key', action: 'down', key: char, code: char === ' ' ? 'Space' : `Key${char.toUpperCase()}` }))
    expect(await manager.panelInput(id, keys, caller('a'))).toEqual({ accepted: true, applied: 30 })
    expect(await manager.evaluate(id, 'document.getElementById("name").value')).toBe(text)
    // A paste, and Backspace (a key that types nothing)
    expect(await manager.panelInput(id, [{ kind: 'text', text: '!!' }, { kind: 'key', action: 'down', key: 'Backspace', code: 'Backspace' }, { kind: 'key', action: 'up', key: 'Backspace', code: 'Backspace' }], caller('a'))).toEqual({ accepted: true, applied: 3 })
    expect(await manager.evaluate(id, 'document.getElementById("name").value')).toBe(`${text}!`)
    expect(await manager.panelInput(id, Array.from({ length: 51 }, () => keys[0]!), caller('a'))).toEqual({ accepted: false, applied: 0, reason: 'rate' })
    // A text of 10,001 characters: too-large, the field unchanged (A5d)
    expect(await manager.panelInput(id, { kind: 'text', text: 'x'.repeat(10_001) }, caller('a'))).toEqual({ accepted: false, applied: 0, reason: 'too-large' })
    expect(await manager.evaluate(id, 'document.getElementById("name").value')).toBe(`${text}!`)
    manager.unwatch(id, caller('a'))
  }, 30_000)

  test('sign-in privacy: while A has the browser after a security check only A gets frames; B gets one within 2 s of the hand-back (A5c, C36)', async () => {
    const id = await openPage('chat-private')
    await manager.watch(id, {}, caller('a'))
    await manager.watch(id, {}, caller('b'))
    await nextFrameWhere('b', id, () => true)
    await manager.browserTakeoverAsync('chat-private', undefined, { op: 'challenge', reason: 'captcha' })
    manager.takeoverPanelAction(id, 'take-over', caller('a'))
    const aBefore = framesOf('a', id).length
    const bBefore = framesOf('b', id).length
    await Promise.all([watchFor('a', id, 1_500), watchFor('b', id, 1_500)])
    expect(framesOf('a', id).length).toBeGreaterThan(aBefore + 3)
    expect(framesOf('b', id).length).toBe(bBefore)
    const handedBack = Date.now()
    manager.takeoverPanelAction(id, 'done', caller('a'))
    await nextFrameWhere('b', id, () => true, 2_000)
    expect(Date.now() - handedBack).toBeLessThan(2_000)
    manager.unwatch(id, caller('a'))
    manager.unwatch(id, caller('b'))
  }, 30_000)

  test('set-view-size 390 x 844: the next frame is 390 x 844, and the agent is told (A3f, C14); sizes are clamped (C13)', async () => {
    const id = await openPage('chat-size')
    await manager.watch(id, {}, caller('a'))
    await waitFor(() => framesOf('a', id).length >= 1)
    expect(await manager.setViewSize(id, { width: 390, height: 844 }, caller('a'))).toEqual({ width: 390, height: 844 })
    // Frames of the old size may still be on their way; the first of the new size is 390 x 844 exactly
    const next = await nextFrameWhere('a', id, frame => frame.width !== 1280)
    expect([next.width, next.height]).toEqual([390, 844])
    expect(jpegSize(next.data)).toEqual({ width: 390, height: 844 })
    expect(await manager.evaluate(id, '[innerWidth, innerHeight]')).toEqual([390, 844])
    expect(await manager.takePageHealthAsync('chat-size')).toContain('A person watching this browser changed its page size to 390 x 844')
    expect(await manager.setViewSize(id, { width: 100, height: 100 }, caller('a'))).toEqual({ width: 320, height: 240 })
    expect(await manager.setViewSize(id, { width: 5000, height: 5000 }, caller('a'))).toEqual({ width: 1920, height: 1200 })
    await expect(manager.setViewSize(id, { width: '390', height: 844 }, caller('a'))).rejects.toThrow('A view size is a width and a height')
    // A frame of a 1920 x 1200 page fits 1280 x 800
    const fitted = await nextFrameWhere('a', id, frame => frame.width === 1280)
    expect(fitted.height).toBe(800)
    expect(jpegSize(fitted.data)).toEqual({ width: 1280, height: 800 })
    manager.unwatch(id, caller('a'))
  }, 30_000)

  test('the small picture of each step does not show in the live view: every frame is the whole page, also the last one', async () => {
    const id = await openPage('chat-steps')
    const judge = await browsers.at(-1)!.newPage()
    await manager.navigate(id, `${origin}/still`)
    await manager.watch(id, {}, caller('a'))
    await waitFor(() => framesOf('a', id).length >= 1)
    let stop = false
    const watching = (async () => { while (!stop) await watchFor('a', id, 50) })()
    const seen: string[] = []
    for (let step = 0; step < 12; step++) {
      const from = framesOf('a', id).length
      const started = await manager.browserStepAsync('chat-steps', undefined, { op: 'start', command: ['navigate', `${origin}/still/${step}`] })
      await manager.navigate(id, `${origin}/still/${step}`)
      await manager.browserStepAsync('chat-steps', undefined, { op: 'finish', id: started!.id, command: ['navigate', `${origin}/still/${step}`], startedAt: Date.now(), ok: true })
      await sleep(step % 2 ? 700 : 60)
      // The picture is taken beside the agent's work: a step that the next page follows at once can go without one, and has its words
      if (step % 2) await waitFor(() => !!manager.inspect(id)!.steps.find(started!.id)?.thumbnail)
      for (const { frame } of framesOf('a', id).slice(from)) {
        // Text, not a function: what it uses are the page's own globals, which this package's types do not have
        seen.push(await judge.evaluate<string>(`(async () => {
          const image = await createImageBitmap(await (await fetch('data:image/jpeg;base64,${frame.data}')).blob())
          const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
          context.drawImage(image, 0, 0)
          const [red, green] = context.getImageData(image.width - 10, image.height - 10, 1, 1).data
          return image.width + 'x' + image.height + (green > 120 && red < 60 ? ' whole' : ' not whole')
        })()`))
      }
    }
    stop = true
    await watching
    // The frames of a shrunk page came as 240 x 150, some of them with the page in a corner of the picture
    expect([...new Set(seen)]).toEqual(['1280x800 whole'])
    // And the steps had their pictures, small ones
    expect(manager.inspect(id)!.steps.list().at(-1)!.thumbnail).toMatchObject({ width: 240, height: 150 })
    manager.unwatch(id, caller('a'))
  }, 60_000)

  test('a watched page is never parked; once nobody watches, it parks when idle (C35)', async () => {
    const id = await openPage('chat-park')
    await manager.watch(id, {}, caller('a'))
    await sleep(100)
    await manager.sweep()
    expect(manager.inspect(id)?.live).not.toBeNull()
    manager.unwatch(id, caller('a'))
    await sleep(100)
    await manager.sweep()
    expect(manager.inspect(id)?.live).toBeNull()
    // Watching again opens it where it was and frames come
    const before = framesOf('a', id).length
    await manager.watch(id, {}, caller('a'))
    await waitFor(() => framesOf('a', id).length > before)
    expect(manager.inspect(id)?.live).not.toBeNull()
    expect(await manager.evaluate(id, 'location.href')).toBe(`${origin}/`)
    manager.unwatch(id, caller('a'))
  }, 30_000)

  test('a browser closed while watched: no more frames, nobody watches it, and watch says it is closed (C7, A5d)', async () => {
    const id = await openPage('chat-close')
    await manager.watch(id, {}, caller('a'))
    await waitFor(() => framesOf('a', id).length >= 1)
    manager.destroyInstance(id)
    expect(manager.watchersOf(id)).toEqual([])
    const seen = framesOf('a', id).length
    await sleep(300)
    expect(framesOf('a', id).length).toBe(seen)
    await expect(manager.watch(id, {}, caller('a'))).rejects.toThrow('This browser is no longer open.')
    expect(await manager.panelInput(id, { kind: 'text', text: 'x' }, caller('a'))).toEqual({ accepted: false, applied: 0, reason: 'unknown-instance' })
  }, 30_000)

  test('a client that goes away watches nothing any more (C6)', async () => {
    const id = await openPage('chat-release')
    await manager.watch(id, {}, caller('a'))
    await manager.watch(id, {}, caller('b'))
    manager.releaseClient('a')
    expect(manager.watchersOf(id)).toEqual(['b'])
    manager.releaseClient('b')
  }, 30_000)

  // Last: it ends this file's Chromium (the next call would start another)
  test('Chromium lost while watched: as a close, and the session ends as lost (C8)', async () => {
    const id = await openPage('chat-lost')
    await manager.watch(id, {}, caller('a'))
    await waitFor(() => framesOf('a', id).length >= 1)
    const running = browsers.filter(browser => browser.isConnected())
    expect(running).toHaveLength(1)
    // Not the host's own close: as a crash
    await running[0]!.close()
    await waitFor(() => manager.watchersOf(id).length === 0)
    const seen = framesOf('a', id).length
    await sleep(300)
    expect(framesOf('a', id).length).toBe(seen)
    // The page's close and the process's end race: either is the reason given
    const ended = await manager.takeBrowserSessionEndAsync('chat-lost')
    expect(ended?.reason).toBe('lost')
    expect(['the browser process ended', 'the page closed']).toContain(ended?.detail ?? '')
    await expect(manager.watch(id, {}, caller('a'))).rejects.toThrow('This browser is no longer open.')
    expect(await manager.panelInput(id, { kind: 'text', text: 'x' }, caller('a'))).toEqual({ accepted: false, applied: 0, reason: 'unknown-instance' })
  }, 30_000)
})
