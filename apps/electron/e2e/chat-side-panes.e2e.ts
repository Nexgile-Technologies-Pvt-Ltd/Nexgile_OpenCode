/**
 * The panes beside a chat's transcript: the Plan column and the Browser panel.
 *
 * - With the plan in its own column, a hairline closes the chat's title row and another the
 *   column's "Plan" header, as with the other side panes.
 * - The Plan column and the Browser panel resize from their left edge: dragged, with ←/→ on the
 *   edge, back to the default with a double-click; the chat keeps 380px and the width is kept.
 * - While the Browser panel's edge is dragged, its native page follows the new width.
 */
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, toolCallsOnPrompt, type FakeLlmServer } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'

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
  await window.keyboard.press('Escape')
  await expect(inlineCard).toHaveCount(0)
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
        if (heldStyle) await heldStyle.evaluate(el => { el.id = 'hold-popup-placement' })
        const [overlay] = await Promise.all([
          app.waitForEvent('window', page => page.evaluate(() => globalThis.name.startsWith('session-header-')).catch(() => false)),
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
          await heldStyle.evaluate(el => el.remove())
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
        const box = (await card.boundingBox())!
        const dockBox = (await area.boundingBox())!
        expect(box.y + box.height).toBeGreaterThan(dockBox.y)
        expect(box.x + box.width).toBeGreaterThan(dockBox.x)
        expect(box.x).toBeLessThan(dockBox.x + dockBox.width)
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
        await Promise.all([overlay.waitForEvent('close'), name === 'Export' ? overlay.keyboard.press('Escape') : overlay.mouse.click(12, 12)])
        await expect.poll(nativeViews).toEqual(original)
      })
    }
  }
})

test('the Plan column and the Browser panel resize from their edge; the plan has its header lines', async ({ launch }) => {
  test.setTimeout(180_000)
  llm = await startFakeLlmServer({ reply: 'Done.', respond: toolCallsOnPrompt({ PLAN_IT: [{ name: 'update_todo_list', arguments: { todos: CHECKLIST } }] }) })
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1560, 900) })
  await setUpCustomEndpoint(window, llm.baseUrl)
  await sendMessage(window, 'PLAN_IT please')

  // The plan in its own column: the title row and the "Plan" header each end with a hairline
  const plan = window.getByRole('complementary', { name: 'Plan' })
  await expect(plan).toBeVisible({ timeout: 60_000 })
  await expect(plan.locator('[data-plan-item]')).toHaveCount(3)
  // A hairline: 1px, drawn on whole device pixels (0.8px at 125% scaling)
  const lines = await window.evaluate(() => {
    const hasLine = (el: Element) => Number.parseFloat(getComputedStyle(el).borderBottomWidth) > 0
    const column = document.querySelector<HTMLElement>('[data-plan-panel]')!
    const titleRow = column.parentElement!.parentElement!.querySelector<HTMLElement>(':scope > [data-panel-header]')!
    const planHeader = Array.from(column.children).find(el => el.textContent?.startsWith('Plan')) as HTMLElement
    return {
      titleRow: hasLine(titleRow),
      planHeader: hasLine(planHeader),
      // The column's left border starts where the title row's line is
      meets: Math.abs(titleRow.getBoundingClientRect().bottom - column.getBoundingClientRect().top) < 1,
    }
  })
  expect(lines).toEqual({ titleRow: true, planHeader: true, meets: true })
  await window.screenshot({ path: test.info().outputPath('plan-column.png') })

  // Its edge: 300px at first; dragged 100px left it is 400px, and kept
  const planEdge = plan.getByRole('separator', { name: 'Resize plan' })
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
  await window.screenshot({ path: test.info().outputPath('plan-edge-hover.png') })
  await drag(window, planEdge, -100)
  await expect(planEdge).toHaveAttribute('aria-valuenow', '400')
  expect(await widthOf(plan)).toBe(400)
  expect(await stored(window, 'nexgile.planPanel.width')).toBe('400')
  await window.screenshot({ path: test.info().outputPath('plan-column-wider.png') })
  // At most 560px; ← and → on the edge; a double-click goes back to 300px and forgets the width
  await drag(window, planEdge, -400)
  await expect(planEdge).toHaveAttribute('aria-valuenow', '560')
  await planEdge.focus()
  await window.keyboard.press('ArrowRight')
  await expect(planEdge).toHaveAttribute('aria-valuenow', '544')
  await planEdge.dblclick()
  await expect(planEdge).toHaveAttribute('aria-valuenow', '300')
  expect(await stored(window, 'nexgile.planPanel.width')).toBeNull()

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
