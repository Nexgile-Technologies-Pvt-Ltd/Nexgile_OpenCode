/**
 * ART-45 (#278): page capabilities with consent, in the artifact viewer.
 *
 * - A checklist page that saves itself: opening it asks nothing; ticking an item asks once; after
 *   Allow it saves v2 written by the person, without the viewer's script; a reload shows the
 *   ticked item; the next tick saves v3 without asking.
 * - Don't allow: the page keeps working read-only (`artifact.read` still answers), is not asked
 *   again, and asks again only after Reset in the Permissions tab.
 * - `downloads.offer`: asked once, then a Save dialog per file writes it; Cancel writes nothing.
 * - A capability the page did not declare is refused with `not_declared`, and nothing is asked.
 *
 * Set ART45_SHOTS to a folder to keep screenshots.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { scanAccessibility, formatViolations } from './support/axe'
import { setAppTheme } from './support/artifacts'
import type { ElectronAPI } from '../src/shared/types'

type Api = ElectronAPI

const checklist = (capabilities: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="nexgile-capabilities" content="${capabilities}">
<title>Packing list</title>
<style>
  :root { color-scheme: light dark; --paper: #fbfcfb; --ink: #172120; }
  @media (prefers-color-scheme: dark) { :root { --paper: #121716; --ink: #e5ecea; } }
  body { margin: 0; padding: 16px; background: var(--paper); color: var(--ink); font: 16px/1.5 system-ui, sans-serif; }
  button { font: inherit; }
</style>
</head>
<body>
<h1>Packing list</h1>
<ul>
  <li><label><input type="checkbox" id="passport"> Passport</label></li>
  <li><label><input type="checkbox" id="charger"> Charger</label></li>
</ul>
<p><button type="button" id="read">Read saved</button> <button type="button" id="export">Download list</button></p>
<p id="status" role="status"></p>
<script>
  // Not "status": a global var of that name is window.status, a string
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
  document.getElementById('read').addEventListener('click', function () {
    window.nexgile.artifact.read().then(function (page) { show('read v' + page.version + ' ' + page.name); }, function (error) { show('read: ' + error.code); });
  });
  document.getElementById('export').addEventListener('click', function () {
    var packed = Array.prototype.map.call(document.querySelectorAll('input[type=checkbox]'), function (box) { return box.id + ',' + box.checked; });
    window.nexgile.downloads.offer({ name: 'packing.csv', mime: 'text/csv', bytes: new TextEncoder().encode('item,packed\\n' + packed.join('\\n')) })
      .then(function () { show('offered'); }, function (error) { show('offer: ' + error.code); });
  });
</script>
</body>
</html>`

async function workspace(window: Page): Promise<string> {
  return window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    return (await api.getWindowWorkspace()) as string
  })
}

async function seedPage(window: Page, ws: string, name: string, content: string): Promise<string> {
  return window.evaluate(async ({ ws, name, content }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const created = await api.createArtifact(ws, { type: 'html', name, description: 'A list to tick off before the trip.', icon: 'list', content })
    return created.id
  }, { ws, name, content })
}

async function open(window: Page, id: string): Promise<void> {
  await window.evaluate((id) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true }))
  }, id)
  await expect(window.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id)
}

async function versions(window: Page, ws: string, id: string): Promise<Array<{ n: number; author: string; changeNote?: string }>> {
  return window.evaluate(async ({ ws, id }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    return (await api.listArtifactVersions(ws, id)).map(v => ({ n: v.n, author: v.author, changeNote: v.changeNote }))
  }, { ws, id })
}

async function versionText(window: Page, ws: string, id: string, n: number): Promise<string> {
  return window.evaluate(async ({ ws, id, n }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const result = await api.getArtifactVersion(ws, id, n)
    return 'error' in result ? '' : result.content
  }, { ws, id, n })
}

const frame = (window: Page) => window.frameLocator('[data-artifact-html] iframe')
const question = (window: Page) => window.getByTestId('artifact-capability-question')

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.ART45_SHOTS
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

async function answerSaveDialog(app: ElectronApplication, target: string | null): Promise<void> {
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = (async () => (target ? { canceled: false, filePath: target } : { canceled: true, filePath: undefined })) as unknown as typeof dialog.showSaveDialog
  }, target)
}

test('ART-45: a checklist asks once on its first save, saves v2 as the person, and a reload shows the tick', async ({ launch }) => {
  test.setTimeout(180_000)
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspace(window)
  const id = await seedPage(window, ws, 'Packing list', checklist('artifact downloads'))
  await open(window, id)

  // Opening asks nothing; the bridge is there
  await expect(window.locator('[data-artifact-html]')).toHaveAttribute('data-capabilities', 'artifact downloads')
  await expect(frame(window).locator('#passport')).toBeVisible()
  await window.waitForTimeout(500)
  await expect(question(window)).toHaveCount(0)

  // The first save asks, naming the page and what it wants
  await frame(window).locator('#passport').check()
  await expect(question(window)).toBeVisible()
  await expect(question(window)).toHaveAttribute('data-capability', 'artifact')
  await expect(question(window)).toContainText('Packing list')
  await expect(question(window).getByTestId('artifact-capability-deny')).toBeFocused()
  const violations = await scanAccessibility(window, '[data-testid="artifact-capability-question"]')
  expect(violations, formatViolations(violations)).toEqual([])
  await shot(window, 'art45-question-light')
  await question(window).getByTestId('artifact-capability-allow').click()
  await expect(question(window)).toHaveCount(0)

  // v2, written by the person, holds the tick and not the viewer's script
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v2 of 2', { timeout: 20_000 })
  const saved = await versions(window, ws, id)
  expect(saved.map(v => v.n)).toEqual([1, 2])
  expect(saved[1]).toMatchObject({ author: 'user', changeNote: 'Saved by the page' })
  const v2 = await versionText(window, ws, id, 2)
  expect(v2).toMatch(/id="passport" checked=""/)
  expect(v2).not.toContain('data-nexgile-capabilities')
  expect(v2).not.toContain('nexgile-capabilities/v1')

  // Opened again, the page shows the ticked item
  await window.evaluate(() => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: 'artifacts' }, bubbles: true }))
  })
  await expect(window.getByTestId('artifact-view')).toHaveCount(0)
  await open(window, id)
  await expect(frame(window).locator('#passport')).toBeChecked()
  await expect(frame(window).locator('#charger')).not.toBeChecked()

  // The next save is not asked
  await frame(window).locator('#charger').check()
  await expect(window.getByTestId('artifact-version-label')).toHaveText('v3 of 3', { timeout: 20_000 })
  await expect(question(window)).toHaveCount(0)
  expect(await versionText(window, ws, id, 3)).toMatch(/id="charger" checked=""/)

  // Permissions lists both, with the answers
  await window.getByRole('tab', { name: 'Permissions' }).click()
  const permissions = window.getByTestId('artifact-permissions')
  await expect(permissions.locator('[data-capability="artifact"]')).toHaveAttribute('data-state', 'allowed')
  await expect(permissions.locator('[data-capability="downloads"]')).toHaveAttribute('data-state', 'ask')
  const panelViolations = await scanAccessibility(window, '[data-testid="artifact-permissions"]')
  expect(panelViolations, formatViolations(panelViolations)).toEqual([])
  await shot(window, 'art45-permissions-light')

  expect(pageErrors).toEqual([])
})

test('ART-45: Don\'t allow keeps the page read-only and asks again only after Reset in Permissions', async ({ launch }) => {
  test.setTimeout(180_000)
  const { window, app } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspace(window)
  const id = await seedPage(window, ws, 'Packing list', checklist('artifact downloads'))
  await open(window, id)

  await frame(window).locator('#passport').check()
  await expect(question(window)).toBeVisible()
  await question(window).getByTestId('artifact-capability-deny').click()
  await expect(frame(window).locator('#status')).toHaveText('not saved: not_granted #1')
  // Not asked again: the next save is refused at once
  await frame(window).locator('#charger').check()
  await expect(frame(window).locator('#status')).toHaveText('not saved: not_granted #2')
  await expect(question(window)).toHaveCount(0)
  expect((await versions(window, ws, id)).length).toBe(1)
  // Reading still works
  await frame(window).locator('#read').click()
  await expect(frame(window).locator('#status')).toHaveText('read v1 Packing list #3')

  // Reset in Permissions, and the page asks again
  await window.getByRole('tab', { name: 'Permissions' }).click()
  const row = window.getByTestId('artifact-permissions').locator('[data-capability="artifact"]')
  await expect(row).toHaveAttribute('data-state', 'denied')
  await row.getByTestId('artifact-permission-reset').click()
  await expect(row).toHaveAttribute('data-state', 'ask')

  // Dark theme: the tab and the question read in dark too
  await setAppTheme(app, window, 'dark')
  await shot(window, 'art45-permissions-dark')
  await window.getByRole('tab', { name: 'Preview' }).click()
  // The page is drawn again from v1 (nothing was saved): the box is clear, and the status line too
  await expect(frame(window).locator('#passport')).not.toBeChecked()
  await frame(window).locator('#passport').check()
  await expect(question(window)).toBeVisible()
  await shot(window, 'art45-question-dark')
  const violations = await scanAccessibility(window, '[data-testid="artifact-capability-question"]')
  expect(violations, formatViolations(violations)).toEqual([])
  // Escape answers no
  await window.keyboard.press('Escape')
  await expect(question(window)).toHaveCount(0)
  await expect(frame(window).locator('#status')).toHaveText('not saved: not_granted #1')
  expect((await versions(window, ws, id)).length).toBe(1)
  await setAppTheme(app, window, 'light')
})

test('ART-45: a file is offered through a Save dialog, Cancel writes nothing, and an undeclared capability is refused unasked', async ({ launch }) => {
  test.setTimeout(180_000)
  const { window, app } = await launch()
  await enterWithoutConnection(window)
  const ws = await workspace(window)
  const folder = test.info().outputPath('saved')
  mkdirSync(folder, { recursive: true })
  const id = await seedPage(window, ws, 'Packing list', checklist('artifact downloads'))
  await open(window, id)

  await answerSaveDialog(app, join(folder, 'packing.csv'))
  await frame(window).locator('#export').click()
  await expect(question(window)).toHaveAttribute('data-capability', 'downloads')
  await question(window).getByTestId('artifact-capability-allow').click()
  await expect(frame(window).locator('#status')).toHaveText('offered #1')
  expect(readFileSync(join(folder, 'packing.csv'), 'utf-8')).toBe('item,packed\npassport,false\ncharger,false')

  // Cancel writes nothing (and is not asked again)
  await answerSaveDialog(app, null)
  await frame(window).locator('#export').click()
  await expect(frame(window).locator('#status')).toHaveText('offer: cancelled #2')
  await expect(question(window)).toHaveCount(0)
  expect(readdirSync(folder)).toEqual(['packing.csv'])

  // A page that declared only `artifact` cannot offer files: refused, nothing asked
  const other = await seedPage(window, ws, 'Packing list two', checklist('artifact'))
  await open(window, other)
  await expect(window.locator('[data-artifact-html]')).toHaveAttribute('data-capabilities', 'artifact')
  await answerSaveDialog(app, join(folder, 'never.csv'))
  await frame(window).locator('#export').click()
  await expect(frame(window).locator('#status')).toHaveText('offer: not_declared #1')
  await expect(question(window)).toHaveCount(0)
  expect(existsSync(join(folder, 'never.csv'))).toBe(false)
  // And a page with no declaration gets no bridge at all
  const bare = await seedPage(window, ws, 'Plain packing list', checklist('none'))
  await open(window, bare)
  await expect(frame(window).locator('#passport')).toBeVisible()
  await frame(window).locator('#passport').check()
  await expect(frame(window).locator('#status')).toHaveText('no bridge #1')
  await expect(question(window)).toHaveCount(0)
})
