/**
 * Open in browser: a creation in its own browser-view window, as the Nexgile Coding Agent opens an
 * artifact in a browser tab, with the same toolbar: the name and the version picker, Comment (with
 * its ⌄: Show all comments, Comment on all of it), Edit, Export, and ⋯ (View, Preview width,
 * Versions: Compare with… and Restore, Reload).
 *
 * - The full page's Open in browser opens one window showing only the creation (no sidebars),
 *   titled with its name; opening it again brings that window forward instead of a second one.
 * - Comments made there are the creation's comments (held, listed, counted); Show all comments
 *   hides and shows the list; Edit opens the editor; the version picker opens an older version and
 *   Restore makes it the latest; Compare with… opens the two side by side; View sets the theme.
 * - Preview width draws a page at 390, 768 and 1280 pixels (the page's own media queries see that
 *   width), Phone + desktop draws both, and Fit fills the window again; Reload draws it anew.
 * - What leads elsewhere (Open in chat) shows in the app window, never in the browser view.
 * - The gallery's menu has Open in browser too; the browser views are not reopened after a restart.
 *
 * Set ARTBV_SHOTS to a folder to keep screenshots of the browser view in light and dark.
 */
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { currentWorkspace, openArtifactPage, openArtifactsHome, seedArtifact, setAppTheme } from './support/artifacts'
import { formatViolations, scanAccessibility } from './support/axe'
import type { ElectronAPI } from '../src/shared/types'

type Api = ElectronAPI

const RESPONSIVE_PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { color-scheme: light dark; }
  body { font-family: system-ui, sans-serif; margin: 0; padding: 24px; }
  .wide { display: none; }
  @media (min-width: 700px) { .narrow { display: none; } .wide { display: block; } }
