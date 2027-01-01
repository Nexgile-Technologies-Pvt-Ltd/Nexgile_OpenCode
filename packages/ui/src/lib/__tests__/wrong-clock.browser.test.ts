/**
 * The pages of a run with NEXGILE_E2E_WRONG_CLOCK (../wrong-clock.ts), in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import type { Browser } from '@playwright/test'
import { withWrongClock, wrongClock } from '../wrong-clock'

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
if (typeof browser === 'string') console.warn(`[wrong-clock.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
})

const HOUR = 3_600_000

test('how far it is ahead comes in minutes, and nothing else is taken for it', () => {
  expect([undefined, '', '0', '120', '-4320'].map((value) => wrongClock(value))).toEqual([0, 0, 0, 2 * HOUR, -72 * HOUR])
  for (const wrong of ['two hours', '1.5', '999999999']) expect(() => wrongClock(wrong)).toThrow('a whole number of minutes')
})

describe.skipIf(typeof browser === 'string')('a page whose computer has a wrong clock', () => {
  test('reads the wrong time in every way, and keeps the days that somebody gives it', async () => {
    const context = await withWrongClock(browser as Browser, -72 * HOUR).newContext()
    try {
      const page = await context.newPage()
      const read = await page.evaluate(() => {
        class Later extends Date {}
        const given = new Date(2026, 11, 24, 18, 30)
        return {
          now: [Date.now(), new Date().getTime(), Date.parse(Date()), new Later().getTime()],
          given: [given.getFullYear(), given.getMonth(), given.getMinutes(), new Date('2026-12-24T18:30:00Z').getTime(), Date.parse('2026-12-24T18:30:00Z'), Date.UTC(2026, 11, 24, 18, 30)],
          is: [new Date() instanceof Date, new Later() instanceof Later, given.constructor === Date, Object.prototype.toString.call(given)],
        }
      })
      for (const now of read.now) expect(Math.abs(now - (Date.now() - 72 * HOUR))).toBeLessThan(10_000)
      const moment = Date.parse('2026-12-24T18:30:00Z')
      expect(read.given).toEqual([2026, 11, 30, moment, moment, moment])
      expect(read.is).toEqual([true, true, true, '[object Date]'])
    } finally {
      await context.close()
    }
  })
})
