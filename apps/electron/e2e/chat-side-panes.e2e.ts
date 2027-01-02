/**
 * The panes beside a chat's transcript: the session details panel and the Browser panel.
 *
 * - The session details panel (plan and background tasks) opens and closes from the chat header's
 *   Session details button at any window size; with it open, a hairline closes the chat's title row
 *   and another the panel's "Session details" header, as with the other side panes.
 * - The session details panel and the Browser panel resize from their left edge: dragged, with ←/→
 *   on the edge, back to the default with a double-click; the chat keeps 380px and the width is kept.
 * - While the Browser panel's edge is dragged, its native page follows the new width.
 */
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, toolCallsOnPrompt, type FakeLlmServer } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'
import { closeWithEscape } from './support/setup'

let llm: FakeLlmServer
const CHECKLIST = '[x] Read the code\n[-] Fix the bug | Fixing the bug\n[ ] Run the tests'

test.afterEach(async () => {
  await llm?.close()
})

/** Press on the middle of `edge`, move `dx` pixels across, and (unless told not to) let go. */
async function drag(window: Page, edge: Locator, dx: number, release = true): Promise<void> {
  const box = (await edge.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await window.mouse.move(x, y)
  await window.mouse.down()
  await window.mouse.move(x + dx, y, { steps: 6 })
  if (release) await window.mouse.up()
}

const widthOf = (locator: Locator) => locator.evaluate(el => Math.round(el.getBoundingClientRect().width))
const stored = (window: Page, key: string) => window.evaluate(k => localStorage.getItem(k), key)

/** Widths of the browser views docked in the app's windows (the Browser panel's address bar and page). */
const dockedViewWidths = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows().filter(w => w.isVisible()).flatMap(w => w.getBrowserViews().map(v => v.getBounds().width)))

