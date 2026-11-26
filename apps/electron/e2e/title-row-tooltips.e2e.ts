/**
 * Windows draws its caption buttons (minimize / maximize / close) over the title row's right end,
 * above the app, so a tooltip that opened up into the row was cut off under them: the artifact side
 * panel's header buttons (Copy, Download, …) and the browser panel's showed an empty box there.
 * Every tooltip of the title row and of the headers under it opens below the row instead.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel, transcriptMessage } from './support/chat'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'

/** The title row (shared/window-chrome.ts TITLE_BAR_HEIGHT) */
const TITLE_ROW = 48

let llm: FakeLlmServer

test.afterEach(async () => {
  await llm?.close()
})

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  if (last?.role === 'tool') return { content: 'The plan is beside the chat.' }
  if (last?.role !== 'user' || !lastUserText(body).includes('TIP_PLAN')) return undefined
  return { toolCalls: [{ name: 'mcp__session__create_artifact', arguments: { type: 'doc', name: 'Launch plan', description: 'The launch plan.', icon: 'list', content: '# Launch plan\n\nShip the beta on Friday.\n' } }] }
}

/**
 * Hover each visible, enabled button in `scope` and note where its tooltip opened; buttons without
 * a tooltip are left out. Returns the ones whose tooltip reached into the title row.
 */
async function tooltipsInTitleRow(window: Page, scope: Locator): Promise<string[]> {
  const tooltip = window.locator('[data-slot="tooltip-content"]')
  const buttons = await scope.locator('button:visible:not([disabled])').all()
  const offenders: string[] = []
  let shown = 0
  for (const button of buttons) {
    const name = (await button.getAttribute('aria-label')) ?? (await button.innerText()).trim()
    await button.hover()
    const opened = await tooltip.first().waitFor({ state: 'visible', timeout: 1500 }).then(() => true, () => false)
    if (opened) {
      shown++
      const box = await tooltip.first().evaluate(el => {
        const r = el.getBoundingClientRect()
        return { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right) }
      })
      if (box.top < TITLE_ROW) offenders.push(`${name}: tooltip at top ${box.top} (x ${box.left}..${box.right})`)
    }
    await window.mouse.move(400, 500)
    await tooltip.first().waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {})
  }
  expect(shown, 'some buttons here have tooltips').toBeGreaterThan(0)
  return offenders
}

test("no button's tooltip opens into the title row, under Windows' caption buttons", async ({ launch }) => {
  test.skip(process.platform !== 'win32', 'The caption buttons over the title row are Windows only')
  test.setTimeout(240_000)
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setUpFakeModel(window, llm)

  // The artifact side panel beside the chat: its header sits right under the title row
  const composer = window.locator('[contenteditable="true"]').first()
  await composer.click()
  await window.keyboard.type('Write a one-page launch plan TIP_PLAN')
  await window.keyboard.press('Enter')
  const panel = window.getByTestId('artifact-side-panel')
  await expect(panel).toBeVisible({ timeout: 90_000 })
  await expect(transcriptMessage(window, 'The plan is beside the chat.')).toBeVisible({ timeout: 60_000 })
  await expect(panel.locator('[data-panel-header]').getByRole('button', { name: 'Download', exact: true })).toBeVisible()
  await window.mouse.move(400, 500)

  const offenders = [
    ...await tooltipsInTitleRow(window, panel.locator('[data-panel-header]')),
    // The chat's own header, in the title row
    ...await tooltipsInTitleRow(window, window.locator('[data-panel-role="content"] [data-panel-header]:not([data-testid="artifact-side-panel"] *)').first()),
    ...await tooltipsInTitleRow(window, window.locator('[data-titlebar-nav], [data-titlebar-actions]')),
  ]
  // Download's tooltip, under the panel's header, clear of the caption buttons
  await panel.locator('[data-panel-header]').getByRole('button', { name: 'Download', exact: true }).hover()
  await expect(window.locator('[data-slot="tooltip-content"]')).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('artifact-panel-tooltip.png'), clip: { x: 900, y: 0, width: 540, height: 160 } })
  await window.mouse.move(400, 500)

  // The Browser panel's tab row, under the title row too
  await panel.locator('[data-panel-header]').getByRole('button', { name: 'Close creation', exact: true }).click()
  await expect(panel).toHaveCount(0)
  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  const tabRow = window.locator('[data-browser-tab-row]')
  await expect(tabRow.getByRole('tab')).toHaveCount(1)
  offenders.push(...await tooltipsInTitleRow(window, tabRow))

  expect(offenders).toEqual([])
  expect(pageErrors).toEqual([])
})
