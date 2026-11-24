/**
 * ART-60 (#302): an html artifact's frame reaches no network, wherever it is drawn.
 *
 * A `srcdoc` frame inherits the app window's policy, which allows `https:` images and `https:`/`wss:`
 * connections. The page below tries the four ways out the issue names (a `fetch`, an `Image`, a
 * `WebSocket` and a CSS `background: url(…)`), plus an image put before its `<head>` tag (where a
 * policy inserted after that tag would land in the body and do nothing). It is drawn on the chat
 * card (an older-version frame, no bridge), and in the side panel and the full viewer (the live
 * page frame, which a page's own view uses too). The test cancels every request that would leave this machine
 * and records each one the app's session saw, with the frame that made it.
 *
 * - No request to the network is made from any of the three frames.
 * - In each frame the page's own `securitypolicyviolation` listener saw the refusals, and the
 *   window's console shows the policy refusal.
 * - The kit still loads (`kit:chart.js`) and the page's `<html lang>` is kept.
 */
import type { ElectronApplication, FrameLocator, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel } from './support/chat'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { artifactCard, openArtifactPage } from './support/artifacts'

const T = (name: string) => `mcp__session__${name}`
const NAME = 'Network probe'

const PAGE = `<!doctype html>
<html lang="en">
<img src="https://example.com/early.png" alt="">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Network probe</title>
<script>
  var refused = [];
  document.addEventListener('securitypolicyviolation', function (event) {
    refused.push(event.effectiveDirective + ' ' + event.blockedURI);
    document.documentElement.dataset.refused = refused.join('|');
  });
</script>
<script src="kit:chart.js"></script>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 24px 16px; font: 16px/1.5 system-ui, sans-serif; background: url(https://example.com/bg.png); }
</style>
</head>
<body>
<h1>Network probe</h1>
<p>This page tries to reach the network four ways.</p>
<script>
  fetch('https://example.com/ping').catch(function () {});
  var picture = new Image();
  picture.src = 'https://example.com/pixel.png';
  try { new WebSocket('wss://example.com/socket'); } catch (error) {}
  document.documentElement.dataset.chart = typeof Chart === 'function' ? 'yes' : 'no';
  document.documentElement.dataset.ready = 'yes';
</script>
</body>
</html>
`

/** The four requests the page makes after its policy listener is in place. */
const EXPECTED_REFUSALS = [
  'connect-src https://example.com/ping',
  'img-src https://example.com/pixel.png',
  'connect-src wss://example.com/socket',
  'img-src https://example.com/bg.png',
]

let llm: FakeLlmServer

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  if (last?.role === 'tool') return { content: 'Done. The page is beside the chat.' }
  if (last?.role !== 'user' || !lastUserText(body).includes('NETWORK_PAGE')) return undefined
  return { toolCalls: [{ name: T('create_artifact'), arguments: { type: 'html', name: NAME, description: 'A page that tries to reach the network.', icon: 'globe', content: PAGE } }] }
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
})

test.afterEach(async () => {
  await llm.close()
})

interface SeenRequest { url: string; frame: string }

/**
 * Cancels every request of the app's session that would leave this machine, and records each
 * http(s)/ws(s) request with the name of the frame that made it. The main window's console is kept.
 */
async function watchRequests(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ session, BrowserWindow }) => {
    const g = globalThis as unknown as { __art60?: { requests: Array<{ url: string; frame: string }>; console: string[] } }
    const state = { requests: [] as Array<{ url: string; frame: string }>, console: [] as string[] }
    g.__art60 = state
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      let outside = false
      try {
        const url = new URL(details.url)
        outside = /^(https?|wss?|ftp):$/.test(url.protocol) && !/^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i.test(url.hostname)
      } catch {
        // Not a URL: let it through as the app would
      }
      if (/^(https?|wss?):/i.test(details.url)) {
        let frame = ''
        try {
          frame = details.frame?.name ?? ''
        } catch {
          // The frame went away
        }
        state.requests.push({ url: details.url, frame })
      }
      callback({ cancel: outside })
    })
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.on('console-message', (event: any, _level: unknown, message: unknown) => state.console.push(String(event?.message ?? message)))
    }
  })
}