test('Session header cards overlap the live browser without moving its page or address bar', async ({ launch }) => {
  test.setTimeout(180_000)
  llm = await startFakeLlmServer({ reply: 'Done.' })
  const { app, window } = await launch()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1440, 900))
  await setUpCustomEndpoint(window, llm.baseUrl)
  await sendMessage(window, 'Hello')
  await expect(window.getByRole('paragraph').filter({ hasText: 'Done.' }).first()).toBeVisible()
  await window.getByRole('button', { name: 'Session info', exact: true }).click()
  const inlineCard = window.locator('[data-session-header-popup][data-state="open"]')
  await expect(inlineCard).toBeVisible()
  // One Escape left the card open for good on the macOS runner (both tries, Tests run 48910232844)
  await closeWithEscape(window, inlineCard)
  // The browser at the row's right, under the header's cards: the session details column closed
  await window.getByRole('button', { name: 'Session details', exact: true }).click()
  await expect(window.locator('[data-session-details]')).toHaveCount(0)
  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  const area = window.locator('[data-browser-dock]')
  const nativeViews = () => app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().filter(w => w.isVisible()).flatMap(w => w.getBrowserViews()
      .map(v => ({ id: v.webContents.id, ...v.getBounds() })).filter(v => v.width > 0 && v.height > 0)))
  await expect.poll(async () => (await nativeViews()).length).toBe(2)

  const header = window.locator('[data-panel-header]').filter({ has: window.getByRole('button', { name: 'Session info' }) })

  for (const layout of ['docked', 'expanded', 'stacked']) {
    if (layout === 'expanded') await window.getByRole('button', { name: 'Expand', exact: true }).click()
    if (layout === 'stacked') {
      await window.locator('[data-browser-tab-row]').getByRole('button', { name: 'Collapse', exact: true }).click()
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.isVisible())!.setSize(860, 760))
      await expect(window.getByRole('separator', { name: 'Resize Browser panel' })).toBeHidden()
    }
    await expect.poll(async () => Math.max(...(await nativeViews()).map(v => v.width))).toBe(await widthOf(area))
    const original = await nativeViews()
    for (const name of ['Session info', 'Export', /^Actions for /]) {
      await test.step(`${layout} browser with ${name}`, async () => {
        const button = header.getByRole('button', { name, exact: true })
        const anchor = (await button.boundingBox())!
        // Hold the first card offscreen to separate native window creation from
        // Radix placement. An early show here flashes the entire app on Windows.
        const holdPlacement = layout === 'docked' && name === 'Session info'
        const heldStyle = holdPlacement ? await window.addStyleTag({ content:
          '[data-session-header-popup] { transform: translate(-200vw, -200vh) !important; animation: none !important }',
        }) : null
        if (heldStyle) await heldStyle.evaluate(el => { (el as HTMLStyleElement).id = 'hold-popup-placement' })
        const [overlay] = await Promise.all([
          app.waitForEvent('window', page => page.evaluate(() => globalThis.window.name.startsWith('session-header-')).catch(() => false)),
          button.click(),
        ])
        const card = overlay.locator('[data-session-header-popup][data-state="open"]')
        const nativeVisible = () => app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().find(w => w.getParentWindow() && w.webContents.getURL() === 'about:blank')?.isVisible())
        if (heldStyle) {
          await card.waitFor({ state: 'attached' })
          await overlay.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
          expect(await nativeVisible()).toBe(false)
          await overlay.locator('#hold-popup-placement').evaluate(el => el.remove())
          await heldStyle.evaluate(el => (el as HTMLStyleElement).remove())
        }
        await expect.poll(nativeVisible).toBe(true)
        await expect(card).toBeVisible()
        const backgroundAlpha = await app.evaluate(async ({ BrowserWindow }) => {
          const child = BrowserWindow.getAllWindows().find(w => w.getParentWindow() && w.webContents.getURL() === 'about:blank')!
          const pixel = await child.webContents.capturePage({ x: 8, y: 8, width: 1, height: 1 })
          return pixel.toBitmap()[3]
        })
        expect(backgroundAlpha).toBeLessThanOrEqual(2)
        await expect.poll(async () => {
          const box = (await card.boundingBox())!
          return Math.abs(box.x + box.width - anchor.x - anchor.width)
        }).toBeLessThan(3)
        // It lies over the browser once all of it is there (on a Mac of GitHub its first lines alone ended 7 pixels above)
        await expect.poll(async () => {
          const box = (await card.boundingBox())!
          const dockBox = (await area.boundingBox())!
          return { down: box.y + box.height > dockBox.y, right: box.x + box.width > dockBox.x, left: box.x < dockBox.x + dockBox.width }
        }).toEqual({ down: true, right: true, left: true })
        expect(await nativeViews()).toEqual(original)
        if (name === 'Session info') {
          const title = card.getByRole('textbox').first()
          await title.fill('Browser overlay test')
          await expect(header.getByText('Browser overlay test', { exact: true }).first()).toBeVisible()
        } else if (typeof name !== 'string') {
          await card.getByRole('menuitem', { name: 'Status', exact: true }).click()
          await expect(overlay.getByRole('menu')).toHaveCount(2)
          expect(await nativeViews()).toEqual(original)
        }
        // The card closes on the key or button going down, so the key or button coming up can find its
        // window already closed (about 1 run in 4): only a press that fails on an open window fails
        const dismiss = name === 'Export' ? overlay.keyboard.press('Escape') : overlay.mouse.click(12, 12)
        await Promise.all([overlay.waitForEvent('close'), dismiss.catch(error => { if (!overlay.isClosed()) throw error })])
        await expect.poll(nativeViews).toEqual(original)
      })
    }
  }
})

