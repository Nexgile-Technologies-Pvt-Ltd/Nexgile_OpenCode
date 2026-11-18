/**
 * The panes beside a chat's transcript: the Plan column and the Browser panel.
 *
 * - With the plan in its own column, a hairline closes the chat's title row and another the
 *   column's "Plan" header, as with the other side panes.
 * - The Plan column and the Browser panel resize from their left edge: dragged, with ←/→ on the
 *   edge, back to the default with a double-click; the chat keeps 380px and the width is kept.
 * - While the Browser panel's edge is dragged, its page steps aside (the native view would take the
 *   mouse), and comes back at the new width on release.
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

  // A reply's Preview beside the transcript: the title row's line is there too
  await visible(window.locator('[data-response-preview]')).last().click()
  const preview = window.locator('[data-response-preview-dock]')
  await expect(preview).toBeVisible()
  expect(await preview.evaluate((dockEl) => {
    const hasLine = (el: Element) => Number.parseFloat(getComputedStyle(el).borderBottomWidth) > 0
    const titleRow = dockEl.parentElement!.parentElement!.querySelector<HTMLElement>(':scope > [data-panel-header]')!
    return {
      titleRow: hasLine(titleRow),
      meets: Math.abs(titleRow.getBoundingClientRect().bottom - dockEl.getBoundingClientRect().top) < 1,
    }
  })).toEqual({ titleRow: true, meets: true })
  await window.screenshot({ path: test.info().outputPath('reply-preview.png') })
  await preview.getByRole('button', { name: 'Close' }).click()
  await expect(preview).toHaveCount(0)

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

  // Dragged 150px right (over the page): the page steps aside while dragging, the panel narrows
  const start = await widthOf(dock)
  await drag(window, browserEdge, 150, false)
  await expect.poll(async () => Math.max(0, ...await dockedViewWidths(app))).toBe(0)
  await expect.poll(() => widthOf(dock)).toBe(start - 150)
  await window.screenshot({ path: test.info().outputPath('browser-dragging.png') })
  await window.mouse.up()
  // Let go: the page is back, as wide as the panel's browser area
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
