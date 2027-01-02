/**
 * The bundled artifact kit (ART-09, #242), end to end:
 *
 * - A page that loads Chart.js, KaTeX, Mermaid, highlight.js and the Fraunces font from `kit:` renders all of
 *   them with every request to the network blocked; the request log has no external request.
 * - `kit:../../main.js` resolves to nothing (path traversal).
 * - Light and dark screenshots of the page.
 * - Settings → About → Licences lists every manifest entry.
 * - The React libraries for app artifacts (ART-66, #308) are served as JavaScript modules, and their row in
 *   Licences names the packages each one bundles.
 * - With a tampered kit file (sha256 mismatch), the file is not served and the frame's console says why.
 * - Settings → About → Open-source notices (DSK-14, #441): the row is there, Show reports no error, the
 *   handler ignores any argument, and without THIRD_PARTY_LICENSES.txt the row shows why.
 */
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { openSettingsPage } from './support/settings-dialog'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { openPageByName } from './support/artifacts'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const DIST_KIT = join(HERE, '..', 'dist', 'resources', 'artifact-kit')
const MANIFEST = JSON.parse(readFileSync(join(AGENT_RESOURCES_ROOT, 'resources', 'artifact-kit', 'manifest.json'), 'utf8')) as { files: Array<{ file: string }> }

const KIT_PAGE = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Bakery week</title>
<link rel="stylesheet" href="kit:fonts/fraunces.css">
<link rel="stylesheet" href="kit:fonts/ibm-plex-sans.css">
<link rel="stylesheet" href="kit:katex.css">
<link rel="stylesheet" href="kit:highlight.css">
<script src="kit:chart.js"></script>
<script src="kit:katex.js"></script>
<script src="kit:highlight.js"></script>
<script src="kit:mermaid.js"></script>
<script src="kit:../../main.js" onerror="document.documentElement.dataset.traversal = 'refused'"></script>
<style>
  :root { color-scheme: light; --paper: #f7f6f2; --ink: #23201b; --muted: #5d574d; --accent: #8a4b14; --rule: #ddd6c9;
    --font-display: "Fraunces", Georgia, serif; --font-text: "IBM Plex Sans", "Segoe UI", sans-serif; }
  @media (prefers-color-scheme: dark) { :root { color-scheme: dark; --paper: #1b1915; --ink: #eee8dc; --muted: #b6ad9e; --accent: #e3a467; --rule: #3a352d; } }
  body { margin: 0; padding: 24px max(16px, 4vw); background: var(--paper); color: var(--ink); font: 15px/1.6 var(--font-text); }
  h1 { font: 600 32px/1.2 var(--font-display); margin: 0 0 8px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 24px; }
  .chart { height: 220px; }
  pre { margin: 0; overflow-x: auto; border: 1px solid var(--rule); border-radius: 4px; }
  p { color: var(--muted); }
</style>
</head>
<body>
  <h1 id="title">Bakery week</h1>
  <p>Loaves out of the oven, Monday to Wednesday. Proof time follows <span id="math"></span>.</p>
  <div class="grid">
    <div class="chart"><canvas id="chart" aria-label="Loaves per day" role="img"></canvas></div>
    <pre class="mermaid" id="diagram">flowchart LR
  Dough --> Proof --> Bake --> Shelf</pre>
  </div>
  <pre><code class="language-ts" id="code">const total = loaves.reduce((sum, n) => sum + n, 0)</code></pre>
<script>
  var css = getComputedStyle(document.documentElement)
  new Chart(document.getElementById('chart'), {
    type: 'bar',
    data: { labels: ['Mon', 'Tue', 'Wed'], datasets: [{ label: 'Loaves', data: [42, 57, 38], backgroundColor: css.getPropertyValue('--accent').trim() }] },
    options: { animation: false, maintainAspectRatio: false, plugins: { legend: { labels: { color: css.getPropertyValue('--ink').trim() } } } },
  })
  katex.render('t = \\\\frac{V}{k\\\\,T}', document.getElementById('math'))
  hljs.highlightAll()
  var dark = window.matchMedia('(prefers-color-scheme: dark)').matches
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'neutral' })
  mermaid.run({ querySelector: '#diagram' }).then(function () { document.documentElement.dataset.mermaid = 'drawn' })
  document.fonts.load('600 32px Fraunces').then(function () { document.documentElement.dataset.font = document.fonts.check('600 32px Fraunces') ? 'fraunces' : 'fallback' })
  document.documentElement.dataset.ready = 'yes'
