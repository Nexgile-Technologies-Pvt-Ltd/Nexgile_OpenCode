/**
 * BRW-13 (issue #139): Open window, Show window and Bring back, and what the agent does in the
 * browser, as in the Coding Agent.
 *
 * - Open window moves the panel's session to its own browser window; the Browser panel keeps it as
 *   "In a browser window" with Show window and Bring back. The window's own menu has Bring back
 *   and Close Window Entirely. Bring back puts it back in the panel, and its cookies stay.
 * - With "Show what the agent does in the browser" on (the default), each click of the agent
 *   draws its pointer and a ripple on the page.
 */
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel, startNewSession } from './support/chat'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { startScriptedLlmServer, type ScriptedLlmServer } from './support/scripted-llm-server'
import { startSiteServer, type SiteServer } from './support/site-server'

let fake: FakeLlmServer | undefined
let llm: ScriptedLlmServer | undefined
let site: SiteServer | undefined

test.afterEach(async () => {
  await fake?.close()
  await llm?.close()
  await site?.close()
  fake = undefined
  llm = undefined
  site = undefined
})

/** The app's windows visible now (by id). */
async function visibleWindowIds(app: ElectronApplication): Promise<number[]> {
  return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => w.isVisible()).map(w => w.id))
}

/** Visible windows other than the app's own (`appWindows`). */
async function visibleBrowserWindows(app: ElectronApplication, appWindows: number[]): Promise<number> {
  return (await visibleWindowIds(app)).filter(id => !appWindows.includes(id)).length
}

/** The toolbar page of a browser window (its menu has Bring back and Close Window Entirely). */
async function toolbarPage(app: ElectronApplication): Promise<Page> {
  let found: Page | undefined
  await expect.poll(() => {
    found = app.windows().find(p => p.url().includes('browser-toolbar.html'))
    return !!found
  }, { timeout: 15_000 }).toBe(true)
  return found!
}

test('Open window moves a session to its own window; Show window and Bring back, from the panel and the window (BRW-13)', async ({ launch }) => {
  test.setTimeout(180_000)
  fake = await startFakeLlmServer({ reply: 'ok' })
  const { app, window, pageErrors } = await launch()
  await setUpFakeModel(window, fake)
  await startNewSession(window)

  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  const tabs = window.getByRole('tablist', { name: 'Browser panel' })
  await expect(tabs).toBeVisible()
  await expect(tabs.getByRole('tab')).toHaveCount(1)
  const appWindows = await visibleWindowIds(app)
  expect(await visibleBrowserWindows(app, appWindows)).toBe(0)

  // Open window: the tab leaves the panel for a window of its own; the panel says where it is
  await window.getByRole('button', { name: 'Open window', exact: true }).click()
  const inWindow = window.locator('[data-browser-in-window]')
  await expect(inWindow).toHaveCount(1)
  await expect(inWindow).toContainText('In a browser window')
  await expect(inWindow.getByRole('button', { name: 'Show window' })).toHaveAttribute('title', "Bring this session's browser window to the front.")
  await expect(inWindow.getByRole('button', { name: 'Bring back' })).toHaveAttribute('title', 'Move this session back into the Browser panel. Its cookies and sign-ins stay.')
  await expect.poll(() => visibleBrowserWindows(app, appWindows)).toBe(1)

  // Closing and opening the panel again leaves it in its window
  await window.getByRole('button', { name: 'Close Browser panel', exact: true }).click()
  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(inWindow).toHaveCount(1)
  await expect.poll(() => visibleBrowserWindows(app, appWindows)).toBe(1)

  // Show window brings a hidden window back
  await app.evaluate(({ BrowserWindow }, keep) => {
    for (const w of BrowserWindow.getAllWindows()) if (!keep.includes(w.id) && w.isVisible()) w.hide()
  }, appWindows)
  await expect.poll(() => visibleBrowserWindows(app, appWindows)).toBe(0)
  await inWindow.getByRole('button', { name: 'Show window' }).click()
  await expect.poll(() => visibleBrowserWindows(app, appWindows)).toBe(1)

  // Bring back from the panel: a tab again, and the window goes away
  await inWindow.getByRole('button', { name: 'Bring back' }).click()
  await expect(inWindow).toHaveCount(0)
  await expect(tabs.getByRole('tab')).toHaveCount(1)
  await expect.poll(() => visibleBrowserWindows(app, appWindows)).toBe(0)

  // Bring back from the window's own menu, which keeps Close Window Entirely
  await window.getByRole('button', { name: 'Open window', exact: true }).click()
  await expect(inWindow).toHaveCount(1)
  await expect.poll(() => visibleBrowserWindows(app, appWindows)).toBe(1)
  const toolbar = await toolbarPage(app)
  await toolbar.getByRole('button', { name: 'Browser window options' }).click()
  await expect(toolbar.getByRole('menuitem', { name: 'Close Window Entirely' })).toBeVisible()
  await expect(toolbar.getByRole('menuitem', { name: 'Hide Window' })).toHaveCount(0)
  await toolbar.getByRole('menuitem', { name: 'Bring back' }).click()
  await expect(inWindow).toHaveCount(0)
  await expect(tabs.getByRole('tab')).toHaveCount(1)
  await expect.poll(() => visibleBrowserWindows(app, appWindows)).toBe(0)

  expect(pageErrors).toEqual([])
})

test('with "Show what the agent does in the browser" on, each click of the agent shows its pointer and a ripple (BRW-13)', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  site = await startSiteServer()
  const items = `${site.allowedOrigin}/items`
  const MODEL = 'fake-model'
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      // The app requires the browser guide to be read before the first browser_tool call.
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', items] } },
      { toolPattern: /browser_tool$/, arguments: { command: 'click-at 120 115' } },
      { toolPattern: /browser_tool$/, arguments: { command: 'click-at 120 165' } },
      { toolPattern: /browser_tool$/, arguments: { command: 'click-at 60 215' } },
    ],
    finalReply: 'Clicked three times.',
  })

  const { app, window, pageErrors } = await launch()
  // Every script the main process runs in the browsers' overlays, as drawn
  await app.evaluate(({ webContents }) => {
    const g = globalThis as unknown as { __overlayScripts?: string[] }
    g.__overlayScripts = []
    const proto = Object.getPrototypeOf(webContents.getAllWebContents()[0]!) as { executeJavaScript: (code: string, ...rest: unknown[]) => Promise<unknown> }
    const original = proto.executeJavaScript
    proto.executeJavaScript = function (this: unknown, code: string, ...rest: unknown[]) {
      if (typeof code === 'string' && code.includes('agent-pointer')) g.__overlayScripts!.push(code)
      return original.call(this, code, ...rest)
    }
  })
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await sendMessage(window, 'Press the buttons on the items page')
  await expect.poll(() => llm!.toolResult(4), { timeout: 90_000 }).toBeDefined()
  await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0, { timeout: 60_000 })

  const drawn = await app.evaluate(() => (globalThis as unknown as { __overlayScripts: string[] }).__overlayScripts)
  const clicks = drawn.filter(script => script.includes('"click":true'))
  // One pointer and ripple per click, at the place clicked
  expect(clicks.length).toBe(3)
  expect(clicks[0]).toContain('"point":{"x":120,"y":115}')
  expect(clicks[1]).toContain('"point":{"x":120,"y":165}')
  expect(clicks[2]).toContain('"point":{"x":60,"y":215}')
  for (const script of clicks) expect(script).toContain('agent-ripple')
  // The clicks did happen
  expect(llm.toolResult(2)).toBeDefined()
  expect(pageErrors).toEqual([])
})
