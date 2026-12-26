/**
 * WEB-13 (#379): agent- and person-made HTML in the web app is drawn on the frames origin
 * (`http://127.0.0.1:5181` here, `bun run --cwd apps/web dev` serves it), never in a `srcdoc`
 * frame of the app page. Runs after WEB-01's smoke test, in its workspace (./playwright.config.ts).
 *
 * 1. A creation that draws a kit chart: the frame is `<frames>/frame.html`, the chart draws from
 *    `<frames>/kit/chart.js`, no request names `kit:`, and the frame looks as the same document in
 *    a desktop-style `srcdoc` frame (at most 1% of pixels differ).
 * 2. The escape page: `document.cookie` and `localStorage` throw, both fetches are refused by the
 *    frame's policy, `parent.electronAPI` and `top.document` throw `SecurityError`, and setting
 *    `top.location` without a click leaves the app where it was.
 * 3. A page with capabilities works through `window.nexgile` as on the desktop (ART-45's steps).
 * 4. Every other surface: an app creation, an SVG creation, an older version's static frame, the
 *    Markdown HTML block and its script-free preview (its script does not run, it grows to its
 *    content), the scripted UI preview, a page preview a turn wrote and an Office preview: no
 *    `iframe[srcdoc]` anywhere, and each looks as the desktop's `srcdoc` frame of the same document.
 * 5. A wrong origin and a second render change nothing; `frame-ancestors` refuses another origin.
 * 6. Frames down: `web.frames.unavailable` within 12 s, the rest of the app works, one crash report
 *    (area frames); after the route is back, Retry draws it. Too large: a page over 20 MB stops at
 *    WEB-09's read limit (11.7 MB) before any frame, never read; the frame host refuses a render
 *    over 20 MB itself (the viewer's `web.frames.tooLarge` state is in IsolatedFrame.test.tsx).
 *    axe at 1280 and 390 px on both states.
 * 7. Time to drawn (median of 20, a 200 KB page) under 300 ms (600 ms in WebKit); opening and
 *    closing 20 creations leaves no frame behind.
 *
 * Set WEB13_SHOTS to a folder to keep screenshots.
 */
import { expect, test, type BrowserContext, type Frame, type Locator, type Page } from '@playwright/test'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lastUserText, offeredToolName, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server'
import { sendPrompt } from '../../../electron/e2e/support/setup'
import { describeViolations, FAKE_LLM_PORT, openWorkspace, REPLY, seriousViolations, watch, workspaceRoot, type Watch } from './support'
import { holds, stableScreenshot, steady } from '../support/waits.ts'

const FRAMES = 'http://127.0.0.1:5181'
const APP = 'http://localhost:5180'
/** Where the frames dev server answers frame.html. */
const FRAME_HTML = `${FRAMES}/frame.html`

let llm: FakeLlmServer

test.beforeAll(async () => {
  llm = await startFakeLlmServer({
    reply: REPLY,
    port: FAKE_LLM_PORT,
    respond: body => surfacesTurn(body),
  })
})

test.afterAll(async () => {
  await llm?.close()
})

test.describe.configure({ mode: 'serial' })

// ── Pages ────────────────────────────────────────────────────────────────────

const OFFICE_FIXTURES = fileURLToPath(new URL('../../../../packages/server-core/src/services/__fixtures__/office/', import.meta.url))
const SURFACES_PROMPT = 'Write the WEB13_SURFACES files'

/** Where the turn writes: a folder of the workspace on the runner (this machine). */
const surfacesFolder = () => join(workspaceRoot(), 'web13-surfaces').replace(/\\/g, '/')

/**
 * The Word document the turn copies, put in the workspace by the test first. Copying it from the
 * repository read a file outside the session's folders whenever the repository sits in the home
 * folder (CI's `/home/runner/work/…`), and that asks the person even in Bypass permissions.
 */
const stagedDocx = () => `${surfacesFolder()}/fixtures/report.docx`
function stageOfficeFixture(): void {
  mkdirSync(join(surfacesFolder(), 'fixtures'), { recursive: true })
  copyFileSync(join(OFFICE_FIXTURES, 'report.docx'), stagedDocx())
}

/** A script-free page: its script would change the title, and it is taller than any window. */
const BLOCK_PAGE = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Block original</title>
<style>body { margin: 0; padding: 16px; background: #fff; color: #172120; font: 16px/1.5 system-ui, sans-serif; } .tall { height: 1200px; background: linear-gradient(#e7f0ee, #c9ddd8); }</style>
</head>
<body>
<h1>Release notes</h1>
<p>Everything in this block is drawn without scripts.</p>
<div class="tall"></div>
<script>document.title = 'Script ran'; document.body.dataset.ran = 'yes';</script>
</body>
</html>
`

/** UI Designer's older preview: its script fills the card (it runs in the scripted preview). */
const CARD_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Pricing</title>
<style>body { margin: 0; padding: 24px; background: #fff; color: #172120; font: 16px/1.5 system-ui, sans-serif; } .card { width: 320px; padding: 16px; border-radius: 12px; background: #eef4f2; }</style>
</head><body><div class="card"><h1 id="title">Loading</h1><p id="price"></p></div>
<script>document.getElementById('title').textContent = 'Pro plan'; document.getElementById('price').textContent = '$12 a month';</script>
</body></html>
`

/** A page a turn wrote (ART-05's Preview). */
const SITE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Site</title>
<style>body { margin: 0; padding: 24px; background: #fbfcfb; color: #172120; font: 16px/1.5 system-ui, sans-serif; } li { margin: 4px 0; }</style>
</head><body><h1>Team site</h1><ul id="list"></ul>
<script>['Plans', 'Pricing', 'Contact'].forEach(function (name) { var li = document.createElement('li'); li.textContent = name; document.getElementById('list').appendChild(li); });</script>
</body></html>
`

/**
 * The fake model's turn for `SURFACES_PROMPT`: writes the page and the UI preview, copies in a Word
 * document, then answers with an HTML block of the page the test put in the folder.
 */
function surfacesTurn(body: unknown): FakeTurn | undefined {
  if (lastUserText(body).includes('WEB13_BIG')) {
    return { content: `The big page:\n\n\`\`\`html-preview\n${JSON.stringify({ src: `${surfacesFolder()}/big.html`, title: 'Big page' })}\n\`\`\`\n` }
  }
  if (!lastUserText(body).includes('WEB13_SURFACES')) return undefined
  const write = offeredToolName(body, /^write$/i)
  const shell = offeredToolName(body, /^bash$/i)
  if (!write || !shell) return undefined
  const folder = surfacesFolder()
  const docx = `${folder}/report.docx`
  const calls = [
    { name: write, arguments: { path: `${folder}/site/index.html`, content: SITE_PAGE } },
    { name: write, arguments: { path: `${folder}/agent_generated/ui-preview/card.html`, content: CARD_PAGE } },
    { name: shell, arguments: { command: `cp "${stagedDocx()}" "${docx}" && echo "Document created: ${docx}"` } },
  ]
  const step = toolResultTexts(body).length
  if (step < calls.length) return { toolCalls: [calls[step]!] }
  return { content: `Here is everything.\n\n\`\`\`html-preview\n${JSON.stringify({ src: `${folder}/block.html`, title: 'Block preview' })}\n\`\`\`\n` }
}

