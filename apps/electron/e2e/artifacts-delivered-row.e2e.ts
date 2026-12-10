/**
 * ART-01 (issue #234): a thread's report card shows what it delivered as a **Delivered** list: one
 * row per file with its icon, name and size, and **Open**, which renders the file inside the app.
 *
 * - `summary.md` opens rendered (headings, a table, a Mermaid diagram), not in the system editor.
 * - `page.html` opens in a sandboxed frame: its `fetch()` fails (no network) and its script cannot
 *   reach the app window or `electronAPI`.
 * - `chart.png` opens in the image viewer.
 * - A delivered file removed from the Library says "File no longer available", with no crash.
 * - Rows are reachable by keyboard and named "Open summary.md".
 * - The thread pane shows the same list.
 *
 * The fake model plays the coordinator (it starts one thread) and the thread (it reports the three
 * files the test put in the project's folder as delivered).
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, allMessagesText, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { useExistingFolder } from './support/new-project'
import { formatViolations, scanAccessibility } from './support/axe'
import { startThreadsWithoutAsking } from './support/project-page'

let llm: FakeLlmServer

const SUMMARY = [
  '# Q3 summary',
  '',
  'Sales grew in every region.',
  '',
  '| Region | Growth |',
  '| --- | --- |',
  '| North | 12% |',
  '| South | 9% |',
  '',
  '```mermaid',
  'graph TD',
  '  A[Plan] --> B[Ship]',
  '```',
  '',
].join('\n')

const PAGE = `<!doctype html><html><head><title>Report page</title></head><body>
<h1 id="title">Report page</h1>
<p id="net">pending</p>
<p id="parent">pending</p>
<script>
  fetch('https://example.com/data.json')
    .then(function () { document.getElementById('net').textContent = 'reached' })
    .catch(function () { document.getElementById('net').textContent = 'blocked' });
  var reach = 'isolated';
  try { if (parent.document || window.electronAPI || parent.electronAPI) reach = 'reached'; } catch (e) { reach = 'isolated'; }
  if (typeof window.electronAPI !== 'undefined') reach = 'reached';
  document.getElementById('parent').textContent = reach;
</script>
</body></html>`

// A 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  const event = at < 0 ? '' : text.slice(at)
  if (event.includes('Write up the quarter')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Quarter write-up', task: 'Write up the quarter as a summary, a page and a chart.' } }] }
  }
  return { content: 'NO_REPLY' }
}

function thread(body: any, report: string): FakeTurn | undefined {
  if (!allMessagesText(body).includes('"Quarter write-up"')) return undefined
  if (lastMessageRole(body) === 'user') {
    return {
      toolCalls: [{
        name: report,
        arguments: { outcome: 'finished', summary: 'Wrote the summary, the page and the chart.', did: 'Wrote three files.', delivered: ['out/summary.md', 'out/page.html', 'out/chart.png'] },
      }],
    }
  }
  return { content: 'Reported.' }
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinator(body, startThread)
      const report = offeredToolName(body, /report_to_project$/)
      if (report) return thread(body, report)
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

/** The first file under `dir` that `match` accepts (depth-first). */
function findFile(dir: string, match: (path: string) => boolean): string | undefined {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isFile() && match(path)) return path
    if (entry.isDirectory() && !entry.isSymbolicLink() && entry.name !== 'node_modules') {
      const found = findFile(path, match)
      if (found) return found
    }
  }
  return undefined
}

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

const card = (window: Page, title: string) => window.locator('[data-chat-kind="thread-card"]').filter({ hasText: title })
const reportUnder = (window: Page, title: string) => card(window, title).locator('xpath=following-sibling::li[1]')

