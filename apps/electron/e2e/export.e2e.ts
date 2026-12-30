/**
 * Local export instead of upstream sharing (issue #4, CW-21): a chat exports
 * to Markdown, HTML and PDF from the chat header's Export menu and the session
 * menus, and a Page exports to HTML and PDF from its header. Exported HTML
 * opens offline in a standard browser (Chromium here) and makes no network
 * request at all; an exported interactive Page still renders its data, and
 * its source actions are refused.
 *
 * The native save dialog can't be driven by Playwright, so the test answers it
 * from the main process with a path in the test profile.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, type Browser, type ElectronApplication, type Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt, transcriptMessage } from './support/setup'
import { openPageByName } from './support/artifacts'
import { isWritten } from './support/files'

let llm: FakeLlmServer
let tracker: { server: Server; url: string; hits: string[] }
let browser: Browser | null = null

test.beforeAll(async () => {
  try {
    browser = await chromium.launch()
  } catch {
    browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })
  }
})

test.afterAll(async () => {
  await browser?.close()
})

test.beforeEach(async () => {
  // Anything an export tries to load from the network lands here
  const hits: string[] = []
  const server = createServer((req, res) => {
    hits.push(req.url ?? '/')
    res.writeHead(200, { 'content-type': 'image/png' })
    res.end()
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  tracker = { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits }

  llm = await startFakeLlmServer({
    reply: 'All done.',
    respond: (body) => {
      if (lastMessageRole(body) === 'tool') return { content: `The answer is **forty-two**. <img src="${tracker.url}/pixel.png"> <script>document.title='pwned'</script>` }
      if (lastUserText(body).toLowerCase().includes('check the folder')) {
        return { toolCalls: [{ name: 'bash', arguments: { command: 'echo export-tool-output' } }] }
      }
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
  await new Promise(resolve => tracker.server.close(resolve))
})

/** Answer the next save dialog with `filePath`. */
async function answerSaveDialog(app: ElectronApplication, filePath: string): Promise<void> {
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: target })) as typeof dialog.showSaveDialog
  }, filePath)
}

/**
 * Open an exported HTML file in Chromium. `loaded` lists every request that completed;
 * with `offline: false` the browser has the network, so the export's own policy is what
 * has to stop it (the tracker server would see any request that got out).
 */
async function openExport(file: string, offline = true): Promise<{ page: Page; loaded: string[]; close: () => Promise<void> }> {
  const context = await browser!.newContext({ offline })
  const page = await context.newPage()
  const loaded: string[] = []
  page.on('requestfinished', request => loaded.push(request.url()))
  await page.goto(pathToFileURL(file).href)
  await page.waitForLoadState('load')
  return { page, loaded, close: () => context.close() }
}

function expectPdf(file: string, text?: string): void {
  expect(existsSync(file)).toBe(true)
  const bytes = readFileSync(file)
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-')
  expect(statSync(file).size).toBeGreaterThan(1000)
  if (text) {
    let extracted: string | null = null
    // -raw keeps the order the text was drawn in: the default reading order, and Xpdf's -layout (the
    // pdftotext Git for Windows ships), put a larger value above its label on the same line
    try { extracted = execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf-8' }) } catch { /* pdftotext not installed */ }
    if (extracted !== null) expect(extracted.replace(/\s+/g, ' ')).toContain(text)
  }
}

test('exports a chat to HTML, PDF and Markdown, and the HTML opens offline (CW-21)', async ({ launch, profile }) => {
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await sendPrompt(window, 'please check the folder')
  await expect(transcriptMessage(window, 'The answer is')).toBeVisible({ timeout: 90_000 })

  // (The in-app view may load what the chat links to; only the exports must not.)
  const hitsBeforeExport = tracker.hits.length

  // Chat header → Export → HTML
  const htmlFile = join(profile.home, 'chat.html')
  await answerSaveDialog(app, htmlFile)
  await window.getByRole('button', { name: 'Export', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Export as HTML…' }).click()
  await expect(window.getByText('Chat exported').first()).toBeVisible()
  await expect.poll(() => isWritten(htmlFile)).toBe(true)

  const html = readFileSync(htmlFile, 'utf-8')
  expect(html).toContain('<h2>You</h2>')
  expect(html).toContain('please check the folder')
  expect(html).toContain('<strong>forty-two</strong>')
  expect(html).toContain('echo export-tool-output')
  expect(html).not.toMatch(/<script/i)
  expect(html).not.toMatch(/<img/i)

  const offline = await openExport(htmlFile)
  await expect(offline.page.getByRole('heading', { name: 'Nexgile Code' })).toBeVisible()
  await expect(offline.page.getByText('forty-two')).toBeVisible()
  expect(await offline.page.title()).not.toBe('pwned')
  expect(offline.loaded).toEqual([pathToFileURL(htmlFile).href])
  await offline.close()
  const online = await openExport(htmlFile, false)
  await expect(online.page.getByText('forty-two')).toBeVisible()
  expect(online.loaded).toEqual([pathToFileURL(htmlFile).href])
  await online.close()

  // Chat header → Export → PDF
  const pdfFile = join(profile.home, 'chat.pdf')
  await answerSaveDialog(app, pdfFile)
  await window.getByRole('button', { name: 'Export', exact: true }).click()
  await window.getByRole('menuitem', { name: 'Export as PDF…' }).click()
  await expect.poll(() => existsSync(pdfFile), { timeout: 30_000 }).toBe(true)
  expectPdf(pdfFile, 'forty-two')

  // Sidebar session menu → Export as HTML… and Markdown… are there too
  const mdFile = join(profile.home, 'chat.md')
  await answerSaveDialog(app, mdFile)
  await window.locator('[data-session-id]').first().click({ button: 'right' })
  await expect(window.getByRole('menuitem', { name: 'Export as HTML…' })).toBeVisible()
  await expect(window.getByRole('menuitem', { name: 'Export as PDF…' })).toBeVisible()
  await expect(window.getByRole('menuitem', { name: /share/i })).toHaveCount(0)
  await window.getByRole('menuitem', { name: 'Export as Markdown…' }).click()
  await expect.poll(() => isWritten(mdFile)).toBe(true)
  expect(readFileSync(mdFile, 'utf-8')).toContain('forty-two')

  // Nothing was fetched from the network by any export
  expect(tracker.hits.length).toBe(hitsBeforeExport)
  expect(pageErrors).toEqual([])
})

const PAGE_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>Sales board</title>
<style>body { font-family: sans-serif; } #revenue { font-size: 32px; }</style></head>
<body>
<h1>Sales board</h1>
<p>Revenue: <span id="revenue">waiting</span></p>
<button id="refresh">Refresh from CRM</button>
<p id="action">no action yet</p>
<img src="TRACKER/page-pixel.png" alt="">
<script>
  let nonce = null;
  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || msg.protocol !== 'craft-pages/v1') return;
    if (msg.type === 'init') {
      nonce = msg.payload.nonce;
      document.getElementById('revenue').textContent = msg.payload.snapshot ? String(msg.payload.snapshot.kv.revenue) : 'no data';
    } else if (msg.type === 'action-result') {
      document.getElementById('action').textContent = msg.payload.result.ok ? 'ok' : msg.payload.result.error;
    }
  });
  document.getElementById('refresh').addEventListener('click', () => {
    window.parent.postMessage({ protocol: 'craft-pages/v1', type: 'action', requestId: 'r1', nonce, grantId: 'grant_1', invocation: { kind: 'api', method: 'GET', path: '/deals' } }, '*');
  });
  window.parent.postMessage({ protocol: 'craft-pages/v1', type: 'ready' }, '*');
