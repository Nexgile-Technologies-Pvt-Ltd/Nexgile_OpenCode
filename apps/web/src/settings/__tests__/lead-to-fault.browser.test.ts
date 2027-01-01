/** In Chromium: where the keyboard goes after a press on a dialog's button that is refused (`components/lead-to-fault.ts`). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Page } from '@playwright/test'
import { join } from 'node:path'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/lead-to-fault-entry.tsx'))

/** Where the keyboard stands once the page has drawn the press and what follows it. */
const standsAt = async (page: Page): Promise<string> => {
  await page.evaluate(() => new Promise((done) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(done)), 200)))
  return page.evaluate(() => document.activeElement?.id ?? '')
}

describe.skipIf(fixture.isMissing)('a dialog that is sent with something missing', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  test('leads to the first field that is marked as wrong, and from there to the next one', async () => {
    await fixture.open(async (page) => {
      await page.locator('#open-marks').click()
      await page.locator('#save').click()
      expect(await standsAt(page)).toBe('name')
      await page.keyboard.type('Refunds')
      await page.keyboard.press('Enter')
      expect(await standsAt(page)).toBe('reason')
    })
  }, 60_000)

  test('leaves the keyboard where the dialog itself has led it: choices carry no mark', async () => {
    await fixture.open(async (page) => {
      await page.locator('#open-own').click()
      await page.locator('#save').click()
      expect(await standsAt(page)).toBe('accept')
      await page.keyboard.press('Space')
      await page.locator('#save').click()
      expect(await standsAt(page)).toBe('name')
    })
  }, 60_000)
})