test('a thread report lists what it delivered, and each file opens inside the app (ART-01)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })

  const folder = join(profile.home, 'code', 'quarter')
  mkdirSync(join(folder, 'out'), { recursive: true })
  writeFileSync(join(folder, 'out', 'summary.md'), SUMMARY)
  writeFileSync(join(folder, 'out', 'page.html'), PAGE)
  writeFileSync(join(folder, 'out', 'chart.png'), PNG)

  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(app, window, folder)
  await window.getByRole('dialog').getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await startThreadsWithoutAsking(window)

  const input = window.getByTestId('project-chat-input')
  await input.fill('Write up the quarter, please.')
  await input.press('Enter')
  const report = reportUnder(window, 'Quarter write-up')
  await expect(report).toHaveAttribute('data-outcome', 'finished', { timeout: 60_000 })

  // ── Three rows: icon, name, size, Open ──
  const delivered = report.getByTestId('thread-report-delivered')
  await expect(delivered).toContainText('Delivered')
  const rows = delivered.getByTestId('delivered-row')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toHaveAttribute('data-name', 'summary.md')
  await expect(rows.nth(0)).toHaveAttribute('data-kind', 'markdown')
  await expect(rows.nth(1)).toHaveAttribute('data-kind', 'html')
  await expect(rows.nth(2)).toHaveAttribute('data-kind', 'image')
  await expect(rows.nth(0).getByTestId('delivered-row-size')).toHaveText(`${Buffer.byteLength(SUMMARY)} B`)
  await expect(rows.nth(2).getByTestId('delivered-row-size')).toHaveText(`${PNG.length} B`)
  for (const name of ['summary.md', 'page.html', 'chart.png']) {
    await expect(delivered.getByRole('button', { name: `Open ${name}`, exact: true })).toBeVisible()
  }
  await screenshot(window, 'art01-1-delivered-rows')

  // ── Keyboard: each Open is a focusable button (the app's Tab moves between zones), Enter opens
  //    the Markdown rendered in the app ──
  const pageOpen = delivered.getByRole('button', { name: 'Open page.html', exact: true })
  await pageOpen.focus()
  await expect(pageOpen).toBeFocused()
  const openSummary = delivered.getByRole('button', { name: 'Open summary.md', exact: true })
  await openSummary.focus()
  await expect(openSummary).toBeFocused()
  await window.keyboard.press('Enter')
  const heading = window.getByRole('heading', { name: 'Q3 summary' })
  await expect(heading).toBeVisible()
  await expect(window.getByRole('cell', { name: 'North' })).toBeVisible()
  // The Mermaid block is drawn as a diagram, not left as code.
  await expect(window.locator('svg').filter({ hasText: 'Plan' }).first()).toBeVisible({ timeout: 15_000 })
  await screenshot(window, 'art01-2-markdown-open')
  await window.keyboard.press('Escape')
  await expect(heading).toBeHidden()

  // ── page.html: rendered in a sandboxed frame with no network, cut off from the app ──
  await delivered.getByRole('button', { name: 'Open page.html', exact: true }).click()
  const frameEl = window.getByTestId('deliverable-frame')
  await expect(frameEl).toBeVisible()
  const sandbox = await frameEl.getAttribute('sandbox')
  expect(sandbox).toContain('allow-scripts')
  expect(sandbox).not.toContain('allow-same-origin')
  const frame = window.frameLocator('[data-testid="deliverable-frame"]')
  await expect(frame.locator('#title')).toHaveText('Report page')
  await expect(frame.locator('#net')).toHaveText('blocked', { timeout: 10_000 })
  await expect(frame.locator('#parent')).toHaveText('isolated')
  await screenshot(window, 'art01-3-html-open')
  // View source shows the code; Preview brings the page back.
  await window.getByRole('tab', { name: 'View source' }).click()
  await expect(window.getByTestId('deliverable-source')).toContainText('fetch(')
  await window.getByRole('tab', { name: 'Preview' }).click()
  await expect(frameEl).toBeVisible()
  await window.keyboard.press('Escape')
  await expect(frameEl).toBeHidden()

  // ── chart.png: the image viewer ──
  await delivered.getByRole('button', { name: 'Open chart.png', exact: true }).click()
  await expect(window.locator('img[alt="chart.png"], img[src^="data:image/png"]').first()).toBeVisible()
  await window.keyboard.press('Escape')

  // ── Accessibility of the card, light theme ──
  const violations = await scanAccessibility(window, '[data-testid="thread-report-delivered"]')
  expect(violations, formatViolations(violations)).toEqual([])

  // ── The thread pane shows the same list ──
  await card(window, 'Quarter write-up').getByText('Quarter write-up').first().click()
  const pane = window.getByTestId('thread-pane')
  await expect(pane.getByTestId('thread-report-delivered').getByTestId('delivered-row')).toHaveCount(3)

  // ── A copy removed from the Library: "File no longer available" ──
  const libraryCopy = findFile(profile.configDir, (path) => /[\\/]projects[\\/][^\\/]+[\\/]assets[\\/]summary\.md$/.test(path))
  expect(libraryCopy).toBeTruthy()
  rmSync(libraryCopy!)
  await window.reload()
  await expect(window.getByTestId('project-chat')).toBeVisible({ timeout: 30_000 })
  const after = reportUnder(window, 'Quarter write-up').getByTestId('thread-report-delivered')
  const gone = after.locator('[data-testid="delivered-row"][data-name="summary.md"]')
  await expect(gone).toHaveAttribute('data-missing', 'true')
  await expect(gone.getByTestId('delivered-row-missing')).toHaveText('File no longer available')
  await expect(after.getByRole('button', { name: 'Open page.html', exact: true })).toBeVisible()
  await screenshot(window, 'art01-4-missing')

  expect(pageErrors).toEqual([])
})
