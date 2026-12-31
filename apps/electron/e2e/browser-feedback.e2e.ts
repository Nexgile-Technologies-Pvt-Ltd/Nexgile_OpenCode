/**
 * BRW-07 (issue #133): Select an element and Annotate send part of the page to the chat composer.
 *
 * Select an element: an outline follows the pointer in the page; a click picks the element, and **Write about it instead** sends it (the
 * page never gets the click) and the composer gets its selector, text and page under "Browser
 * Feedback", with a picture cropped to it attached. Annotate: the user draws boxes and points on a
 * picture of the page, writes a note for each, and Send to chat attaches the numbered picture with
 * the notes; a thirteenth mark is refused with the "most marks" message.
 */
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { startScriptedLlmServer, type ScriptedLlmServer } from './support/scripted-llm-server'
import { startSiteServer, type SiteServer } from './support/site-server'

const MODEL = 'fake-model'
let llm: ScriptedLlmServer | undefined
let site: SiteServer | undefined

test.afterEach(async () => {
  await llm?.close()
  await site?.close()
  llm = undefined
  site = undefined
})

/** A real (trusted) pointer action in the docked page, at a point of the element `selector`. */
async function clickInPage(app: ElectronApplication, url: string, selector: string): Promise<void> {
  await app.evaluate(async ({ webContents }, { pageUrl, sel }) => {
    const wc = webContents.getAllWebContents().find(w => w.getType() === 'browserView' && w.getURL() === pageUrl)
    if (!wc) throw new Error('page not found: ' + JSON.stringify(webContents.getAllWebContents().map(w => [w.getType(), w.getURL()])))
    const r = await wc.executeJavaScript(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) } })()`)
    wc.focus()
    wc.sendInputEvent({ type: 'mouseMove', x: r.x, y: r.y })
    await new Promise(resolve => setTimeout(resolve, 100))
    wc.sendInputEvent({ type: 'mouseDown', x: r.x, y: r.y, button: 'left', clickCount: 1 })
    wc.sendInputEvent({ type: 'mouseUp', x: r.x, y: r.y, button: 'left', clickCount: 1 })
  }, { pageUrl: url, sel: selector })
}

async function popupOpened(app: ElectronApplication): Promise<number> {
  return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
}

function composer(window: Page) {
  return window.locator('[contenteditable="true"]').first()
}

test('Select an element and Annotate put Browser Feedback with a picture into the composer (BRW-07)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const home = `${site.allowedOrigin}/home`
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', home] } },
    ],
    finalReply: 'The page is open.',
  })

  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await sendMessage(window, 'Open the home page')
  // (The chat's title is the reply's text: wait for the navigate call's result instead)
  await expect.poll(() => llm!.toolResult(1), { timeout: 90_000 }).toBeDefined()
  const selectElement = window.getByRole('button', { name: 'Select an element to change it or to write about it' })
  if (!(await selectElement.isVisible().catch(() => false))) await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(selectElement).toBeVisible({ timeout: 30_000 })

  // --- Select an element ---
  const windowsBefore = await popupOpened(app)
  await selectElement.click()
  const picking = window.locator('[data-browser-picking]')
  await expect(picking).toHaveText(/Click an element in the page to change it/)
  await clickInPage(app, home, '#popup-blocked')
  await expect(picking).toHaveCount(0, { timeout: 15_000 })
  // It can be changed by hand (page-edits.e2e.ts); to write about it takes one press more, and closes the panel beside the page
  const editor = window.getByRole('complementary', { name: 'Change this element' })
  await expect(editor.getByRole('heading')).toHaveText('Button “Open popup”')
  await editor.getByRole('button', { name: 'Write about it instead' }).click()
  await expect(editor).toHaveCount(0)
  await expect(composer(window)).toContainText('## Browser Feedback')
  await expect(composer(window)).toContainText('- Selector: `#popup-blocked`')
  await expect(composer(window)).toContainText('- Element: `<button>`')
  await expect(composer(window)).toContainText('- Text: Open popup')
  await expect(composer(window)).toContainText(`- Page: ${home}`)
  await expect(composer(window)).toContainText('- Picture: attached, cropped to the element')
  await expect(window.getByRole('img', { name: 'browser-element.png' })).toBeVisible()
  // The page never got the click: its button would have opened a window
  expect(await popupOpened(app)).toBe(windowsBefore)

  // Escape (focus still on the app after "Select element") and Cancel end a pick; nothing more is added
  const composerBefore = await composer(window).innerText()
  await selectElement.click()
  await expect(picking).toBeVisible()
  await window.keyboard.press('Escape')
  await expect(picking).toHaveCount(0, { timeout: 15_000 })
  await selectElement.click()
  await expect(picking).toBeVisible()
  await window.locator('[data-browser-picking]').getByRole('button', { name: 'Cancel' }).click()
  await expect(picking).toHaveCount(0, { timeout: 15_000 })
  expect(await composer(window).innerText()).toBe(composerBefore)

  // --- Annotate ---
  await window.getByRole('button', { name: /^Annotate: mark what is wrong/ }).click()
  const bar = window.locator('[data-browser-annotate-bar]')
  await expect(bar).toBeVisible({ timeout: 15_000 })
  await expect(bar).toContainText('Drag a box around what is wrong, or click a spot.')
  const canvas = window.getByRole('img', { name: /Picture of the page to mark up/ })
  const box = (await canvas.boundingBox())!
  // A box over the heading, then a spot
  await window.mouse.move(box.x + 10, box.y + 10)
  await window.mouse.down()
  await window.mouse.move(box.x + 200, box.y + 60, { steps: 5 })
  await window.mouse.up()
  await bar.getByRole('textbox', { name: 'Note for mark 1' }).fill('Heading is too big')
  await window.mouse.click(box.x + 120, box.y + 140)
  await bar.getByRole('textbox', { name: 'Note for mark 2' }).fill('This link is unclear')
  await bar.getByRole('button', { name: 'Note about the whole page' }).click()
  await bar.getByRole('textbox', { name: 'Note for the whole page' }).fill('Too little contrast')
  await expect(window.locator('[data-annotate-mark]')).toHaveCount(2)

  // Up to 12 marks a picture; then the "most marks" message and no more marks
  for (let i = 0; i < 9; i++) await window.mouse.click(box.x + 30 + i * 30, box.y + 260)
  await expect(window.locator('[data-annotate-mark]')).toHaveCount(11)
  await expect(bar.locator('[data-full]')).toHaveText('That is the most marks one picture carries (12). Send these, then start another.')
  await window.mouse.click(box.x + 300, box.y + 300)
  await expect(window.locator('[data-annotate-mark]')).toHaveCount(11)
  await expect(bar.getByRole('button', { name: 'Note about the whole page' })).toBeDisabled()
  for (let n = 11; n >= 3; n--) await bar.getByRole('button', { name: `Remove mark ${n}` }).click()

  await bar.getByRole('button', { name: 'Send to chat' }).click()
  await expect(bar).toHaveCount(0, { timeout: 15_000 })
  await expect(composer(window)).toContainText('- Picture: attached, with each mark drawn in red and numbered as below')
  await expect(composer(window)).toContainText('1. Heading is too big (box from')
  await expect(composer(window)).toContainText('2. This link is unclear (point')
  await expect(composer(window)).toContainText('About the whole page:')
  await expect(composer(window)).toContainText('- Too little contrast')
  // The box's element was looked up on the live page
  await expect(composer(window)).toContainText('- Element: `<h1>`')
  await expect(window.getByRole('img', { name: 'browser-annotated.png' })).toBeVisible()
  expect(pageErrors).toEqual([])
})
