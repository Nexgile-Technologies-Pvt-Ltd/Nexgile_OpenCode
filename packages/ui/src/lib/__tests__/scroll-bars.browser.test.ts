/**
 * What the switch NEXGILE_E2E_SCROLL_BARS (../scroll-bars.ts) finds on a page of its own, in Chromium: each fault once, and nothing where a page does right.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserContext } from '@playwright/test'
import { type LostToScrollBars, lostToScrollBars, WITH_SCROLL_BARS, withScrollBars } from '../scroll-bars'

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch(WITH_SCROLL_BARS)
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const browser = await launch()
if (typeof browser === 'string') console.warn(`[scroll-bars.browser.test] skipped: Chromium is not installed (${browser})`)

const STYLE = '* { box-sizing: border-box; scrollbar-width: thin } html { scrollbar-width: auto } body { font: 16px/20px Arial, sans-serif; margin: 20px } p { margin: 0 }'
const LINES = '<p>Who may press this button, and when</p>'

describe.skipIf(typeof browser === 'string')('scroll bars that take room', () => {
  const folder = mkdtempSync(join(tmpdir(), 'scroll-bars-'))
  const log = join(folder, 'found.jsonl')
  let context: BrowserContext | null = null
  afterAll(async () => {
    await context?.close()
    await (browser as Browser).close()
    rmSync(folder, { recursive: true, force: true })
  })
  const found = async (body: string): Promise<Pick<LostToScrollBars, 'kind' | 'by'>[]> => {
    rmSync(log, { force: true })
    context ??= await withScrollBars(browser as Browser, log).newContext({ viewport: { width: 800, height: 600 } })
    const page = await context.newPage()
    await page.goto('about:blank')
    await page.setContent(`<!doctype html><style>${STYLE}</style>${body}`)
    await page.waitForTimeout(2_600)
    const once = await lostToScrollBars(page)
    await page.close()
    const told = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as LostToScrollBars) : []
    // asked once, the page says the same
    expect(once.length).toBe(told.length)
    return told.map(({ kind, by }) => ({ kind, by }))
  }

  test('the bars are there, and a list, a wide table and a long page may scroll', async () => {
    expect(await found(`<div style="height: 200px; width: 300px; overflow: auto">${LINES.repeat(40)}</div>
      <div style="width: 300px; overflow-x: auto"><div style="width: 900px; height: 90px">A table</div></div><div style="height: 2000px"></div>`)).toEqual([])
  }, 30_000)
  test('a box that scrolls by a few pixels: a line that is a little higher than its box, and a bar that comes only because of the other one', async () => {
    expect(await found('<div style="height: 24px; width: 300px; overflow: auto"><p style="line-height: 27px">One line</p></div>')).toEqual([{ kind: 'little', by: 3 }])
    // as much as a thin bar is wide
    expect(await found(`<div style="height: 60px; width: 300px; overflow: auto"><div style="width: 300px">${LINES.repeat(9)}</div></div>`)).toEqual([{ kind: 'little', by: process.platform === 'darwin' ? 11 : 10 }])
  }, 30_000)
  test('a bar across a row of tabs', async () => {
    expect(await found('<div style="height: 40px; width: 300px; overflow-x: auto; white-space: nowrap">Overview and everything else that somebody may want to see here</div>')).toMatchObject([{ kind: 'strip' }])
    // its bar is left out, and the keys and the wheel move it
    expect(await found('<div style="height: 40px; width: 300px; overflow-x: auto; white-space: nowrap; scrollbar-width: none">Overview and everything else that somebody may want to see here</div>')).toEqual([])
  }, 30_000)
  test('a page that is as wide as the window together with its bar', async () => {
    expect(await found('<div style="height: 2000px; width: 100vw; margin-left: -20px"></div>')).toEqual([{ kind: 'sideways', by: 15 }])
  }, 30_000)
})
