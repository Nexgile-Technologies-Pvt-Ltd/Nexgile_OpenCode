/**
 * ART-22 (#255): the artifact side panel beside the chat, with a scripted model on the Pi backend.
 *
 * - A new artifact of the turn opens in the panel by itself, and the composer keeps the keyboard.
 * - The panel shows the same content as the full page, with "v1 of 1", Copy, Download, Open full
 *   page and Close.
 * - The open artifact's id and version go with the next message ("Looking at" chip); removing the
 *   chip stops that.
 * - A scripted update while it is open shows v2 in place.
 * - Clicking a card opens the panel; the width the person gives it survives a reload.
 * - Cmd/Ctrl+\ toggles it; Esc closes it while the focus is inside it.
 * - In a window 800px wide it is a sheet over the transcript.
 *
 * Set ART22_SHOTS to a folder to keep screenshots.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel, transcriptMessage, closeSessionDetails } from './support/chat'
import { lastUserText, startFakeLlmServer, type FakeLlmServer, type FakeToolCall, type FakeTurn, type RecordedRequest } from './support/fake-llm-server'
import { scanAccessibility, formatViolations } from './support/axe'

const T = (name: string) => `mcp__session__${name}`
const PLAN_V1 = '# Launch plan\n\nShip the beta on Friday.\n\n## Steps\n\n1. Freeze the branch.\n2. Tell the design partners.\n'
const PLAN_V2 = `${PLAN_V1}\n## Risks\n\nThe payment provider may slip.\n`

let llm: FakeLlmServer
let planId = ''

function chatTurn(text: string): FakeToolCall[] | undefined {
  if (text.includes('PANEL_PLAN')) {
    return [{ name: T('create_artifact'), arguments: { type: 'doc', name: 'Launch plan', description: 'The one-page launch plan for the beta.', icon: 'list', content: PLAN_V1 } }]
  }
  if (text.includes('PANEL_BROWSE')) {
    return [{ name: T('browser_tool'), arguments: { command: ['navigate', 'about:blank'] } }]
  }
  if (text.includes('PANEL_RISKS')) {
    return [{ name: T('update_artifact'), arguments: { id: planId, base: 1, content: PLAN_V2, changeNote: 'Added risks' } }]
  }
  return undefined
}

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  // The browser check's turn lasts a few seconds, so the test sees the browser while the agent works
  if (last?.role === 'tool') return { content: 'Done. The artifact is beside the chat.', ...(JSON.stringify(messages).includes('PANEL_BROWSE') ? { delayMs: 4000 } : {}) }
  if (last?.role !== 'user') return undefined
  const calls = chatTurn(lastUserText(body))
  return calls ? { toolCalls: calls } : undefined
}

test.beforeEach(async () => {
  planId = ''
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
})

test.afterEach(async () => {
  await llm.close()
})

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.ART22_SHOTS
  if (dir) await window.screenshot({ path: `${dir}/${name}.png` })
}

const composer = (window: Page) => window.locator('[contenteditable="true"]').first()

/** Types into the composer and sends with Enter, so the keyboard stays in the composer. */
async function sendWithEnter(window: Page, prompt: string): Promise<void> {
  await composer(window).click()
  await window.keyboard.type(prompt)
  await window.keyboard.press('Enter')
  await expect(transcriptMessage(window, prompt)).toBeVisible()
}

/** The agent's first request for the turn `prompt` started (it carries the turn's context). */
async function turnRequest(prompt: string): Promise<RecordedRequest> {
  await expect.poll(() => llm.requests.some(r => Array.isArray(r.body?.tools) && r.body.tools.length > 0 && JSON.stringify(r.body).includes(prompt)), { timeout: 60_000 }).toBe(true)
  return llm.requests.find(r => Array.isArray(r.body?.tools) && r.body.tools.length > 0 && JSON.stringify(r.body).includes(prompt))!
}