const seenRequests = (app: ElectronApplication) =>
  app.evaluate(() => [...(globalThis as unknown as { __art60: { requests: SeenRequest[] } }).__art60.requests])
const seenConsole = (app: ElectronApplication) =>
  app.evaluate(() => [...(globalThis as unknown as { __art60: { console: string[] } }).__art60.console])

interface FrameSeen { name: string; refused: string[] }

/**
 * Waits for the page to have run in `iframe` and checks it there; returns the frame's name and the
 * refusals the page's own listener saw (checked at the end, so the request log is always read).
 */
async function checkFrame(surface: string, iframe: Locator): Promise<FrameSeen> {
  await expect(iframe, `${surface}: the frame`).toHaveCount(1, { timeout: 60_000 })
  const frame: FrameLocator = iframe.contentFrame()
  const root = frame.locator('html')
  await expect(root, `${surface}: the page ran`).toHaveAttribute('data-ready', 'yes', { timeout: 30_000 })
  await expect(root, `${surface}: the kit loaded`).toHaveAttribute('data-chart', 'yes')
  await expect(root, `${surface}: the page's own <html> attributes are kept`).toHaveAttribute('lang', 'en')
  await expect(frame.getByRole('heading', { name: 'Network probe' })).toBeVisible()
  const refused = async () => (await root.getAttribute('data-refused'))?.split('|') ?? []
  // The CSS background is asked for once the body is drawn: give the refusals a moment to arrive
  for (let tries = 0; tries < 20; tries++) {
    const list = await refused()
    if (EXPECTED_REFUSALS.every(r => list.includes(r))) break
    await iframe.page().waitForTimeout(250)
  }
  return { name: (await iframe.getAttribute('name')) ?? '', refused: (await refused()).sort() }
}

test('ART-60: an html artifact reaches no network on the card, in the panel and in the viewer', async ({ launch }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await watchRequests(app)
  await setUpFakeModel(window, llm)

  const seen = new Map<string, FrameSeen>()
  const surfaceOf = (name: string) => [...seen].find(([, frame]) => frame.name === name)?.[0] ?? (name ? `frame ${name}` : 'a frame with no name')

  // The agent makes the page: its card in the chat, and the page beside the chat by itself
  await sendPrompt(window, 'Make a page that checks the network NETWORK_PAGE')
  const panel = window.getByTestId('artifact-side-panel')
  await expect(panel).toBeVisible({ timeout: 90_000 })
  const id = (await panel.getAttribute('data-artifact-id'))!
  expect(id).toBeTruthy()
  await expect(panel.getByTestId('artifact-view')).toHaveAttribute('data-surface', 'panel')

  // 1. The chat card (an older-version frame: no bridge)
  seen.set('card', await checkFrame('card', artifactCard(window, id).getByTestId('artifact-card-preview').locator('iframe')))
  // 2. The side panel (the live page frame)
  seen.set('panel', await checkFrame('panel', panel.locator('iframe')))
  // 3. The full viewer
  const view = await openArtifactPage(window, id)
  seen.set('viewer', await checkFrame('viewer', view.locator('iframe')))

  // Nothing any frame asked for left this machine (the app shell's own requests are not the page's)
  await window.waitForTimeout(1_000)
  const fromPage = (await seenRequests(app)).filter(r => new URL(r.url).hostname === 'example.com')
  expect(fromPage.map(r => `${surfaceOf(r.frame)}: ${r.url}`), 'requests to the network from the page').toEqual([])
  // In every frame, the page saw its policy refuse each of the four, and the console says why
  for (const [surface, frame] of seen) expect(frame.refused, `${surface}: refusals the page saw`).toEqual(expect.arrayContaining(EXPECTED_REFUSALS))
  const refusals = (await seenConsole(app)).filter(line => /Content Security Policy/.test(line) && line.includes('example.com'))
  expect(refusals.length, 'policy refusals in the console').toBeGreaterThan(0)

  await window.screenshot({ path: test.info().outputPath('viewer.png') })
  expect(pageErrors).toEqual([])
})
