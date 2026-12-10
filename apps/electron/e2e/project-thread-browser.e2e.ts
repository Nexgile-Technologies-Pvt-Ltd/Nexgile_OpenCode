/**
 * A thread's browser in its pane on the project page: at the right of the thread's chat.
 *
 * The thread's agent opens a page. Its Browser opens at the right of the thread's chat, the full
 * height of the pane, with the thread's "Done when" and chat box at its left: the project chat,
 * then the thread's chat, then the Browser. The pane widens for both and the project chat keeps
 * its least. Where the window has no room for all
 * three (1100px), the thread fills the page until the person goes Back to project (the Browser then
 * above the thread's chat). The page drawn over the Browser follows its place, a drag of the
 * panel's edge too, and closing the Browser gives the panel its usual width back.
 *
 * THREAD_BROWSER_SCREENSHOTS=<dir> keeps a screenshot of each step (the window as drawn, the
 * Browser's page with it, where the X display can be read).
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { startSiteServer, type SiteServer } from './support/site-server'
import { startThreadsWithoutAsking } from './support/project-page'

// A long title: its card, and the line of the message it writes, must fit the project chat's column
const LONG_TITLE = 'Check the site end to end, with the React frontend and the Python backend'
const DONE_WHEN = ['The home page loads', 'The ticket list shows', 'A README explains how to run it']
let llm: FakeLlmServer
let site: SiteServer
let docsPath = ''

// A path with no space to break at, in the coordinator's reply: it must wrap in the project chat's column
const LONG_PATH = 'C:\\Users\\Administrator\\Desktop\\Demo_2\\reports\\TEST-REPORT-react-frontend-python-backend-2026-11-13.md'

function coordinator(body: any, startThread: string): FakeTurn {
  const tools = (body.messages ?? []).filter((m: any) => m.role === 'tool').length
  if (lastMessageRole(body) === 'tool' && tools === 1) return { content: `Started a thread; its report goes to ${LONG_PATH}` }
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  if (at >= 0 && text.slice(at).includes('Check the site')) {
    return { toolCalls: [{ name: startThread, arguments: { title: LONG_TITLE, task: 'Open the home page and check it.', done_when: DONE_WHEN } }] }
  }
  return { content: 'NO_REPLY' }
}

/** The thread: reads the browser guide, opens a page, then keeps working a while. */
function thread(body: any): FakeTurn {
  const tools = (body.messages ?? []).filter((m: any) => m.role === 'tool').length
  if (tools === 0) return { content: 'Opening the site.', toolCalls: [{ name: offeredToolName(body, /^read$/i)!, arguments: { path: docsPath } }] }
  if (tools === 1) return { toolCalls: [{ name: offeredToolName(body, /browser_tool$/)!, arguments: { command: ['navigate', `${site.allowedOrigin}/home`] } }], delayMs: 1_000 }
  // It writes to the coordinator: a line under its card in the project chat
  if (tools === 2) return { toolCalls: [{ name: offeredToolName(body, /message_project$/)!, arguments: { to: 'coordinator', message: 'The home page loads; checking the ticket list next.' } }] }
  return { content: 'The home page loads.', delayMs: 120_000 }
}

test.beforeEach(async () => {
  site = await startSiteServer()
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinator(body, startThread)
      if (offeredToolName(body, /report_to_project$/)) return thread(body)
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
  await site.close()
})

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

/** Where the parts are: the project chat, the panel, the Browser, the thread's checks and chat box. */
function layout(window: Page) {
  return window.evaluate(() => {
    const rect = (sel: string) => {
      const el = document.querySelector<HTMLElement>(sel)
      if (!el || el.offsetParent === null) return null
      const r = el.getBoundingClientRect()
      return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }
    }
    return {
      projectChat: rect('[data-testid="project-chat"]'),
      panel: rect('[data-testid="project-panel"]'),
      page: rect('[data-testid="thread-chat"] [data-browser-dock]'),
      browserBar: rect('[data-testid="thread-chat"] [data-browser-tab-row]'),
      checks: rect('[data-testid="thread-chat"] [data-testid="thread-checks"]'),
      chat: rect('[data-testid="thread-chat"] [data-focus-zone="chat"]'),
      box: rect('[data-testid="thread-chat"] .input-container'),
      text: rect('[data-testid="thread-chat"] [contenteditable="true"]'),
      pane: rect('[data-testid="thread-pane"]'),
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      // Nothing in the project's page is wider than its box (no sideways scrollbar), and nothing scrolled sideways
      sideways: Array.from(document.querySelectorAll<HTMLElement>('[data-testid="project-workspace"], [data-testid="project-workspace"] *, body, #root, #root *'))
        .filter(el => el.scrollLeft > 0 || (['auto', 'scroll'].includes(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1 && !el.closest('[data-testid="thread-chat"] [data-browser-dock], [data-terminal]')))
        .map(el => `${el.tagName}.${String(el.className).slice(0, 50)} ${el.scrollWidth}/${el.clientWidth} left=${el.scrollLeft}`)
        .slice(0, 5),
    }
  })
}

