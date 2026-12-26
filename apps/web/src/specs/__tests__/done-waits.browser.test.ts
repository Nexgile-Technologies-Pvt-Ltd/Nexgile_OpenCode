/** "This still waits for something" in Chromium: each answer closes the question. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/done-waits-entry.tsx'))

describe.skipIf(fixture.isMissing)('the question before Done', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  test('Cancel, Escape and the confirmation close it', async () => {
    await fixture.open(async (page) => {
      const dialog = page.locator('dialog')
      const ask = async () => {
        await page.locator('select').selectOption('done')
        await dialog.waitFor()
      }
      await ask()
      await dialog.locator('button').first().click()
      await page.waitForTimeout(300)
      expect([await dialog.count(), await page.locator('p').innerText()]).toEqual([0, 'ready'])
      await ask()
      await page.keyboard.press('Escape')
      await page.waitForTimeout(300)
      expect([await dialog.count(), await page.locator('p').innerText()]).toEqual([0, 'ready'])
      await ask()
      await dialog.locator('button').last().click()
      await page.waitForTimeout(300)
      expect([await dialog.count(), await page.locator('p').innerText()]).toEqual([0, 'done'])
    })
  }, 60_000)
})
