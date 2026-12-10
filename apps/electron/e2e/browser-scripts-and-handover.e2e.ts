/**
 * Four browser problems found in real chats (2026-11-23), each end to end against the built app with
 * the scripted model (no AI tokens):
 *
 * 1. `evaluate` in a command line runs the agent's script as written, and a failed script names its
 *    error. The quote rule of command arguments took the quotes off `' | '` and `' => '`, so the page
 *    got `document.title +  |  + location.href` and the agent read only "Script failed to execute".
 * 2. A chat that takes over the browser another chat used starts clean. It got that chat's phone
 *    (412 px pages, `window-resize` refused), its route and dark mode, and that chat's failures as
 *    its own in the Browser panel and in `network`.
 * 3. Chromium's cache-only lookup of a font from another site in `font-display: swap` (net::
 *    ERR_CACHE_MISS, then the font is fetched) is no failed request. The agent was told "Google
 *    Fonts aren't loading" while they loaded.
 * 4. A screenshot of a page that does not draw fails within its limit. One call waited 8 min 49 s.
 */
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { newChat, pickMode, sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { startScriptedLlmServer, type ScriptedLlmServer } from './support/scripted-llm-server'
import { startSiteServer, type SiteServer } from './support/site-server'
import { transcriptMessage } from './support/setup'

const MODEL = 'fake-model'
const require = createRequire(import.meta.url)
let llm: ScriptedLlmServer | undefined
let site: SiteServer | undefined
let fontServer: Server | undefined

test.afterEach(async () => {
  await llm?.close()
  await site?.close()
  fontServer?.close()
  llm = undefined
  site = undefined
  fontServer = undefined
})

const docs = (configDir: string) => ({ toolPattern: /^read$/i, arguments: { path: join(configDir, 'docs', 'browser-tools.md') } })
const browser = (command: string | string[], before?: () => Promise<void>) => ({ toolPattern: /browser_tool$/, arguments: { command }, ...(before ? { before } : {}) })

/** The JSON a probe script returned, from its result. */
function jsonOf(result: string | undefined): Record<string, any> {
  const text = result ?? ''
  const start = text.indexOf('{')
  if (start < 0) throw new Error(`No JSON in: ${text}`)
  return JSON.parse(text.slice(start, text.lastIndexOf('}') + 1))
}

/** The issues the Browser panel lists, written out (none when it lists none), so a stray one is named when it fails. */
async function browserIssues(window: Page): Promise<string[]> {
  const list = window.locator('[data-browser-issues]')
  if ((await list.count()) === 0) return []
  const heading = list.locator('button[aria-expanded]').first()
  if ((await heading.getAttribute('aria-expanded').catch(() => null)) === 'false') await heading.click().catch(() => {})
  const rows = await list.locator('li[data-kind]').evaluateAll(items => items.map(item => `${item.getAttribute('data-kind')} ${item.getAttribute('data-level')}: ${item.textContent ?? ''}`))
  return rows.length > 0 ? rows : ['(the list is there but shows no rows)']
}

/** The Browser panel of the current chat, open. */
async function openBrowserPanel(window: Page) {
  const bar = window.locator('[data-browser-session-bar]')
  if (!(await bar.isVisible().catch(() => false))) await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(bar).toBeVisible({ timeout: 30_000 })
  return bar
}

test('evaluate runs the agent\'s script as written, and a failed script names its error', async ({ launch, profile }) => {
  site = await startSiteServer()
  const items = `${site.allowedOrigin}/items`
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      /* 0 */ docs(profile.configDir),
      /* 1 */ browser(['navigate', items]),
      // Command lines, as agents write them: each failed before
      /* 2 */ browser("evaluate document.title + ' | ' + location.href"),
      /* 3 */ browser("evaluate Array.from(document.querySelectorAll('#fruits li')).map(li => li.textContent.trim() + ' => ' + li.tagName).join('\\n')"),
      /* 4 */ browser("evaluate (() => { const n = 2; return n * 21 })(); evaluate 'a;b;c'.split(';').length"),
      // A script that does not compile, and one that throws: the result names the error
      /* 5 */ browser('evaluate document.title +  |  + location.href'),
      /* 6 */ browser("evaluate document.querySelector('#nothing-here').textContent"),
    ],
    finalReply: 'Checked the items page.',
  })

  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await pickMode(window, 'tester')
  await sendMessage(window, 'Test the items page')
  await expect.poll(() => llm!.toolResult(6), { timeout: 120_000 }).toBeDefined()

  expect(llm.toolResult(2)).toContain(`Items page | ${items}`)
  expect(llm.toolResult(3)).toContain('Apple => LI\nPear => LI')
  // Both scripts of the batch ran: 42, and 3 parts
  const batch = llm.toolResult(4)!
  expect(batch).toMatch(/Evaluate result type: number\n42\b/)
  expect(batch).toMatch(/Evaluate result type: number\n3\b/)
  // The engine's own words, not "Script failed to execute"
  expect(llm.toolResult(5)).toContain("The script did not run: SyntaxError: Unexpected token '|'")
  expect(llm.toolResult(6)).toContain("The script threw: TypeError: Cannot read properties of null (reading 'textContent')")
  expect(llm.toolResult(5)).not.toContain('Script failed to execute')
  await expect(transcriptMessage(window, 'Checked the items page.')).toBeVisible({ timeout: 30_000 })
  expect(pageErrors).toEqual([])
})

