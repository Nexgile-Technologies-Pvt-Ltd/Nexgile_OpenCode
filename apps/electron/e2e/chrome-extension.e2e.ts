/**
 * CW-53 (issue #75): the user chooses their own Chrome, through the Nexgile Code extension, instead
 * of the built-in browser for agent browsing.
 *
 * A real Chromium runs with the extension loaded unpacked from the app's bundle (as a user would
 * load it). The user picks "Your Chrome" in Settings › Browser, pastes the connection code into the
 * extension's popup, and the agent's browser_tool then opens, reads and clicks a page in that
 * Chrome, not in the built-in browser.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type BrowserContext, type Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { REPO_ROOT } from './support/app'
import { startFakeLlmServer, lastMessageRole, messageText, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'

const EXTENSION_DIR = join(REPO_ROOT, 'apps', 'electron', 'dist', 'resources', 'chrome-extension')
const EXTENSION_ID = 'njalmalhfckbdniehobmplkhmbnglbbp'

// Needs Playwright's own Chromium (branded Chrome no longer loads unpacked extensions from the
// command line). Install it with `bunx playwright install chromium`.
const chromiumInstalled = existsSync(chromium.executablePath())

let llm: FakeLlmServer
let site: Server
let siteUrl: string
let chromeProfile: string
let chrome: BrowserContext | null = null
const siteUserAgents: string[] = []

/** The fake model's script: read the browser guide, then navigate, snapshot, click by ref, read the title. */
function browserScript(docPath: string, url: string) {
  const call = (command: string | string[]): FakeTurn => ({ toolCalls: [{ name: 'mcp__session__browser_tool', arguments: { command } }] })
  return (body: any): FakeTurn | undefined => {
    if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    const messages: any[] = body.messages ?? []
    const lastUser = [...messages].reverse().find(m => m.role === 'user')
    if (!lastUser || !messageText(lastUser).includes('in my Chrome')) return undefined
    const toolResults = messages.filter(m => m.role === 'tool').map(messageText)
    if (lastMessageRole(body) === 'user') return { toolCalls: [{ name: 'read', arguments: { path: docPath } }] }
    switch (toolResults.length) {
      case 1: return call(`navigate ${url}`)
      case 2: return call('snapshot')
      case 3: {
        const ref = /(@e\d+) \[button\] "Press me"/.exec(toolResults[2] ?? '')?.[1]
        return ref ? call(`click ${ref}`) : { content: `No button in snapshot: ${toolResults[2]}` }
      }
      case 4: return call(['evaluate', 'document.title'])
      default: return { content: `Chrome says: ${toolResults.at(-1)}` }
    }
  }
}

/** The fake model's script for a refused site: read the guide, navigate, report what the tool said. */
function refusedScript(docPath: string, url: string) {
  return (body: any): FakeTurn | undefined => {
    if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    const messages: any[] = body.messages ?? []
    const lastUser = [...messages].reverse().find(m => m.role === 'user')
    if (!lastUser || !messageText(lastUser).includes('in my Chrome')) return undefined
    const toolResults = messages.filter(m => m.role === 'tool').map(messageText)
    if (lastMessageRole(body) === 'user') return { toolCalls: [{ name: 'read', arguments: { path: docPath } }] }
    if (toolResults.length === 1) return { toolCalls: [{ name: 'mcp__session__browser_tool', arguments: { command: `navigate ${url}` } }] }
    return { content: `Chrome says: ${toolResults.at(-1)}` }
  }
}

