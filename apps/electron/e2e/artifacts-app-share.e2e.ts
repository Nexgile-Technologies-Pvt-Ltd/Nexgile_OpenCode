/**
 * Export, share, publish and compare an app artifact (ART-74, #316), end to end with two profiles:
 * - profile A exports an app to each of its formats (HTML, PDF, the `.tsx` source); the HTML opens
 *   in a fresh window with the network blocked, runs (its counter counts) and asks for nothing
 *   outside; the PDF has a page; the `.tsx` is the source. Publish to Claude is offered for the app
 *   (disabled here, with no Claude account, and saying why);
 * - A sends v1 and v2 as copies: each file carries the TSX and its built page;
 * - profile B opens both: the artifact has both versions, each with the build it was sent with;
 * - Compare v1 and v2 in B shows the TSX diff beside both built previews, each running its own
 *   version; axe finds nothing serious in light or dark.
 * - #550: an app that keeps its tasks as rows shows them in both Compare previews, read-only (a
 *   write there is refused and nothing is written); a copy of it carries no rows, and the copy's
 *   viewer says how many stayed with the sender.
 *
 * Set E2E_SCREENSHOT_DIR to keep screenshots.
 */

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { expect, test } from './support/fixtures'
import { createProfile, launchApp } from './support/app'
import { enterWithoutConnection } from './support/setup'
import { blockNetwork, currentWorkspace, isOutsideAddress, openArtifactPage, readExport, setAppTheme } from './support/artifacts'
import { APP_COUNTER, APP_COUNTER_V2, appTasks } from './support/app-fixtures'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI

async function shot(target: Page | Locator, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  await target.screenshot({ path: dir ? join(dir, `${name}.png`) : test.info().outputPath(`${name}.png`) })
}

/** Calls `electronAPI[method](...args)` in the window. */
const call = <T>(window: Page, method: keyof Api, ...args: unknown[]): Promise<T> =>
  window.evaluate(async ({ method, args }) => {
    const api = (globalThis as unknown as { electronAPI: Record<string, (...a: unknown[]) => Promise<unknown>> }).electronAPI
    return api[method]!(...args)
  }, { method: method as string, args }) as Promise<T>

type PageResult = { ok: true; n: number; html: string } | { ok: false; error: string }