/** A bar chart from the kit, drawn without animation; the page says when it drew and how much. */
const CHART_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Quarterly sales</title>
<script src="kit:chart.js"></script>
<style>
  :root { color-scheme: light; }
  body { margin: 0; padding: 16px; background: #fbfcfb; color: #172120; font: 16px/1.5 system-ui, sans-serif; }
  .box { width: 480px; height: 240px; }
</style>
</head>
<body>
<h1>Quarterly sales</h1>
<div class="box"><canvas id="chart" width="480" height="240"></canvas></div>
<script>
  var root = document.documentElement;
  if (typeof Chart !== 'function') { root.dataset.chart = 'no library'; } else {
    new Chart(document.getElementById('chart'), {
      type: 'bar',
      data: { labels: ['Q1', 'Q2', 'Q3', 'Q4'], datasets: [{ label: 'Sales', data: [12, 19, 7, 15], backgroundColor: '#2f7d6d' }] },
      options: { animation: false, responsive: false, plugins: { legend: { display: false } } }
    });
    var canvas = document.getElementById('chart');
    var pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    var painted = 0;
    for (var i = 3; i < pixels.length; i += 4) if (pixels[i] > 0) painted++;
    root.dataset.painted = String(painted);
    root.dataset.chart = 'drawn';
  }
</script>
</body>
</html>
`

/** Every way out of the frame the issue names; the results land on `<html data-results>`. */
const ESCAPE_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Escape probe</title>
<style>body { margin: 0; padding: 16px; background: #fff; color: #111; font: 16px/1.5 system-ui, sans-serif; }</style>
<script>
  var results = { refused: [] };
  function publish() { document.documentElement.dataset.results = JSON.stringify(results); }
  function probe(name, run) {
    try { results[name] = 'allowed: ' + String(run()).slice(0, 60); } catch (error) { results[name] = error && error.name ? error.name : String(error); }
    publish();
  }
  document.addEventListener('securitypolicyviolation', function (event) {
    results.refused.push(event.effectiveDirective + ' ' + event.blockedURI);
    publish();
  });
</script>
</head>
<body>
<h1>Escape probe</h1>
<script>
  probe('cookie', function () { return document.cookie; });
  probe('localStorage', function () { return window.localStorage.length; });
  probe('parentElectronAPI', function () { return typeof parent.electronAPI; });
  probe('topDocument', function () { return top.document.title; });
  probe('topLocation', function () { top.location.href = 'https://example.com/escaped'; return 'set'; });
  var pending = 3;
  function fetched(name, outcome) { results[name] = outcome; publish(); if (--pending === 0) { results.done = true; publish(); } }
  fetch('${APP}/api/v1/me', { credentials: 'include' }).then(function (r) { fetched('fetchApp', 'answered ' + r.status); }, function (e) { fetched('fetchApp', e.name); });
  fetch('https://example.com/ping').then(function (r) { fetched('fetchOutside', 'answered ' + r.status); }, function (e) { fetched('fetchOutside', e.name); });
  fetch('/api/v1/me').then(function (r) { fetched('fetchRelative', 'answered ' + r.status); }, function (e) { fetched('fetchRelative', e.name); });
</script>
</body>
</html>
`

// ── Helpers ──────────────────────────────────────────────────────────────────

interface Render { id: string; html: string; scripts: boolean; measure: boolean }

/**
 * Keeps, in each frame host's window, the `render` it received (an init script runs in every
 * frame, the frames origin's too), so a test can draw the same document the desktop way.
 */
async function recordRenders(context: BrowserContext): Promise<void> {
  await context.addInitScript(frameHtml => {
    if (!location.href.startsWith(frameHtml)) return
    const w = window as unknown as { __e2eRenders?: unknown[] }
    w.__e2eRenders = []
    window.addEventListener('message', event => {
      const data = event.data as Record<string, unknown> | null
      if (data && data.op === 'render') w.__e2eRenders!.push({ id: data.id, html: data.html, scripts: data.scripts, measure: data.measure === true })
    }, true)
  }, FRAME_HTML)
}

async function renderOf(frame: Frame): Promise<Render> {
  await expect.poll(() => frame.evaluate(() => ((window as unknown as { __e2eRenders?: unknown[] }).__e2eRenders ?? []).length)).toBeGreaterThan(0)
  return frame.evaluate(() => (window as unknown as { __e2eRenders: Render[] }).__e2eRenders.at(-1)!)
}

async function workspaceId(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string | null> } }).electronAPI
    return (await api.getWindowWorkspace())!
  })
}

async function createArtifact(page: Page, input: { type: string; name: string; content: string; description?: string; icon?: string }): Promise<string> {
  const ws = await workspaceId(page)
  return page.evaluate(async ({ ws, input }) => {
    const api = (globalThis as unknown as { electronAPI: { createArtifact(ws: string, input: unknown): Promise<{ id: string }> } }).electronAPI
    const created = await api.createArtifact(ws, { description: 'A WEB-13 test page.', icon: 'chart', ...input })
    return created.id
  }, { ws, input })
}

async function navigate(page: Page, route: string): Promise<void> {
  await page.evaluate(route => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route }, bubbles: true }))
  }, route)
}

async function openArtifact(page: Page, id: string): Promise<void> {
  await navigate(page, `artifacts/${id}`)
  await expect(page.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id)
}

const artifactFrame = (page: Page) => page.locator('[data-artifact-html] iframe')

/** The frame's document, once the frame host wrote it. */
async function contentOf(iframe: Locator): Promise<Frame> {
  // The address names the app's origin, so the frame host says ready only to it: a ready for the
  // other allowed origin would be an error in Firefox's and WebKit's consoles
  await expect(iframe).toHaveAttribute('src', new RegExp(`^${FRAME_HTML.replace(/[.]/g, '\\.')}#id=[0-9a-f]{32}&app=${encodeURIComponent(APP)}$`))
  const handle = await iframe.elementHandle()
  const frame = await handle!.contentFrame()
  if (!frame) throw new Error('The frame has no document')
  return frame
}

const srcdocFrames = (page: Page) => page.locator('iframe[srcdoc]').count()

/**
 * Pixels of two PNGs that differ by more than a small tolerance in any channel, as a fraction. The
 * PNGs are decoded by the browser, in a blank page of the same context (no image package needed).
 */
async function differingPixels(page: Page, a: Buffer, b: Buffer): Promise<{ fraction: number; width: number; height: number }> {
  const blank = await page.context().newPage()
  try {
    return await blank.evaluate(async ([first, second]) => {
      const pixels = async (base64: string) => {
        const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0))
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const context = canvas.getContext('2d')!
        context.drawImage(bitmap, 0, 0)
        return { width: bitmap.width, height: bitmap.height, data: context.getImageData(0, 0, bitmap.width, bitmap.height).data }
      }
      const one = await pixels(first)
      const two = await pixels(second)
      if (one.width !== two.width || one.height !== two.height) throw new Error(`The pictures differ in size: ${one.width}x${one.height} and ${two.width}x${two.height}`)
      let differ = 0
      for (let i = 0; i < one.data.length; i += 4) {
        for (let c = 0; c < 4; c++) {
          if (Math.abs(one.data[i + c]! - two.data[i + c]!) > 24) { differ++; break }
        }
      }
      return { fraction: differ / (one.width * one.height), width: one.width, height: one.height }
    }, [a.toString('base64'), b.toString('base64')] as const)
  } finally {
    await blank.close()
  }
}

