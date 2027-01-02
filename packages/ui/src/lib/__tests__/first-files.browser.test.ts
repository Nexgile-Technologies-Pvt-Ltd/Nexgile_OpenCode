/**
 * A page whose first files get lost on the way (../first-files.ts), with a server that loses them.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason. `NEXGILE_BROWSER=firefox` or `webkit` takes another one.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Browser, Page } from '@playwright/test'
import { firstFilesScript, withFirstFiles } from '../first-files'

const SAYS = [{ lang: 'en', words: 'The connection was lost.', button: 'Load again' }, { lang: 'de', words: 'Die </script> Verbindung ist abgebrochen.', button: 'Neu laden' }]
const OPTIONS = { box: '.not-begun', says: SAYS }
const PAGE = withFirstFiles(
  `<!DOCTYPE html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="/style.css"><script type="module" src="/before.js"></script></head>
   <body><div id="root"><div class="not-begun" style="visibility:hidden"><p>It takes long.</p></div></div><script type="module" crossorigin src="/main.js"></script></body></html>`, OPTIONS)
const FILES: Record<string, string> = {
  '/before.js': '',
  '/main.js': `import { text } from './part.js'; document.getElementById('root').innerHTML = '<p>' + text + '</p><input>'; window.later = () => import('./later.js').then(() => 'came', () => 'lost')`,
  '/part.js': `export const text = 'Here we are'`,
  '/later.js': '',
  '/style.css': 'p { color: rgb(1, 2, 3) }',
}

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    return await (await import('@playwright/test'))[(process.env.NEXGILE_BROWSER ?? 'chromium') as 'chromium'].launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}
const browser = await launch()
if (typeof browser === 'string') console.warn(`[first-files.browser.test] skipped: the browser is not installed (${browser})`)

test('the document: the lines before everything else, nothing in them that ends a script, and a mark at what the page cannot begin without', () => {
  expect(PAGE).toMatch(/<meta charset="UTF-8">\n\s*<script>\(function/)
  expect(PAGE.match(/<\/script>/g)).toHaveLength(3)
  expect(PAGE.match(/<[^<]* data-first-file/g)).toEqual(['<link data-first-file', '<script data-first-file', '<script data-first-file'])
  expect(firstFilesScript(OPTIONS)).not.toContain('//')
  expect(() => withFirstFiles('<meta charset="UTF-8"><p>Nothing</p>', OPTIONS)).toThrow('no program')
})

describe.skipIf(typeof browser === 'string')('a page whose first files get lost', () => {
  afterAll(() => (browser as Browser).close())

  /** `lost` says what becomes of a request: a status, or 0 for a connection that is cut. Every other one is answered. `load`: how often the page was loaded by then. */
  async function opened(lost: (path: string, load: number, method: string) => number | undefined, look: (page: Page, asked: string[]) => Promise<void>) {
    const asked: string[] = []
    const policy = `default-src 'none'; script-src 'self' 'sha256-${createHash('sha256').update(firstFilesScript(OPTIONS)).digest('base64')}'; style-src 'self' 'unsafe-inline'; connect-src 'self'`
    const server = createServer((request, response) => {
      const path = request.url!
      asked.push(`${request.method} ${path}`)
      const status = lost(path, asked.filter((one) => one === 'GET /').length, request.method!)
      if (status === 0) return void request.socket.destroy()
      const type = path === '/' ? 'text/html' : path.endsWith('.css') ? 'text/css' : 'text/javascript'
      response.writeHead(status ?? 200, { 'content-type': status === undefined ? type : 'text/plain', 'content-security-policy': policy, 'cache-control': 'no-store' })
      response.end(status === undefined ? (path === '/' ? PAGE : FILES[path] ?? '') : 'Away')
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const context = await (browser as Browser).newContext()
    const page = await context.newPage()
    try {
      await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
      await look(page, asked)
    } finally {
      await context.close()
      server.closeAllConnections()
      server.close()
    }
  }
  const isHere = (page: Page): Promise<void> => page.getByText('Here we are').waitFor({ timeout: 15_000 })
  const isBlue = (page: Page) => page.waitForFunction(() => getComputedStyle(document.querySelector('p')!).color === 'rgb(1, 2, 3)', undefined, { timeout: 5000 })
  const kept = (page: Page) => page.evaluate(() => sessionStorage.length)

  test.each(['/main.js', '/part.js'])('%s is lost twice: the page begins all the same, says nothing and keeps nothing', async (file) => {
    for (const status of [0, 502])
      await opened((path, load) => (path === file && load < 3 ? status : undefined), async (page, asked) => {
        await isHere(page)
        await isBlue(page)
        expect(await kept(page)).toBe(0)
        expect(asked.filter((one) => one === 'GET /')).toHaveLength(3)
        expect(await page.locator('[data-lost]').count()).toBe(0)
      })
  }, 60_000)

  test('nothing answers for a while: the page stays ours, says so in each language, and comes by itself', async () => {
    let isAway = true
    await opened((path, _, method) => (isAway && (path !== '/' || method === 'HEAD') ? 503 : undefined), async (page, asked) => {
      await page.getByText('The connection was lost. Load again').waitFor({ timeout: 15_000 })
      expect(await page.locator('[data-lost] [lang]').evaluateAll((lines) => lines.map((line) => (line as HTMLElement).lang))).toEqual(['en', 'de'])
      expect(asked.filter((one) => one === 'GET /')).toHaveLength(1)
      isAway = false
      await isHere(page)
      expect(await kept(page)).toBe(0)
    })
  }, 60_000)

  test('without a network it says so at once, and begins as soon as there is one', async () => {
    await opened((path, load) => (path === '/main.js' && load === 1 ? 0 : undefined), async (page) => {
      await page.context().setOffline(true)
      await page.getByText('The connection was lost. Load again').waitFor({ timeout: 2000 })
      await page.context().setOffline(false)
      await isHere(page)
    })
  }, 60_000)

  test('a style sheet comes later, and the page is not loaded again: somebody may be writing', async () => {
    let tries = 0
    await opened((path) => (path === '/style.css' && tries++ < 4 ? 0 : undefined), async (page, asked) => {
      await isHere(page)
      await page.locator('input').fill('Half a')
      await isBlue(page)
      expect(await page.locator('input').inputValue()).toBe('Half a')
      expect(asked.filter((one) => one === 'GET /')).toHaveLength(1)
    })
  }, 60_000)

  test('what is lost later is not its business', async () => {
    await opened((path) => (path === '/later.js' ? 0 : undefined), async (page, asked) => {
      await isHere(page)
      expect(await page.evaluate(() => (window as never as { later(): Promise<string> }).later())).toBe('lost')
      await page.waitForTimeout(1500)
      expect(asked.filter((one) => one === 'GET /')).toHaveLength(1)
    })
  }, 60_000)
})
