/**
 * Open in browser: a creation in the person's default browser (Chrome, Edge…), as the Nexgile
 * Coding Agent opens an artifact (AR-17), with the same toolbar: the name and the version picker,
 * Comment (with its ⌄: Show all comments, as the Coding Agent's), Edit, Export, and ⋯ (View,
 * Preview width, Versions: Compare with… and Restore, Reload).
 *
 * The app hands the system a link to its own server on 127.0.0.1 (`shell.openExternal`); here a
 * separate Chromium, standing in for the person's browser, opens that link.
 *
 * - The full page's Open in browser opens the link: the tab shows only the creation (no sidebars),
 *   is named after it, and no app window opens.
 * - Comments made there are the creation's comments (held, listed, counted, seen by the app);
 *   Show all comments hides and shows the list; Edit opens the editor; the version picker opens an
 *   older version and Restore makes it the latest; Compare with… opens the two side by side; View
 *   sets the theme; Export downloads the file the browser's way.
 * - Preview width draws a page at 390, 768 and 1280 pixels (the page's own media queries see that
 *   width), Phone + desktop draws both, and Fit fills the tab again; Reload draws it anew. The
 *   page's kit (`kit:chart.js`) loads from the app's server.
 * - What leads elsewhere (Open in chat) shows in the app window, never in the tab.
 * - Only the link signs in: the page without its cookie, a wrong token, another origin's
 *   WebSocket and a chat's channel are refused.
 *
 * Set ARTBV_SHOTS to a folder to keep screenshots of the browser tab in light and dark.
 */
import type { ElectronApplication, Page, BrowserContext } from '@playwright/test'
import { chromium, type Browser } from 'playwright'
import { WebSocket } from 'ws'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { currentWorkspace, openArtifactPage, openArtifactsHome, seedArtifact } from './support/artifacts'
import { formatViolations, scanAccessibility } from './support/axe'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI

const RESPONSIVE_PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<script src="kit:chart.js"></script>
<style>
  :root { color-scheme: light dark; }
  body { font-family: system-ui, sans-serif; margin: 0; padding: 24px; }
  .wide { display: none; }
  @media (min-width: 700px) { .narrow { display: none; } .wide { display: block; } }