/** Launch the user's Chrome with the extension and pair it with the code shown in Settings › Browser. */
async function pairChrome(window: Page): Promise<Page> {
  await window.getByRole('radio', { name: 'Your Chrome' }).click()
  const code = (await window.getByTestId('chrome-connection-code').textContent())?.trim() ?? ''
  chrome = await chromium.launchPersistentContext(chromeProfile, {
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_DIR}`, `--load-extension=${EXTENSION_DIR}`, '--no-first-run'],
  })
  chrome.serviceWorkers()[0] ?? await chrome.waitForEvent('serviceworker')
  const popup = await chrome.newPage()
  await popup.goto(`chrome-extension://${EXTENSION_ID}/popup.html`)
  await popup.getByLabel('Connection code').fill(code)
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(popup.getByRole('status')).toContainText('Connected to Nexgile Code')
  await expect(window.getByRole('status', { name: 'Chrome connection' })).toHaveText('Connected')
  return popup
}

test.beforeEach(async () => {
  siteUserAgents.length = 0
  site = createServer((req, res) => {
    siteUserAgents.push(String(req.headers['user-agent'] ?? ''))
    res.setHeader('content-type', 'text/html')
    res.end('<title>Chrome test page</title><button onclick="document.title = \'Pressed in Chrome\'">Press me</button>')
  })
  await new Promise<void>(resolve => site.listen(0, '127.0.0.1', resolve))
  siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`
  chromeProfile = mkdtempSync(join(tmpdir(), 'nexgile-e2e-chrome-'))
})

test.afterEach(async () => {
  await chrome?.close().catch(() => {})
  chrome = null
  await llm?.close()
  await new Promise<void>(resolve => site.close(() => resolve()))
  rmSync(chromeProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

async function openBrowserSettings(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Settings' }).first().click()
  await window.getByText('Browser', { exact: true }).first().click()
  await expect(window.getByText('Browser for the agent', { exact: true })).toBeVisible()
}

test('the agent browses in the user\'s own Chrome through the extension (CW-53)', async ({ launch, profile }) => {
  test.skip(!chromiumInstalled, 'Playwright Chromium is not installed: run `bunx playwright install chromium`')
  llm = await startFakeLlmServer({ reply: 'ok', respond: browserScript(join(profile.configDir, 'docs', 'browser-tools.md'), siteUrl) })
  const running = await launch()
  const { window } = running
  await setUpCustomEndpoint(window, llm.baseUrl)

  // Settings › Browser: choose "Your Chrome"; the app shows the code and where the extension is
  await openBrowserSettings(window)
  await window.getByRole('radio', { name: 'Your Chrome' }).click()
  await expect(window.getByRole('status', { name: 'Chrome connection' })).toHaveText('Waiting for Chrome')
  const code = (await window.getByTestId('chrome-connection-code').textContent())?.trim() ?? ''
  expect(code).toMatch(/^NXG-\d+-[A-Za-z0-9_-]{16,}$/)
  await expect(window.getByText(join(profile.configDir, 'chrome-extension'), { exact: false })).toBeVisible()

  // The user's Chrome, with the extension loaded unpacked
  chrome = await chromium.launchPersistentContext(chromeProfile, {
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_DIR}`, `--load-extension=${EXTENSION_DIR}`, '--no-first-run'],
  })
  const worker = chrome.serviceWorkers()[0] ?? await chrome.waitForEvent('serviceworker')
  expect(new URL(worker.url()).host).toBe(EXTENSION_ID)

  // Pair: paste the code into the extension's popup
  const popup = await chrome.newPage()
  await popup.goto(`chrome-extension://${EXTENSION_ID}/popup.html`)
  await expect(popup.getByRole('status')).toContainText(/Not paired yet|Not connected/)
  await popup.getByLabel('Connection code').fill(code)
  await popup.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(popup.getByRole('status')).toContainText('Connected to Nexgile Code')
  await expect(window.getByRole('status', { name: 'Chrome connection' })).toHaveText('Connected')

  // Back to the chat: the agent drives a page in that Chrome
  await window.keyboard.press('Escape')
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await sendMessage(window, 'Open my test page in my Chrome and press the button')
  await expect(visible(window.getByText('Chrome says:', { exact: false }))).toContainText('Pressed in Chrome', { timeout: 90_000 })

  // It happened in Chrome: the page is a tab there, and the site saw Chrome, not the built-in browser
  const agentTab = chrome.pages().find(p => p.url() === siteUrl)
  expect(agentTab).toBeDefined()
  await expect.poll(() => agentTab!.title()).toBe('Pressed in Chrome')
  expect(siteUserAgents.length).toBeGreaterThan(0)
  expect(siteUserAgents.every(ua => !ua.includes('Electron'))).toBe(true)
  const builtIn = await running.app.evaluate(({ webContents }, url) => webContents.getAllWebContents().some(wc => wc.getURL() === url), siteUrl)
  expect(builtIn).toBe(false)

  // Switching back to the built-in browser stops the connection
  await openBrowserSettings(window)
  await window.getByRole('radio', { name: 'Built-in browser' }).click()
  await expect(popup.getByRole('status')).not.toContainText('Connected to Nexgile Code')
  expect(running.pageErrors).toEqual([])
})

test('the site block-list also applies when the agent uses the user\'s Chrome (CW-54 with CW-53)', async ({ launch, profile }) => {
  test.skip(!chromiumInstalled, 'Playwright Chromium is not installed: run `bunx playwright install chromium`')
  const blockedUrl = siteUrl.replace('127.0.0.1', 'localhost')
  llm = await startFakeLlmServer({ reply: 'ok', respond: refusedScript(join(profile.configDir, 'docs', 'browser-tools.md'), `${blockedUrl}secret`) })
  const running = await launch()
  const { window } = running
  await setUpCustomEndpoint(window, llm.baseUrl)

  // Settings › Browser: block localhost, then choose "Your Chrome" and pair it
  await openBrowserSettings(window)
  await window.getByLabel('Block-list').fill('localhost')
  await window.getByRole('button', { name: 'Save sites' }).click()
  await expect(window.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
  await pairChrome(window)

  await window.keyboard.press('Escape')
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await sendMessage(window, 'Open the secret page in my Chrome')

  // The agent is told why, in the built-in browser's words, and Chrome never contacted the site
  const answer = visible(window.getByText('Chrome says:', { exact: false }))
  await expect(answer).toContainText(`Navigation to ${blockedUrl}secret was refused`, { timeout: 90_000 })
  await expect(answer).toContainText('is blocked by the browser\'s site block-list (entry "localhost")')
  expect(siteUserAgents).toEqual([])
  expect(chrome!.pages().some(p => p.url().startsWith(blockedUrl))).toBe(false)
  expect(running.pageErrors).toEqual([])
})
