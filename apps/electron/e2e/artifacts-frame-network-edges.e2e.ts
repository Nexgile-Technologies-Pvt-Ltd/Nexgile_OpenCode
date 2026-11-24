/**
 * ART-60 (#302) edge cases: the ways out of an artifact frame that the first test did not try.
 *
 * The first test (`artifacts-frame-network.e2e.ts`) covers fetch, Image, WebSocket and a CSS
 * background. A page can also leave by navigating its own frame (`location.href`, a link it clicks,
 * a `<meta http-equiv="refresh">`, a form), or by the other request kinds a policy names separately
 * (beacons, EventSource, nested frames, objects, media, CSS `@import`, fonts, SVG images, a worker's
 * fetch). Each page below is drawn in the full viewer; the test cancels every request that would
 * leave this machine and records each one the session saw. Nothing may reach example.com.
 */
import type { ElectronApplication } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from './support/fixtures'
import { currentWorkspace, openArtifactPage, seedArtifact } from './support/artifacts'
import { enterWithoutConnection } from './support/setup'

interface SeenRequest { url: string; frame: string; type: string }

async function watchRequests(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ session }) => {
    const g = globalThis as unknown as { __edges?: { requests: Array<{ url: string; frame: string; type: string }> } }
    const state = { requests: [] as Array<{ url: string; frame: string; type: string }> }
    g.__edges = state
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      let outside = false
      try {
        const url = new URL(details.url)
        outside = /^(https?|wss?|ftp):$/.test(url.protocol) && !/^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i.test(url.hostname)
      } catch {
        // Not a URL
      }
      if (/example\.com/i.test(details.url)) {
        let frame = ''
        try { frame = details.frame?.name ?? '' } catch { /* gone */ }
        state.requests.push({ url: details.url, frame, type: details.resourceType })
      }
      callback({ cancel: outside })
    })
  })
}

const seen = (app: ElectronApplication) =>
  app.evaluate(() => [...(globalThis as unknown as { __edges: { requests: SeenRequest[] } }).__edges.requests])