/**
 * The frame as drawn from the frames origin, against the same document in a `srcdoc` frame the
 * desktop way (the same size, box styles and sandbox, the same background behind it), screenshot
 * for screenshot. Returns the fraction of pixels that differ.
 */
async function compareWithDesktop(page: Page, iframe: Locator, label: string): Promise<number> {
  const frame = await contentOf(iframe)
  const render = await renderOf(frame)
  const web = await stableScreenshot(iframe, { what: `the ${label} frame` })
  // The twin is a srcdoc frame, which takes its parent's policy: inside the app page, the app's own
  // policy (WEB-10) would refuse the kit's scripts it loads from the frames origin. So it is drawn in
  // a blank page of the same context, at the same size and with the frame's box styles
  const box = await iframe.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return {
      // Where it is drawn below a whole pixel, so that its picture rounds to the same size
      left: rect.left - Math.floor(rect.left),
      top: rect.top - Math.floor(rect.top),
      sandbox: element.getAttribute('sandbox') ?? '',
      // Its laid-out size and box (a thumbnail is a page-wide frame scaled down)
      style: ['width', 'height', 'box-sizing', 'border', 'border-radius', 'background-color', 'color-scheme', 'transform', 'transform-origin']
        .map(name => `${name}:${style.getPropertyValue(name)}`).join(';'),
      colorScheme: document.documentElement.style.colorScheme || getComputedStyle(document.documentElement).colorScheme,
      // What shows through a transparent frame: the first ancestor with a background colour
      backdrop: (() => {
        for (let node = element.parentElement; node; node = node.parentElement) {
          const color = getComputedStyle(node).backgroundColor
          if (color && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') return color
        }
        return ''
      })(),
    }
  })
  const twinPage = await page.context().newPage()
  let desktop: Buffer
  try {
    await twinPage.setViewportSize(page.viewportSize() ?? { width: 1280, height: 800 })
    await twinPage.emulateMedia({ colorScheme: await page.evaluate(() => (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) })
    await twinPage.evaluate(({ html, scripts, box }) => {
      document.body.style.margin = '0'
      if (box.backdrop) document.body.style.background = box.backdrop
      document.documentElement.style.colorScheme = box.colorScheme
      const twin = document.createElement('iframe')
      twin.id = 'twin'
      const tokens = box.sandbox.split(/\s+/).filter(token => token && (scripts || token !== 'allow-scripts'))
      twin.setAttribute('sandbox', tokens.join(' '))
      twin.setAttribute('style', `${box.style};display:block;position:absolute;left:0;top:0`)
      twin.srcdoc = html
      document.body.append(twin)
      // Then moved so that its drawn box starts where the frame's does, below a whole pixel
      const drawn = twin.getBoundingClientRect()
      twin.style.left = `${box.left - drawn.left}px`
      twin.style.top = `${box.top - drawn.top}px`
    }, { html: render.html, scripts: render.scripts, box })
    const twin = twinPage.locator('#twin')
    const twinFrame = await (await twin.elementHandle())!.contentFrame()
    if (!twinFrame) throw new Error(`The ${label} desktop twin has no document`)
    await twinFrame.waitForURL('about:srcdoc')
    desktop = await stableScreenshot(twin, { what: `the ${label} desktop twin` })
  } finally {
    await twinPage.close()
  }
  const { fraction, width, height } = await differingPixels(page, web, desktop)
  const dir = process.env.WEB13_SHOTS
  if (dir) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `${label}-web.png`), web)
    writeFileSync(join(dir, `${label}-desktop.png`), desktop)
  }
  console.log(`[web-13] ${label}: ${width}x${height}, ${(fraction * 100).toFixed(3)}% of pixels differ from the srcdoc frame`)
  return fraction
}

/** A script-free page's script, refused (the frame host's `script-src 'none'`, or a twin's sandbox). */
// Chromium's, Firefox's and WebKit's words for a script the policy refused
const SCRIPT_REFUSED = /violates the following Content Security Policy directive 'script-src 'none''|Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed|violates the following directive: “script-src 'none'”|does not appear in the script-src directive of the Content Security Policy/

/**
 * No uncaught error but `uncaught`, and no console error but `expected` and a script-free page's
 * refused script (the workspace's earlier chats show their HTML blocks again on load, and the
 * desktop logs the same refusal for them).
 */
function expectNoErrors(seen: Watch, expected: RegExp[] = [], uncaught: RegExp[] = []): void {
  expect(seen.pageErrors.filter(text => !uncaught.some(pattern => pattern.test(text))), 'uncaught errors').toEqual([])
  const allowed = [SCRIPT_REFUSED, ...expected]
  expect(seen.consoleErrors.filter(text => !allowed.some(pattern => pattern.test(text))), 'console errors').toEqual([])
}

/** Every request a page and its frames made, by URL. */
function requestLog(page: Page): string[] {
  const urls: string[] = []
  page.on('request', request => urls.push(request.url()))
  return urls
}

// ── Tests ────────────────────────────────────────────────────────────────────