test('the session details panel and the Browser panel resize from their edge; the panel has its header lines', async ({ launch }) => {
  test.setTimeout(180_000)
  llm = await startFakeLlmServer({ reply: 'Done.', respond: toolCallsOnPrompt({ PLAN_IT: [{ name: 'update_todo_list', arguments: { todos: CHECKLIST } }] }) })
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1560, 900) })
  await setUpCustomEndpoint(window, llm.baseUrl)
  await sendMessage(window, 'PLAN_IT please')

  // The plan in the session details panel (open by default), with no Background tasks section while
  // the chat has none: the title row and the panel's header each end with a hairline
  const plan = window.getByRole('complementary', { name: 'Session details' })
  await expect(plan).toBeVisible({ timeout: 60_000 })
  await expect(plan.locator('[data-plan-item]')).toHaveCount(3)
  await expect(plan.getByText('Background tasks', { exact: true })).toHaveCount(0)
  // A hairline: 1px, drawn on whole device pixels (0.8px at 125% scaling)
  const lines = await window.evaluate(() => {
    const hasLine = (el: Element) => Number.parseFloat(getComputedStyle(el).borderBottomWidth) > 0
    const column = document.querySelector<HTMLElement>('[data-session-details]')!
    const titleRow = column.parentElement!.parentElement!.querySelector<HTMLElement>(':scope > [data-panel-header]')!
    const panelHeader = Array.from(column.children).find(el => el.textContent?.startsWith('Session details')) as HTMLElement
    return {
      titleRow: hasLine(titleRow),
      panelHeader: hasLine(panelHeader),
      // The column's left border starts where the title row's line is
      meets: Math.abs(titleRow.getBoundingClientRect().bottom - column.getBoundingClientRect().top) < 1,
    }
  })
  expect(lines).toEqual({ titleRow: true, panelHeader: true, meets: true })
  await window.screenshot({ path: test.info().outputPath('session-details.png') })

  // The header's Session details button closes and opens it, at a wide window and a narrow one
  const toggle = window.locator('[data-panel-header]').getByRole('button', { name: 'Session details', exact: true })
  for (const width of [1560, 1000]) {
    await app.evaluate(({ BrowserWindow }, w) => { BrowserWindow.getAllWindows()[0]!.setSize(w, 900) }, width)
    await expect(plan).toBeVisible()
    await expect(plan.locator('[data-plan-item]')).toHaveCount(3)
    await toggle.click()
    await expect(plan).toHaveCount(0)
    await toggle.click()
    await expect(plan).toBeVisible()
  }
  await window.screenshot({ path: test.info().outputPath('session-details-narrow.png') })
  // Its × closes it too
  await plan.getByRole('button', { name: 'Close session details' }).click()
  await expect(plan).toHaveCount(0)
  await toggle.click()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1560, 900) })
  await expect(plan).toBeVisible()

  // Its edge: 300px at first; dragged 100px left it is 400px, and kept
  const planEdge = plan.getByRole('separator', { name: 'Resize session details' })
  await expect(planEdge).toHaveAttribute('aria-valuenow', '300')
  // It looks like a project panel's sash: 12px to grab, no band, a 2px line that follows the mouse
  await planEdge.hover()
  const edgeLook = () => planEdge.evaluate((el) => {
    const line = el.firstElementChild as HTMLElement
    return {
      width: Math.round(el.getBoundingClientRect().width),
      band: getComputedStyle(el).backgroundColor,
      line: Math.round(line.getBoundingClientRect().width),
      gradient: getComputedStyle(line).backgroundImage.startsWith('linear-gradient'),
      shown: getComputedStyle(line).opacity === '1',
    }
  })
  await expect.poll(edgeLook).toEqual({ width: 12, band: 'rgba(0, 0, 0, 0)', line: 2, gradient: true, shown: true })
  await window.screenshot({ path: test.info().outputPath('session-details-edge-hover.png') })
  await drag(window, planEdge, -100)
  await expect(planEdge).toHaveAttribute('aria-valuenow', '400')
  expect(await widthOf(plan)).toBe(400)
  expect(await stored(window, 'nexgile.sessionDetails.width')).toBe('400')
  await window.screenshot({ path: test.info().outputPath('session-details-wider.png') })
  // At most 560px; ← and → on the edge; a double-click goes back to 300px and forgets the width
  await drag(window, planEdge, -400)
  await expect(planEdge).toHaveAttribute('aria-valuenow', '560')
  await planEdge.focus()
  await window.keyboard.press('ArrowRight')
  await expect(planEdge).toHaveAttribute('aria-valuenow', '544')
  await planEdge.dblclick()
  await expect(planEdge).toHaveAttribute('aria-valuenow', '300')
  expect(await stored(window, 'nexgile.sessionDetails.width')).toBeNull()

  // The Browser panel at the row's right: the session details column closed (with it, the next test)
  await toggle.click()
  await expect(plan).toHaveCount(0)

  // The Browser panel: half the row at first
  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  const browserEdge = window.getByRole('separator', { name: 'Resize Browser panel' })
  await expect(visible(browserEdge)).toBeVisible({ timeout: 30_000 })
  const dock = window.locator('[data-browser-tab-row]').locator('..')
  const row = dock.locator('..')
  const area = window.locator('[data-browser-dock]')
  const rowWidth = await widthOf(row)
  expect(Math.abs(await widthOf(dock) - rowWidth / 2)).toBeLessThanOrEqual(1)
  await expect.poll(async () => Math.max(0, ...await dockedViewWidths(app))).toBe(await widthOf(area))
  // The title row's line is there too (it was before)
  expect(await window.evaluate(() => Number.parseFloat(getComputedStyle(document.querySelector('[data-browser-tab-row]')!.parentElement!.parentElement!.parentElement!.querySelector(':scope > [data-panel-header]')!).borderBottomWidth))).toBeGreaterThan(0)
  await window.screenshot({ path: test.info().outputPath('browser-half.png') })

  // Dragged 150px right over the page: the native view follows before the mouse is released.
  const start = await widthOf(dock)
  await drag(window, browserEdge, 150, false)
  await expect.poll(() => widthOf(dock)).toBe(start - 150)
  await expect.poll(async () => Math.max(0, ...await dockedViewWidths(app))).toBe(await widthOf(area))
  await window.screenshot({ path: test.info().outputPath('browser-dragging.png') })
  await window.mouse.up()
  // Let go: the new width is kept.
  await expect.poll(async () => Math.max(0, ...await dockedViewWidths(app))).toBe(await widthOf(area))
  expect(await stored(window, 'nexgile.browserDock.width')).toBe(String(start - 150))
  await window.screenshot({ path: test.info().outputPath('browser-narrower.png') })

  // Dragged far left: the chat keeps 380px
  await drag(window, browserEdge, -2000)
  await expect.poll(() => widthOf(dock)).toBe(rowWidth - 380)
  // A double-click: half the row again
  await browserEdge.dblclick()
  await expect.poll(async () => Math.abs(await widthOf(dock) - rowWidth / 2)).toBeLessThanOrEqual(1)
  expect(await stored(window, 'nexgile.browserDock.width')).toBeNull()
  expect(pageErrors).toEqual([])
})