</script>
</body>
</html>
`

/** Blocks every request that leaves this machine and records each one, with whether a subframe made it. */
async function blockNetwork(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ session }) => {
    const log: Array<{ url: string; subframe: boolean }> = []
    ;(globalThis as any).__kitRequestLog = log
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      log.push({ url: details.url, subframe: !!details.frame?.parent })
      const url = new URL(details.url)
      const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]'
      const remote = /^(https?|wss?|ftp):$/.test(url.protocol) && !local
      callback({ cancel: remote })
    })
  })
}

async function requestLog(app: ElectronApplication): Promise<Array<{ url: string; subframe: boolean }>> {
  return app.evaluate(() => [...((globalThis as any).__kitRequestLog as Array<{ url: string; subframe: boolean }>)])
}

/** Every console message of the main window, its frames included. */
async function recordConsole(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    const log: string[] = []
    ;(globalThis as any).__kitConsole = log
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.on('console-message', (event: any, _level: unknown, message: unknown) => log.push(String(event?.message ?? message)))
    }
  })
}

async function consoleLog(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => [...((globalThis as any).__kitConsole as string[])])
}

async function createKitPage(window: Page, name: string): Promise<void> {
  await window.evaluate(async ({ name, content }) => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.createPage(workspace.id, { name, kind: 'interactive', content })
  }, { name, content: KIT_PAGE })
  await openPageByName(window, name)
}

test('artifact kit: charts, maths, diagrams, code and fonts offline; licences listed', async ({ launch }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await blockNetwork(app)
  // Playwright answers prefers-color-scheme for every new frame unless told not to; here the app does
  await window.emulateMedia({ colorScheme: null })
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })
  await enterWithoutConnection(window)
  await window.setViewportSize({ width: 1280, height: 860 }).catch(() => {})

  await createKitPage(window, 'Bakery week')
  const frame = window.frameLocator('iframe[title="Bakery week"]')
  await expect(frame.locator('html')).toHaveAttribute('data-ready', 'yes', { timeout: 30_000 })
  await expect(frame.locator('html')).toHaveAttribute('data-mermaid', 'drawn', { timeout: 30_000 })
  await expect(frame.locator('html')).toHaveAttribute('data-font', 'fraunces', { timeout: 30_000 })
  await expect(frame.locator('html')).toHaveAttribute('data-traversal', 'refused')

  // Chart.js drew on the canvas; KaTeX typeset; highlight.js marked the code; Mermaid drew an SVG
  const drawn = await frame.locator('#chart').evaluate((canvas: HTMLCanvasElement) => {
    const w = window as unknown as { Chart?: { getChart(c: HTMLCanvasElement): unknown } }
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
    let painted = 0
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i]! > 0) painted++
    return { chart: !!w.Chart?.getChart(canvas), painted }
  })
  expect(drawn.chart).toBe(true)
  expect(drawn.painted).toBeGreaterThan(1000)
  await expect(frame.locator('#math .katex')).toHaveCount(1)
  await expect(frame.locator('#code.hljs .hljs-keyword').first()).toHaveText('const')
  await expect(frame.locator('#diagram svg')).toHaveCount(1)
  // The title is set in Fraunces from the kit
  expect(await frame.locator('#title').evaluate(el => getComputedStyle(el).fontFamily)).toContain('Fraunces')

  // Nothing left this machine: no http(s) request at all from the page
  const log = await requestLog(app)
  const isExternal = (url: string) => /^(https?|wss?):/i.test(url) && !/^(https?|wss?):\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/)/i.test(url)
  // The page made requests (its kit files), and none of them left this machine
  expect(log.some(entry => entry.subframe)).toBe(true)
  expect(log.filter(entry => entry.subframe && isExternal(entry.url))).toEqual([])
  // Nothing the page names went out either way, and the app shell asks no font host (its fonts ship with it)
  expect(log.filter(entry => isExternal(entry.url)).map(entry => entry.url)).toEqual([])

  await window.waitForTimeout(400)
  await window.screenshot({ path: test.info().outputPath('kit-page-light.png') })
  // The app goes dark: the page follows it (ART-12 sets the frame's prefers-color-scheme from the app)
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
  await expect(window.locator('iframe[title="Bakery week"]')).toHaveAttribute('data-theme', 'dark')
  // the page is loaded again meanwhile: the browser's own wait goes on over that
  await expect(frame.locator('body')).toHaveCSS('background-color', 'rgb(27, 25, 21)')
  await window.waitForTimeout(400)
  await window.screenshot({ path: test.info().outputPath('kit-page-dark.png') })
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })

  // ART-66: the app libraries are in the built kit and served by kit:, checked against the manifest
  const served = await app.evaluate(async ({ net }, files) => {
    const answers: Array<{ file: string; status: number; type: string | null; head: string }> = []
    for (const file of files) {
      const response = await net.fetch(`kit:${file}`)
      answers.push({ file, status: response.status, type: response.headers.get('content-type'), head: (await response.text()).slice(0, 200) })
    }
    return answers
  }, ['app/react.mjs', 'app/react-dom-client.mjs', 'app/lucide-react.mjs', 'app/recharts.mjs'])
  for (const answer of served) {
    expect(answer, answer.file).toMatchObject({ status: 200, type: 'text/javascript; charset=utf-8' })
    expect(answer.head, answer.file).toContain(`kit:${answer.file}, built for Nexgile Code app artifacts`)
  }

  // Settings → About → Licences: every manifest entry (Open-source notices below has a Show button too)
  await openSettingsPage(window, 'App')
  const show = window.locator('button[aria-controls="artifact-kit-licences"]')
  await expect(show).toHaveText('Show')
  await show.scrollIntoViewIfNeeded()
  await show.click()
  const list = window.getByTestId('artifact-kit-licences')
  await expect(list).toBeVisible()
  await expect(list.locator('tr[data-kit-file]')).toHaveCount(MANIFEST.files.length)
  for (const entry of MANIFEST.files) await expect(list.locator(`tr[data-kit-file="${entry.file}"]`)).toHaveCount(1)
  await expect(list.locator('tr[data-kit-file="chart.js"]')).toContainText('Chart.js (UMD build)')
  await expect(list.locator('tr[data-kit-file="chart.js"]')).toContainText('MIT')
  const recharts = list.locator('tr[data-kit-file="app/recharts.mjs"]')
  await expect(recharts).toContainText('Recharts (ES module for app artifacts)')
  await expect(recharts).toContainText('3.10.1')
  await expect(recharts.locator('[data-kit-contains]')).toContainText('d3-shape')
  await expect(list.locator('tr[data-kit-file="app/lucide-react.mjs"]')).toContainText('ISC')
  await list.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await window.screenshot({ path: test.info().outputPath('kit-licences.png') })
  // The app libraries' rows, light and dark (ART-66)
  await recharts.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await window.screenshot({ path: test.info().outputPath('kit-licences-app-light.png') })
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
  await expect.poll(() => window.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(true)
  await window.waitForTimeout(300)
  await window.screenshot({ path: test.info().outputPath('kit-licences-app-dark.png') })
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })
  expect(pageErrors).toEqual([])
})

test('open-source notices: the About row opens the licences folder, and shows why when it cannot', async ({ launch }) => {
  test.setTimeout(120_000)
  const { app, window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  await window.setViewportSize({ width: 1280, height: 860 }).catch(() => {})
  // The folder the app opens: <resourcesPath>/licenses packaged, apps/electron/dist/licenses in development
  // (joined here, with this system's separator, as the app joins it)
  const where = await app.evaluate(({ app: electronApp }) => ({ packaged: electronApp.isPackaged, resources: process.resourcesPath, appPath: electronApp.getAppPath() }))
  const folder = where.packaged ? join(where.resources, 'licenses') : join(where.appPath, 'dist', 'licenses')
  for (const file of ['LICENSE', 'NOTICE', 'TRADEMARK.md', 'THIRD_PARTY_LICENSES.txt', 'LICENSE.electron.txt', 'LICENSES.chromium.html']) {
    expect(readFileSync(join(folder, file)).length, file).toBeGreaterThan(0)
  }
  const list = readFileSync(join(folder, 'THIRD_PARTY_LICENSES.txt'), 'utf8')
  for (const name of ['electron', '@anthropic-ai/claude-agent-sdk', 'react']) expect(list).toContain(`\nPackage: ${name}\n`)
  expect(readFileSync(join(folder, 'NOTICE'), 'utf8')).toContain('THIRD_PARTY_LICENSES.txt')

  await openSettingsPage(window, 'App')
  const button = window.getByTestId('open-source-notices-show')
  await button.scrollIntoViewIfNeeded()
  await expect(button).toHaveText('Show')
  await expect(window.getByText('Open-source notices', { exact: true })).toBeVisible()
  await expect(window.getByText('Licences of Nexgile Code and the packages and programs it includes', { exact: true })).toBeVisible()
  // In end-to-end runs the handler checks the folder instead of opening a file manager window
  await button.click()
  await expect(button).toBeEnabled()
  await expect(window.getByTestId('open-source-notices-error')).toHaveCount(0)
  // Whatever a renderer passes, the handler opens its own folder only
  const answers = await window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const call = api.openNotices as unknown as (...args: unknown[]) => Promise<string>
    return [await call(), await call('../../../etc'), await call('C:\\Windows')]
  })
  expect(answers).toEqual(['', '', ''])
  await button.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await window.screenshot({ path: test.info().outputPath('open-source-notices.png') })

  // Without the list (a development build whose folder was never written), the row says why under the button
  const isPackaged = await app.evaluate(({ app: electronApp }) => electronApp.isPackaged)
  if (!isPackaged) {
    const listFile = join(folder, 'THIRD_PARTY_LICENSES.txt')
    const moved = `${listFile}.e2e-moved`
    renameSync(listFile, moved)
    try {
      await button.click()
      const error = window.getByTestId('open-source-notices-error')
      await expect(error).toHaveText(`${folder}: THIRD_PARTY_LICENSES.txt not found`)
      await expect(error).toHaveAttribute('role', 'alert')
      await expect(button).toHaveAttribute('aria-describedby', 'open-source-notices-error')
      await window.screenshot({ path: test.info().outputPath('open-source-notices-error.png') })
    } finally {
      renameSync(moved, listFile)
    }
    // Pressing Show again clears the error once the folder is whole
    await button.click()
    await expect(window.getByTestId('open-source-notices-error')).toHaveCount(0)
  }
  expect(pageErrors).toEqual([])
})

test('artifact kit: a tampered file is not served and the frame says why', async ({ launch }) => {
  test.setTimeout(120_000)
  const kit = mkdtempSync(join(tmpdir(), 'nexgile-kit-tampered-'))
  cpSync(DIST_KIT, kit, { recursive: true })
  writeFileSync(join(kit, 'chart.js'), readFileSync(join(kit, 'chart.js'), 'utf8') + '\nwindow.__tampered = true;\n')

  // The copy goes when the test ends: one left in the temp folder was found and used by a later live run
  try {
    const { app, window } = await launch({ env: { NEXGILE_ARTIFACT_KIT_DIR: kit } })
    await recordConsole(app)
    await enterWithoutConnection(window)

    await window.evaluate(async content => {
      const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
      const [workspace] = await api.getWorkspaces()
      await api.createPage(workspace.id, { name: 'Tampered kit', kind: 'interactive', content })
    }, '<!doctype html><html><head><meta charset="utf-8"><title>Tampered</title><script src="kit:chart.js"></script></head><body><p id="state">waiting</p><script>document.getElementById("state").textContent = typeof Chart === "undefined" ? (window.__tampered ? "tampered code ran" : "no chart library") : "chart library loaded"</script></body></html>')
    await openPageByName(window, 'Tampered kit')

    const frame = window.frameLocator('iframe[title="Tampered kit"]')
    await expect(frame.locator('#state')).toHaveText('no chart library', { timeout: 30_000 })
    // The frame's own console names the file and why it was not loaded
    await expect.poll(async () => (await consoleLog(app)).find(text => text.startsWith('Nexgile artifact kit:')) ?? '', { timeout: 15_000 })
      .toContain('Nexgile artifact kit: kit:chart.js failed its integrity check')
    await window.screenshot({ path: test.info().outputPath('kit-tampered.png') })
  } finally {
    rmSync(kit, { recursive: true, force: true })
  }
})
