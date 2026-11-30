/**
 * RUN-15 step 1: sealed pages. The queue and its limits with fake jobs (no Chromium), then on real
 * Chromium: the route refuses every load, WebSockets and WebRTC send nothing, dialogs and pop-ups
 * close, the page stays where it was loaded, and a page that crashes, loops or loses its browser ends
 * its job. Without a Chromium for this Playwright the Chromium part is skipped with the reason.
 */

import { afterAll, describe, expect, test } from 'bun:test'
import { createSocket } from 'node:dgram'
import { networkInterfaces } from 'node:os'
import { chromium, type Browser } from 'playwright-core'
import { SILENT_LOG } from '../log'
import {
  SEALED_CHROMIUM_ARGS,
  SEALED_DEAD_PROXY,
  SEALED_LIMITS,
  SEALED_ORIGIN,
  SealedBusyError,
  SealedPageLost,
  SealedPages,
  isClosedTargetError,
  shortAddress,
  type SealedLoad,
} from '../sealed'
import { killChromium, probeChromium, recordingLauncher, sayProbe } from './sealed-helpers'

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0))

/** A job that holds its place until `release()`. */
function gate(): { wait: Promise<void>; release: () => void } {
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  return { wait, release }
}

describe('the queue of sealed jobs (RUN-15)', () => {
  test('limits: 2 pages at once, 20 checks and exports in the queue, Chromium closes after a minute without a job', () => {
    expect(SEALED_LIMITS).toEqual({ pages: 2, queued: 20, idleCloseMs: 60_000 })
  })

  test('25 render checks at once: 20 are taken and finish in arrival order, 2 at a time; 5 are refused with the busy words', async () => {
    const pool = new SealedPages({ log: SILENT_LOG })
    const started: number[] = []
    let running = 0
    let most = 0
    const gates = Array.from({ length: 25 }, () => gate())
    const jobs = gates.map((g, i) => pool.run('render_check', async () => {
      running++
      most = Math.max(most, running)
      started.push(i)
      await g.wait
      running--
      return i
    }).then(value => ({ value }), (error: unknown) => ({ error })))
    await tick()
    expect(pool.stats().queued.render_check).toBe(20)
    expect(pool.stats().running).toBe(2)
    for (const g of gates) {
      g.release()
      await tick()
    }
    const results = await Promise.all(jobs)
    const done = results.filter((r): r is { value: number } => 'value' in r).map(r => r.value)
    const refused = results.filter((r): r is { error: unknown } => 'error' in r).map(r => r.error)
    expect(done).toEqual(Array.from({ length: 20 }, (_, i) => i))
    expect(refused).toHaveLength(5)
    for (const error of refused) {
      expect(error).toBeInstanceOf(SealedBusyError)
      expect((error as Error).message).toBe('The render check is busy and did not run.')
    }
    expect(started).toEqual(done)
    expect(most).toBe(2)
    expect(pool.stats().queued).toEqual({ render_check: 0, export: 0, thumbnail: 0 })
  })

  test('exports count with render checks; the 21st asks to try again; posters are not counted and still wait their turn', async () => {
    const pool = new SealedPages({ log: SILENT_LOG })
    const hold = gate()
    const held = [
      ...Array.from({ length: 10 }, () => pool.run('render_check', () => hold.wait)),
      ...Array.from({ length: 10 }, () => pool.run('export', () => hold.wait)),
    ]
    const poster = pool.run('thumbnail', async () => 'poster')
    await expect(pool.run('export', async () => 'x')).rejects.toThrow('Too many exports are running. Try again in a minute.')
    await expect(pool.run('render_check', async () => 'x')).rejects.toThrow('The render check is busy and did not run.')
    expect(pool.stats().queued).toEqual({ render_check: 10, export: 10, thumbnail: 1 })
    hold.release()
    await Promise.all(held)
    expect(await poster).toBe('poster')
  })

  test('a job that throws frees its place; the queue length is reported as it changes', async () => {
    const lengths: string[] = []
    const pool = new SealedPages({ log: SILENT_LOG, onQueue: (kind, length) => lengths.push(`${kind}=${length}`) })
    await expect(pool.run('export', async () => { throw new Error('drawing failed') })).rejects.toThrow('drawing failed')
    expect(pool.stats().running).toBe(0)
    expect(await pool.run('export', async () => 'next')).toBe('next')
    expect(lengths).toEqual(['export=1', 'export=0', 'export=1', 'export=0'])
  })

  test('Chromium is started with its sandbox, the dead proxy for every address and WebRTC only through it', () => {
    const pool = new SealedPages({ log: SILENT_LOG, executablePath: '/opt/nexgile/libexec/chromium' })
    const options = pool.chromium.launchOptions()
    expect(options.chromiumSandbox).toBe(true)
    expect(options.headless).toBe(true)
    expect(options.executablePath).toBe('/opt/nexgile/libexec/chromium')
    expect(options.proxy).toEqual({ server: SEALED_DEAD_PROXY })
    expect(SEALED_DEAD_PROXY).toBe('http://127.0.0.1:9')
    expect(options.args).toEqual([...SEALED_CHROMIUM_ARGS])
    expect(options.args).toContain('--force-webrtc-ip-handling-policy=disable_non_proxied_udp')
  })

  test("Playwright's words for a target that went away are known", () => {
    expect(isClosedTargetError(new Error('page.goto: Target page, context or browser has been closed'))).toBe(true)
    expect(isClosedTargetError(new Error('browserContext.newPage: Target closed'))).toBe(true)
    expect(isClosedTargetError(new Error('page.evaluate: Target crashed'))).toBe(true)
    expect(isClosedTargetError(new Error('Loading the artifact took longer than 10 s'))).toBe(false)
  })

  test('an address in a message is cut, and a data: URL never shows its content', () => {
    expect(shortAddress('data:text/html,<h1>secret</h1>')).toBe('data:text/html,…')
    expect(shortAddress(`https://example.com/${'a'.repeat(300)}`)).toHaveLength(200)
    expect(shortAddress('https://example.com/a.png')).toBe('https://example.com/a.png')
  })
})