async function drag(window: Page, edge: Locator, dx: number): Promise<void> {
  const box = (await edge.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await window.mouse.move(x, y)
  await window.mouse.down()
  await window.mouse.move(x + dx, y, { steps: 6 })
  await window.mouse.up()
}

const widthOf = (locator: Locator) => locator.evaluate(el => Math.round(el.getBoundingClientRect().width))
const panel = (window: Page) => window.getByTestId('artifact-side-panel')
const chip = (window: Page) => window.getByTestId('artifact-looking-at-chip')
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

test('ART-22: the artifact panel beside the chat', async ({ launch }) => {
  test.setTimeout(360_000)
  const running = await launch()
  const { app, window } = running
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setUpFakeModel(window, llm)

  // 1. A new artifact opens beside the chat by itself; the composer keeps the keyboard
  await sendWithEnter(window, 'Write a one-page launch plan PANEL_PLAN')
  await expect(panel(window)).toBeVisible({ timeout: 90_000 })
  planId = (await panel(window).getAttribute('data-artifact-id'))!
  expect(planId).toBeTruthy()
  await expect(composer(window)).toBeFocused()
  const view = panel(window).getByTestId('artifact-view')
  await expect(view).toHaveAttribute('data-surface', 'panel')
  await expect(view.getByTestId('artifact-version-label')).toHaveText('v1 of 1')
  // The doc renderer comes with ART-17 (#250); until then the panel shows the same "Can't show this
  // type" state as the full page
  const drawn = (await view.getAttribute('data-renderer')) === 'registered'
  if (drawn) await expect(view).toContainText('Ship the beta on Friday.')
  for (const name of ['Copy', 'Download', 'Open full page', 'Close creation']) {
    await expect(view.locator('[data-panel-header]').getByRole('button', { name, exact: true })).toBeVisible()
  }
  // The artifact sits 8px below the panel's header, as from the panel's edges (it touched the header)
  const gap = await view.evaluate((el) => {
    const header = el.querySelector('[data-panel-header]')!.getBoundingClientRect()
    let content = el.querySelector('[data-artifact-theme]')!.firstElementChild!
    // What keeps a page running behind the other tabs wraps it without a box of its own
    while (getComputedStyle(content).display === 'contents') content = content.firstElementChild!
    return content.getBoundingClientRect().top - header.bottom
  })
  expect(Math.abs(gap - 8)).toBeLessThan(0.5)
  await expect(transcriptMessage(window, 'Done. The artifact is beside the chat.')).toBeVisible({ timeout: 30_000 })
  await expect(chip(window)).toHaveText('Looking at: Launch plan v1')
  await shot(window, 'art22-panel-light')

  const violations = await scanAccessibility(window, '[data-testid="artifact-side-panel"]')
  expect(violations, formatViolations(violations)).toEqual([])

  // 2. The next message carries the open artifact; a scripted update shows v2 in place
  await sendWithEnter(window, 'Add a risks section PANEL_RISKS')
  // The turn's message (earlier turns keep their own notes in the history)
  const withArtifact = lastUserText((await turnRequest('PANEL_RISKS')).body)
  expect(withArtifact).toContain(`<open_artifact id="${planId}" version="1" name="Launch plan" />`)
  await expect(view.getByTestId('artifact-version-label')).toHaveText('v2 of 2', { timeout: 60_000 })
  if (drawn) await expect(view).toContainText('The payment provider may slip.')
  await expect(chip(window)).toHaveText('Looking at: Launch plan v2')
  await expect(transcriptMessage(window, 'Done. The artifact is beside the chat.').last()).toBeVisible({ timeout: 30_000 })
  await shot(window, 'art22-panel-v2')
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
  await expect(window.locator('html')).toHaveClass(/dark/)
  await window.waitForTimeout(300)
  await shot(window, 'art22-panel-dark')
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })

  // Removing the chip: the next message goes without it
  await chip(window).getByRole('button', { name: 'Don\'t send Launch plan with the next message' }).click()
  await expect(chip(window)).toHaveCount(0)
  await sendWithEnter(window, 'Just saying hello PANEL_HELLO')
  const without = lastUserText((await turnRequest('PANEL_HELLO')).body)
  expect(without).toContain('PANEL_HELLO')
  expect(without).not.toContain('open_artifact')
  await expect(transcriptMessage(window, 'Noted.')).toBeVisible({ timeout: 30_000 })

  // 3. Cmd/Ctrl+\ toggles the panel; Esc closes it while the focus is inside
  await composer(window).click()
  await window.keyboard.press(`${mod}+Backslash`)
  await expect(panel(window)).toHaveCount(0)
  await window.keyboard.press(`${mod}+Backslash`)
  await expect(panel(window)).toBeVisible()
  const copy = panel(window).locator('[data-panel-header]').getByRole('button', { name: 'Copy', exact: true })
  await expect(copy).toBeEnabled()
  await copy.focus()
  await expect(copy).toBeFocused()
  await window.keyboard.press('Escape')
  await expect(panel(window)).toHaveCount(0)
  await expect(composer(window)).toBeFocused()

  // The artifact panel and the browser take turns beside the chat (together they left it a sliver).
  // Beside either, Session details is drawn over the transcript's right side, the card's buttons: closed, it stays closed.
  await closeSessionDetails(window)
  const card = window.locator(`[data-testid="artifact-card"][data-artifact-id="${planId}"][data-artifact-version="1"]`)
  const browser = window.locator('[data-browser-tab-row]')
  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(browser).toBeVisible({ timeout: 30_000 })
  await card.getByRole('button', { name: 'Open Launch plan' }).click()
  await expect(panel(window)).toBeVisible()
  await expect(browser).toHaveCount(0)
  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(browser).toBeVisible({ timeout: 30_000 })
  await expect(panel(window)).toHaveCount(0)
  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(browser).toHaveCount(0)
  // The agent's browser, opened mid-turn over the artifact, gives the artifact back when the turn ends
  await card.getByRole('button', { name: 'Open Launch plan' }).click()
  await expect(panel(window)).toBeVisible()
  await sendWithEnter(window, 'Check the plan in the browser PANEL_BROWSE')
  const allow = window.getByRole('button', { name: 'Yes', exact: true })
  await expect(browser.or(allow).first()).toBeVisible({ timeout: 60_000 })
  if (await allow.isVisible()) await allow.click()
  await expect(browser).toBeVisible({ timeout: 30_000 })
  await expect(panel(window)).toHaveCount(0)
  await expect(transcriptMessage(window, 'Done. The artifact is beside the chat.').last()).toBeVisible({ timeout: 30_000 })
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 30_000 })
  await expect(panel(window)).toBeVisible()
  await expect(panel(window)).toHaveAttribute('data-artifact-id', planId)
  await expect(browser).toHaveCount(0)
  await panel(window).locator('[data-panel-header]').getByRole('button', { name: 'Close creation', exact: true }).click()
  await expect(panel(window)).toHaveCount(0)

  // 4. A card opens the panel (keyboard in the panel); a resize is kept across a reload
  await card.getByRole('button', { name: 'Open Launch plan' }).click()
  await expect(panel(window)).toBeVisible()
  await expect(panel(window).getByTestId('artifact-version-label')).toHaveText('v1 of 2')
  await expect(panel(window).getByTestId('artifact-newer-banner')).toBeVisible()
  await expect(panel(window)).toBeFocused()
  // Reopening the same artifact keeps the person's choice: still no chip
  await expect(chip(window)).toHaveCount(0)
  const edge = panel(window).getByRole('separator', { name: 'Resize the creation panel' })
  await expect(edge).toHaveAttribute('aria-valuenow', '520')
  await drag(window, edge, -100)
  await expect.poll(() => widthOf(panel(window))).toBe(620)
  await window.reload()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 60_000 })
  await expect(card).toBeVisible({ timeout: 60_000 })
  await card.getByRole('button', { name: 'Open Launch plan' }).click()
  await expect.poll(() => widthOf(panel(window))).toBe(620)
  await expect(chip(window)).toHaveText('Looking at: Launch plan v1')

  // Made narrow, no button leaves the header: the less used ones move into its ⋯ menu, Close stays in reach (#1113)
  const header = panel(window).locator('[data-panel-header]')
  const beyond = () => header.evaluate(el => [...el.querySelectorAll('button')]
    .filter(button => button.getBoundingClientRect().right > el.getBoundingClientRect().right + 0.5).map(button => button.getAttribute('aria-label')))
  for (const [to, left] of [[440, 180], [320, 300]] as const) {
    await drag(window, edge, 620 - to)
    await expect.poll(() => widthOf(panel(window))).toBe(to)
    expect(await beyond()).toEqual([])
    await expect(header.getByRole('button', { name: 'Close creation', exact: true })).toBeInViewport({ ratio: 1 })
    await expect(header.getByRole('button', { name: 'Copy', exact: true })).toHaveCount(0)
    await header.getByRole('button', { name: 'More', exact: true }).click()
    for (const name of ['History', 'Copy', 'Download', 'Open in browser']) await expect(window.getByRole('menuitem', { name, exact: true })).toBeVisible()
    await window.keyboard.press('Escape')
    await drag(window, edge, -left)
    await expect.poll(() => widthOf(panel(window))).toBe(620)
  }

  // Open full page: the same artifact at the same version, in the full page view
  const panelText = await panel(window).getByTestId('artifact-view').locator('[data-artifact-theme]').innerText()
  await panel(window).locator('[data-panel-header]').getByRole('button', { name: 'Open full page', exact: true }).click()
  const page = window.locator('[data-testid="artifact-view"][data-surface="viewer"]')
  await expect(page).toHaveAttribute('data-artifact-id', planId)
  await expect(page.getByTestId('artifact-version-label')).toHaveText('v1 of 2')
  expect(await page.locator('[data-artifact-theme]').first().innerText()).toBe(panelText)
  const sessions = await window.evaluate(() => (globalThis as unknown as { electronAPI: { getSessions(): Promise<Array<{ id: string; hidden?: boolean }>> } }).electronAPI.getSessions())
  const sessionId = sessions.find(s => !s.hidden)!.id
  await window.evaluate((route) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route }, bubbles: true }))
  }, `allSessions/session/${sessionId}`)
  await expect(card).toBeVisible({ timeout: 30_000 })
  if (!(await panel(window).isVisible())) await card.getByRole('button', { name: 'Open Launch plan' }).click()

  // 5. In a window 800px wide the panel is a sheet over the transcript (the app's window: the
  // browser opened above made a window of its own)
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find(w => w.isVisible())!.setSize(800, 800) })
  await expect.poll(() => panel(window).evaluate(el => getComputedStyle(el).position)).toBe('absolute')
  const sheet = await panel(window).evaluate((el) => {
    const row = el.parentElement!.getBoundingClientRect()
    const box = el.getBoundingClientRect()
    return { right: Math.round(row.right - box.right), overlaps: box.left < row.right && box.width < row.width }
  })
  expect(sheet).toEqual({ right: 0, overlaps: true })
  await shot(window, 'art22-panel-sheet-800')
  expect(running.pageErrors).toEqual([])
})