test('the session details panel stays in the chat window: a column with room and no side pane, else on top of the conversation', async ({ launch }) => {
  test.setTimeout(180_000)
  llm = await startFakeLlmServer({ reply: 'Done.', respond: toolCallsOnPrompt({ PLAN_IT: [{ name: 'update_todo_list', arguments: { todos: CHECKLIST } }] }) })
  const { app, window, pageErrors } = await launch()
  // The app's window: with the browser open, other windows (its toolbar) are listed first
  const setWidth = async (width: number) => {
    await expect.poll(() => app.evaluate(({ BrowserWindow }, w) => {
      const main = BrowserWindow.getAllWindows().find(win => win.isVisible() && !win.getParentWindow())
      main?.setSize(w, 900)
      return !!main
    }, width)).toBe(true)
    // Within a pixel or two: at 125% scaling the window's size is rounded to whole device pixels
    await expect.poll(async () => Math.abs(await window.evaluate(() => innerWidth) - width)).toBeLessThanOrEqual(2)
  }
  await setWidth(1800)
  await setUpCustomEndpoint(window, llm.baseUrl)
  await sendMessage(window, 'PLAN_IT please')

  const details = window.getByRole('complementary', { name: 'Session details' })
  const toggle = window.locator('[data-panel-header]').getByRole('button', { name: 'Session details', exact: true })
  // The chat window: the conversation and its box (the column the transcript is in)
  const chatWindow = window.locator('[data-focus-zone="chat"]').first().locator('..')
  const row = chatWindow.locator('..')
  const box = async (locator: Locator) => (await locator.boundingBox())!

  // No side pane, a wide window: a column at the chat window's right, the conversation keeping 640px
  await expect(details).toHaveAttribute('data-session-details', 'side', { timeout: 60_000 })
  await expect(details.locator('[data-plan-item]')).toHaveCount(3)
  {
    const [conversation, panel, r] = [await box(chatWindow), await box(details), await box(row)]
    expect(panel.x).toBeGreaterThanOrEqual(conversation.x + conversation.width - 1)
    expect(Math.abs(panel.x + panel.width - (r.x + r.width))).toBeLessThanOrEqual(1)
    expect(conversation.width).toBeGreaterThanOrEqual(639)
  }

  // The browser opens beside the chat window as it always does, half the row; the panel stays open,
  // on top of the conversation at the chat window's right edge, clear of the browser and its page
  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(visible(window.getByRole('separator', { name: 'Resize Browser panel' }))).toBeVisible({ timeout: 30_000 })
  const dock = window.locator('[data-browser-tab-row]').locator('..')
  const views = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => w.isVisible())
    .flatMap(w => w.getBrowserViews().map(v => v.getBounds()).filter(b => b.width > 0 && b.height > 0)))
  // The chat box under the transcript: the panel on top of the conversation never covers it (DSK-06)
  const chatBox = window.locator('form[data-composer-mode]:visible').first()
  /**
   * The panel is inside the chat window, at its right edge, above the chat box, and nothing of the
   * browser is under it
   */
  const inChatWindow = async () => {
    const [conversation, panel, pane, form] = [await box(chatWindow), await box(details), await box(dock), await box(chatBox)]
    const shown = await views()
    return Math.abs(panel.x + panel.width - (conversation.x + conversation.width)) <= 1
      && panel.x >= conversation.x - 1 && panel.y >= conversation.y - 1
      && panel.y + panel.height <= conversation.y + conversation.height + 1
      && panel.y + panel.height <= form.y + 1
      && (panel.x + panel.width <= pane.x + 1 || panel.y >= pane.y + pane.height - 1)
      && shown.length > 0 && shown.every(v => v.x >= panel.x + panel.width - 1 || v.y + v.height <= panel.y + 1)
  }
  await expect(details).toHaveAttribute('data-session-details', 'overlay')
  await expect.poll(inChatWindow).toBe(true)
  {
    const [r, pane, conversation] = [await box(row), await box(dock), await box(chatWindow)]
    expect(Math.abs(pane.width - r.width / 2)).toBeLessThanOrEqual(1)
    expect(Math.abs(conversation.width + pane.width - r.width)).toBeLessThanOrEqual(2)
  }
  await expect(dock.getByRole('button', { name: 'Close Browser panel' })).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('details-with-browser.png') })
  await toggle.click()
  await expect(details).toHaveCount(0)
  await toggle.click()
  await expect(details).toHaveAttribute('data-session-details', 'overlay')
  await expect.poll(inChatWindow).toBe(true)

  // A narrow window (the browser above the conversation): on top of the conversation, under it
  await setWidth(900)
  await expect(details).toHaveAttribute('data-session-details', 'overlay')
  await expect.poll(inChatWindow).toBe(true)
  await window.screenshot({ path: test.info().outputPath('details-narrow-with-browser.png') })

  // The browser closed, still narrow: on top of the conversation, which keeps the whole row, and
  // above the chat box, whose Send and permission controls stay in reach
  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(dock).toHaveCount(0)
  await expect(details).toHaveAttribute('data-session-details', 'overlay')
  {
    const [r, conversation, panel, form] = [await box(row), await box(chatWindow), await box(details), await box(chatBox)]
    expect(Math.abs(conversation.width - r.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(panel.x + panel.width - (conversation.x + conversation.width))).toBeLessThanOrEqual(1)
    expect(panel.y + panel.height).toBeLessThanOrEqual(form.y + 1)
  }
  // What is under the chat box's right end is the chat box, not the panel
  {
    const form = await box(chatBox)
    expect(await window.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('form[data-composer-mode]'),
      { x: form.x + form.width - 12, y: form.y + form.height / 2 })).toBe(true)
  }
  await window.screenshot({ path: test.info().outputPath('details-narrow.png') })

  // Wide again: the column
  await setWidth(1800)
  await expect(details).toHaveAttribute('data-session-details', 'side')
  expect(pageErrors).toEqual([])
})
