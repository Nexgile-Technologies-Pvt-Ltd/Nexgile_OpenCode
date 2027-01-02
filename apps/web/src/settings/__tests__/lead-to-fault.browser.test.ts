/** In Chromium: where the keyboard goes after a press on a dialog's button that is refused (`@nexgile/ui/refused-field`). */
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

  test('says what is wrong with the field in which the keyboard stands already, each time and not for long', async () => {
    await fixture.open(async (page) => {
      const said = page.locator('dialog > [data-fault-said]')
      await page.locator('#open-marks').click()
      await page.locator('#name').fill('Refunds')
      for (let press = 0; press < 2; press++) {
        await page.locator('#reason').focus()
        await page.evaluate(() => (document.querySelector('form') as HTMLFormElement).requestSubmit())
        await page.waitForFunction(() => document.querySelector('dialog > [data-fault-said]')!.textContent === 'Say why.')
        expect(await standsAt(page)).toBe('reason')
        await page.waitForFunction(() => document.querySelector('dialog > [data-fault-said]')!.textContent === '')
      }
      // led there from the button, the field itself is read out with what is wrong
      await page.locator('#save').click()
      expect(await standsAt(page)).toBe('reason')
      expect(await said.textContent()).toBe('')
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