test('ART-74: an app exports offline, is offered for Claude, travels with its builds and compares with both previews', async ({ launch, profile }) => {
  test.setTimeout(360_000)

  // ── Profile A: export, publish offer, two copies ───────────────────────────
  const a = await launch()
  await enterWithoutConnection(a.window)
  await setAppTheme(a.app, a.window, 'light')
  const wsA = await currentWorkspace(a.window)
  const created = await call<{ config: { id: string } } | { id: string }>(a.window, 'createArtifact', wsA.id, { type: 'app', name: 'Click counter', description: 'A counter with a name field.', icon: 'app', content: APP_COUNTER })
  const id = 'config' in created ? created.config.id : created.id

  // Each format, into a folder
  const written: Record<string, string> = {}
  for (const format of ['html', 'pdf', 'file'] as const) {
    const folder = join(profile.home, 'exports', format)
    mkdirSync(folder, { recursive: true })
    const result = await call<{ files: Array<{ name: string }> }>(a.window, 'exportArtifact', wsA.id, { id, format, destination: 'folder', folder })
    expect(result.files.map(f => f.name)).toEqual([`Click counter.${format === 'file' ? 'tsx' : format}`])
    expect(readdirSync(folder)).toEqual(result.files.map(f => f.name))
    written[format] = join(folder, result.files[0]!.name)
  }
  expect(readFileSync(written.file!, 'utf8')).toBe(APP_COUNTER)
  expect(readExport(written.pdf!, 'pdf').pages).toBeGreaterThanOrEqual(1)

  // The HTML: the built page, no kit: link or outside address left, and it runs offline
  const html = readFileSync(written.html!, 'utf8')
  const markup = html.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
  expect(markup).not.toMatch(/(src|href)="kit:/i)
  expect(markup).not.toMatch(/<(script|link|img)[^>]+(src|href)="https?:/i)
  expect(html).toContain('http-equiv="Content-Security-Policy"')
  const network = await blockNetwork(a.app)
  const ran = await a.app.evaluate(async ({ BrowserWindow }, path) => {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, partition: 'e2e-offline-app-export' } })
    try {
      await win.loadFile(path)
      const read = () => win.webContents.executeJavaScript('({ title: document.querySelector("h1")?.textContent ?? "", button: document.querySelector(".ui-btn--primary")?.textContent ?? "" })')
      let seen = await read()
      for (let i = 0; i < 50 && !seen.title; i++) {
        await new Promise(resolve => setTimeout(resolve, 100))
        seen = await read()
      }
      // Two clicks, each after the page has drawn the one before (the handler reads the count it drew)
      for (let i = 0; i < 2; i++) {
        await win.webContents.executeJavaScript('document.querySelector(".ui-btn--primary").click()')
        await new Promise(resolve => setTimeout(resolve, 200))
      }
      return { before: seen, after: await read() }
    } finally {
      win.destroy()
    }
  }, written.html!)
  expect(ran.before.title).toBe('Counter')
  expect(ran.after.button).toBe('Clicked 2 times')
  expect((await network.requests()).filter(r => isOutsideAddress(r.url)).map(r => r.url)).toEqual([])

  // Publish to Claude is offered for an app; without a Claude account it is disabled and says why
  await openArtifactPage(a.window, id)
  await expect(async () => {
    await a.window.getByTestId('artifact-export-menu').click()
    await expect(a.window.getByTestId('artifact-publish-claude')).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 15_000 })
  const publish = a.window.getByTestId('artifact-publish-claude')
  await expect(publish).toHaveAttribute('data-disabled', '')
  await expect(publish.getByTestId('artifact-publish-claude-reason')).toHaveText('Connect a Claude account in Settings → AI')
  await a.window.keyboard.press('Escape')

  // v1 and v2 as copies: the TSX and the built page each, and the kit it was built against
  const pageA = async (n: number) => (await call<PageResult>(a.window, 'getArtifactPage', wsA.id, id, n))
  const sentV1 = await call<{ base64: string }>(a.window, 'shareArtifact', wsA.id, { id })
  await call(a.window, 'updateArtifact', wsA.id, id, { base: 1, content: APP_COUNTER_V2, changeNote: 'A new title' })
  const sentV2 = await call<{ base64: string }>(a.window, 'shareArtifact', wsA.id, { id })
  const builtInA: string[] = []
  for (const [n, sent] of [[1, sentV1], [2, sentV2]] as const) {
    const files = unzipSync(new Uint8Array(Buffer.from(sent.base64, 'base64')))
    expect(Object.keys(files).sort()).toEqual(['artifact.json', 'built.html', 'content', 'manifest.json'])
    expect(strFromU8(files.content!)).toBe(n === 1 ? APP_COUNTER : APP_COUNTER_V2)
    const page = await pageA(n)
    expect(page.ok).toBe(true)
    expect(strFromU8(files['built.html']!)).toBe((page as { html: string }).html)
    expect(JSON.parse(strFromU8(files['manifest.json']!)).appKit).toMatchObject({ 'app/react.mjs': '18.3.1' })
    builtInA.push((page as { html: string }).html)
  }
  const v1File = join(profile.home, 'Click counter.nexgile-artifact')
  const v2File = join(profile.home, 'Click counter v2.nexgile-artifact')
  writeFileSync(v1File, Buffer.from(sentV1.base64, 'base64'))
  writeFileSync(v2File, Buffer.from(sentV2.base64, 'base64'))
  expect(a.pageErrors).toEqual([])
  await a.app.close()

  // ── Profile B: open both copies, compare ───────────────────────────────────
  const profileB = createProfile()
  const b = await launchApp(profileB)
  try {
    await enterWithoutConnection(b.window)
    await b.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
    await setAppTheme(b.app, b.window, 'light')
    const wsB = await currentWorkspace(b.window)
    const first = await call<{ status: string; version: number; appPage?: string; config: { id: string } }>(b.window, 'importSharedArtifact', wsB.id, { path: v1File })
    expect(first).toMatchObject({ status: 'created', version: 1, appPage: 'kept' })
    const second = await call<{ status: string; version: number; appPage?: string }>(b.window, 'importSharedArtifact', wsB.id, { path: v2File })
    expect(second).toMatchObject({ status: 'updated', version: 2, appPage: 'kept' })
    const opened = first.config.id
    for (const n of [1, 2]) {
      const page = await call<PageResult>(b.window, 'getArtifactPage', wsB.id, opened, n)
      expect(page.ok && page.html === builtInA[n - 1], `v${n}'s build`).toBe(true)
    }

    // Compare v1 and v2: the TSX diff, and both built pages, each running its own version
    const view = await openArtifactPage(b.window, opened)
    await expect(view.getByTestId('artifact-version-label')).toHaveText('v2 of 2')
    await view.getByRole('tab', { name: 'History' }).click()
    await b.window.locator('[data-testid="artifact-history-row"][data-version="1"]').getByRole('button', { name: 'Compare v1' }).click()
    const compare = b.window.getByTestId('artifact-compare')
    await expect(compare).toHaveAttribute('data-from', '1')
    await expect(compare).toHaveAttribute('data-to', '2')
    const split = compare.getByTestId('artifact-compare-split')
    // The one line of TSX that changed: the title
    await expect(split.locator('tr[data-kind="changed"]')).toHaveCount(1)
    await expect(split.locator('tr[data-kind="changed"]')).toContainText('<h1>Counter</h1>')
    await expect(split.locator('tr[data-kind="changed"]')).toContainText('<h1>Counter v2</h1>')
    const previews = compare.getByTestId('artifact-compare-previews')
    for (const [side, n, title] of [['from', 1, 'Counter'], ['to', 2, 'Counter v2']] as const) {
      const preview = previews.getByTestId(`artifact-compare-preview-${side}`)
      await expect(preview).toHaveAttribute('data-version', String(n))
      await expect(preview).toHaveAttribute('data-state', 'ready')
      await expect(preview.locator('figcaption')).toHaveText(`v${n}`)
      const frame = preview.frameLocator('iframe')
      await expect(frame.locator('h1')).toHaveText(title)
      await frame.getByRole('button', { name: /^Clicked/ }).click()
      await expect(frame.getByRole('button', { name: /^Clicked/ })).toHaveText('Clicked 1 times')
    }
    for (const theme of ['light', 'dark'] as const) {
      await setAppTheme(b.app, b.window, theme)
      await b.window.waitForTimeout(300)
      const found = (await scanAccessibility(b.window, '[data-testid="artifact-compare"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
      expect(found, `compare (${theme}): ${formatViolations(found)}`).toEqual([])
      await shot(compare, `art74-compare-${theme}`)
    }
    await setAppTheme(b.app, b.window, 'light')
    expect(b.pageErrors).toEqual([])
  } finally {
    await b.app.close()
    profileB.dispose()
  }
})

/** Rows as the store keeps them (ART-46 `db.json`), as if the person had added them in the app. */
function seedRows(rootPath: string, id: string, collection: string, titles: string[]): string {
  const file = join(rootPath, 'artifacts', id, 'db.json')
  const at = new Date().toISOString()
  const rows = Object.fromEntries(titles.map((title, i) => [`t${i + 1}`, { n: i + 1, data: { title }, updatedAt: at, by: 'user' }]))
  writeFileSync(file, JSON.stringify({ rowsVersion: 1, rev: titles.length, next: titles.length + 1, collections: { [collection]: rows } }))
  return file
}

test('#550: an app\'s saved rows show read-only in Compare; a copy leaves them with the sender and says so', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const a = await launch()
  await enterWithoutConnection(a.window)
  await a.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setAppTheme(a.app, a.window, 'light')
  const wsA = await currentWorkspace(a.window)
  const created = await call<{ config: { id: string } } | { id: string }>(a.window, 'createArtifact', wsA.id, { type: 'app', name: 'Chore list', description: 'Chores to do.', icon: 'list', content: appTasks('Chores') })
  const id = 'config' in created ? created.config.id : created.id
  await call(a.window, 'updateArtifact', wsA.id, id, { base: 1, content: appTasks('Chores v2'), changeNote: 'A new title' })
  const rowsFile = seedRows(wsA.rootPath, id, 'tasks', ['Water plants', 'Call mum'])
  const rowsBefore = readFileSync(rowsFile, 'utf8')

  // The viewer's own page is as built: the live bridge draws the rows
  const plain = await call<PageResult>(a.window, 'getArtifactPage', wsA.id, id, 1)
  expect(plain.ok && plain.html.includes('Water plants')).toBe(false)

  // Compare v1 and v2: both builds list the rows kept now, and say so
  const view = await openArtifactPage(a.window, id)
  await view.getByRole('tab', { name: 'History' }).click()
  await a.window.locator('[data-testid="artifact-history-row"][data-version="1"]').getByRole('button', { name: 'Compare v1' }).click()
  const compare = a.window.getByTestId('artifact-compare')
  const previews = compare.getByTestId('artifact-compare-previews')
  for (const [side, n, title] of [['from', 1, 'Chores'], ['to', 2, 'Chores v2']] as const) {
    const preview = previews.getByTestId(`artifact-compare-preview-${side}`)
    await expect(preview).toHaveAttribute('data-state', 'ready')
    await expect(preview.locator('figcaption')).toHaveText(`v${n} · its 2 saved rows as they are now, read-only`)
    const frame = preview.frameLocator('iframe')
    await expect(frame.locator('h1')).toHaveText(title)
    await expect(frame.locator('li')).toHaveText(['Water plants', 'Call mum'])
    // A write is refused there, and nothing is written
    await frame.getByRole('button', { name: 'Add a task' }).click()
    await expect(frame.getByRole('alert')).toContainText('read_only: This version is shown to compare')
  }
  expect(readFileSync(rowsFile, 'utf8')).toBe(rowsBefore)
  for (const theme of ['light', 'dark'] as const) {
    await setAppTheme(a.app, a.window, theme)
    await a.window.waitForTimeout(300)
    const found = (await scanAccessibility(a.window, '[data-testid="artifact-compare"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
    expect(found, `compare (${theme}): ${formatViolations(found)}`).toEqual([])
  }
  await setAppTheme(a.app, a.window, 'light')
  await shot(compare, 'dsk07-550-compare-rows')

  // Sent as a copy: no row travels, only how many stayed behind
  const sent = await call<{ base64: string }>(a.window, 'shareArtifact', wsA.id, { id })
  const files = unzipSync(new Uint8Array(Buffer.from(sent.base64, 'base64')))
  expect(Object.values(files).map(f => strFromU8(f)).join('\n')).not.toContain('Water plants')
  expect(JSON.parse(strFromU8(files['artifact.json']!)).rowsLeftOut).toBe(2)
  const file = join(profile.home, 'Chore list.nexgile-artifact')
  writeFileSync(file, Buffer.from(sent.base64, 'base64'))
  expect(a.pageErrors).toEqual([])
  await a.app.close()

  const profileB = createProfile()
  const b = await launchApp(profileB)
  try {
    await enterWithoutConnection(b.window)
    await b.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
    const wsB = await currentWorkspace(b.window)
    const opened = await call<{ status: string; config: { id: string; shared?: { rowsLeftOut?: number } } }>(b.window, 'importSharedArtifact', wsB.id, { path: file })
    expect(opened.status).toBe('created')
    expect(opened.config.shared?.rowsLeftOut).toBe(2)
    const viewB = await openArtifactPage(b.window, opened.config.id)
    await expect(b.window.getByTestId('artifact-rows-left-out')).toHaveText('This copy came without the 2 rows its page kept: rows can be private, so they stayed with the sender.')
    const frame = viewB.frameLocator('[data-artifact-app] iframe').first()
    await expect(frame.locator('h1')).toHaveText('Chores v2')
    await expect(frame.getByText('Nothing left to do')).toBeVisible()
    await shot(b.window, 'dsk07-550-copy-notice')
    expect(b.pageErrors).toEqual([])
  } finally {
    await b.app.close()
    profileB.dispose()
  }
})