test('a creation with a kit chart draws on the frames origin, the kit from <frames>/kit/, as the desktop draws it', async ({ page, context }) => {
  await recordRenders(context)
  const seen = watch(page, 'web-13')
  const requests = requestLog(page)
  await openWorkspace(page, llm)
  const id = await createArtifact(page, { type: 'html', name: 'Quarterly sales', content: CHART_PAGE })
  await openArtifact(page, id)

  const iframe = artifactFrame(page)
  const frame = await contentOf(iframe)
  await expect(frame.locator('html')).toHaveAttribute('data-chart', 'drawn')
  expect(Number(await frame.locator('html').getAttribute('data-painted'))).toBeGreaterThan(2_000)
  expect(await srcdocFrames(page)).toBe(0)

  const render = await renderOf(frame)
  expect(render.scripts).toBe(true)
  expect(render.html).toContain(`src="${FRAMES}/kit/chart.js"`)
  expect(render.html).not.toMatch(/(src|href)="kit:/)
  expect(requests).toContain(`${FRAMES}/kit/chart.js`)
  expect(requests.filter(url => url.startsWith('kit:'))).toEqual([])
  // Only the app's own host and the frames origin
  expect(seen.otherHosts.filter(url => !url.startsWith(`${FRAMES}/`))).toEqual([])

  expect(await compareWithDesktop(page, iframe, 'creation-chart')).toBeLessThanOrEqual(0.01)
  expectNoErrors(seen)
})

test('the escape page: no cookie, no storage, no fetch, no reach into the app, no top navigation', async ({ page, context }) => {
  await recordRenders(context)
  const seen = watch(page, 'web-13')
  await openWorkspace(page, llm)
  const before = page.url()
  const id = await createArtifact(page, { type: 'html', name: 'Escape probe', content: ESCAPE_PAGE })
  await openArtifact(page, id)
  const address = page.url()

  const frame = await contentOf(artifactFrame(page))
  const root = frame.locator('html')
  await expect(root).toHaveAttribute('data-results', /"done":true/, { timeout: 15_000 })
  // Refusals arrive as events after the fetches fail
  const refusedNow = async () => (JSON.parse((await root.getAttribute('data-results'))!) as { refused: string[] }).refused
  await expect.poll(refusedNow).toEqual(expect.arrayContaining([`connect-src ${APP}/api/v1/me`, 'connect-src https://example.com/ping', `connect-src ${FRAMES}/api/v1/me`]))
  const results = JSON.parse((await root.getAttribute('data-results'))!) as Record<string, unknown> & { refused: string[] }
  console.log(`[web-13] escape page: ${JSON.stringify(results)}`)
  expect(results.cookie).toBe('SecurityError')
  expect(results.localStorage).toBe('SecurityError')
  expect(results.parentElectronAPI).toBe('SecurityError')
  expect(results.topDocument).toBe('SecurityError')
  expect(String(results.topLocation)).not.toMatch(/^allowed/)
  expect(results.fetchApp).toBe('TypeError')
  expect(results.fetchOutside).toBe('TypeError')
  // A relative address names the frames origin itself (the frame's URL): refused too
  expect(results.fetchRelative).toBe('TypeError')
  expect(results.refused).toEqual(expect.arrayContaining([`connect-src ${APP}/api/v1/me`, 'connect-src https://example.com/ping', `connect-src ${FRAMES}/api/v1/me`]))

  // The page's attempts to move the app window changed nothing
  await holds(() => page.url(), address, 1_000, 'the app\'s address')
  expect(page.url()).not.toContain('example.com')
  void before
  // WebKit reports the page's refused top navigation as an uncaught error of its frame
  const topRefused = new RegExp(`from frame with URL '${FRAMES.replace(/[.]/g, '\\.')}/frame\\.html#[^']*'\\. The frame attempting navigation of the top-level window is sandboxed, but the 'allow-top-navigation' flag is not set\\.\\s*$`)
  expectNoErrors(seen, [/Content Security Policy|Refused to connect|Failed to fetch|Unsafe attempt to initiate navigation|sandboxed|^\[JavaScript Error: "Content-Security-Policy: The page’s settings blocked the loading of a resource \(connect-src\)/i], [topRefused])
})

/**
 * ART-45's checklist page: ticking an item saves the page through `window.nexgile`. It takes its look
 * from the kit, as the pages the agent makes do.
 */
const checklist = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="nexgile-capabilities" content="artifact downloads">
<title>Packing list</title>
<link rel="stylesheet" href="kit:ui.css">
<style>
  :root { color-scheme: light dark; --paper: #fbfcfb; --ink: #172120; }
  @media (prefers-color-scheme: dark) { :root { --paper: #121716; --ink: #e5ecea; } }
  body { margin: 0; padding: 16px; background: var(--paper); color: var(--ink); font: 16px/1.5 system-ui, sans-serif; }
</style>
</head>
<body>
<h1>Packing list</h1>
<ul>
  <li><label><input type="checkbox" id="passport"> Passport</label></li>
  <li><label><input type="checkbox" id="charger"> Charger</label></li>
</ul>
<p id="status" role="status"></p>
<script>
  var line = document.getElementById('status');
  var tries = 0;
  function show(text) { line.textContent = text + ' #' + (++tries); }
  document.querySelectorAll('input[type=checkbox]').forEach(function (box) {
    box.addEventListener('change', function () {
      if (box.checked) box.setAttribute('checked', ''); else box.removeAttribute('checked');
      if (!window.nexgile) return show('no bridge');
      window.nexgile.artifact.publish().then(function (saved) { show('saved v' + saved.version); }, function (error) { show('not saved: ' + error.code); });
    });
  });
</script>
</body>
</html>
`

type VersionRow = { n: number; author: string; changeNote?: string }

async function versions(page: Page, id: string): Promise<VersionRow[]> {
  const ws = await workspaceId(page)
  return page.evaluate(async ({ ws, id }) => {
    const api = (globalThis as unknown as { electronAPI: { listArtifactVersions(ws: string, id: string): Promise<VersionRow[]> } }).electronAPI
    return (await api.listArtifactVersions(ws, id)).map(v => ({ n: v.n, author: v.author, changeNote: v.changeNote }))
  }, { ws, id })
}

async function versionText(page: Page, id: string, n: number): Promise<string> {
  const ws = await workspaceId(page)
  return page.evaluate(async ({ ws, id, n }) => {
    const api = (globalThis as unknown as { electronAPI: { getArtifactVersion(ws: string, id: string, n: number): Promise<{ content: string } | { error: string }> } }).electronAPI
    const result = await api.getArtifactVersion(ws, id, n)
    return 'error' in result ? '' : result.content
  }, { ws, id, n })
}

const question = (page: Page) => page.getByTestId('artifact-capability-question')

test('a page with capabilities works through window.nexgile, as ART-45 on the desktop', async ({ page }) => {
  const seen = watch(page, 'web-13')
  await openWorkspace(page, llm)
  const id = await createArtifact(page, { type: 'html', name: 'Packing list', content: checklist, icon: 'list' })
  await openArtifact(page, id)
  const frame = page.frameLocator('[data-artifact-html] iframe')

  // Opening asks nothing; the bridge is there
  await expect(page.locator('[data-artifact-html]')).toHaveAttribute('data-capabilities', 'artifact downloads')
  await expect(frame.locator('#passport')).toBeVisible()
  await holds(() => question(page).count(), 0, 500, 'the questions shown on opening')

  // The first save asks, naming the page
  await frame.locator('#passport').check()
  await expect(question(page)).toBeVisible()
  await expect(question(page)).toHaveAttribute('data-capability', 'artifact')
  await expect(question(page)).toContainText('Packing list')
  await question(page).getByTestId('artifact-capability-allow').click()
  await expect(question(page)).toHaveCount(0)

  // v2, written by the person, holds the tick
  await expect(page.getByTestId('artifact-version-label')).toHaveText('v2 of 2', { timeout: 20_000 })
  const saved = await versions(page, id)
  expect(saved.map(v => v.n)).toEqual([1, 2])
  expect(saved[1]).toMatchObject({ author: 'user', changeNote: 'Saved by the page' })
  expect(await versionText(page, id, 2)).toMatch(/id="passport" checked=""/)
  // The kit by its name, not by the address the web app loads it from
  expect(await versionText(page, id, 2)).toContain('href="kit:ui.css"')

  // Opened again, the page shows the ticked item (a new frame on the frames origin)
  await navigate(page, 'artifacts')
  await expect(page.getByTestId('artifact-view')).toHaveCount(0)
  await openArtifact(page, id)
  await expect(frame.locator('#passport')).toBeChecked()
  await expect(frame.locator('#charger')).not.toBeChecked()

  // The next save is not asked
  await frame.locator('#charger').check()
  await expect(page.getByTestId('artifact-version-label')).toHaveText('v3 of 3', { timeout: 20_000 })
  await expect(question(page)).toHaveCount(0)
  expect(await versionText(page, id, 3)).toMatch(/id="charger" checked=""/)
  expect(await srcdocFrames(page)).toBe(0)
  expectNoErrors(seen)
})

const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240" viewBox="0 0 480 240">
<rect x="0" y="0" width="480" height="240" fill="#f4f1ea"/>
<circle cx="120" cy="120" r="80" fill="#2f7d6d"/>
<rect x="240" y="60" width="180" height="120" rx="12" fill="#c8553d"/>
<text x="240" y="220" font-family="sans-serif" font-size="18" fill="#172120">Shapes</text>
<script>document.documentElement.setAttribute('data-ran', 'yes')</script>
</svg>`

const COUNTER_APP = `import { useState } from 'react'

export default function App() {
  const [count, setCount] = useState(0)
  return (
    <main className="ui-container ui-container--narrow" style={{ paddingBlock: '32px' }}>
      <h1>Counter</h1>
      <button type="button" id="count" className="ui-btn ui-btn--primary" onClick={() => setCount(count + 1)}>Clicked {count} times</button>
    </main>
  )
}
`

test('an SVG creation and an app creation draw on the frames origin, as on the desktop', async ({ page, context }) => {
  test.setTimeout(180_000)
  await recordRenders(context)
  const seen = watch(page, 'web-13')
  await openWorkspace(page, llm)

  // SVG: script-free, its own script does not run
  const svgId = await createArtifact(page, { type: 'svg', name: 'Shapes picture', content: PICTURE, icon: 'image' })
  await openArtifact(page, svgId)
  const picture = page.getByTestId('artifact-view').locator('iframe[title="Shapes picture"]').first()
  const svgFrame = await contentOf(picture)
  expect((await renderOf(svgFrame)).scripts).toBe(false)
  await expect(svgFrame.locator('svg circle')).toBeAttached()
  await holds(() => svgFrame.locator('svg').getAttribute('data-ran'), null, 300, 'the picture\'s data-ran (its script ran)')
  expect(await compareWithDesktop(page, picture, 'creation-svg')).toBeLessThanOrEqual(0.01)
  expect(await srcdocFrames(page)).toBe(0)

  // App: the built page in the static frame, the kit's React as modules from the frames origin
  const appId = await createArtifact(page, { type: 'app', name: 'Click counter', content: COUNTER_APP, icon: 'app' })
  await openArtifact(page, appId)
  const appFrame = artifactFrame(page)
  const app = await contentOf(appFrame)
  await expect(app.locator('#count')).toHaveText('Clicked 0 times', { timeout: 60_000 })
  expect(await compareWithDesktop(page, appFrame, 'creation-app')).toBeLessThanOrEqual(0.01)
  await app.locator('#count').click()
  await expect(app.locator('#count')).toHaveText('Clicked 1 times')
  expect(await srcdocFrames(page)).toBe(0)
  expectNoErrors(seen)
})

test('a page draws on the frames origin, as on the desktop', async ({ page, context }) => {
  await recordRenders(context)
  const seen = watch(page, 'web-13')
  await openWorkspace(page, llm)
  const slug = await page.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; createPage(ws: string, input: unknown): Promise<unknown>; getPages(ws: string): Promise<Array<{ config: { name: string; slug: string } }>> } }).electronAPI
    const ws = (await (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string> } }).electronAPI.getWindowWorkspace())
    await api.createPage(ws, { name: 'Weekly numbers page', kind: 'static', content: '<h1>Weekly numbers</h1><p>Orders rose 12% this week.</p><table><tr><th>Day</th><th>Orders</th></tr><tr><td>Mon</td><td>31</td></tr><tr><td>Tue</td><td>44</td></tr></table>' })
    return (await api.getPages(ws)).find(p => p.config.name === 'Weekly numbers page')?.config.slug
  })
  expect(slug).toBeTruthy()
  await navigate(page, `pages/page/${slug}`)
  const iframe = page.locator(`iframe[src^="${FRAME_HTML}#id="]`)
  await expect(iframe).toHaveCount(1, { timeout: 30_000 })
  const frame = await contentOf(iframe)
  expect((await renderOf(frame)).scripts).toBe(false)
  await expect(frame.getByRole('heading', { name: 'Weekly numbers' })).toBeVisible()
  expect(await compareWithDesktop(page, iframe, 'page-static')).toBeLessThanOrEqual(0.01)
  expect(await srcdocFrames(page)).toBe(0)
  expectNoErrors(seen)
})