const probe = await probeChromium()
sayProbe('sealed.test.ts', probe)
const describeChromium = probe.available ? describe : describe.skip

describeChromium('sealed pages on Chromium (RUN-15)', () => {
  const { launch, launched } = recordingLauncher(probe)
  const pool = new SealedPages({ log: SILENT_LOG, launch })
  afterAll(async () => { await pool.close('shutdown') })

  /** Loads `html` in a sealed page and gives what it saw. */
  async function seal(html: string, options: { settleMs?: number; ms?: number } = {}) {
    const blocked: SealedLoad[] = []
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    return pool.run('render_check', async (job) => {
      const sealed = await job.open({ width: 800, height: 600, onBlocked: load => blocked.push(load), onConsoleError: text => consoleErrors.push(text), onPageError: text => pageErrors.push(text) })
      const started = Date.now()
      await sealed.load(html, options.ms ?? 10_000)
      if (options.settleMs) await sealed.step('Settling the artifact', 5_000, page => page.waitForTimeout(options.settleMs!))
      const state = await sealed.evaluate<Record<string, unknown>>('JSON.parse(JSON.stringify(window.__probe || {}))', 5_000, 'Reading the artifact')
      return { blocked, consoleErrors, pageErrors, state, ms: Date.now() - started, pages: sealed.context.pages().length, url: sealed.page.url() }
    })
  }

  test('every load is refused and kept: fetch, an image of the metadata address, a WebSocket, a navigation, file: frames, images and fetches', async () => {
    const seen = await seal(`<!doctype html><html><head></head><body><h1 id="title">Sealed</h1>
<img src="http://169.254.169.254/latest/meta-data/">
<iframe src="file:///etc/hostname"></iframe>
<img src="file:///data/config/config.json">
<script>
window.__probe = {};
fetch('https://example.com/').then(() => { __probe.fetch = 'loaded' }, () => { __probe.fetch = 'refused' });
fetch('file:///etc/passwd').then(r => r.text()).then(t => { __probe.file = t }, () => { __probe.file = 'refused' });
const ws = new WebSocket('wss://example.com/socket'); ws.onclose = () => { __probe.ws = 'closed' }; ws.onopen = () => { __probe.ws = 'open' };
setTimeout(() => { location = 'https://example.com/elsewhere' }, 50);
</script></body></html>`, { settleMs: 800 })
    expect(seen.state).toEqual({ fetch: 'refused', file: 'refused', ws: 'closed' })
    const urls = seen.blocked.map(load => load.url)
    expect(urls).toContain('wss://example.com/socket')
    expect(urls).toContain('https://example.com/elsewhere')
    expect(urls).toContain('file:///etc/hostname')
    expect(urls).toContain('file:///data/config/config.json')
    // The page stayed: the navigation was aborted, not shown as an error page
    expect(seen.url.startsWith(`${SEALED_ORIGIN}/`)).toBe(true)
    expect(seen.pages).toBe(1)
    // CSP refusals (fetch, the metadata image) are the page's own listener's in the render check; none is a console finding
    expect(seen.consoleErrors.filter(line => !/Content Security Policy|Failed to load resource|ERR_BLOCKED_BY_CLIENT/.test(line))).toEqual([])
    expect(seen.pageErrors).toEqual([])
  })

  test('a navigation the page starts while it loads is refused and does not hold the load (found in M3)', async () => {
    // Chromium keeps the refused navigation pending, and Playwright's load waits would wait on it for good
    for (const script of [`location = 'https://example.com/now'`, `location.href = 'https://example.com/now'; window.__probe = { after: true }`]) {
      const seen = await seal(`<!doctype html><h1>Sealed</h1><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><script>${script}</script><p>after</p>`, { ms: 5_000 })
      expect(seen.ms).toBeLessThan(2_000)
      expect(seen.blocked.map(load => load.url)).toEqual(['https://example.com/now'])
      expect(seen.url.startsWith(`${SEALED_ORIGIN}/`)).toBe(true)
      expect(seen.pages).toBe(1)
    }
  })

  test('dialogs answer at once and pop-ups never open: alert, confirm, prompt, print, a hidden alert, window.open', async () => {
    const seen = await seal(`<script>
window.__probe = {};
alert('a'); __probe.confirm = confirm('b'); __probe.prompt = prompt('c'); print(); window['al' + 'ert']('d');
__probe.popup = window.open('https://example.com/pop') === null ? 'none' : 'opened';
__probe.blankPopup = window.open('about:blank') === null ? 'none' : 'opened';
onbeforeunload = () => 'stay';
</script>`)
    expect(seen.state).toEqual({ confirm: false, prompt: null, popup: 'none', blankPopup: 'none' })
    expect(seen.ms).toBeLessThan(3_000)
    expect(seen.pages).toBe(1)
  })

  test('a service worker cannot be registered, geolocation is refused without a prompt, a download is never kept', async () => {
    const seen = await seal(`<a id="dl" download="x.txt" href="data:text/plain,hello">x</a><script>
window.__probe = {};
try { navigator.serviceWorker.register('data:text/javascript,1').then(() => { __probe.sw = 'registered' }, () => { __probe.sw = 'refused' }) } catch (e) { __probe.sw = 'refused' }
navigator.geolocation.getCurrentPosition(() => { __probe.geo = 'given' }, () => { __probe.geo = 'refused' });
document.getElementById('dl').click();
</script>`, { settleMs: 500 })
    expect(seen.state).toEqual({ sw: 'refused', geo: 'refused' })
  })

  test('WebRTC sends nothing: no STUN packet reaches a listener, where a plain Chromium sends some', async () => {
    const socket = createSocket('udp4')
    let packets = 0
    socket.on('message', () => { packets++ })
    await new Promise<void>(resolve => socket.bind(0, '0.0.0.0', () => resolve()))
    const port = socket.address().port
    const stun = (host: string) => `const pc${host.replace(/\W/g, '')} = new RTCPeerConnection({ iceServers: [{ urls: 'stun:${host}:${port}' }] }); pc${host.replace(/\W/g, '')}.createDataChannel('x'); pc${host.replace(/\W/g, '')}.createOffer().then(o => pc${host.replace(/\W/g, '')}.setLocalDescription(o));`
    // Loopback and this machine's own address: Chromium sends STUN to either when nothing stops it
    const hosts = ['127.0.0.1', ...Object.values(networkInterfaces()).flat().filter(a => a?.family === 'IPv4' && !a.internal).map(a => a!.address).slice(0, 1)]
    const script = hosts.map(stun).join('\n')
    try {
      // The control: a plain Chromium, online, no policy
      let control: Browser | null = null
      try {
        control = await chromium.launch({ headless: true, chromiumSandbox: probe.sandbox })
        const page = await (await control.newContext()).newPage()
        await page.setContent(`<script>${script}</script>`)
        await page.waitForTimeout(2_000)
      } finally {
        await control?.close()
      }
      const controlPackets = packets
      packets = 0
      await seal(`<script>${script}</script>`, { settleMs: 2_000 })
      expect(packets).toBe(0)
      if (controlPackets === 0) console.log('[browser-host] sealed.test.ts: the plain Chromium sent no STUN packet here either, so the control shows nothing')
      else expect(controlPackets).toBeGreaterThan(0)
    } finally {
      socket.close()
    }
  }, 30_000)

  test('each page is served once at its own address: a reload and a form with no action stay put, quietly; the page is an opaque origin', async () => {
    const seen = await seal(`<form id="f"><button>Send</button></form><p id="here">here</p><script>
window.__probe = {};
try { localStorage.length; __probe.storage = 'open' } catch (e) { __probe.storage = e.name }
setTimeout(() => document.getElementById('f').submit(), 20);
setTimeout(() => location.reload(), 60);
setTimeout(() => { location.href = '${SEALED_ORIGIN}/another-page' }, 100);
</script>`, { settleMs: 600 })
    expect(seen.state).toEqual({ storage: 'SecurityError' })
    expect(seen.url.startsWith(`${SEALED_ORIGIN}/`)).toBe(true)
    expect(seen.blocked).toEqual([])
    expect(seen.pageErrors).toEqual([])
  })

  test('a page that goes to about:blank by itself ends its step, naming where it went', async () => {
    const result = await seal(`<p>x</p><script>setTimeout(() => { location.href = 'about:blank' }, 10)</script>`, { settleMs: 400 }).then(() => 'stayed', (error: Error) => error.message)
    expect(result).toBe('The artifact navigated away from its page (to about:blank)')
  })

  test('a large page (3 MB) loads from memory, no file written', async () => {
    const seen = await seal(`<!doctype html><p id="p">big</p><script>window.__probe = { text: document.getElementById('p').textContent }</script><!--${'x'.repeat(3_000_000)}-->`)
    expect(seen.state).toEqual({ text: 'big' })
  })

  test('a script that never ends: the load step stops at its limit, and the context is closed when the job ends', async () => {
    const started = Date.now()
    const error = await seal('<script>while (true) {}</script>', { ms: 2_000 }).then(() => null, (e: Error) => e)
    expect(error?.message).toBe('Loading the artifact took longer than 2 s')
    expect(error).not.toBeInstanceOf(SealedPageLost)
    expect(Date.now() - started).toBeLessThan(6_000)
    const browser = launched.at(-1)!.browser
    expect(browser.contexts()).toHaveLength(0)
    expect((await seal('<script>window.__probe = { ok: true }</script>')).state).toEqual({ ok: true })
  })

  test('a page that allocates without end crashes: the job fails at once, naming the step, and the next page draws', async () => {
    const started = Date.now()
    const error = await seal('<script>const a = []; while (true) a.push(new Array(100000).fill(Math.random()))</script>', { ms: 30_000 }).then(() => null, (e: Error) => e)
    expect(error).toBeInstanceOf(SealedPageLost)
    expect(error?.message).toBe('The page crashed while loading the artifact; it may have used too much memory.')
    expect(Date.now() - started).toBeLessThan(30_000)
    expect((await seal('<script>window.__probe = { ok: true }</script>')).state).toEqual({ ok: true })
  }, 60_000)

  test('kill -9 of Chromium during a job fails it with a clear error; the next job starts a new Chromium', async () => {
    const error = await pool.run('export', async (job) => {
      const sealed = await job.open({ width: 400, height: 300 })
      await sealed.load('<p>x</p>', 5_000)
      expect(killChromium(launched.at(-1)!.marker)).toBe(true)
      return sealed.step('Printing a PDF', 10_000, page => page.waitForTimeout(5_000))
    }).then(() => null, (e: Error) => e)
    expect(error).toBeInstanceOf(SealedPageLost)
    expect(error?.message).toBe('The browser stopped while printing a PDF. It starts again for the next one.')
    const before = launched.length
    expect((await seal('<script>window.__probe = { ok: true }</script>')).state).toEqual({ ok: true })
    expect(launched.length).toBe(before + 1)
  }, 30_000)

  test('kill -9 of Chromium as a page opens: the job fails at once, not after a wait; the next job starts a new Chromium', async () => {
    await seal('<p>warm</p>')
    const started = Date.now()
    const error = await pool.run('export', async (job) => {
      expect(killChromium(launched.at(-1)!.marker)).toBe(true)
      return job.open({ width: 400, height: 300 })
    }).then(() => null, (e: Error) => e)
    expect(error).toBeInstanceOf(SealedPageLost)
    expect(error?.message).toMatch(/^The browser (stopped while opening the page\. It starts again for the next one\.|did not start: .+)$/)
    expect(Date.now() - started).toBeLessThan(3_000)
    expect(pool.stats().openPages).toBe(0)
    expect((await seal('<script>window.__probe = { ok: true }</script>')).state).toEqual({ ok: true })
  }, 30_000)

  test('never more than 2 sealed pages open: 8 jobs at once, the browser\'s contexts counted throughout', async () => {
    let most = 0
    let sampling = true
    const sample = (async () => {
      while (sampling) {
        const browser = launched.at(-1)?.browser
        if (browser?.isConnected()) most = Math.max(most, browser.contexts().length)
        await new Promise(resolve => setTimeout(resolve, 5))
      }
    })()
    await Promise.all(Array.from({ length: 8 }, (_, i) => seal(`<script>window.__probe = { i: ${i} }</script>`, { settleMs: 150 })))
    sampling = false
    await sample
    expect(most).toBeGreaterThan(0)
    expect(most).toBeLessThanOrEqual(2)
    expect(pool.stats().peakOpenPages).toBeLessThanOrEqual(2)
  }, 30_000)

  test('nothing reaches a port on this machine (the runner\'s own): a WebSocket, a fetch and an image to 127.0.0.1', async () => {
    let hits = 0
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(request, server) {
        hits++
        if (server.upgrade(request)) return undefined
        return new Response('reached')
      },
      websocket: { message() {} },
    })
    try {
      const at = `127.0.0.1:${server.port}`
      const seen = await seal(`<img src="http://${at}/i.png"><script>
window.__probe = {};
const ws = new WebSocket('ws://${at}/socket'); ws.onopen = () => { __probe.ws = 'open' }; ws.onclose = () => { __probe.ws = 'closed' };
fetch('http://${at}/').then(() => { __probe.fetch = 'loaded' }, () => { __probe.fetch = 'refused' });
</script>`, { settleMs: 800 })
      expect(seen.state).toEqual({ ws: 'closed', fetch: 'refused' })
      expect(seen.blocked.map(load => load.url)).toContain(`ws://${at}/socket`)
      expect(hits).toBe(0)
    } finally {
      server.stop(true)
    }
  })

  test('a target=_blank link opens nothing, and a page that asks to stay (beforeunload) never holds the next load', async () => {
    const result = await pool.run('render_check', async (job) => {
      const sealed = await job.open({ width: 800, height: 600 })
      await sealed.load(`<a id="out" href="https://example.com/x" target="_blank">out</a><button id="b">b</button><script>
addEventListener('beforeunload', (event) => { event.preventDefault(); event.returnValue = 'stay' });
</script>`, 5_000)
      // A click gives the page the user activation a beforeunload question needs
      await sealed.step('Clicking', 5_000, async (page) => { await page.click('#b'); await page.click('#out'); await page.waitForTimeout(300) })
      const pagesAfterClick = sealed.context.pages().length
      const started = Date.now()
      await sealed.load('<script>window.__probe = { next: true }</script>', 5_000)
      const state = await sealed.evaluate<Record<string, unknown>>('JSON.parse(JSON.stringify(window.__probe || {}))', 5_000, 'Reading the artifact')
      return { pagesAfterClick, ms: Date.now() - started, state, pages: sealed.context.pages().length }
    })
    expect(result.pagesAfterClick).toBe(1)
    expect(result.state).toEqual({ next: true })
    expect(result.ms).toBeLessThan(3_000)
    expect(result.pages).toBe(1)
  })

  test('camera and notifications are refused without a prompt', async () => {
    const seen = await seal(`<script>
window.__probe = {};
(typeof Notification === 'undefined' ? Promise.resolve('none') : Notification.requestPermission()).then(p => { __probe.notify = p }, e => { __probe.notify = e.name });
(navigator.mediaDevices ? navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'given', e => e.name) : Promise.resolve('none')).then(v => { __probe.camera = v });
</script>`, { settleMs: 500 })
    expect(['denied', 'default', 'none']).toContain(seen.state.notify as string)
    expect(seen.state.camera).toBeDefined()
    expect(seen.state.camera).not.toBe('given')
    expect(seen.ms).toBeLessThan(3_000)
  })
})

