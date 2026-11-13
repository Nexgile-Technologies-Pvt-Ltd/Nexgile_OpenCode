/**
 * BRW-13 (issue #139): Open window, Show window and Bring back, and what the agent does in the
 * browser, as in the Coding Agent.
 *
 * - Open window moves the panel's session to its own browser window; the Browser panel keeps it as
 *   "In a browser window" with Show window and Bring back. The window's own menu has Bring back
 *   and Close Window Entirely. Bring back puts it back in the panel, and its cookies stay.
 * - With "Show what the agent does in the browser" on (the default), each click of the agent
 *   draws its pointer and a ripple on the page.
 * - One of the agent's sessions in its own window says who drives it (the agent working, nothing
 *   running, the user with control and the call the agent waits to make). Touching the window
 *   takes the session over, as Take over does.
 */
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel, startNewSession } from './support/chat'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { pickMode, sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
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
  await window.getByRole('button', { name: 'Open window', exact: true }).hover()
  await expect(window.getByRole('tooltip')).toContainText('The panel keeps showing it. Touching the window takes it over.')
  await window.mouse.move(0, 0)
  const appWindows = await visibleWindowIds(app)
  expect(await visibleBrowserWindows(app, appWindows)).toBe(0)

  // Open window: the tab leaves the panel for a window of its own; the panel says where it is
  await window.getByRole('button', { name: 'Open window', exact: true }).click()
  const inWindow = window.locator('[data-browser-in-window]')
  await expect(inWindow).toHaveCount(1)
  // The chat's browser, with nothing running, says to touch the window; the hints are the Coding Agent's
  await expect(inWindow.locator('[data-browser-in-window-status]')).toHaveText(' · In a browser window. Nothing is running now; touch the window to take over.')
  await expect(inWindow.getByRole('button', { name: 'Show window' })).toHaveAttribute('title', "Bring the session's browser window to the front.")
  await expect(inWindow.getByRole('button', { name: 'Bring back' })).toHaveAttribute('title', 'Close the browser window and keep the session here, with its cookies and sign-ins.')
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
  await pickMode(window, 'tester')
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

/** Press in the browser window that shows `origin`: on its page, or on the agent's overlay over it. */
async function touchBrowserWindow(app: ElectronApplication, origin: string, where: 'page' | 'overlay'): Promise<boolean> {
  return app.evaluate(({ BrowserWindow }, { origin, where }) => {
    for (const w of BrowserWindow.getAllWindows()) {
      const views = w.getBrowserViews()
      const page = views.find(v => v.webContents.getURL().startsWith(origin))
      if (!page) continue
      const target = where === 'page' ? page : views.find(v => v.webContents.getURL().startsWith('data:text/html'))
      if (!target) return false
      target.webContents.sendInputEvent({ type: 'mouseDown', x: 40, y: 40, button: 'left', clickCount: 1 })
      target.webContents.sendInputEvent({ type: 'mouseUp', x: 40, y: 40, button: 'left', clickCount: 1 })
      return true
    }
    return false
  }, { origin, where })
}

test("an agent session in its own window says who drives it; touching the window takes it over (BRW-13)", async ({ launch, profile }) => {
  test.setTimeout(240_000)
  site = await startSiteServer()
  const items = `${site.allowedOrigin}/items`
  const MODEL = 'fake-model'
  let running: { app: ElectronApplication; window: Page } | undefined
  const row = () => running!.window.locator('[data-browser-in-window]')
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', items] } },
      {
        // A call in the window: the agent works there (it waits for text that never comes)
        toolPattern: /browser_tool$/,
        arguments: { command: 'wait text NeverOnThisPage 3000' },
        // Between the agent's calls: move its session to a window of its own
        before: async () => {
          const { window } = running!
          // The panel opened by itself when the agent took control of its browser
          await expect(window.locator('[data-browser-session-bar]')).toBeVisible()
          await window.getByRole('button', { name: 'Open window', exact: true }).click()
          await expect(row()).toHaveCount(1)
          // Between its calls the agent keeps control of the session until its turn ends
          await expect(row()).toHaveAttribute('data-driver', 'agent')
        },
      },
      {
        toolPattern: /browser_tool$/,
        arguments: { command: 'click-at 120 115' },
        // Before this call the agent still works in its window; touching the window takes the session
        // over. (Touched here, between its calls: the row says "agent" during a call and between calls
        // alike, so the test could not tell when a call runs, and one started after the touch waits.)
        before: async () => {
          const { app } = running!
          await expect(row()).toHaveAttribute('data-driver', 'agent')
          await expect(row().locator('[data-browser-in-window-status]')).toHaveText(' · In a browser window. The agent is working…')
          expect(await touchBrowserWindow(app, site!.allowedOrigin, 'overlay')).toBe(true)
          await expect(row()).toHaveAttribute('data-driver', 'user')
          await expect(row().locator('[data-browser-in-window-status]')).toHaveText(/^ · In a browser window\. You have control; the agent waits /)
        },
      },
    ],
    finalReply: 'Clicked.',
  })

  const launched = await launch()
  running = launched
  const { app, window, pageErrors } = launched
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await pickMode(window, 'tester')
  await sendMessage(window, 'Press the first button on the items page')

  // The agent's next call waits for the session back, and the panel names it
  await expect(row().locator('[data-browser-in-window-status]')).toHaveText(' · In a browser window. You have control; the agent waits to click a point in the browser (120 115). Give it back, or send it a message.', { timeout: 90_000 })
  expect(llm.toolResult(3)).toBeUndefined()

  // Back in the panel, the session bar says the same and Give back lets the call run
  await row().getByRole('button', { name: 'Bring back' }).click()
  const bar = window.locator('[data-browser-session-bar]')
  await expect(bar).toHaveAttribute('data-driver', 'user')
  await expect(bar).toContainText('You have control. The agent waits to click a point in the browser (120 115): give it back, or send it a message.')
  await bar.getByRole('button', { name: 'Give back' }).click()
  await expect.poll(() => llm!.toolResult(3), { timeout: 60_000 }).toBeDefined()
  await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0, { timeout: 60_000 })

  // Nothing running: the window says to touch it, and touching it takes the session over
  await window.getByRole('button', { name: 'Open window', exact: true }).click()
  await expect(row()).toHaveAttribute('data-driver', 'idle')
  await expect(row().locator('[data-browser-in-window-status]')).toHaveText(' · In a browser window. Nothing is running now; touch the window to take over.')
  expect(await touchBrowserWindow(app, site.allowedOrigin, 'page')).toBe(true)
  await expect(row()).toHaveAttribute('data-driver', 'user')
  await expect(row().locator('[data-browser-in-window-status]')).toHaveText(' · In a browser window. You have control; the agent waits until you give it back or send it a message.')

  expect(pageErrors).toEqual([])
})