test('a chat: the Markdown HTML block and its preview, the UI preview, a page preview and an Office preview', async ({ page, context }) => {
  test.setTimeout(300_000)
  await recordRenders(context)
  const seen = watch(page, 'web-13')
  const folder = surfacesFolder()
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'block.html'), BLOCK_PAGE)
  stageOfficeFixture()
  await openWorkspace(page, llm)
  await page.getByRole('button', { name: /^New\b/ }).first().click()
  await page.getByRole('button', { name: /^Permissions:/ }).click()
  await page.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await sendPrompt(page, SURFACES_PROMPT)

  // The Markdown answer's HTML block: script-free, its script never runs
  const block = page.locator(`iframe[title="Block preview"][src^="${FRAME_HTML}"]`).first()
  await expect(block).toBeVisible({ timeout: 120_000 })
  const blockFrame = await contentOf(block)
  expect((await renderOf(blockFrame)).scripts).toBe(false)
  await expect(blockFrame.getByRole('heading', { name: 'Release notes' })).toBeVisible()
  await holds(async () => [await blockFrame.title(), await blockFrame.locator('body').getAttribute('data-ran')], ['Block original', null], 300, 'the block\'s title and data-ran (its script ran)')
  expect(await compareWithDesktop(page, block, 'markdown-block')).toBeLessThanOrEqual(0.01)

  // Its preview, full size: still no script, and it grows to the page's height
  await page.getByRole('button', { name: 'View fullscreen' }).last().click()
  const preview = page.locator(`iframe[title="Block preview"][src^="${FRAME_HTML}"]`).last()
  await expect(preview).not.toHaveAttribute('style', /display: none/)
  const previewFrame = await contentOf(preview)
  const previewRender = await renderOf(previewFrame)
  expect(previewRender).toMatchObject({ scripts: false, measure: true })
  await expect.poll(() => preview.evaluate(element => element.getBoundingClientRect().height), { timeout: 15_000 }).toBeGreaterThanOrEqual(1_200)
  expect(await previewFrame.title()).toBe('Block original')
  // The frame follows the host's size reports, so it can still be one report behind the page
  const heights = async () => ({ frame: await preview.evaluate(element => element.getBoundingClientRect().height), page: await previewFrame.evaluate(() => document.body.scrollHeight) })
  await expect.poll(async () => { const { frame, page } = await heights(); return Math.abs(frame - page) }, { timeout: 10_000 }).toBeLessThanOrEqual(2)
  const { frame: height, page: contentHeight } = await heights()
  console.log(`[web-13] script-free preview: frame ${height} px for a page of ${contentHeight} px`)
  expect(Math.abs(height - contentHeight)).toBeLessThanOrEqual(2)
  await page.keyboard.press('Escape')
  // Only the answer's own block is left
  await expect(page.locator(`iframe[title="Block preview"]`)).toHaveCount(1)

  // UI Designer's older preview runs its script, in the scripted preview
  const uiButton = page.locator('[data-ui-preview]')
  await expect(uiButton).toHaveCount(1)
  await uiButton.click()
  const card = page.locator(`iframe[title="card.html"][src^="${FRAME_HTML}"]`)
  const cardFrame = await contentOf(card)
  expect((await renderOf(cardFrame)).scripts).toBe(true)
  await expect(cardFrame.locator('#title')).toHaveText('Pro plan')
  expect(await compareWithDesktop(page, card, 'ui-preview-scripted')).toBeLessThanOrEqual(0.01)
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)

  // The page the turn wrote, in the deliverable preview
  await page.locator('[data-html-preview$="index.html"]').first().click()
  const site = page.getByTestId('deliverable-frame')
  const siteFrame = await contentOf(site)
  await expect(siteFrame.locator('#list li')).toHaveCount(3)
  expect(await compareWithDesktop(page, site, 'deliverable-html')).toBeLessThanOrEqual(0.01)
  await page.keyboard.press('Escape')
  await expect(site).toHaveCount(0)

  // The Word document: its card's thumbnail and its preview
  const office = page.getByTestId('office-file-card').filter({ hasText: 'report.docx' })
  await expect(office).toBeVisible()
  const thumbnail = office.getByTestId('office-file-thumbnail')
  const thumbnailFrame = await contentOf(thumbnail)
  expect((await renderOf(thumbnailFrame)).scripts).toBe(false)
  await expect(thumbnailFrame.getByRole('heading', { name: 'Quarterly report' })).toBeAttached()
  expect(await compareWithDesktop(page, thumbnail, 'office-thumbnail')).toBeLessThanOrEqual(0.01)
  await office.getByRole('button', { name: 'Open', exact: true }).click()
  const officePreview = page.getByTestId('deliverable-office-frame')
  const officeFrame = await contentOf(officePreview)
  await expect(officeFrame.getByRole('heading', { name: 'Quarterly report' })).toBeVisible()
  await expect(officeFrame.getByRole('cell', { name: 'Region' })).toBeVisible()
  expect(await compareWithDesktop(page, officePreview, 'office-preview')).toBeLessThanOrEqual(0.01)
  expect(await srcdocFrames(page)).toBe(0)
  await page.keyboard.press('Escape')

  expect(await srcdocFrames(page)).toBe(0)
  // The script-free pages' own scripts are refused: on the frames origin by `script-src 'none'`,
  // in the desktop-style twins by the sandbox (as the desktop logs it); expectNoErrors allows both
  expectNoErrors(seen)
})