describeChromium('starting and stopping the sealed Chromium (RUN-15)', () => {
  test('two jobs at once while Chromium is not running: one start, both run', async () => {
    const { launch, launched } = recordingLauncher(probe)
    const pool = new SealedPages({ log: SILENT_LOG, launch })
    try {
      const job = () => pool.run('render_check', async (session) => {
        const sealed = await session.open({ width: 400, height: 300 })
        await sealed.load('<script>window.__probe = { ok: true }</script>', 5_000)
        return sealed.evaluate<{ ok: boolean }>('window.__probe', 5_000, 'Reading the artifact')
      })
      expect(await Promise.all([job(), job()])).toEqual([{ ok: true }, { ok: true }])
      expect(launched).toHaveLength(1)
    } finally {
      await pool.close('shutdown')
    }
  }, 30_000)

  test('a job that comes as Chromium closes for idle starts it again and runs', async () => {
    const { launch, launched } = recordingLauncher(probe)
    const pool = new SealedPages({ log: SILENT_LOG, launch, limits: { idleCloseMs: 1 } })
    try {
      const job = () => pool.run('export', async (session) => {
        const sealed = await session.open({ width: 400, height: 300 })
        await sealed.load('<script>window.__probe = { ok: true }</script>', 5_000)
        return sealed.evaluate<{ ok: boolean }>('window.__probe', 5_000, 'Reading the artifact')
      })
      // Each wait lands the next job at another moment of the close: before it starts, during it, after it
      for (const wait of [0, 1, 2, 5, 10, 25, 60]) {
        expect(await job()).toEqual({ ok: true })
        await new Promise(resolve => setTimeout(resolve, wait))
      }
      expect(await job()).toEqual({ ok: true })
      expect(launched.length).toBeGreaterThan(1)
      expect(pool.stats().openPages).toBe(0)
    } finally {
      await pool.close('shutdown')
    }
  }, 60_000)
})
