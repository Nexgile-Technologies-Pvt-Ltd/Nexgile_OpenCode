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
import { execFileSync, spawnSync } from 'node:child_process'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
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

test('the expanded browser address field fills the row after the navigation buttons', async ({ launch }) => {
  fake = await startFakeLlmServer({ reply: 'ok' })
  const { app, window } = await launch()
  const host = await app.browserWindow(window)
  await host.evaluate(win => win.setContentSize(1500, 850))
  await setUpFakeModel(window, fake)
  await startNewSession(window)
  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await window.locator('[data-browser-tab-row]').getByRole('button', { name: 'Expand', exact: true }).click()

  // The URL field lives in the native toolbar view, separate from the chat renderer.
  await expect.poll(() => host.evaluate(async (win: Electron.BrowserWindow) => {
    const toolbar = win.getBrowserViews().find(view => view.webContents.getURL().includes('browser-toolbar.html'))
    if (!toolbar) return false
    return toolbar.webContents.executeJavaScript(`(() => {
      const forward = document.querySelector('button[aria-label="Forward"]')?.getBoundingClientRect()
      const field = document.querySelector('input')?.getBoundingClientRect()
      return innerWidth > 800 && forward && field &&
        field.left >= forward.right && field.left - forward.right < 50 && innerWidth - field.right < 20
    })()`)
  })).toBe(true)
})

/**
 * A tab's close button: beside the `tab` element, in the tab's box (WEB-08: a tab may not hold a control, so the
 * button is the mouse's, hidden from assistive tech and the Tab order).
 */
function closeButtonOf(tab: Locator): Locator {
  return tab.locator('xpath=..').locator('.browser-tab-close')
}

/**
 * Puts the system's pointer on `target`, where the test's mouse is about to click, as a person's pointer is. On Linux
 * (X11, xvfb on CI) the pointer otherwise stays at the screen's centre, over the app's window, and Chromium moves the
 * page's hover to it whenever the window's native views change (choosing a browser tab docks its page), so the hover
 * the click left on the tab would end up on whatever is at the centre. Uses xdotool (installed on CI for
 * computer-use.e2e.ts); macOS and Windows keep the hover where the test's mouse is.
 */
async function pointerOn(app: ElectronApplication, window: Page, target: Locator): Promise<void> {
  if (process.platform !== 'linux' || !process.env.DISPLAY) return
  const box = (await target.boundingBox())!
  const host = await app.browserWindow(window)
  const { x, y, zoom } = await host.evaluate((win: Electron.BrowserWindow) => ({ ...win.getContentBounds(), zoom: win.webContents.getZoomFactor() }))
  const at = [x + (box.x + box.width / 2) * zoom, y + (box.y + box.height / 2) * zoom].map(n => String(Math.round(n)))
  // Not `mousemove --sync`: it can wait forever (it once timed out here when a repeat of the test found the pointer
  // already there). Move, then wait until X reports the pointer at the spot.
  const where = () => execFileSync('xdotool', ['getmouselocation', '--shell'], { encoding: 'utf8', timeout: 5_000 })
  try {
    execFileSync('xdotool', ['mousemove', ...at], { timeout: 5_000 })
    await expect.poll(() => /X=(\d+)\s+Y=(\d+)/.exec(where())?.slice(1, 3), { timeout: 5_000 }).toEqual(at)
  } catch (error) {
    throw new Error(`xdotool could not move the pointer (this test needs it on Linux with X11): ${String(error)}`)
  }
}