</style></head>
<body><h1>Pricing</h1><p class="narrow" id="layout-narrow">Narrow layout</p><p class="wide" id="layout-wide">Wide layout</p>
<p id="width"></p><p id="kit"></p><script>
const show = () => { document.getElementById('width').textContent = 'Width ' + document.documentElement.clientWidth }
show(); addEventListener('load', show); addEventListener('resize', show)
document.getElementById('kit').textContent = 'Chart ' + typeof Chart
</script></body></html>`

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.ARTBV_SHOTS
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, animations: 'disabled' })
}

/** Stands in for the system's browser: the links the app hands it are kept for the test. */
async function catchOpenedLinks(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as unknown as { __openedLinks: string[] }).__openedLinks = opened
    shell.openExternal = async (url: string) => { opened.push(url) }
  })
}

async function openedLinks(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => [...((globalThis as unknown as { __openedLinks?: string[] }).__openedLinks ?? [])])
}

/** Open in browser: the link the app hands the system, opened in a new tab of `context`. */
async function openInBrowser(app: ElectronApplication, context: BrowserContext, click: () => Promise<void>): Promise<{ page: Page; link: string }> {
  const before = (await openedLinks(app)).length
  await click()
  await expect.poll(async () => (await openedLinks(app)).length, { timeout: 15_000 }).toBe(before + 1)
  const link = (await openedLinks(app))[before]!
  const page = await context.newPage()
  await page.goto(link)
  return { page, link }
}

async function updateArtifact(window: Page, ws: string, id: string, base: number, content: string, changeNote: string): Promise<void> {
  await window.evaluate(async ({ ws, id, base, content, changeNote }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    await api.updateArtifact(ws, id, { base, content, changeNote })
  }, { ws, id, base, content, changeNote })
}

/** Light or dark: the app's setting is the computer's (`system`), and so is the browser's. */
async function setTheme(app: ElectronApplication, pages: Page[], theme: 'light' | 'dark'): Promise<void> {
  await app.evaluate(({ nativeTheme }, theme) => { nativeTheme.themeSource = theme }, theme)
  for (const page of pages) {
    await page.emulateMedia({ colorScheme: theme })
    if (theme === 'dark') await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    else await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  }
}

const more = (page: Page) => page.getByTestId('artifact-browser-more-panel')
async function openMore(page: Page): Promise<void> {
  const trigger = page.getByTestId('artifact-browser-more')
  // A menu that is still closing (Export's) can take the first click as its outside click
  await expect(async () => {
    if ((await trigger.getAttribute('data-state')) !== 'open') await trigger.click()
    await expect(trigger).toHaveAttribute('data-state', 'open', { timeout: 2_000 })
  }).toPass({ timeout: 15_000 })
  await expect(more(page)).toBeVisible()
}

/** A WebSocket upgrade from this test, with the headers a browser would send: `open`, or the refusal's status. */
function upgrade(url: string, headers: Record<string, string>): Promise<string> {
  return new Promise(resolve => {
    const socket = new WebSocket(url, { headers })
    socket.on('open', () => { socket.close(); resolve('open') })
    socket.on('unexpected-response', (_req, res) => resolve(String(res.statusCode)))
    socket.on('error', err => resolve(`error: ${err.message}`))
  })
}

let browserApp: Browser | null = null
test.afterEach(async () => {
  await browserApp?.close()
  browserApp = null
})

test('Open in browser: a creation in the default browser with the Coding Agent\'s toolbar', async ({ launch }) => {
  test.setTimeout(300_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await enterWithoutConnection(window)
  await catchOpenedLinks(app)
  const ws = await currentWorkspace(window)
  browserApp = await chromium.launch()
  const context = await browserApp.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', acceptDownloads: true })
  const browserErrors: Error[] = []
  context.on('page', page => page.on('pageerror', error => browserErrors.push(error)))

  // A doc made in a chat, with a second version
  const doc = await seedArtifact(window, ws, 'doc', { place: 'chat' })
  const docId = doc.config.id
  const v2 = `# Launch plan\n\nShip the beta on Friday.\n\n## Goals\n\nTen design partners.\n\n## Risks\n\nThe payment provider may slip.\n`
  await updateArtifact(window, ws.id, docId, 1, v2, 'Shorter plan')

  // 1. The full page's Open in browser hands the system a link to the app's own server on 127.0.0.1
  const view = await openArtifactPage(window, docId)
  await expect(view.getByTestId('artifact-version-label')).toHaveText('v2 of 2')
  const { page: browser, link } = await openInBrowser(app, context, () => view.getByRole('button', { name: 'Open in browser', exact: true }).click())
  expect(link).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:\\d+/t/[A-Za-z0-9_-]{40,}/w/${ws.id}/artifact/${docId}$`))
  // No app window opens: the creation is in the browser
  expect(app.windows().length).toBe(1)
  const origin = new URL(link).origin
  // Signed in, the tab moves on to an address without the token, named after the creation
  await expect(browser).toHaveURL(new RegExp(`^${origin}/artifact\\?`))
  expect(browser.url()).not.toContain('/t/')
  const root = browser.getByTestId('artifact-browser-window')
  await expect(root).toBeVisible({ timeout: 60_000 })
  await expect(root).toHaveAttribute('data-artifact-id', docId)
  await expect(browser).toHaveTitle(/^Launch plan — Nexgile Code$/)
  const browserView = root.getByTestId('artifact-view')
  await expect(browserView).toHaveAttribute('data-surface', 'browser')
  await expect(browserView.getByTestId('artifact-content')).toContainText('Ship the beta on Friday.')
  // No app chrome: no sidebar, no gallery, no chat
  await expect(browser.getByTestId('artifacts-gallery')).toHaveCount(0)
  await expect(browser.locator('[contenteditable="true"]')).toHaveCount(0)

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

  // 2. Comment, as the Coding Agent's comment mode: the part under the pointer is boxed in teal, a
  //    click picks it and the card beside it names it; a held comment on a heading, listed and counted
  await toolbar.getByTestId('artifact-browser-comment').click()
  await expect(toolbar.getByTestId('artifact-browser-comment')).toHaveAttribute('aria-pressed', 'true')
  const risks = browserView.locator('.artifact-doc-body h2', { hasText: 'Risks' })
  await risks.hover({ position: { x: 20, y: 10 } })
  const marked = browserView.getByTestId('artifact-comment-box')
  await expect(marked).toBeVisible()
  const heading = (await risks.boundingBox())!
  const markedBox = (await marked.boundingBox())!
  expect(Math.abs(markedBox.y - heading.y)).toBeLessThan(3)
  expect(Math.abs(markedBox.height - heading.height)).toBeLessThan(3)
  await risks.click({ position: { x: 20, y: 10 } })
  const box = browserView.getByTestId('artifact-comment-composer')
  await expect(box).toBeVisible({ timeout: 10_000 })
  await expect(box).toHaveAttribute('data-target-kind', 'element')
  await expect(box.getByTestId('artifact-comment-on')).toHaveText('<h2> “Risks”')
  // The card stands beside what was picked, which stays boxed
  await expect(marked).toBeVisible()
  const card = (await box.boundingBox())!
  expect(card.y).toBeGreaterThanOrEqual(heading.y - 12)
  expect(card.y).toBeLessThan(heading.y + heading.height + 16)
  await shot(browser, 'browser-view-comment-card')
  await box.getByTestId('artifact-comment-input').fill('Name the fallback provider')
  await box.getByTestId('artifact-comment-hold').click()
  await expect(box).toBeHidden()
  // Its pin opens the comment's card beside the heading, which is boxed again, as the Coding Agent's
  const pinCard = browserView.getByTestId('artifact-comment-card')
  await browserView.getByTestId('artifact-comment-pin').first().click()
  await expect(pinCard).toBeVisible()
  await expect(pinCard.getByTestId('artifact-comment-text')).toHaveText('Name the fallback provider')
  await expect(pinCard.getByTestId('artifact-comment-status')).toHaveText('Waiting for the review')
  await expect(pinCard.getByTestId('artifact-comment-row-on')).toHaveText('<h2> “Risks”')
  await expect(marked).toBeVisible()
  await shot(browser, 'browser-view-pin-card')
  await pinCard.getByTestId('artifact-comment-card-close').click()
  await expect(pinCard).toHaveCount(0)
  // Comment shows the pins; ⌄ → Show all comments opens All comments, as the Coding Agent's
  await expect(browserView.getByTestId('artifact-comments-list')).toHaveCount(0)
  await toolbar.getByRole('button', { name: 'Comment options' }).click()
  await browser.getByTestId('artifact-browser-show-all-comments').click()
  const rows = browserView.getByTestId('artifact-comment-row')
  await expect(rows).toHaveCount(1)
  // All comments takes the page area's full height, as the Coding Agent's
  const listBox = (await browserView.getByTestId('artifact-comments-list').boundingBox())!
  const area = (await browserView.getByTestId('artifact-content').boundingBox())!
  expect(listBox.height).toBeGreaterThan(area.height - 30)
  // A row chosen opens its card beside its pin, never under All comments
  await rows.first().click()
  await expect(pinCard).toBeVisible()
  expect((await pinCard.boundingBox())!.x + (await pinCard.boundingBox())!.width).toBeLessThanOrEqual(listBox.x)
  await shot(browser, 'browser-view-list-and-card')
  await pinCard.getByTestId('artifact-comment-card-close').click()
  await expect(pinCard).toHaveCount(0)
  await expect(toolbar.getByTestId('artifact-browser-comment-count')).toHaveText('1')
  await expect(browserView.getByTestId('artifact-comment-pin')).toHaveCount(1)
  // The same comment is the creation's: the app sees it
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
  // The ⌄ holds only Show all comments, as the Coding Agent's
  await toolbar.getByRole('button', { name: 'Comment options' }).click()
  const menu = browser.getByRole('menu')
  await expect(menu.getByRole('menuitemcheckbox')).toHaveText(['Show all comments'])
  await expect(menu.getByRole('menuitem')).toHaveCount(0)
  // Escape on the menu itself: right after it opens, the key may not reach it yet
  await expect(async () => {
    if (await menu.count()) await menu.press('Escape')
    await expect(menu).toHaveCount(0, { timeout: 1_000 })
  }).toPass({ timeout: 10_000 })
  await expect(menu).toHaveCount(0)
  // A drag over the creation picks an area: "A region, W × H"
  const body = (await browserView.locator('.artifact-doc-body').boundingBox())!
  await browser.mouse.move(body.x + 40, body.y + 40)
  await browser.mouse.down()
  await browser.mouse.move(body.x + 200, body.y + 110, { steps: 6 })
  await browser.mouse.up()
  await expect(box).toBeVisible()
  await expect(box).toHaveAttribute('data-target-kind', 'region')
  await expect(box.getByTestId('artifact-comment-on')).toHaveText(/^A region, 16\d × 7\d$/)
  await box.getByTestId('artifact-comment-cancel').click()
  await expect(box).toHaveCount(0)
  await expect(marked).toHaveCount(0)
  await toolbar.getByTestId('artifact-browser-comment').click()
  await expect(toolbar.getByTestId('artifact-browser-comment')).toHaveAttribute('aria-pressed', 'false')

  // 3. ⋯ → Edit by hand opens the editor in place; Cancel leaves it
  await openMore(browser)
  await more(browser).getByTestId('artifact-edit-by-hand').click()
  await expect(browserView.getByTestId('artifact-editor')).toBeVisible()
  await expect(browserView.getByTestId('artifact-edit-bar')).toBeVisible()
  await browserView.getByTestId('artifact-edit-cancel').click()
  await expect(browserView.getByTestId('artifact-editor')).toHaveCount(0)

  // 4. A change made in the app reaches the tab (the app's events reach the browser)
  await window.evaluate(async ({ ws, id }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    await api.renameArtifact(ws, id, 'Beta launch plan')
  }, { ws: ws.id, id: docId })
  await expect(browser).toHaveTitle(/^Beta launch plan — Nexgile Code$/, { timeout: 15_000 })

  // 5. The version picker opens version 1; Restore makes it version 3, the latest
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

  // 6. Compare with… opens the two versions side by side; Back returns to the creation
  await more(browser).getByTestId('artifact-browser-compare').selectOption('2')
  await expect(browserView.getByTestId('artifact-compare')).toBeVisible()
  await expect(browser.getByTestId('artifact-browser-tab-bar')).toBeVisible()
  await browser.getByRole('button', { name: 'Back to the creation' }).click()
  await expect(browserView.getByTestId('artifact-content')).toBeVisible()

  // 7. View: the creation's theme, whatever the app's
  await openMore(browser)
  await more(browser).getByTestId('artifact-browser-theme').selectOption('dark')
  await expect(browserView.getByTestId('artifact-content')).toHaveAttribute('data-art-theme', 'dark')
  await more(browser).getByTestId('artifact-browser-theme').selectOption('follow')
  await expect(browserView.getByTestId('artifact-content')).toHaveAttribute('data-art-theme', 'light')
  await browser.keyboard.press('Escape')
  await expect(more(browser)).toBeHidden()

  // Light and dark
  await setTheme(app, [browser], 'dark')
  await expect(browserView.getByTestId('artifact-content')).toHaveAttribute('data-art-theme', 'dark')
  await shot(browser, 'browser-view-doc-dark')
  await openMore(browser)
  await shot(browser, 'browser-view-more-dark')
  await browser.keyboard.press('Escape')
  await setTheme(app, [browser], 'light')

  const violations = await scanAccessibility(browser, '[data-testid="artifact-browser-toolbar"]')
  expect(violations, formatViolations(violations)).toEqual([])

  // 8. Export downloads the file the browser's way, not through a save dialog
  await toolbar.getByTestId('artifact-export-menu').click()
  const [download] = await Promise.all([
    browser.waitForEvent('download'),
    browser.getByRole('menuitem', { name: /Markdown/ }).first().click(),
  ])
  expect(download.suggestedFilename()).toMatch(/\.md$/)
  expect((await download.path()) ? 'saved' : 'missing').toBe('saved')

  // 9. Open in chat leads to the app window, never into the tab
  await openArtifactsHome(window)
  await openMore(browser)
  await more(browser).getByRole('button', { name: 'Open in chat' }).click()
  // The app window goes to the chat (the app opens an empty seeded chat as a new one, so the
  // route names a chat, not necessarily the seeded id); the tab stays on the creation
  await expect.poll(() => window.evaluate(() => new URLSearchParams(location.search).get('route') ?? ''), { timeout: 15_000 }).toMatch(/^allSessions\/session\//)
  await expect(root).toBeVisible()
  await expect(browserView).toHaveAttribute('data-artifact-id', docId)

  // 10. The gallery's menu: Open in browser for a page; Preview width draws it at each width
  await openArtifactsHome(window)
  const page = await seedArtifact(window, ws, 'html', { name: 'Pricing page', content: RESPONSIVE_PAGE })
  const item = window.locator(`[data-testid="artifacts-gallery-item"][data-artifact-id="${page.config.id}"]`)
  await expect(item).toBeVisible({ timeout: 30_000 })
  await item.hover()
  await item.getByTestId('artifacts-gallery-item-menu').click()
  const { page: pageTab } = await openInBrowser(app, context, () => window.getByRole('menuitem', { name: 'Open in browser' }).click())
  await pageTab.setViewportSize({ width: 1500, height: 900 })
  const pageView = pageTab.getByTestId('artifact-view')
  await expect(pageView).toHaveAttribute('data-surface', 'browser', { timeout: 60_000 })
  const frame = () => pageTab.frameLocator('[data-testid="artifact-preview-frame"] [data-artifact-html] iframe, [data-testid="artifact-preview-stage"][data-preview-width="fit"] [data-artifact-html] iframe').first()
  await expect(frame().locator('#layout-wide')).toBeVisible({ timeout: 30_000 })
  // The page's kit comes from the app's server
  await expect(frame().locator('#kit')).toHaveText('Chart function')

  const pickWidth = async (label: string) => {
    await openMore(pageTab)
    await more(pageTab).getByRole('button', { name: label, exact: true }).click()
    await expect(more(pageTab).getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-pressed', 'true')
    await pageTab.keyboard.press('Escape')
  }
  const frameWidth = () => pageView.getByTestId('artifact-preview-frame').evaluate(el => Math.round(el.getBoundingClientRect().width))

  await pickWidth('Mobile')
  await expect(pageView.getByTestId('artifact-preview-stage')).toHaveAttribute('data-preview-width', 'mobile')
  expect(await frameWidth()).toBe(390)
  await expect(frame().locator('#layout-narrow')).toBeVisible({ timeout: 30_000 })
  await expect(frame().locator('#layout-wide')).toBeHidden()
  await shot(pageTab, 'browser-view-mobile-light')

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
  await expect(pageTab.frameLocator('[data-testid="artifact-preview-desktop"] [data-artifact-html] iframe').locator('#layout-wide')).toBeVisible({ timeout: 30_000 })
  await shot(pageTab, 'browser-view-both-light')
  await setTheme(app, [pageTab], 'dark')
  await shot(pageTab, 'browser-view-both-dark')
  await setTheme(app, [pageTab], 'light')

  await pickWidth('Fit')
  await expect(pageView.getByTestId('artifact-preview-stage')).toHaveAttribute('data-preview-width', 'fit')
  await expect(desktop).toHaveCount(0)

  // Reload draws the page anew
  await openMore(pageTab)
  await more(pageTab).getByTestId('artifact-browser-reload').click()
  await expect(frame().locator('h1')).toHaveText('Pricing', { timeout: 30_000 })

  // 11. Only the link signs in
  const stranger = await browserApp.newContext()
  try {
    const other = await stranger.newPage()
    // The page's address without the cookie
    await other.goto(pageTab.url())
    await expect(other.getByRole('heading', { name: 'This link has expired' })).toBeVisible()
    await expect(other.getByTestId('artifact-browser-window')).toHaveCount(0)
    // A wrong token
    await other.goto(link.replace(/\/t\/[^/]+\//, `/t/${'x'.repeat(43)}/`))
    await expect(other.getByRole('heading', { name: 'This link has expired' })).toBeVisible()
    // The WebSocket answers only this origin's page with the cookie: not another origin (a dev
    // server on another port is "same-site", so its requests would carry the cookie), not without it
    const cookie = (await context.cookies(origin)).map(c => `${c.name}=${c.value}`).join('; ')
    expect(cookie).toMatch(/^nexgile_artifacts_\d+=/)
    const socketUrl = `${origin.replace('http', 'ws')}/ws`
    expect(await upgrade(socketUrl, { Origin: origin, Cookie: cookie })).toBe('open')
    // Both are refused by the upgrade check, `isArtifactWebUpgradeAllowed` (HTTP 403 since RUN-01's verifyUpgrade)
    expect(await upgrade(socketUrl, { Origin: 'http://127.0.0.1:3000', Cookie: cookie })).toBe('403')
    expect(await upgrade(socketUrl, { Origin: origin })).toBe('403')
  } finally {
    await stranger.close()
  }
  // The tab can ask for the creation, never for a chat
  const chatRefusal = await browser.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    try {
      await api.getSessions()
      return 'answered'
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  })
  expect(chatRefusal).toMatch(/No handler/)

  expect(pageErrors).toEqual([])
  expect(browserErrors).toEqual([])
})