</style></head>
<body><h1>Pricing</h1><p class="narrow" id="layout-narrow">Narrow layout</p><p class="wide" id="layout-wide">Wide layout</p>
<p id="width"></p><script>
const show = () => { document.getElementById('width').textContent = 'Width ' + document.documentElement.clientWidth }
show(); addEventListener('load', show); addEventListener('resize', show)
</script></body></html>`

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.ARTBV_SHOTS
  if (dir) await window.screenshot({ path: `${dir}/${name}.png` })
}

/** The browser-view window the next Open in browser makes. */
async function nextWindow(app: ElectronApplication, open: () => Promise<void>): Promise<Page> {
  const [created] = await Promise.all([app.waitForEvent('window'), open()])
  await created.waitForLoadState('domcontentloaded')
  return created
}

async function windowTitles(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => !w.isDestroyed() && w.isVisible()).map(w => w.getTitle()))
}

async function updateArtifact(window: Page, ws: string, id: string, base: number, content: string, changeNote: string): Promise<void> {
  await window.evaluate(async ({ ws, id, base, content, changeNote }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    await api.updateArtifact(ws, id, { base, content, changeNote })
  }, { ws, id, base, content, changeNote })
}

const more = (page: Page) => page.getByTestId('artifact-browser-more-panel')
async function openMore(page: Page): Promise<void> {
  const trigger = page.getByTestId('artifact-browser-more')
  if ((await trigger.getAttribute('data-state')) !== 'open') await trigger.click()
  await expect(trigger).toHaveAttribute('data-state', 'open')
  await expect(more(page)).toBeVisible()
}

test('Open in browser: a creation in its own browser view with the Coding Agent\'s toolbar', async ({ launch }) => {
  test.setTimeout(300_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)

  // A doc made in a chat, with a second version
  const doc = await seedArtifact(window, ws, 'doc', { place: 'chat' })
  const docId = doc.config.id
  const v2 = `# Launch plan\n\nShip the beta on Friday.\n\n## Goals\n\nTen design partners.\n\n## Risks\n\nThe payment provider may slip.\n`
  await updateArtifact(window, ws.id, docId, 1, v2, 'Shorter plan')

  // 1. The full page's Open in browser: one window with only the creation, titled with its name
  const view = await openArtifactPage(window, docId)
  await expect(view.getByTestId('artifact-version-label')).toHaveText('v2 of 2')
  const browser = await nextWindow(app, () => view.getByRole('button', { name: 'Open in browser', exact: true }).click())
  const browserErrors: Error[] = []
  browser.on('pageerror', error => browserErrors.push(error))
  const root = browser.getByTestId('artifact-browser-window')
  await expect(root).toBeVisible({ timeout: 60_000 })
  await expect(root).toHaveAttribute('data-artifact-id', docId)
  const browserView = root.getByTestId('artifact-view')
  await expect(browserView).toHaveAttribute('data-surface', 'browser')
  await expect(browserView.getByTestId('artifact-content')).toContainText('Ship the beta on Friday.')
  // No app chrome: no sidebar, no gallery, no chat
  await expect(browser.getByTestId('artifacts-gallery')).toHaveCount(0)
  await expect(browser.locator('[contenteditable="true"]')).toHaveCount(0)
  await expect.poll(async () => (await windowTitles(app)).some(title => title.startsWith('Launch plan — '))).toBe(true)

  // The toolbar as the Coding Agent's: version picker, Comment + ⌄, Edit, Export, ⋯
  const toolbar = browser.getByTestId('artifact-browser-toolbar')
  const picker = toolbar.getByTestId('artifact-browser-version')
  // Made through the app's own calls, both versions are the person's ("by you"), as the Coding Agent says
  await expect(picker).toHaveValue('2')
  await expect(picker.locator('option')).toHaveText(['Version 2 · Shorter plan · by you (latest)', 'Version 1 · by you'])
  await expect(toolbar.getByTestId('artifact-browser-comment')).toHaveText(/Comment/)
  await expect(toolbar.getByRole('button', { name: 'Comment options' })).toBeVisible()
  await expect(toolbar.getByTestId('artifact-edit')).toHaveText('Edit')
  await expect(toolbar.getByTestId('artifact-export-menu')).toHaveText(/Export/)
  await expect(toolbar.getByRole('button', { name: 'More', exact: true })).toBeVisible()
  await shot(browser, 'browser-view-doc-light')

  // Opening it again brings that window forward: still two windows
  await view.getByRole('button', { name: 'Open in browser', exact: true }).click()
  await browser.waitForTimeout(500)
  expect(app.windows().length).toBe(2)

  // 2. Comment: comment mode, a held comment on a heading, listed and counted
  await toolbar.getByTestId('artifact-browser-comment').click()
  await expect(toolbar.getByTestId('artifact-browser-comment')).toHaveAttribute('aria-pressed', 'true')
  await browserView.locator('.artifact-doc-body h2', { hasText: 'Risks' }).dblclick({ position: { x: 20, y: 10 } })
  const box = browserView.getByTestId('artifact-comment-composer')
  await expect(box).toBeVisible({ timeout: 10_000 })
  await box.getByTestId('artifact-comment-input').fill('Name the fallback provider')
  await box.getByTestId('artifact-comment-hold').click()
  await expect(box).toBeHidden()
  const rows = browserView.getByTestId('artifact-comment-row')
  await expect(rows).toHaveCount(1)
  await expect(toolbar.getByTestId('artifact-browser-comment-count')).toHaveText('1')
  await expect(browserView.getByTestId('artifact-comment-pin')).toHaveCount(1)
  // The same comment is the creation's: the app window's viewer lists it too
  await expect.poll(() => window.evaluate(async ({ ws, id }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    return (await api.getArtifact(ws, id))?.comments?.length ?? 0
  }, { ws: ws.id, id: docId })).toBe(1)
  await shot(browser, 'browser-view-comments-light')

  // Comment ⌄ → Show all comments hides the list (the pins stay) and shows it again
  await toolbar.getByRole('button', { name: 'Comment options' }).click()
  await browser.getByTestId('artifact-browser-show-all-comments').click()
  await expect(rows).toHaveCount(0)
  await expect(browserView.getByTestId('artifact-comment-pin')).toHaveCount(1)
  await toolbar.getByRole('button', { name: 'Comment options' }).click()
  await browser.getByTestId('artifact-browser-show-all-comments').click()
  await expect(rows).toHaveCount(1)
  // ⌄ → Comment on all of it opens the composer for the whole creation
  await toolbar.getByRole('button', { name: 'Comment options' }).click()
  await browser.getByTestId('artifact-browser-comment-whole').click()
  await expect(box).toBeVisible()
  await expect(box).toHaveAttribute('data-target-kind', 'whole')
  await box.getByTestId('artifact-comment-cancel').click()
  await toolbar.getByTestId('artifact-browser-comment').click()
  await expect(toolbar.getByTestId('artifact-browser-comment')).toHaveAttribute('aria-pressed', 'false')

  // 3. Edit opens the editor in place; Cancel leaves it
  await toolbar.getByTestId('artifact-edit').click()
  await expect(browserView.getByTestId('artifact-editor')).toBeVisible()
  await expect(browserView.getByTestId('artifact-edit-bar')).toBeVisible()
  await browserView.getByTestId('artifact-edit-cancel').click()
  await expect(browserView.getByTestId('artifact-editor')).toHaveCount(0)

  // 4. The version picker opens version 1; Restore makes it version 3, the latest
  await picker.selectOption('1')
  await expect(browserView.getByTestId('artifact-content')).toHaveAttribute('data-artifact-version', '1')
  await expect(browserView.getByTestId('artifact-content')).toContainText('then open sign-ups a week later')
  await openMore(browser)
  await expect(more(browser).getByRole('group', { name: 'View', exact: true })).toBeVisible()
  await expect(more(browser).getByRole('group', { name: 'Preview width', exact: true })).toBeVisible()
  await expect(more(browser).getByRole('group', { name: 'Versions', exact: true })).toBeVisible()
  await shot(browser, 'browser-view-more-light')
  await more(browser).getByTestId('artifact-browser-restore').click()
  await expect(picker).toHaveValue('3', { timeout: 15_000 })
  await expect(picker.locator('option').first()).toHaveText('Version 3 · restored from version 1 (latest)')
  await expect(browserView.getByTestId('artifact-content')).toContainText('then open sign-ups a week later')
  // On the latest there is nothing to restore
  await openMore(browser)
  await expect(more(browser).getByTestId('artifact-browser-restore')).toBeDisabled()

  // 5. Compare with… opens the two versions side by side; Back returns to the creation
  await more(browser).getByTestId('artifact-browser-compare').selectOption('2')
  await expect(browserView.getByTestId('artifact-compare')).toBeVisible()
  await expect(browser.getByTestId('artifact-browser-tab-bar')).toBeVisible()
  await browser.getByRole('button', { name: 'Back to the creation' }).click()
  await expect(browserView.getByTestId('artifact-content')).toBeVisible()

  // 6. View: the creation's theme, whatever the app's
  await openMore(browser)
  await more(browser).getByTestId('artifact-browser-theme').selectOption('dark')
  await expect(browserView.getByTestId('artifact-content')).toHaveAttribute('data-art-theme', 'dark')
  await more(browser).getByTestId('artifact-browser-theme').selectOption('follow')
  await expect(browserView.getByTestId('artifact-content')).toHaveAttribute('data-art-theme', 'light')
  await browser.keyboard.press('Escape')
  await expect(more(browser)).toBeHidden()

  // Light and dark: the browser view follows the app's theme
  await setAppTheme(app, browser, 'dark')
  await expect(browserView.getByTestId('artifact-content')).toHaveAttribute('data-art-theme', 'dark')
  await shot(browser, 'browser-view-doc-dark')
  await openMore(browser)
  await shot(browser, 'browser-view-more-dark')
  await browser.keyboard.press('Escape')
  await setAppTheme(app, browser, 'light')

  const violations = await scanAccessibility(browser, '[data-testid="artifact-browser-toolbar"]')
  expect(violations, formatViolations(violations)).toEqual([])

  // 7. Open in chat leads to the app window, never into the browser view
  await openArtifactsHome(window)
  await openMore(browser)
  await more(browser).getByRole('button', { name: 'Open in chat' }).click()
  // The app window goes to the chat (the app opens an empty seeded chat as a new one, so the
  // route names a chat, not necessarily the seeded id); the browser view stays on the creation
  await expect.poll(() => window.evaluate(() => new URLSearchParams(location.search).get('route') ?? ''), { timeout: 15_000 }).toMatch(/^allSessions\/session\//)
  await expect(root).toBeVisible()
  await expect(browserView).toHaveAttribute('data-artifact-id', docId)

  // 8. The gallery's menu: Open in browser for a page; Preview width draws it at each width
  await openArtifactsHome(window)
  const page = await seedArtifact(window, ws, 'html', { name: 'Pricing page', content: RESPONSIVE_PAGE })
  const item = window.locator(`[data-testid="artifacts-gallery-item"][data-artifact-id="${page.config.id}"]`)
  await expect(item).toBeVisible({ timeout: 30_000 })
  await item.hover()
  await item.getByTestId('artifacts-gallery-item-menu').click()
  const pageWindow = await nextWindow(app, () => window.getByRole('menuitem', { name: 'Open in browser' }).click())
  pageWindow.on('pageerror', error => browserErrors.push(error))
  await pageWindow.evaluate(() => undefined)
  await app.evaluate(({ BrowserWindow }) => {
    const target = BrowserWindow.getAllWindows().find(w => w.getTitle().startsWith('Pricing page'))
    target?.setSize(1500, 900)
  })
  const pageView = pageWindow.getByTestId('artifact-view')
  await expect(pageView).toHaveAttribute('data-surface', 'browser', { timeout: 60_000 })
  const frame = () => pageWindow.frameLocator('[data-testid="artifact-preview-frame"] [data-artifact-html] iframe, [data-testid="artifact-preview-stage"][data-preview-width="fit"] [data-artifact-html] iframe').first()
  await expect(frame().locator('#layout-wide')).toBeVisible({ timeout: 30_000 })

  const pickWidth = async (label: string) => {
    await openMore(pageWindow)
    await more(pageWindow).getByRole('button', { name: label, exact: true }).click()
    await expect(more(pageWindow).getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-pressed', 'true')
    await pageWindow.keyboard.press('Escape')
  }
  const frameWidth = () => pageView.getByTestId('artifact-preview-frame').evaluate(el => Math.round(el.getBoundingClientRect().width))

  await pickWidth('Mobile')
  await expect(pageView.getByTestId('artifact-preview-stage')).toHaveAttribute('data-preview-width', 'mobile')
  expect(await frameWidth()).toBe(390)
  await expect(frame().locator('#layout-narrow')).toBeVisible({ timeout: 30_000 })
  await expect(frame().locator('#layout-wide')).toBeHidden()
  await shot(pageWindow, 'browser-view-mobile-light')

  await pickWidth('Tablet')
  expect(await frameWidth()).toBe(768)
  await expect(frame().locator('#layout-wide')).toBeVisible({ timeout: 30_000 })

  await pickWidth('Desktop')
  expect(await frameWidth()).toBe(1280)

  await pickWidth('Phone + desktop')
  expect(await frameWidth()).toBe(390)
  const desktop = pageView.getByTestId('artifact-preview-desktop')
  await expect(desktop).toBeVisible()
  const scale = Number(await desktop.getAttribute('data-scale'))
  expect(scale).toBeGreaterThanOrEqual(0.25)
  expect(scale).toBeLessThanOrEqual(1)
  await expect(pageWindow.frameLocator('[data-testid="artifact-preview-desktop"] [data-artifact-html] iframe').locator('#layout-wide')).toBeVisible({ timeout: 30_000 })
  await shot(pageWindow, 'browser-view-both-light')
  await setAppTheme(app, pageWindow, 'dark')
  await shot(pageWindow, 'browser-view-both-dark')
  await setAppTheme(app, pageWindow, 'light')

  await pickWidth('Fit')
  await expect(pageView.getByTestId('artifact-preview-stage')).toHaveAttribute('data-preview-width', 'fit')
  await expect(desktop).toHaveCount(0)

  // Reload draws the page anew
  await openMore(pageWindow)
  await more(pageWindow).getByTestId('artifact-browser-reload').click()
  await expect(frame().locator('h1')).toHaveText('Pricing', { timeout: 30_000 })

  expect(pageErrors).toEqual([])
  expect(browserErrors).toEqual([])

  // 9. After a restart only the app window comes back
  await app.close()
  const again = await launch()
  await again.window.waitForTimeout(3000)
  const visible = await again.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => !w.isDestroyed() && w.isVisible()).length)
  expect(visible).toBe(1)
  await expect(again.window.getByTestId('artifact-browser-window')).toHaveCount(0)
})