test('a chat that takes over the browser another chat used starts as a desktop, with none of that chat\'s route, dark mode or issues', async ({ launch, profile }) => {
  site = await startSiteServer()
  const origin = site.allowedOrigin
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      // Chat 1: a phone, dark, a route answering /api/items with a 500, on a page with three issues
      /* 0 */ docs(profile.configDir),
      /* 1 */ browser(['navigate', `${origin}/broken`, '--device', 'phone']),
      /* 2 */ browser('emulate-media --color-scheme dark'),
      /* 3 */ browser(['route', '**/api/items', '--status', '500', '--body', '{"error":"boom"}', '--content-type', 'application/json']),
      /* 4 */ { reply: 'Checked it on a phone.' },
      // Chat 2: the same browser, taken over
      /* 5 */ docs(profile.configDir),
      /* 6 */ browser(['network', '50', 'failed']),
      /* 7 */ browser(['evaluate', "JSON.stringify({ width: innerWidth, coarse: matchMedia('(pointer: coarse)').matches, dark: matchMedia('(prefers-color-scheme: dark)').matches })"]),
      /* 8 */ browser(['window-resize', '1280', '800']),
      /* 9 */ browser(['navigate', `${origin}/api/items`]),
      /* 10 */ browser(['evaluate', 'document.body.innerText']),
      /* 11 */ browser(['route-list']),
    ],
    finalReply: 'Looked at it again.',
  })

  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await pickMode(window, 'tester')
  await sendMessage(window, 'Test the broken page on a phone')
  await expect(transcriptMessage(window, 'Checked it on a phone.')).toBeVisible({ timeout: 120_000 })
  expect(llm.toolResult(1)).toContain('This session is a phone (Pixel 7, 412×839, touch).')
  expect(llm.toolResult(1)).toContain('Page health since the last step: 1 console error, 1 page error, 1 failed request (GET /missing.js 404).')
  expect(llm.toolResult(3)).toContain('Mocked in this session')
  const bar = await openBrowserPanel(window)
  await expect(bar.locator('[data-browser-device]')).toHaveText('Phone · Pixel 7')
  await expect(window.locator('[data-browser-issues]').getByRole('button', { name: 'Browser issues: 3' })).toBeVisible()

  // Chat 2 takes over the same browser (chat 1's turn is over, so it let go of it)
  await newChat(window)
  await pickMode(window, 'tester')
  await sendMessage(window, 'Test the page again on a desktop')
  await expect.poll(() => llm!.toolResult(11), { timeout: 120_000 }).toBeDefined()

  // None of chat 1's failed requests
  expect(llm.toolResult(6)).toContain('Network entries (0) for status=failed')
  // A desktop at the panel's size, not dark
  const probe = jsonOf(llm.toolResult(7))
  expect(probe.width).not.toBe(412)
  expect(probe.coarse).toBe(false)
  expect(probe.dark).toBe(false)
  expect(llm.toolResult(8)).toContain('Window resized to 1280x800')
  expect(llm.toolResult(8)).not.toContain('Run "device desktop" first')
  // Chat 1's route is gone: the app's real answer
  expect(llm.toolResult(10)).toContain('"items":["Apple","Pear"]')
  expect(llm.toolResult(10)).not.toContain('boom')
  expect(llm.toolResult(11)).not.toContain('**/api/items')

  // The panel: a desktop, and chat 1's three issues are not listed for chat 2
  const bar2 = await openBrowserPanel(window)
  await expect(bar2.locator('[data-browser-device]')).toHaveCount(0)
  await expect.poll(() => browserIssues(window), { timeout: 30_000 }).toEqual([])
  await expect(transcriptMessage(window, 'Looked at it again.')).toBeVisible({ timeout: 30_000 })
  expect(pageErrors).toEqual([])
})

