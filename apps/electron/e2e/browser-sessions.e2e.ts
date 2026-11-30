/**
 * BRW-02 (issue #128): named browser sessions and the session bar.
 *
 * The agent opens two browser sessions in one task ("main" and "other"); a cookie set in one is not
 * seen in the other. The Browser panel's session picker lists "Your browsing" and each task
 * session, with the status of the one on screen. Closing a session from the panel ends it, and the
 * agent's next call on it starts a new one with the "starts over" note.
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

/** Cookies stored for the test site in each browser instance's own partition, read in the main process. */
async function cookiesByInstance(app: ElectronApplication): Promise<Record<string, string[]>> {
  return app.evaluate(async ({ webContents }) => {
    const out: Record<string, string[]> = {}
    for (const wc of webContents.getAllWebContents()) {
      if (wc.getType() !== 'browserView' || !wc.getURL().startsWith('http')) continue
      const cookies = await wc.session.cookies.get({})
      out[wc.getURL()] = cookies.map(c => `${c.name}=${c.value}`)
    }
    return out
  })
}

function sessionBar(window: Page) {
  return window.locator('[data-browser-session-bar]')
}

test('two sessions of a task keep separate cookies; the panel lists them and closing one makes the next call start over (BRW-02)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const home = `${site.allowedOrigin}/home`
  const page = `${site.allowedOrigin}/page`
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      // The app requires the browser guide to be read before the first browser_tool call.
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', home] } },
      { toolPattern: /browser_tool$/, arguments: { command: ['evaluate', 'document.cookie = "who=main; path=/"; document.cookie'] } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', page], session: 'other' } },
      { toolPattern: /browser_tool$/, arguments: { command: ['evaluate', '"cookies:[" + document.cookie + "]"'], session: 'other' } },
      { reply: 'Both sessions are open.' },
      // The user closed "other" in the panel; the agent uses it again
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', page], session: 'other' } },
    ],
    finalReply: 'Done again.',
  })

  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  // An instruction: a question's turn asks before each browser step outside a testing mode (smart intent detection)
  await sendMessage(window, 'Open the page signed in and in a fresh browser')
  await expect(window.getByText('Both sessions are open.').first()).toBeVisible({ timeout: 90_000 })

  // The cookie "main" set is not seen by "other"
  expect(llm.toolResult(2)).toContain('who=main')
  expect(llm.toolResult(4)).toContain('cookies:[]')
  expect(llm.toolResult(4)).not.toContain('who=main')
  const cookies = await cookiesByInstance(app)
  expect(cookies[home]).toContain('who=main')
  expect(cookies[page]).toEqual([])

  // The chat's Browser panel: its picker lists every session
  const picker = window.getByLabel('Browser session')
  if (!(await picker.isVisible())) await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(picker).toBeVisible()
  await expect(picker.locator('option')).toHaveText(['Your browsing', 'Task', 'Task · other'])
  // The turn is over: the agent's session on screen is idle
  await picker.selectOption({ label: 'Task · other' })
  await expect(sessionBar(window).getByRole('status')).toHaveText("The agent's session. Nothing is running now.")
  // Your browsing is the user's own tab (opened on first pick), with no agent status
  await picker.selectOption({ label: 'Your browsing' })
  await expect(sessionBar(window).getByRole('status')).toHaveText('')
  await expect(sessionBar(window).getByRole('button', { name: 'Close this session' })).toHaveCount(0)

  // Close "other" from the panel: it leaves the picker and its browser is gone
  await picker.selectOption({ label: 'Task · other' })
  await sessionBar(window).getByRole('button', { name: 'Close this session' }).click()
  await expect(picker.locator('option')).toHaveText(['Your browsing', 'Task'])
  await expect.poll(async () => Object.keys(await cookiesByInstance(app))).not.toContain(page)

  // The agent's next call on it starts a new, empty session and is told so
  // Session details becomes an overlay beside the browser; close it before typing in the chat.
  const details = window.locator('[data-session-details="overlay"]')
  if (await details.isVisible()) await details.getByRole('button', { name: 'Close session details', exact: true }).click()
  await sendMessage(window, 'Open the page again in the other session')
  await expect.poll(() => llm!.toolResult(6), { timeout: 90_000 }).toBeDefined()
  expect(llm.toolResult(6)?.startsWith('The user closed session "other" in the Browser panel; this call starts it again, empty.\n\n')).toBe(true)
  expect(llm.toolResult(6)).toContain(page)
  await expect(window.getByText('Done again.').first()).toBeVisible({ timeout: 60_000 })
  await expect(picker.locator('option')).toHaveText(['Your browsing', 'Task', 'Task · other'])
  expect(pageErrors).toEqual([])
})

test('in the narrowest Browser panel the tab name and every button stay on screen (BRW02-025)', async ({ launch, profile }) => {
  site = await startSiteServer()
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', `${site.allowedOrigin}/home`] } },
    ],
    finalReply: 'Opened.',
  })
  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await sendMessage(window, 'Open the home page')
  await expect.poll(() => llm!.toolResult(1), { timeout: 60_000 }).toBeDefined()
  await expect(sessionBar(window)).toBeVisible()

  // The app's smallest window: the panel is at its narrowest
  await app.evaluate(({ BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows().find(w => w.isVisible() && !w.webContents.getURL().includes('browser-toolbar'))
    main?.setSize(800, 760)
  })
  await expect.poll(() => window.evaluate(() => innerWidth)).toBeLessThanOrEqual(800)

  const row = window.getByRole('tablist', { name: 'Browser panel' }).locator('..')
  await expect(row.getByRole('tab', { selected: true })).toBeVisible()
  const panel = (await row.boundingBox())!
  const tab = (await row.getByRole('tab', { selected: true }).locator('span').first().boundingBox())!
  expect(tab.width).toBeGreaterThan(20)
  for (const button of await row.getByRole('button').all()) {
    if (!(await button.isVisible())) continue
    const box = (await button.boundingBox())!
    expect(box.x, await button.getAttribute('aria-label') ?? '').toBeGreaterThanOrEqual(panel.x)
    expect(box.x + box.width, await button.getAttribute('aria-label') ?? '').toBeLessThanOrEqual(panel.x + panel.width + 0.5)
  }
  await expect(row.getByRole('button', { name: 'Close Browser panel' })).toBeInViewport({ ratio: 1 })
  expect(pageErrors).toEqual([])
})