test('browser tabs shrink from titles to icons without scrolling and close inside their own tab', async ({ launch }) => {
  fake = await startFakeLlmServer({ reply: 'ok' })
  const { app, window } = await launch()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 800))
  await setUpFakeModel(window, fake)
  await startNewSession(window)
  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  const strip = window.getByRole('tablist', { name: 'Browser panel' })
  const tabs = strip.getByRole('tab')
  await expect(tabs).toHaveCount(1)
  await expect(tabs.first().getByText('New tab', { exact: true })).toBeVisible()
  // In a narrow panel the tabs have a row of their own, about 400 px wide: a tab of eight is under the 56 px of a title
  for (let count = 2; count <= 8; count++) {
    await window.getByRole('button', { name: 'New tab', exact: true }).click()
    await expect(tabs).toHaveCount(count)
  }

  await expect(tabs.first().getByText('New tab', { exact: true })).toBeHidden()
  expect(await strip.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  const stripBounds = (await strip.boundingBox())!
  for (const tab of await tabs.all()) {
    const bounds = (await tab.boundingBox())!
    expect(bounds.x).toBeGreaterThanOrEqual(stripBounds.x - 0.5)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(stripBounds.x + stripBounds.width + 0.5)
    const close = (await closeButtonOf(tab).boundingBox())!
    expect(close.x).toBeGreaterThanOrEqual(bounds.x)
    expect(close.x + close.width).toBeLessThanOrEqual(bounds.x + bounds.width + 0.5)
  }

  const middle = tabs.nth(2)
  const closedTab = await middle.elementHandle()
  // Selected and under the pointer, the compact tab offers Close where its icon was
  await pointerOn(app, window, middle)
  await middle.click()
  await expect(middle).toHaveAttribute('aria-selected', 'true')
  const closeMiddle = closeButtonOf(middle)
  await expect(closeMiddle).toHaveCSS('opacity', '1')
  await strip.screenshot({ path: test.info().outputPath('compact-tabs.png') })
  // The pointer goes back on the tab's box first (it holds the caption and Close): on Windows the hover was gone by
  // the click (CI run 48431981712), so the click's hit test found the tab's icon where Close shows and waited 30 s
  await middle.locator('xpath=..').hover()
  await closeMiddle.click()
  await expect(tabs).toHaveCount(7)
  expect(await closedTab!.evaluate(el => el.isConnected)).toBe(false)
  await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true')

  // The keyboard closes the focused tab with Delete (the close button is the mouse's)
  await tabs.last().click()
  await expect(tabs.last()).toHaveAttribute('aria-keyshortcuts', 'Delete')
  await tabs.last().press('Delete')
  await expect(tabs).toHaveCount(6)
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
  await expect(tabs.last()).toBeFocused()
  await window.locator('[data-browser-tab-row]').getByRole('button', { name: 'Expand', exact: true }).click()
  await expect(tabs.first().getByText('New tab', { exact: true })).toBeVisible()
  await strip.screenshot({ path: test.info().outputPath('tabs-with-titles.png') })
})

test('chat web links open beside the conversation and the More menu keeps the page visible', async ({ launch }) => {
  site = await startSiteServer()
  const url = `${site.allowedOrigin}/home`
  fake = await startFakeLlmServer({ reply: `Visit [the test page](${url}).` })
  const { app, window } = await launch()
  await setUpFakeModel(window, fake)
  await startNewSession(window)
  await sendMessage(window, `Show me ${url}`)
  const replyLink = window.getByRole('link', { name: 'the test page', exact: true })
  await expect(replyLink).toBeVisible()

  await app.evaluate(({ shell }) => {
    const urls: string[] = []
    Object.assign(globalThis, { externalUrls: urls })
    shell.openExternal = async url => { urls.push(url) }
  })
  const externalUrls = () => app.evaluate(() => (globalThis as typeof globalThis & { externalUrls: string[] }).externalUrls)
  // Cmd+click on macOS (Ctrl+click there is a right click)
  await replyLink.click({ modifiers: ['ControlOrMeta'] })
  await expect.poll(externalUrls).toEqual([url])
  const strip = window.getByRole('tablist', { name: 'Browser panel' })
  await expect(strip).toBeHidden()
  await window.locator(`a[href="${url}"]`).first().click()
  await expect(strip).toBeVisible()
  const pageBounds = () => app.evaluate(({ BrowserWindow }, url) => {
    const page = BrowserWindow.getAllWindows().filter(w => w.isVisible())
      .flatMap(w => w.getBrowserViews()).find(v => v.webContents.getURL() === url)
    return page?.getBounds()
  }, url)
  await expect.poll(async () => (await pageBounds())?.height ?? 0).toBeGreaterThan(50)
  const before = await pageBounds()
  await app.evaluate(({ Menu }) => {
    const popup = Menu.prototype.popup
    Menu.prototype.popup = function (options) {
      Menu.prototype.popup = popup
      Object.assign(globalThis, { reloadFromPanelMenu: () => {
        const reload = this.items.find(item => item.label === 'Reload')!
        reload.click()
        this.closePopup(options?.window)
      } })
      popup.call(this, options)
    }
  })
  const more = window.locator('[data-browser-tab-row]').getByRole('button', { name: 'More', exact: true })
  await more.click()
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(() => app.evaluate(() => 'reloadFromPanelMenu' in globalThis)).toBe(true)
  expect(await pageBounds()).toEqual(before)
  const visits = () => site!.requests.filter(request => request.endsWith(' /home')).length
  const visitsBeforeReload = visits()
  await app.evaluate(() => (globalThis as typeof globalThis & { reloadFromPanelMenu: () => void }).reloadFromPanelMenu())
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(visits).toBeGreaterThan(visitsBeforeReload)
  expect(await externalUrls()).toEqual([url])
})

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

/**
 * Linux with no window manager running (xvfb alone, as the CI job runs it). On X11 the window manager is what
 * maximizes a window: without one `maximize()` changes nothing and `isMaximized()` stays false. A real Linux desktop
 * always runs one.
 */