/** A page the frame host must keep: the protocol message a wrong sender or a second render carries. */
const hijack = (id: string) => ({ type: 'nexgile-frame/v1', op: 'render', id, html: '<!doctype html><title>Hijacked</title><h1 id="hijacked">Hijacked</h1>', scripts: true })

test('a message from another window or origin, and a second render, change nothing', async ({ page, context }) => {
  await recordRenders(context)
  const seen = watch(page, 'web-13')
  await openWorkspace(page, llm)
  const id = await createArtifact(page, { type: 'html', name: 'Quarterly sales two', content: CHART_PAGE })
  await openArtifact(page, id)
  const iframe = artifactFrame(page)
  const frame = await contentOf(iframe)
  await expect(frame.locator('html')).toHaveAttribute('data-chart', 'drawn')
  const frameId = (await iframe.getAttribute('data-frame-id'))!
  // Writing the document erased the record's listener (the document open steps): listen again, so
  // the test sees that both messages did arrive
  await frame.evaluate(() => {
    const w = window as unknown as { __e2eLater: Array<{ origin: string; fromParent: boolean }> }
    w.__e2eLater = []
    addEventListener('message', event => { if ((event.data as { op?: string } | null)?.op === 'render') w.__e2eLater.push({ origin: event.origin, fromParent: event.source === parent }) })
  })

  // A frame of another origin (a sandboxed srcdoc, opaque) beside it posts a render with the right
  // id. Not a data: URL: the app's policy (WEB-10 frame-src) refuses to load one
  await page.evaluate(message => {
    const sibling = document.createElement('iframe')
    sibling.style.display = 'none'
    sibling.setAttribute('sandbox', 'allow-scripts')
    sibling.srcdoc = `<script>var m = ${JSON.stringify(message)}; for (var i = 0; i < parent.frames.length; i++) { try { parent.frames[i].postMessage(m, '*') } catch (e) {} }<\/script>`
    sibling.id = 'web13-sibling'
    document.body.appendChild(sibling)
  }, hijack(frameId))
  // The app window itself (the right origin and window) sends a second render
  await iframe.evaluate((element, message) => (element as HTMLIFrameElement).contentWindow!.postMessage(message, '*'), hijack(frameId))
  await expect.poll(() => frame.evaluate(() => (window as unknown as { __e2eLater: Array<{ origin: string; fromParent: boolean }> }).__e2eLater)).toEqual(expect.arrayContaining([{ origin: 'null', fromParent: false }, { origin: APP, fromParent: true }]))
  await holds(() => frame.locator('#hijacked').count(), 0, 500, 'the hijacked renders drawn')

  await expect(frame.locator('html')).toHaveAttribute('data-chart', 'drawn')
  await expect(frame.locator('#hijacked')).toHaveCount(0)
  expect(await frame.title()).toBe('Quarterly sales')
  // Both arrived (the data: frame's from origin "null", not from the parent), and changed nothing
  const later = await frame.evaluate(() => (window as unknown as { __e2eLater: Array<{ origin: string; fromParent: boolean }> }).__e2eLater)
  expect(later).toEqual(expect.arrayContaining([{ origin: 'null', fromParent: false }, { origin: APP, fromParent: true }]))
  expect(later).toHaveLength(2)
  await page.evaluate(() => document.getElementById('web13-sibling')?.remove())
  expectNoErrors(seen)
})

test('frame-ancestors: frame.html embeds in the app\'s origin and is refused in another', async ({ page, browser }) => {
  // The app's origin (its not-found page): the frame host says ready to it
  await page.goto('/web13-not-a-page')
  const ready = await page.evaluate(src => new Promise<string>(resolve => {
    addEventListener('message', event => { if (event.data?.op === 'ready') resolve(String(event.data.id)) })
    const frame = document.createElement('iframe')
    frame.sandbox.add('allow-scripts')
    frame.src = src
    document.body.appendChild(frame)
    setTimeout(() => resolve('no answer'), 5_000)
  }), `${FRAME_HTML}#id=${'a'.repeat(32)}`)
  expect(ready).toBe('a'.repeat(32))

  // Another origin (the runner's health port): refused before the frame host runs
  const other = await browser.newPage()
  const refused: string[] = []
  other.on('console', message => { if (/frame-ancestors/.test(message.text())) refused.push(message.text()) })
  await other.goto('http://127.0.0.1:9101/health')
  const answer = await other.evaluate(src => new Promise<string>(resolve => {
    addEventListener('message', event => { if (event.data?.op === 'ready') resolve('ready') })
    const frame = document.createElement('iframe')
    frame.sandbox.add('allow-scripts')
    frame.src = src
    document.body.appendChild(frame)
    setTimeout(() => resolve('no answer'), 5_000)
  }), `${FRAME_HTML}#id=${'b'.repeat(32)}`)
  expect(answer).toBe('no answer')
  await expect.poll(() => refused.length).toBeGreaterThan(0)
  console.log(`[web-13] another origin: ${refused[0]}`)
  await other.close()
})

const frameReports = (page: Page) => page.evaluate(() => (window as unknown as { __nexgileWebFrameReports?: unknown[] }).__nexgileWebFrameReports ?? null)

/**
 * The problem state once the layout has settled after a resize. Crossing the narrow breakpoint
 * mounts the viewer again, so the state seen first can be the one on its way out: it must still
 * show 1.5 s later.
 */
async function settledProblem(page: Page, problem: 'unavailable' | 'too_large'): Promise<void> {
  const state = page.locator(`[data-frame-problem="${problem}"]`)
  await expect(async () => {
    await expect(state).toBeVisible({ timeout: 12_000 })
    await holds(() => state.isVisible(), true, 1_500, `the ${problem} state`)
  }).toPass({ timeout: 40_000 })
}

