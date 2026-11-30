/**
 * ART-05 (#238): a rendered Preview for any HTML file the agent writes.
 *
 * - A turn in a coding session writes `site/index.html` and `site/style.css`: a Preview button under
 *   the turn opens the page rendered with its stylesheet, and an image next to it loads from the
 *   page's folder (the read-only `nexgile-preview:` grant).
 * - `../secret.png` (outside the page's folder) does not load, and the page's `fetch()` of a web
 *   address fails with no such request made.
 * - View source and Open in browser; when the file changed after the turn, a note says so and Show
 *   current shows it as it is now.
 * - A turn that writes seven pages shows five buttons and "+2 more" with the other two.
 *
 * The app runs the Pi backend against the fake model, which writes the files with its `write` tool.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, toolCallsOnPrompt, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'
import { formatViolations, scanAccessibility } from './support/axe'

let llm: FakeLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

// A 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

const PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>Shop</title><link rel="stylesheet" href="style.css"></head>
<body>
<h1 id="title">Shop</h1>
<img id="logo" src="logo.png" alt="Logo" onload="this.dataset.state='loaded'" onerror="this.dataset.state='failed'">
<img id="secret" src="../secret.png" alt="Secret" onload="this.dataset.state='loaded'" onerror="this.dataset.state='failed'">
<p id="net">waiting</p>
<script>
fetch('https://example.com/').then(function () { document.getElementById('net').textContent = 'reached' })
  .catch(function () { document.getElementById('net').textContent = 'blocked' })
</script>
</body></html>
`
const STYLE = 'h1 { color: rgb(200, 30, 30); font-size: 40px; }\n'

async function setPermission(window: Page, name: 'Manual' | 'Bypass permissions'): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: new RegExp(`^${name}`) }).click()
  await expect(window.getByRole('button', { name: new RegExp(`^Permissions: ${name}`) })).toBeVisible()
}

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

test('any HTML file a turn writes gets a sandboxed Preview with its folder\'s files (ART-05)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(join(project, 'site'), { recursive: true })
  writeFileSync(join(project, 'site', 'logo.png'), PNG)
  writeFileSync(join(project, 'secret.png'), PNG)

  llm = await startFakeLlmServer({
    reply: 'Done.',
    respond: toolCallsOnPrompt({
      MAKE_SITE: [
        { name: 'write', arguments: { path: 'site/index.html', content: PAGE } },
        { name: 'write', arguments: { path: 'site/style.css', content: STYLE } },
      ],
      MAKE_SEVEN: Array.from({ length: 7 }, (_, i) => ({
        name: 'write',
        arguments: { path: `pages/page-${i + 1}.html`, content: `<h1>Page ${i + 1}</h1>` },
      })),
    }),
  })

  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  await setPermission(window, 'Bypass permissions')

  // Every request the window and its frames make, to show the page's fetch() never left the app.
  const requested: string[] = []
  window.on('request', request => { requested.push(request.url()) })

  await sendPrompt(window, 'make a one-page site in site/ MAKE_SITE')
  const button = window.locator('[data-html-preview="site/index.html"]')
  await expect(button).toHaveText('Preview index.html', { timeout: 60_000 })
  // style.css is no page: one button only, and no UI Designer button.
  await expect(window.locator('[data-html-preview]')).toHaveCount(1)
  await expect(window.locator('[data-ui-preview]')).toHaveCount(0)
  const violations = await scanAccessibility(window, '[data-testid="html-preview-buttons"]')
  expect(violations, formatViolations(violations)).toEqual([])
  await screenshot(window, 'art05-1-turn-buttons')

  // ── Preview: rendered, styled, its own image loads, nothing above its folder, no network ──
  await button.click()
  const frameElement = window.getByTestId('deliverable-frame')
  await expect(frameElement).toBeVisible({ timeout: 30_000 })
  expect(await frameElement.getAttribute('sandbox')).not.toContain('allow-same-origin')
  const frame = window.frameLocator('[data-testid="deliverable-frame"]')
  await expect(frame.locator('#title')).toHaveText('Shop')
  await expect.poll(() => frame.locator('#title').evaluate(el => getComputedStyle(el).color), { timeout: 15_000 }).toBe('rgb(200, 30, 30)')
  await expect(frame.locator('#logo')).toHaveAttribute('data-state', 'loaded')
  await expect(frame.locator('#secret')).toHaveAttribute('data-state', 'failed')
  await expect(frame.locator('#net')).toHaveText('blocked')
  expect(requested.filter(url => url.includes('example.com'))).toEqual([])
  // What the page itself loaded (its own resource timing): its folder's files through the grant, nothing else.
  const loaded = await frame.locator('body').evaluate(() => ({
    sheets: Array.from(document.styleSheets).map(sheet => sheet.href),
    logo: (document.getElementById('logo') as HTMLImageElement).currentSrc,
    logoWidth: (document.getElementById('logo') as HTMLImageElement).naturalWidth,
    secret: (document.getElementById('secret') as HTMLImageElement).naturalWidth,
    resources: performance.getEntriesByType('resource').map(entry => entry.name),
  }))
  expect(loaded.sheets).toEqual([expect.stringMatching(/^nexgile-preview:\/\/[a-f0-9]{32}\/style\.css$/)])
  expect(loaded.logo).toMatch(/^nexgile-preview:\/\/[a-f0-9]{32}\/logo\.png$/)
  expect(loaded.logoWidth).toBe(1)
  expect(loaded.secret).toBe(0)
  expect(loaded.resources.filter(name => name.includes('example.com'))).toEqual([])
  await expect(window.getByTestId('deliverable-open-external')).toHaveText('Open in browser')
  await expect(window.getByTestId('html-preview-changed')).toHaveCount(0)
  await window.waitForTimeout(600) // the overlay fades in; for the screenshot only
  await screenshot(window, 'art05-2-preview-light')

  await window.getByRole('tab', { name: 'View source' }).click()
  await expect(window.getByTestId('deliverable-source')).toContainText('fetch(')
  await window.getByRole('tab', { name: 'Preview' }).click()
  await window.keyboard.press('Escape')
  await expect(frameElement).toHaveCount(0)

  // ── The file changed after the turn: the preview says so, Show current shows it now ──
  writeFileSync(join(project, 'site', 'index.html'), PAGE.replace('<h1 id="title">Shop</h1>', '<h1 id="title">Changed</h1>'))
  await button.click()
  await expect(window.getByTestId('html-preview-changed')).toContainText('changed after this turn')
  await expect(frame.locator('#title')).toHaveText('Shop')
  await window.getByTestId('html-preview-show-current').click()
  await expect(frame.locator('#title')).toHaveText('Changed')
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
  await window.waitForTimeout(600)
  await screenshot(window, 'art05-3-show-current-dark')
  await window.keyboard.press('Escape')
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })

  // ── Seven pages: five buttons and "+2 more" ──
  await sendPrompt(window, 'make seven pages MAKE_SEVEN')
  const turnButtons = window.locator('[data-html-preview^="pages/"]')
  await expect(turnButtons).toHaveCount(5, { timeout: 60_000 })
  const more = window.getByTestId('html-preview-more')
  await expect(more).toHaveText('+2 more')
  await more.click()
  const items = window.getByRole('menuitem')
  await expect(items).toHaveCount(2)
  await expect(items.nth(0)).toHaveText('Preview page-6.html')
  await screenshot(window, 'art05-4-more')
  await items.nth(1).click()
  await expect(window.frameLocator('[data-testid="deliverable-frame"]').locator('h1')).toHaveText('Page 7')
  await window.keyboard.press('Escape')
  expect(pageErrors).toEqual([])
})