</script>
</body></html>`

test('exports a Page with its data to offline HTML and to PDF (CW-21)', async ({ launch, profile }) => {
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // A live page with a data snapshot, created through the app's own API
  const workspace = await window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string; rootPath: string }>> } }).electronAPI
    return (await api.getWorkspaces())[0]!
  })
  const content = PAGE_HTML.replace('TRACKER', tracker.url)
  const created = await window.evaluate(async ({ workspaceId, content }) => {
    const api = (globalThis as unknown as { electronAPI: { createPage(id: string, input: unknown): Promise<{ slug: string }> } }).electronAPI
    return api.createPage(workspaceId, { name: 'Sales Board', kind: 'live', content })
  }, { workspaceId: workspace.id, content })
  const dataDir = join(workspace.rootPath, 'artifacts', created.slug, 'data')
  mkdirSync(dataDir, { recursive: true })
  writeFileSync(join(dataDir, 'snapshot.json'), JSON.stringify({ version: 1, generatedAt: Date.now(), kv: { revenue: 4200 }, series: {} }))

  await openPageByName(window, 'Sales Board')

  await expect(window.getByRole('button', { name: 'Export page' })).toBeVisible()
  // Count from when the open page has drawn (with its data): what the view itself loads is not the export's
  await expect(window.frameLocator('iframe[title="Sales Board"]').locator('#revenue')).toHaveText('4200')
  await window.waitForTimeout(300)
  const hitsBeforeExport = tracker.hits.length

  // Page header → Export → HTML
  const htmlFile = join(profile.home, 'sales-board.html')
  await answerSaveDialog(app, htmlFile)
  await window.getByRole('button', { name: 'Export page' }).click()
  await window.getByRole('menuitem', { name: 'Export as HTML…' }).click()
  await expect(window.getByText('Page exported')).toBeVisible()
  await expect.poll(() => existsSync(htmlFile)).toBe(true)

  // Offline in Chromium: the page renders its exported data, and actions are refused
  const offline = await openExport(htmlFile)
  await expect(offline.page.locator('#revenue')).toHaveText('4200')
  await offline.page.getByRole('button', { name: 'Refresh from CRM' }).click()
  await expect(offline.page.locator('#action')).toContainText('exported copy')
  expect(offline.loaded).toEqual([pathToFileURL(htmlFile).href])
  await offline.close()
  // With the network available, the page's own <img> to the tracker is still blocked
  const online = await openExport(htmlFile, false)
  await expect(online.page.locator('#revenue')).toHaveText('4200')
  expect(online.loaded).toEqual([pathToFileURL(htmlFile).href])
  await online.close()

  // Page header → Export → PDF (rendered with its data)
  const pdfFile = join(profile.home, 'sales-board.pdf')
  await answerSaveDialog(app, pdfFile)
  await window.getByRole('button', { name: 'Export page' }).click()
  await window.getByRole('menuitem', { name: 'Export as PDF…' }).click()
  await expect.poll(() => existsSync(pdfFile), { timeout: 30_000 }).toBe(true)
  expectPdf(pdfFile, 'Revenue: 4200')

  // No upstream publishing UI remains
  await expect(window.getByRole('button', { name: 'Share Page' })).toHaveCount(0)
  expect(tracker.hits.length).toBe(hitsBeforeExport)
  expect(pageErrors).toEqual([])
})