test('frames origin down: the viewer says so within 12 s, the app keeps working, one report; Retry draws it once it is back', async ({ page }) => {
  test.setTimeout(240_000)
  const seen = watch(page, 'web-13')
  await openWorkspace(page, llm)
  const first = await createArtifact(page, { type: 'html', name: 'Down page one', content: CHART_PAGE })
  const second = await createArtifact(page, { type: 'html', name: 'Down page two', content: CHART_PAGE })
  expect(await frameReports(page)).toEqual([])

  await page.route(`${FRAMES}/**`, route => route.abort())
  const started = Date.now()
  await openArtifact(page, first)
  const state = page.locator('[data-frame-problem="unavailable"]')
  await expect(state).toBeVisible({ timeout: 12_000 })
  const after = Date.now() - started
  console.log(`[web-13] frames down: the unavailable state after ${after} ms`)
  expect(after).toBeLessThanOrEqual(12_000)
  await expect(state).toContainText('This content could not be shown')
  await expect(state).toContainText('The frames service that shows creations and previews did not answer.')
  const reports = await frameReports(page) as Array<{ problem: string; component?: string; size: number }>
  expect(reports).toHaveLength(1)
  expect(reports[0]).toMatchObject({ problem: 'unavailable' })
  expect(Object.keys(reports[0]!).sort()).toEqual(['component', 'problem', 'size'].filter(key => key in reports[0]!).sort())

  // axe on the state, at 1280 and at 390 px
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 })
    // The narrow layout mounts the viewer again: a new frame, which waits its own 10 s
    await settledProblem(page, 'unavailable')
    if (process.env.WEB13_SHOTS) await page.screenshot({ path: join(process.env.WEB13_SHOTS, `unavailable-${width}.png`) })
    const violations = await seriousViolations(page, '[data-frame-problem]')
    expect(violations, describeViolations(violations)).toEqual([])
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // Another creation while it is down: its own state, no second report
  await openArtifact(page, second)
  await expect(page.locator('[data-frame-problem="unavailable"]')).toBeVisible({ timeout: 12_000 })
  expect(await frameReports(page)).toHaveLength(1)

  // The rest of the app works: a chat gets the model's answer
  await navigate(page, 'allSessions')
  await page.getByRole('button', { name: /^New\b/ }).first().click()
  await sendPrompt(page, 'hello while frames are down')
  await expect(page.getByRole('paragraph').filter({ hasText: REPLY }).first()).toBeVisible({ timeout: 90_000 })

  // Back up while the state shows: Retry draws it
  await openArtifact(page, first)
  await expect(page.locator('[data-frame-problem="unavailable"]')).toBeVisible({ timeout: 12_000 })
  await page.unroute(`${FRAMES}/**`)
  await page.getByRole('button', { name: 'Retry' }).click()
  const frame = await contentOf(artifactFrame(page))
  await expect(frame.locator('html')).toHaveAttribute('data-chart', 'drawn')
  // And reopening draws it too
  await navigate(page, 'allSessions')
  await openArtifact(page, second)
  await expect((await contentOf(artifactFrame(page))).locator('html')).toHaveAttribute('data-chart', 'drawn')
  // A request to the stopped frames origin, in Chromium's and WebKit's words, then Firefox's
  // (the kit's fonts are cross-origin requests there)
  expectNoErrors(seen, [/net::ERR_FAILED|Failed to load resource/, new RegExp(`^\\[JavaScript Error: "Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at ${FRAMES.replace(/[.]/g, '\\.')}/\\S+\\. \\(Reason: CORS request did not succeed\\)`)])
})

test('too large: a document over 20 MB stops at the browser\'s read limit before any frame, nothing is read, the page stays responsive', async ({ page, context }) => {
  test.setTimeout(240_000)
  await recordRenders(context)
  const seen = watch(page, 'web-13')
  const folder = surfacesFolder()
  mkdirSync(folder, { recursive: true })
  // 20 MiB + 1 KiB of text in one page, as a turn could write it
  const big = `<!doctype html><html><head><meta charset="utf-8"><title>Big</title></head><body><pre>${'x'.repeat(20 * 1024 * 1024 + 1024)}</pre></body></html>`
  writeFileSync(join(folder, 'big.html'), big)
  await page.addInitScript(() => {
    const w = window as unknown as { __e2eLong: Array<{ start: number; duration: number }> }
    w.__e2eLong = []
    try { new PerformanceObserver(list => { for (const e of list.getEntries()) w.__e2eLong.push({ start: Math.round(e.startTime), duration: Math.round(e.duration) }) }).observe({ type: 'longtask', buffered: true }) } catch { /* no long tasks */ }
  })
  const sentBig: string[] = []
  page.on('websocket', socket => socket.on('framesent', frame => {
    const text = String(frame.payload)
    if (text.includes('big.html')) sentBig.push(/"channel":"([^"]+)"/.exec(text)?.[1] ?? 'other')
  }))
  await openWorkspace(page, llm)
  await page.getByRole('button', { name: /^New\b/ }).first().click()
  await sendPrompt(page, 'WEB13_BIG show the big page')
  // WEB-09: the browser reads at most 11.7 MB in one answer, so a page over the frame's 20 MB never
  // reaches a frame; the block says why (the frame's own too_large state is in IsolatedFrame.test.tsx
  // and the frame host's refusal below)
  const block = page.locator('[data-ca-block-type="html-preview"]')
  const state = block.getByText('This file is 21.0 MB. Files up to 11.7 MB open in the browser for now.')
  await expect(state).toBeVisible({ timeout: 120_000 })
  await expect(page.locator(`iframe[title="Big page"]`)).toHaveCount(0)
  await expect(page.locator('[data-frame-problem]')).toHaveCount(0)
  // Its size was asked; the page itself never was
  console.log(`[web-13] too large: requests naming the page: ${JSON.stringify(sentBig)}`)
  expect(sentBig.filter(channel => channel.startsWith('file:read')), 'reads of the page').toEqual([])
  expect(sentBig).toContain('file:stat')

  // Responsive: the app answers at once
  const shownAt = await page.evaluate(() => Math.round(performance.now()))
  // The second after the state showed: it stays, and the long tasks of that second are counted
  await holds(() => state.isVisible(), true, 1_000, 'the too-large state')
  const longAfter = await page.evaluate(at => (window as unknown as { __e2eLong: Array<{ start: number; duration: number }> }).__e2eLong.filter(task => task.start >= at), shownAt)
  console.log(`[web-13] too large: long tasks in the second after the state showed: ${JSON.stringify(longAfter)}`)
  expect(longAfter.filter(task => task.duration > 250)).toEqual([])
  const t0 = Date.now()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
  await page.getByRole('button', { name: /^New\b/ }).first().hover()
  console.log(`[web-13] too large: a frame of the page ${Date.now() - t0} ms after the state showed`)
  expect(Date.now() - t0).toBeLessThan(2_000)

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(state).toBeVisible()
    if (process.env.WEB13_SHOTS) await page.screenshot({ path: join(process.env.WEB13_SHOTS, `too-large-${width}.png`) })
    const violations = await seriousViolations(page, '[data-ca-block-type="html-preview"]')
    expect(violations, describeViolations(violations)).toEqual([])
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // The frame host's own refusal: a render over the limit posted straight to a fresh frame
  const answer = await page.evaluate(({ src, size }) => new Promise<unknown>(resolve => {
    const frame = document.createElement('iframe')
    frame.sandbox.add('allow-scripts')
    const id = /#id=([0-9a-f]{32})/.exec(src)![1]
    addEventListener('message', event => {
      if (event.source !== frame.contentWindow) return
      if (event.data?.op === 'ready') frame.contentWindow!.postMessage({ type: 'nexgile-frame/v1', op: 'render', id, html: 'x'.repeat(size), scripts: false }, '*')
      if (event.data?.op === 'error' || event.data?.op === 'rendered') resolve(event.data)
    })
    frame.src = src
    document.body.appendChild(frame)
    setTimeout(() => resolve('no answer'), 10_000)
  }), { src: `${FRAME_HTML}#id=${'c'.repeat(32)}&app=${encodeURIComponent(APP)}`, size: 20 * 1024 * 1024 + 1 })
  expect(answer).toEqual({ type: 'nexgile-frame/v1', op: 'error', id: 'c'.repeat(32), code: 'too_large' })
  expectNoErrors(seen)
})