test('a font another site serves in font-display: swap is fetched after Chromium\'s cache-only lookup, and no failed request is listed', async ({ launch, profile }) => {
  const font = readFileSync(require.resolve('katex/dist/fonts/KaTeX_Main-Regular.woff2'))
  const fontRequests: string[] = []
  fontServer = createServer((req, res) => {
    const host = (req.headers.host ?? '').split(':')[0]
    if ((req.url ?? '').startsWith('/e2e-font.woff2')) {
      fontRequests.push(host)
      res.writeHead(200, { 'content-type': 'font/woff2', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=86400' })
      res.end(font)
      return
    }
    // The page is on 127.0.0.1; its font comes from localhost, another site, as Google Fonts do
    const port = (fontServer!.address() as AddressInfo).port
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(`<!doctype html><html><head><meta charset="utf-8"><title>Font page</title><style>
      @font-face { font-family: 'E2E Font'; src: url(http://localhost:${port}/e2e-font.woff2) format('woff2'); font-display: swap; }
      </style></head><body><h1 style="font-family: 'E2E Font'">Text in the page's own font</h1></body></html>`)
  })
  await new Promise<void>(resolve => fontServer!.listen(0, '127.0.0.1', resolve))
  const page = `http://127.0.0.1:${(fontServer.address() as AddressInfo).port}/fonts`

  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      /* 0 */ docs(profile.configDir),
      /* 1 */ browser(['navigate', page]),
      /* 2 */ browser(['wait', 'network-idle', '8000']),
      /* 3 */ browser(['evaluate', "document.fonts.check('16px \"E2E Font\"')"]),
      /* 4 */ browser(['network', '50', 'failed']),
      /* 5 */ browser(['network', '50']),
      /* 6 */ browser(['snapshot']),
    ],
    finalReply: 'The font page is fine.',
  })

  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await pickMode(window, 'tester')
  await sendMessage(window, 'Test the font page')
  await expect.poll(() => llm!.toolResult(6), { timeout: 120_000 }).toBeDefined()

  // The font was fetched from the other site, and the page has it
  expect(fontRequests).toContain('localhost')
  expect(llm.toolResult(3)).toMatch(/Evaluate result type: boolean\ntrue/)
  // No failed request: not in `network`, not in the page-health lines
  expect(llm.toolResult(4)).toContain('Network entries (0) for status=failed')
  expect(llm.toolResult(5)).toMatch(/GET 200 font http:\/\/localhost:\d+\/e2e-font\.woff2/)
  expect(llm.toolResult(5)).not.toContain('ERR_CACHE_MISS')
  // (A page-health line names failures as "1 failed request (GET …)"; "Recent failed requests: 0" is the navigate line)
  expect(llm.toolResult(1)).toContain('Recent failed requests: 0')
  for (const step of [1, 2, 3, 6]) expect(llm.toolResult(step)).not.toMatch(/\d+ failed requests? \(/)
  // Nor in the Browser panel
  await openBrowserPanel(window)
  await expect.poll(() => browserIssues(window), { timeout: 30_000 }).toEqual([])
  expect(pageErrors).toEqual([])
})

test('a screenshot of a page that gives no picture fails within its limit, and the next one works', async ({ launch, profile }) => {
  site = await startSiteServer()
  let app: ElectronApplication | undefined
  let stalledAt = 0
  // Electron's capture of the page never answers, as with a page that stopped drawing
  const stall = async () => {
    stalledAt = Date.now()
    await app!.evaluate(({ webContents }) => {
      const page = webContents.getAllWebContents().find(wc => wc.getURL().endsWith('/form'))!
      const proto = Object.getPrototypeOf(page)
      const original = proto.capturePage
      ;(globalThis as any).__e2eCapturePage = original
      proto.capturePage = function (this: Electron.WebContents, ...args: unknown[]) {
        if (this.getURL().endsWith('/form')) return new Promise(() => {})
        return original.apply(this, args)
      }
    })
  }
  const unstall = async () => {
    await app!.evaluate(({ webContents }) => {
      const page = webContents.getAllWebContents().find(wc => wc.getURL().endsWith('/form'))!
      Object.getPrototypeOf(page).capturePage = (globalThis as any).__e2eCapturePage
    })
  }
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      /* 0 */ docs(profile.configDir),
      /* 1 */ browser(['navigate', `${site.allowedOrigin}/form`]),
      /* 2 */ browser(['screenshot'], stall),
      /* 3 */ browser(['screenshot'], unstall),
    ],
    finalReply: 'Took the screenshot.',
  })

  const launched = await launch()
  app = launched.app
  const { window, pageErrors } = launched
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await pickMode(window, 'tester')
  await sendMessage(window, 'Take a screenshot of the form page')
  await expect.poll(() => llm!.toolResult(2), { timeout: 120_000 }).toBeDefined()
  const waited = Date.now() - stalledAt

  expect(llm.toolResult(2)).toContain('The screenshot timed out after 10 s: the page is not drawing new frames, so there is no picture of it. Reload the page and try again.')
  // Its limit is 10 s; the old capture waited until the page drew again
  expect(waited).toBeLessThan(40_000)
  await expect.poll(() => llm!.toolResult(3), { timeout: 60_000 }).toBeDefined()
  expect(llm.toolResult(3)).toContain('Screenshot captured')
  await expect(transcriptMessage(window, 'Took the screenshot.')).toBeVisible({ timeout: 30_000 })
  expect(pageErrors).toEqual([])
})
