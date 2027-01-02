/**
 * What a page says of a time while nobody touches it (each-minute.tsx): ages go on, and after midnight a message of the evening has its day.
 *
 * Needs a browser (`npx playwright install`), or that of a container at `NEXGILE_BROWSER_AT=ws://…`; without it the test is skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'

const AT = process.env.NEXGILE_BROWSER_AT
const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'fixtures/each-minute-entry.tsx')], target: 'browser', format: 'iife' })
const CODE = await built.outputs[0]!.text()

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32' && !AT) return "Playwright's launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await (AT ? chromium.connect(AT) : chromium.launch())
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}
const browser = await launch()
if (typeof browser === 'string') console.warn(`[each-minute.browser.test] skipped: ${browser}`)
afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('a page that stays open', () => {
  test('ages go on each minute; after midnight "11:40 PM" says of which day it is, and a part that takes only the day is left alone for the rest of it', async () => {
    const page = await (browser as Browser).newPage({ locale: 'en-US', timezoneId: 'Europe/Berlin' })
    try {
      await page.clock.install({ time: new Date('2027-01-02T23:58:00+01:00') })
      await page.setContent('<!doctype html><html lang="en"><body><div id="root"></div></body></html>')
      await page.addScriptTag({ content: CODE })
      const says = () => page.evaluate(() => ['sent', 'age', 'day'].map((id) => document.getElementById(id)!.textContent))
      const drawn = () => page.evaluate(() => Number(document.body.dataset.drawn))
      await page.waitForSelector('#day')
      expect(await says()).toEqual(['11:40 PM', '0 min', 'Sat Jan 02 2027'])
      await page.clock.runFor(61_000)
      expect(await says()).toEqual(['11:40 PM', '1 min', 'Sat Jan 02 2027'])
      await page.clock.runFor(120_000)
      expect(await says()).toEqual(['Jan 2, 11:40 PM', '3 min', 'Sun Jan 03 2027'])
      await page.clock.runFor(60_000)
      const before = await drawn()
      await page.clock.runFor(10 * 60_000)
      expect([await says(), await drawn()]).toEqual([['Jan 2, 11:40 PM', '14 min', 'Sun Jan 03 2027'], before])
    } finally {
      await page.close()
    }
  }, 60_000)
})
