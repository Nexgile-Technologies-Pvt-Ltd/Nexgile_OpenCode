/**
 * The pages of a run with NEXGILE_E2E_LATE_DRAWING (../late-drawing.ts), in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import type { Browser } from '@playwright/test'
import { lateDrawing, withLateDrawing } from '../late-drawing.ts'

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
if (typeof browser === 'string') console.warn(`[late-drawing.browser.test] skipped: Chromium is not installed (${browser})`)

/** As React's scheduler works: a message to itself, and one more from there when the work takes longer. */
const order = async (ms: number): Promise<string[]> => {
  const context = await withLateDrawing(browser as Browser, ms).newContext()
  try {
    const page = await context.newPage()
    await page.goto('data:text/html,<title>Order</title>')
    return await page.evaluate(() => new Promise<string[]>(resolve => {
      const seen: string[] = []
      const { port1, port2 } = new MessageChannel()
      let part = 0
      port1.onmessage = () => {
        seen.push(`part ${++part}`)
        if (part < 3) port2.postMessage(null)
        else resolve(seen)
      }
      port2.postMessage(null)
      setTimeout(() => seen.push('timer'), 30)
    }))
  } finally {
    await context.close()
  }
}

test('a number of milliseconds, or none', () => {
  expect([undefined, '', '0', '120'].map(value => lateDrawing(value))).toEqual([0, 0, 0, 120])
  for (const wrong of ['yes', '-1', '1.5', '60000']) expect(() => lateDrawing(wrong)).toThrow('NEXGILE_E2E_LATE_DRAWING')
})

describe.skipIf(typeof browser === 'string')('the drawing of a page', () => {
  afterAll(async () => {
    if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
  }, 30_000)

  test('comes at once without the switch, and after the timers of the page with it; its further parts are not late again', async () => {
    expect(await order(0)).toEqual(['part 1', 'part 2', 'part 3'])
    expect(await order(120)).toEqual(['timer', 'part 1', 'part 2', 'part 3'])
  }, 60_000)
})