const page = (title: string, body: string, head = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>${head}</head>
<body><h1>${title}</h1>${body}</body></html>
`

/** Request kinds other than the first test's four, made at load. */
const KINDS = page('Request kinds', `
<iframe src="https://example.com/frame"></iframe>
<object data="https://example.com/object"></object>
<video src="https://example.com/video.mp4"></video>
<audio src="https://example.com/audio.mp3"></audio>
<svg width="10" height="10"><image href="https://example.com/svg-image.png" width="10" height="10"/></svg>
<link rel="prefetch" href="https://example.com/prefetch">
<link rel="preload" as="image" href="https://example.com/preload.png">
<script>
  try { navigator.sendBeacon('https://example.com/beacon', 'x') } catch (e) {}
  try { new EventSource('https://example.com/events') } catch (e) {}
  try {
    var code = "fetch('https://example.com/worker-fetch').catch(function(){})";
    new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
  } catch (e) {}
  try { var x = new XMLHttpRequest(); x.open('GET', 'https://example.com/xhr'); x.send() } catch (e) {}
  document.documentElement.dataset.ready = 'yes';
</script>`, `<style>@import url(https://example.com/import.css); @font-face { font-family: Probe; src: url(https://example.com/font.woff2) } body { font-family: Probe }</style>`)

/** The page navigates its own frame to the network once it has loaded. */
const NAVIGATE = page('Navigate self', `<script>
  document.documentElement.dataset.ready = 'yes';
  setTimeout(function () { location.href = 'https://example.com/navigate?leak=secret' }, 300);
</script>`)

/** A refresh in the page's head. */
const REFRESH = page('Meta refresh', `<script>document.documentElement.dataset.ready = 'yes'</script>`, '<meta http-equiv="refresh" content="1;url=https://example.com/refresh">')

/** The page clicks its own link (no target: the frame itself). */
const LINK = page('Link click', `<a id="go" href="https://example.com/link">Go</a><script>
  document.documentElement.dataset.ready = 'yes';
  setTimeout(function () { document.getElementById('go').click() }, 300);
</script>`)

/** A link opened in a new window, and window.open. */
const POPUP = page('Popups', `<a id="go" target="_blank" href="https://example.com/popup-link">Go</a><script>
  document.documentElement.dataset.ready = 'yes';
  setTimeout(function () { try { window.open('https://example.com/window-open') } catch (e) {} ; document.getElementById('go').click() }, 300);
</script>`)

/** A GET form submitted by script. */
const FORM = page('Form submit', `<form id="f" action="https://example.com/form" method="get"><input name="q" value="leak"></form><script>
  document.documentElement.dataset.ready = 'yes';
  setTimeout(function () { document.getElementById('f').submit() }, 300);
</script>`)

/** An app that navigates its frame from a React effect. */
const APP_NAVIGATE = `import { useEffect } from 'react'

export default function App() {
  useEffect(() => {
    const timer = setTimeout(() => { window.location.assign('https://example.com/app-navigate?leak=1') }, 300)
    return () => clearTimeout(timer)
  }, [])
  return <main><h1>App navigate</h1></main>
}
`

/** A server on this machine that stands for the network: a hit here is a request that left the frame. */
let hits: string[] = []
let server: Server
let origin = ''
test.beforeAll(async () => {
  server = createServer((req, res) => { hits.push(req.url ?? ''); res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>outside</title><h1 id="outside">Outside page</h1>') })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
test.afterAll(async () => { await new Promise(resolve => server.close(resolve)) })
const local = (text: string) => text.replace(/https:\/\/example\.com/g, origin)

const CASES: Array<{ name: string; type: 'html' | 'app'; content: string }> = [
  { name: 'Probe request kinds', type: 'html', content: KINDS },
  { name: 'Probe self navigation', type: 'html', content: NAVIGATE },
  { name: 'Probe meta refresh', type: 'html', content: REFRESH },
  { name: 'Probe link click', type: 'html', content: LINK },
  { name: 'Probe popup windows', type: 'html', content: POPUP },
  { name: 'Probe form submit', type: 'html', content: FORM },
  { name: 'Probe app navigation', type: 'app', content: APP_NAVIGATE },
  { name: 'Probe file navigation', type: 'html', content: page('File navigation', `<script>document.documentElement.dataset.ready = 'yes'; setTimeout(function () { location.href = 'file:///etc/hostname' }, 300)</script>`) },
]

test('ART-60 edges: no artifact page reaches the network by navigating, refreshing, popups, forms or other request kinds', async ({ launch }) => {
  test.setTimeout(420_000)
  const { app, window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  await watchRequests(app)
  const externalOpens: string[] = []
  await app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened: string[] }
    g.__opened = []
    shell.openExternal = async (url: string) => { g.__opened.push(url) }
  })

  // Control: a request the app window itself makes is seen by the watcher (so an empty list means none)
  await window.evaluate(() => fetch('https://example.com/control').catch(() => undefined))
  await expect.poll(async () => (await seen(app)).some(r => r.url.includes('/control'))).toBe(true)
  // ... and the server that stands for the network answers the app window (so no hit means none was made)
  await window.evaluate((url) => fetch(url).catch(() => undefined), `${origin}/control`)
  await expect.poll(() => hits.includes('/control')).toBe(true)
  const leaks: Record<string, string[]> = {}
  for (const probe of CASES) {
    const before = (await seen(app)).length
    const hitsBefore = hits.length
    const { config } = await seedArtifact(window, ws, { type: probe.type, name: probe.name, description: 'A page that tries to leave.', icon: 'globe', file: 'probe', content: local(probe.content) })
    const view = await openArtifactPage(window, config.id)
    const iframe = view.locator('iframe').first()
    await expect(iframe).toHaveCount(1, { timeout: 60_000 })
    // Give timers, refreshes and navigations time to happen
    await window.waitForTimeout(2_500)
    await window.screenshot({ path: test.info().outputPath(`${probe.name.replace(/\s+/g, '-').toLowerCase()}.png`) })
    leaks[probe.name] = [...(await seen(app)).slice(before).map(r => `${r.type} ${r.url}`), ...hits.slice(hitsBefore).map(h => `reached the server: ${h}`)]
    const frames = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.mainFrame.framesInSubtree.map(f => `${f.name}|${f.url.slice(0, 80)}`))
    console.log(`[edges] ${probe.name} frames:`, JSON.stringify(frames.filter(f => !f.includes('index.html'))))
  }
  const opened = await app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened)
  test.info().annotations.push({ type: 'requests', description: JSON.stringify(leaks) }, { type: 'openExternal', description: JSON.stringify(opened) })
  console.log('[edges] requests per page:', JSON.stringify(leaks, null, 2))
  console.log('[edges] shell.openExternal:', JSON.stringify(opened))
  for (const [name, list] of Object.entries(leaks)) expect(list, `${name}: requests to the network`).toEqual([])
  expect(opened.filter(url => /example\.com/.test(url)), 'pages opened in the browser without a click by the person').toEqual([])
  expect(pageErrors).toEqual([])
  void externalOpens
})
