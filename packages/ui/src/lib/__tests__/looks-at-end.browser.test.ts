/**
 * Which windows the switches of ../looks-at-end.ts look at before they close, in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserContext } from '@playwright/test'
import { looksAtEnd, withLooksAtEnd } from '../looks-at-end'

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const browser = await launch()
if (typeof browser === 'string') console.warn(`[looks-at-end.browser.test] skipped: Chromium is not installed (${browser})`)

describe.skipIf(typeof browser === 'string')('the windows that a browser test leaves', () => {
  const folder = mkdtempSync(join(tmpdir(), 'looks-at-end-'))
  const log = join(folder, 'pale.jsonl')
  const was = process.env.NEXGILE_E2E_PALE_PARTS
  const switchTo = (file: string | undefined) => { if (file === undefined) delete process.env.NEXGILE_E2E_PALE_PARTS; else process.env.NEXGILE_E2E_PALE_PARTS = file }
  beforeEach(() => rmSync(log, { force: true }))
  afterAll(async () => {
    switchTo(was)
    await (browser as Browser).close()
    rmSync(folder, { recursive: true, force: true })
  })
  const open = async (context: BrowserContext, path: string) => {
    const page = await context.newPage()
    await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body style="background:#fff"><input aria-label="Name" style="border:1px solid #ddd">' }))
    await page.goto(`http://page.test${path}`)
    return page
  }
  const told = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { path: string; what: string; title: string }) : []

  test('each tab of each window is looked at before the window closes, and one that was looked at already is not again', async () => {
    switchTo(log)
    const looking = withLooksAtEnd(browser as Browser, () => 'a test')
    const own = await looking.newContext(), colleague = await looking.newContext()
    await open(own, '/first')
    const second = await open(own, '/second')
    await open(colleague, '/colleague')
    await looksAtEnd([second], 'a test')
    await second.goto('about:blank')
    await own.close()
    await colleague.close()
    expect(own.pages()).toHaveLength(0)
    expect([...new Set(told().map(({ path, title }) => `${path} of ${title}`))]).toEqual(['/second of a test', '/first of a test', '/colleague of a test'])
    expect(told()[0]?.what).toStartWith('light: the edge of a field is too pale')
  })

  test('a page that a test left as it is printed is looked at as it is used', async () => {
    switchTo(log)
    const context = await (browser as Browser).newContext()
    const page = await open(context, '/printed')
    await page.addStyleTag({ content: '@media print { input { display: none } }' })
    await page.emulateMedia({ media: 'print' })
    await looksAtEnd([page], 'a test')
    await context.close()
    expect(new Set(told().map(({ what }) => what.split(':')[0]))).toEqual(new Set(['light', 'dark']))
  })

  test('without a switch the browser stays as it is', async () => {
    switchTo(undefined)
    const { newContext } = browser as Browser
    expect(withLooksAtEnd(browser as Browser, () => 'a test').newContext).toBe(newContext)
  })
})