test('with the inline Browser panel off, a session the agent opens shows in its own window and the panel keeps its row (BRW-13)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const home = `${site.allowedOrigin}/home`
  llm = await startScriptedLlmServer({
    model: 'fake-model',
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', home] } },
      { toolPattern: /browser_tool$/, arguments: { command: ['snapshot'] } },
    ],
    finalReply: 'Opened in its window.',
  })
  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, 'fake-model')
  await window.evaluate(async () => {
    const api = (globalThis as any).electronAPI
    const state = await api.browserSettings.get()
    await api.browserSettings.set({ settings: { ...state.settings, inlinePanel: false } })
  })
  const appWindows = await visibleWindowIds(app)
  await sendMessage(window, 'Open the home page')
  await expect.poll(() => llm!.toolResult(2), { timeout: 60_000 }).toBeDefined()

  // Its own window, showing the page
  await expect.poll(() => visibleBrowserWindows(app, appWindows), { timeout: 15_000 }).toBe(1)
  const urls = await app.evaluate(({ BrowserWindow }, keep) => BrowserWindow.getAllWindows()
    .filter(w => !keep.includes(w.id) && w.isVisible())
    .flatMap(w => w.getBrowserViews().map(v => v.webContents.getURL())), appWindows)
  expect(urls).toContain(home)

  // The chat's Browser panel lists it as in a browser window, with Show window and Bring back
  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  const inWindow = window.locator('[data-browser-in-window]')
  await expect(inWindow).toHaveCount(1)
  await expect(inWindow.getByRole('button', { name: 'Show window' })).toBeVisible()
  await expect(window.getByText('Opened in its window.').first()).toBeVisible({ timeout: 60_000 })
  expect(pageErrors).toEqual([])
})