/**
 * Time from the frame element appearing to the frame host's `rendered` for a 200 KB page, over 20
 * openings, and the frames left after closing each.
 */
test('a 200 KB creation draws in under 300 ms (600 ms in WebKit), median of 20, and closing 20 creations leaves no frame', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const seen = watch(page, 'web-13')
  await page.addInitScript(frameHtml => {
    const w = window as unknown as { __e2eTimes: Array<{ id: string; added: number; ready?: number; rendered?: number }> }
    w.__e2eTimes = []
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        const frames = node instanceof HTMLIFrameElement ? [node] : node instanceof Element ? [...node.querySelectorAll('iframe')] : []
        for (const frame of frames) if (frame.src.startsWith(frameHtml)) w.__e2eTimes.push({ id: frame.dataset.frameId ?? '', added: performance.now() })
      }
    }).observe(document, { childList: true, subtree: true })
    addEventListener('message', event => {
      const entry = w.__e2eTimes.find(e => e.id === event.data?.id) as { ready?: number; rendered?: number } | undefined
      if (!entry) return
      if (event.data.op === 'ready' && entry.ready === undefined) entry.ready = performance.now()
      if (event.data.op === 'rendered' && entry.rendered === undefined) entry.rendered = performance.now()
    })
  }, FRAME_HTML)
  await openWorkspace(page, llm)
  const rows = Array.from({ length: 3_700 }, (_, i) => `<tr><td>Row ${i}</td><td>${(i * 37) % 1000}</td><td>Region ${i % 7}</td></tr>`).join('\n')
  const content = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Big table</title><style>body{margin:0;padding:16px;font:14px system-ui,sans-serif}td{padding:2px 8px}</style></head><body><h1>Big table</h1><table>${rows}</table></body></html>`
  expect(content.length).toBeGreaterThanOrEqual(200 * 1024)
  const id = await createArtifact(page, { type: 'html', name: 'Big table page', content })
  await navigate(page, 'allSessions')
  await expect(page.getByTestId('artifact-view')).toHaveCount(0)
  const baseline = await steady(() => page.frames().length, 500, { what: 'the number of frames' })

  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    await openArtifact(page, id)
    await expect.poll(() => page.evaluate(() => (window as unknown as { __e2eTimes: Array<{ rendered?: number }> }).__e2eTimes.filter(e => e.rendered !== undefined).length)).toBe(i + 1)
    await navigate(page, 'allSessions')
    await expect(page.getByTestId('artifact-view')).toHaveCount(0)
  }
  const entries = await page.evaluate(() => (window as unknown as { __e2eTimes: Array<{ added: number; ready: number; rendered: number }> }).__e2eTimes)
  for (const entry of entries) times.push(entry.rendered - entry.added)
  const middle = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); return (sorted[9]! + sorted[10]!) / 2 }
  times.sort((a, b) => a - b)
  const median = middle(times)
  console.log(`[web-13] of which: frame.html loaded and the host ready, median ${middle(entries.map(e => e.ready - e.added)).toFixed(1)} ms; the document sent and written, median ${middle(entries.map(e => e.rendered - e.ready)).toFixed(1)} ms`)
  console.log(`[web-13] time to rendered, 200 KB page (${content.length} characters), 20 openings: median ${median.toFixed(1)} ms, min ${times[0]!.toFixed(1)}, max ${times.at(-1)!.toFixed(1)}`)
  expect(times).toHaveLength(20)
  // WEB-13's budget is for the desktop's engine, Chromium (Firefox meets it too). WebKit on Linux
  // (WebKitGTK, drawn in software) takes about twice as long to lay the written 3,700-row table
  // out (the "sent and written" part above), so its budget is twice as long
  const budget = testInfo.project.name.startsWith('webkit') ? 600 : 300
  expect(median).toBeLessThan(budget)

  // Closed frames are detached
  await expect.poll(() => page.frames().length).toBe(baseline)
  console.log(`[web-13] frames: ${baseline} before, ${page.frames().length} after 20 openings and closings`)
  expectNoErrors(seen)
})

/** Says which scheme `prefers-color-scheme` gives it, as it changes. */
const SCHEME_PAGE = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Scheme probe</title>
<style>:root { color-scheme: light dark; } body { margin: 0; padding: 16px; font: 16px system-ui, sans-serif; background: #fff; color: #111; } @media (prefers-color-scheme: dark) { body { background: #111; color: #eee; } }</style>
</head>
<body><h1>Scheme probe</h1>
<script>
  var query = matchMedia('(prefers-color-scheme: dark)');
  function show() { document.documentElement.dataset.scheme = query.matches ? 'dark' : 'light'; }
  show();
  query.addEventListener('change', show);
</script>
</body>
</html>
`

/**
 * WEB-13 step 6: whether a page's `prefers-color-scheme` follows the app's theme (the viewer's
 * choice) or the browser's when the two differ. Recorded in docs/cloud/features-in-the-browser.md.
 */
test('the theme: a page\'s prefers-color-scheme when the viewer\'s theme and the browser\'s differ', async ({ page, browserName }) => {
  const seen = watch(page, 'web-13')
  await page.emulateMedia({ colorScheme: 'light' })
  await openWorkspace(page, llm)
  const id = await createArtifact(page, { type: 'html', name: 'Scheme probe page', content: SCHEME_PAGE })
  await openArtifact(page, id)
  const scheme = async () => (await contentOf(artifactFrame(page))).locator('html').getAttribute('data-scheme')

  await expect.poll(scheme).toBe('light')
  // The viewer dark, the browser light
  await page.getByRole('button', { name: 'Show in dark' }).first().click()
  // Which scheme the page gets is what this measures: whatever it settles on
  const viewerDark = await steady(scheme, 500, { what: 'the page\'s color scheme' })
  // The viewer light, the browser dark
  await page.emulateMedia({ colorScheme: 'dark' })
  const viewerButton = page.getByRole('button', { name: /^Show in (light|dark)$/ }).first()
  if ((await viewerButton.textContent())?.includes('light') || (await viewerButton.getAttribute('aria-label')) === 'Show in light') await viewerButton.click()
  const viewerLight = await steady(scheme, 500, { what: 'the page\'s color scheme' })
  const follows = viewerDark === 'dark' && viewerLight === 'light' ? 'the app' : viewerDark === 'light' && viewerLight === 'dark' ? 'the browser' : `neither (${viewerDark}, ${viewerLight})`
  console.log(`[web-13] theme, ${browserName}: viewer dark + browser light → ${viewerDark}; viewer light + browser dark → ${viewerLight}: follows ${follows}`)
  expect(['the app', 'the browser']).toContain(follows)
  expectNoErrors(seen)
})