/** The Browser's page as drawn over the window (a native view), in the window's coordinates. */
// The app's window (the Browser's own windows are hidden while it is docked)
async function nativePage(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow }) => {
    const win = (BrowserWindow.getAllWindows().find(w => w.isVisible()) ?? BrowserWindow.getAllWindows()[0])!
    // The panel's page is BrowserViews docked on the window (its bar, its page): where they are together
    const shown = win.getBrowserViews().map(view => view.getBounds()).filter(b => b.width > 0 && b.height > 0)
    if (shown.length === 0) return null
    const x = Math.min(...shown.map(b => b.x))
    const y = Math.min(...shown.map(b => b.y))
    return { x, y, width: Math.max(...shown.map(b => b.x + b.width)) - x, height: Math.max(...shown.map(b => b.y + b.height)) - y }
  })
}

async function setWindowSize(app: ElectronApplication, window: Page, width: number, height: number) {
  await app.evaluate(({ BrowserWindow }, size) => { (BrowserWindow.getAllWindows().find(w => w.isVisible()) ?? BrowserWindow.getAllWindows()[0])!.setBounds({ x: 0, y: 0, ...size }) }, { width, height })
  await expect.poll(() => window.evaluate(() => globalThis.innerWidth)).toBe(width)
}

async function shoot(app: ElectronApplication, window: Page, name: string) {
  const dir = process.env.THREAD_BROWSER_SCREENSHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await window.waitForTimeout(600)
  const file = join(dir, `${name}.png`)
  const bounds = await app.evaluate(({ BrowserWindow }) => (BrowserWindow.getAllWindows().find(w => w.isVisible()) ?? BrowserWindow.getAllWindows()[0])!.getContentBounds())
  try {
    // The X display, so the Browser's page (a native view) is in the picture
    execFileSync('import', ['-window', 'root', '-crop', `${bounds.width}x${bounds.height}+${bounds.x}+${bounds.y}`, '+repage', file])
  } catch {
    await window.screenshot({ path: file })
  }
}

/** The Browser is at the right of the thread's chat: the checks and the chat box, then its page, none under it. */
async function expectBrowserBeside(app: ElectronApplication, window: Page) {
  await expect.poll(async () => {
    const l = await layout(window)
    const native = await nativePage(app)
    if (!l.page || !l.checks || !l.chat || !l.box || !l.panel || !native) return `missing: ${JSON.stringify({ ...l, native })}`
    if (Math.abs(l.page.right - l.panel.right) > 2) return `page not at the pane's right (${l.page.right} vs ${l.panel.right})`
    if (l.checks.right > l.page.left) return `checks under the page (${l.checks.right} > ${l.page.left})`
    if (l.box.right > l.page.left) return `chat box under the page (${l.box.right} > ${l.page.left})`
    if (l.chat.left > l.panel.left + 2) return `thread chat not at the pane's left (${l.chat.left} vs ${l.panel.left})`
    if (l.chat.width < 360) return `thread chat too narrow (${l.chat.width})`
    if (l.page.width < 340) return `page too narrow (${l.page.width})`
    // The Browser starts at the pane's top, beside the checks, not under them
    if (!l.browserBar || l.browserBar.top > l.checks.top) return `Browser below the checks (${l.browserBar?.top} vs ${l.checks.top})`
    if (Math.abs(native.x - l.page.left) > 1 || Math.abs(native.y - l.page.top) > 1 || Math.abs(native.width - l.page.width) > 1) {
      return `native page at ${JSON.stringify(native)}, its place at ${JSON.stringify(l.page)}`
    }
    if (l.pageOverflow > 0) return `page scrolls sideways (${l.pageOverflow})`
    if (l.sideways.length > 0) return `sideways scroll: ${l.sideways.join(' | ')}`
    return 'ok'
  }, { timeout: 15_000 }).toBe('ok')
}

