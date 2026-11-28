/**
 * ART-02 (#235): the project Library opens a delivered page rendered and Office files inside
 * the app.
 *
 * - report.html opens rendered in a sandboxed frame; View source shows the code; the page's
 *   script cannot reach window.electronAPI or the parent frame, and its fetch() fails without a
 *   request leaving the app.
 * - A .docx with two headings and a table, an .xlsx with two sheets and a .pptx with three
 *   slides each preview in the app; Open in system app still works.
 * - A file that can't be converted shows the designed error state with Open in system app.
 */
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { openProjectPanel } from './support/project-page'
import { useExistingFolder } from './support/new-project'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

const FIXTURES = fileURLToPath(new URL('../../../packages/server-core/src/services/__fixtures__/office/', import.meta.url))

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Done.' })
})

test.afterEach(async () => {
  await llm.close()
})

const PROBE_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Report</title></head>
<body><h1>Weekly report</h1><p id="result">running</p>
<script>
  var out = {};
  out.api = typeof window.electronAPI;
  try { out.parent = typeof parent.document.body; } catch (e) { out.parent = 'blocked'; }
  try { out.top = String(top.location.href); } catch (e) { out.top = 'blocked'; }
  fetch('https://example.com/report-data').then(function () { out.fetch = 'reached'; })
    .catch(function () { out.fetch = 'blocked'; })
    .then(function () { document.getElementById('result').textContent = JSON.stringify(out); });
</script></body></html>`

/** Record every http(s) request the app's sessions make. */
async function recordRequests(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ session }) => {
    const seen: string[] = []
    ;(globalThis as { __requests?: string[] }).__requests = seen
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      try {
        const url = new URL(details.url)
        if (url.protocol === 'http:' || url.protocol === 'https:') seen.push(details.url)
      } catch { /* not a URL */ }
      callback({})
    })
  })
}

async function requests(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => (globalThis as { __requests?: string[] }).__requests ?? [])
}

/** "Open in system app" is recorded instead of launching anything. */
async function recordExternalOpens(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as { __opened?: string[] }).__opened = opened
    shell.openPath = (async (p: string) => { opened.push(p); return '' }) as typeof shell.openPath
  })
}

const row = (window: Page, name: string) =>
  window.getByRole('list', { name: 'Files' }).getByRole('listitem').filter({ hasText: name })

async function openFromLibrary(window: Page, name: string): Promise<void> {
  await row(window, name).getByRole('button', { name: `Open ${name}` }).click()
}

async function closeOverlay(window: Page): Promise<void> {
  await window.keyboard.press('Escape')
}

test('ART-02: Library opens HTML rendered (sandboxed, no network) and Office files in the app', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await recordRequests(app)
  await recordExternalOpens(app)

  const work = join(profile.home, 'deliver-work')
  const material = join(profile.home, 'material')
  mkdirSync(work, { recursive: true })
  mkdirSync(material, { recursive: true })
  writeFileSync(join(material, 'report.html'), PROBE_PAGE)
  copyFileSync(join(FIXTURES, 'report.docx'), join(material, 'plan.docx'))
  copyFileSync(join(FIXTURES, 'book.xlsx'), join(material, 'numbers.xlsx'))
  copyFileSync(join(FIXTURES, 'deck.pptx'), join(material, 'deck.pptx'))
  writeFileSync(join(material, 'broken.docx'), 'this is not a Word file')

  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(app, window, work)
  await window.getByPlaceholder('Workstream name').fill('Deliveries')
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'Deliveries' })).toBeVisible()

  const names = ['report.html', 'plan.docx', 'numbers.xlsx', 'deck.pptx', 'broken.docx']
  await window.evaluate(async (paths) => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const projects = await api.getProjects(workspace.id) as { config: { slug: string } }[]
    await api.addProjectLibraryFiles(workspace.id, projects[0]!.config.slug, paths)
  }, names.map(n => join(material, n)))
  await openProjectPanel(window, 'library')
  for (const name of names) await expect(row(window, name)).toBeVisible()

  // HTML: rendered in the sandboxed frame
  await openFromLibrary(window, 'report.html')
  const frame = window.frameLocator('[data-testid="deliverable-frame"]')
  await expect(frame.getByRole('heading', { name: 'Weekly report' })).toBeVisible()
  await expect(frame.locator('#result')).not.toHaveText('running', { timeout: 10_000 })
  const probe = JSON.parse(await frame.locator('#result').innerText()) as Record<string, string>
  expect(probe.api).toBe('undefined')
  expect(probe.parent).toBe('blocked')
  expect(probe.top).toBe('blocked')
  expect(probe.fetch).toBe('blocked')
  expect((await requests(app)).filter(u => u.includes('example.com'))).toEqual([])
  await window.screenshot({ path: test.info().outputPath('art02-html-rendered.png') })

  // View source shows the code
  await window.getByRole('tab', { name: 'View source' }).click()
  await expect(window.getByTestId('deliverable-source')).toContainText('Weekly report')
  await window.getByRole('tab', { name: 'Preview' }).click()
  await expect(frame.getByRole('heading', { name: 'Weekly report' })).toBeVisible()
  await closeOverlay(window)

  // Word: two headings and a table
  await openFromLibrary(window, 'plan.docx')
  const office = window.frameLocator('[data-testid="deliverable-office-frame"]')
  await expect(office.getByRole('heading', { name: 'Quarterly report' })).toBeVisible()
  await expect(office.getByRole('heading', { name: 'Details' })).toBeVisible()
  await expect(office.getByRole('cell', { name: 'Region' })).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('art02-docx.png') })
  await window.getByRole('button', { name: 'Open in system app' }).click()
  await expect.poll(() => app.evaluate(() => (globalThis as { __opened?: string[] }).__opened ?? [])).toContainEqual(expect.stringContaining('plan.docx'))
  await closeOverlay(window)

  // Excel: two sheets
  await openFromLibrary(window, 'numbers.xlsx')
  await expect(office.getByRole('heading', { name: 'Sales' })).toBeVisible()
  await expect(office.getByRole('heading', { name: 'Costs' })).toBeVisible()
  await expect(window.getByText('2 sheets')).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('art02-xlsx.png') })
  await closeOverlay(window)

  // PowerPoint: three slides
  await openFromLibrary(window, 'deck.pptx')
  await expect(office.getByRole('heading', { name: 'Slide 3 title' })).toBeVisible()
  await expect(office.locator('section.slide')).toHaveCount(3)
  await expect(window.getByText('3 slides')).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('art02-pptx.png') })
  await closeOverlay(window)

  // A file that can't be converted: the designed state, never a blank pane
  await openFromLibrary(window, 'broken.docx')
  const error = window.getByTestId('deliverable-office-error')
  await expect(error).toContainText("Can't preview this file")
  await expect(error.getByRole('button', { name: 'Open in system app' })).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('art02-error.png') })
  await closeOverlay(window)

  // Nothing left the app
  expect((await requests(app)).filter(u => !/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(u))).toEqual([])
  expect(readdirSync(work)).toEqual([])
  expect(pageErrors).toEqual([])
})