function linuxWithoutWindowManager(): boolean {
  if (process.platform !== 'linux') return false
  const check = spawnSync('xprop', ['-root', '_NET_SUPPORTING_WM_CHECK'], { encoding: 'utf8' })
  return check.status !== 0 || !/window id/.test(check.stdout ?? '')
}

test("Open window: maximized, restored or resized, the window's toolbar and page fill it (BRW-13)", async ({ launch }) => {
  // Quarantined on Linux without a window manager (FND-02 #392, agreed with Dubey on 2 Dec 2026): it runs once the
  // Linux job starts one (openbox under xvfb), and passes there and on Windows. Owner: #564.
  test.fixme(linuxWithoutWindowManager(), 'maximizing needs a window manager on Linux (#564)')
  test.setTimeout(180_000)
  fake = await startFakeLlmServer({ reply: 'ok' })
  const { app, window, pageErrors } = await launch()
  await setUpFakeModel(window, fake)
  await startNewSession(window)
  const appWindows = await visibleWindowIds(app)

  // Shown in the panel first, then in a window of its own
  await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(window.getByRole('tablist', { name: 'Browser panel' }).getByRole('tab')).toHaveCount(1)
  await window.getByRole('button', { name: 'Open window', exact: true }).click()
  await expect.poll(() => visibleBrowserWindows(app, appWindows)).toBe(1)

  /** Where the window's toolbar and page miss its content area (none when they fill it). */
  const misfit = () => app.evaluate(({ BrowserWindow }, keep) => {
    const win = BrowserWindow.getAllWindows().find(w => !keep.includes(w.id) && w.isVisible())
    if (!win) return ['no window']
    const [width, height] = win.getContentSize()
    const views = win.getBrowserViews()
    const toolbar = views.find(v => v.webContents.getURL().includes('browser-toolbar.html'))?.getBounds()
    const page = views.find(v => v.webContents.getURL().includes('browser-empty-state'))?.getBounds()
    if (!toolbar || !page) return ['no views']
    const window = `window ${width}×${height}`
    return [
      toolbar.x !== 0 || toolbar.width !== width ? `${window}, toolbar ${JSON.stringify(toolbar)}` : '',
      page.x !== 0 || page.width !== width || page.y !== 48 || page.y + page.height !== height ? `${window}, page ${JSON.stringify(page)}` : '',
    ].filter(Boolean)
  }, appWindows)
  const browserWindow = (op: 'maximize' | 'unmaximize' | 'resize') => app.evaluate(({ BrowserWindow }, { keep, op }) => {
    const win = BrowserWindow.getAllWindows().find(w => !keep.includes(w.id) && w.isVisible())!
    if (op === 'maximize') win.maximize()
    else if (op === 'unmaximize') win.unmaximize()
    else win.setSize(900, 640)
  }, { keep: appWindows, op })

  // The toolbar's close button (its window menu) stays inside the window, at its right edge
  const toolbar = await toolbarPage(app)
  const closeButtonGap = async () => {
    const width = await app.evaluate(({ BrowserWindow }, keep) =>
      BrowserWindow.getAllWindows().find(w => !keep.includes(w.id) && w.isVisible())?.getContentSize()[0] ?? 0, appWindows)
    const right = await toolbar.evaluate(() => document.querySelector('button[aria-label="Browser window options"]')?.getBoundingClientRect().right ?? Infinity)
    return width - right
  }
  const fits = async () => {
    await expect.poll(misfit).toEqual([])
    await expect.poll(closeButtonGap).toBeGreaterThan(0)
    expect(await closeButtonGap()).toBeLessThan(40)
  }

  // It opens full: maximized, filling the screen
  const maximized = () => app.evaluate(({ BrowserWindow }, keep) => BrowserWindow.getAllWindows().some(w => !keep.includes(w.id) && w.isVisible() && w.isMaximized()), appWindows)
  await expect.poll(maximized).toBe(true)
  await fits()
  await toolbar.screenshot({ path: test.info().outputPath('maximized-toolbar.png') })
  await browserWindow('unmaximize')
  await fits()
  await browserWindow('resize')
  await fits()
  await browserWindow('maximize')
  await expect.poll(maximized).toBe(true)
  await fits()
  // Back in the panel and out again: full again, its views the window's size
  await window.locator('[data-browser-in-window]').getByRole('button', { name: 'Bring back' }).click()
  await expect.poll(() => visibleBrowserWindows(app, appWindows)).toBe(0)
  await browserWindow('unmaximize').catch(() => {})
  await window.getByRole('button', { name: 'Open window', exact: true }).click()
  await expect.poll(() => visibleBrowserWindows(app, appWindows)).toBe(1)
  await expect.poll(maximized).toBe(true)
  await fits()
  expect(pageErrors).toEqual([])
})