test('a thread\'s browser opens at the right of its chat at 1920, 1400 and 1100px', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  docsPath = join(profile.configDir, 'docs', 'browser-tools.md')
  const { app, window, pageErrors } = await launch()
  await setWindowSize(app, window, 1920, 1080)
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))

  // A project on a trusted git folder
  const folder = join(profile.home, 'code', 'site')
  mkdirSync(folder, { recursive: true })
  execFileSync('git', ['init', '-q', folder])
  writeFileSync(join(folder, 'README.md'), '# site\n')
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByTestId('threads-untrusted-folder')).toHaveCount(0)
  await startThreadsWithoutAsking(window)

  // The coordinator starts the thread; its card opens the pane beside the project chat
  const input = window.getByTestId('project-chat-input')
  await input.fill('Check the site, please.')
  await input.press('Enter')
  const card = window.locator('[data-chat-kind="thread-card"]').filter({ hasText: 'Check the site' })
  await card.locator('[data-thread-state]').click({ timeout: 60_000 })
  const pane = window.getByTestId('thread-pane')
  const panel = window.getByTestId('project-panel')
  await expect(pane).toBeVisible()
  const threadChat = window.getByTestId('thread-chat')
  await expect(threadChat.locator('[data-browser-dock]')).toHaveCount(1, { timeout: 90_000 })
  // Its message to the coordinator, under its card in the project chat
  await expect(window.locator('[data-chat-kind="thread-message"]')).toHaveCount(1, { timeout: 60_000 })
  await expect(window.locator('[data-chat-kind="coordinator"]', { hasText: 'TEST-REPORT' })).toHaveCount(1, { timeout: 60_000 })

  // 1920px: the pane widened for both, the project chat at its left keeps its least
  await expect(panel).toHaveAttribute('data-thread-browser', 'beside')
  await expectBrowserBeside(app, window)
  const wide = await layout(window)
  expect(wide.projectChat!.width).toBeGreaterThanOrEqual(380)
  await expect(threadChat.getByText('A README explains how to run it')).toBeVisible()
  await shoot(app, window, '1-1920-project-thread-browser')

  // The person drags the panel's edge: the Browser's page follows it
  const sash = window.getByTestId('project-panel-sash')
  const sashBox = (await sash.boundingBox())!
  await window.mouse.move(sashBox.x + sashBox.width / 2, sashBox.y + 200)
  await window.mouse.down()
  await window.mouse.move(sashBox.x + sashBox.width / 2 + 120, sashBox.y + 200, { steps: 6 })
  await window.mouse.up()
  await expect.poll(async () => (await layout(window)).panel!.width).toBeLessThan(wide.panel!.width - 100)
  await expectBrowserBeside(app, window)
  await shoot(app, window, '2-1920-after-drag')
  // Double-click: back to its default width
  await sash.dblclick()
  await expect.poll(async () => (await layout(window)).panel!.width).toBe(wide.panel!.width)

  // 1400px with the app's sidebar open (a row of about 1100px): no room for the project chat as
  // well, so the thread fills the page, thread's chat left, Browser right
  await setWindowSize(app, window, 1400, 900)
  await expect(panel).toHaveAttribute('data-thread-browser', 'fills')
  await expect(window.getByTestId('project-chat')).toBeHidden()
  await expectBrowserBeside(app, window)
  await shoot(app, window, '3-1400-thread-fills-browser-right')
  // ... and with the sidebar hidden, the project chat stays beside them
  await window.keyboard.press('ControlOrMeta+b')
  await expect(panel).toHaveAttribute('data-thread-browser', 'beside')
  await expectBrowserBeside(app, window)
  expect((await layout(window)).projectChat!.width).toBeGreaterThanOrEqual(380)
  await shoot(app, window, '3b-1400-sidebar-hidden-project-thread-browser')
  await window.keyboard.press('ControlOrMeta+b')
  await expect(panel).toHaveAttribute('data-thread-browser', 'fills')

  // 1100px: no room for the project chat too: the thread fills the page, thread's chat left, Browser right
  await setWindowSize(app, window, 1100, 800)
  await expect(panel).toHaveAttribute('data-thread-browser', 'fills')
  await expect(window.getByTestId('project-chat')).toBeHidden()
  await expectBrowserBeside(app, window)
  await shoot(app, window, '4-1100-thread-fills-browser-right')

  // Back to project: the project chat comes back, the Browser above the thread's chat, its box clear
  await pane.getByTestId('thread-pane-back-to-project').click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await expect.poll(async () => {
    const l = await layout(window)
    const native = await nativePage(app)
    if (!l.page || !l.box || !l.text || !l.pane || !native) return 'missing'
    if (l.page.bottom > l.box.top) return `chat box under the page (${l.page.bottom} > ${l.box.top})`
    if (l.box.bottom > l.pane.bottom || l.text.top < l.box.top) return `chat box cut off (${JSON.stringify({ box: l.box, text: l.text, pane: l.pane })})`
    // Its "Done when" is above the Browser, as before
    if (!l.checks || l.checks.bottom > l.page.top) return 'checks not above the Browser'
    if (l.sideways.length > 0) return `sideways scroll: ${l.sideways.join(' | ')}`
    if (Math.abs(native.x - l.page.left) > 1 || Math.abs(native.y - l.page.top) > 1) return 'native page out of place'
    return 'ok'
  }, { timeout: 15_000 }).toBe('ok')
  await shoot(app, window, '5-1100-back-to-project')

  // Wider again: side by side again
  await setWindowSize(app, window, 1920, 1080)
  await expect(panel).toHaveAttribute('data-thread-browser', 'beside')
  await expectBrowserBeside(app, window)

  // Closing the Browser gives the panel its usual width back, the checks above the thread's chat
  await threadChat.getByRole('button', { name: 'Close Browser panel' }).click()
  await expect(threadChat.locator('[data-browser-dock]')).toHaveCount(0)
  await expect(panel).not.toHaveAttribute('data-thread-browser', /.+/)
  await expect.poll(async () => (await layout(window)).panel!.width).toBeLessThan(wide.panel!.width - 200)
  await expect(threadChat.getByText('A README explains how to run it')).toBeVisible()
  await shoot(app, window, '6-1920-browser-closed')
  expect(pageErrors).toEqual([])
})
