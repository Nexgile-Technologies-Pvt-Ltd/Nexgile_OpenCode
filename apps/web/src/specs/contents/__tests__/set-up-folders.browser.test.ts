/** **Set up folders**, in Chromium, while the features of the project are still being read: what they change, and what they leave alone. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { SetUpFoldersPage } from './fixtures/set-up-folders-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/set-up-folders-entry.tsx'))

describe.skipIf(fixture.isMissing)('features that are read late', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const radio = (page: Page, structure: string) => page.locator(`input[type="radio"][value="${structure}"]`)
  /** The answer came, and the page drew what it can offer now. */
  const answer = async (page: Page) => {
    await page.evaluate(() => (window as unknown as SetUpFoldersPage).answer())
    await page.locator('[data-structure-choice="features"]', { hasText: 'No spec names a feature' }).waitFor({ state: 'detached', timeout: 5_000 })
  }

  test('the choice follows what the project has while nobody did anything, and the keyboard goes with it', async () => {
    await fixture.open(async (page) => {
      await radio(page, 'parts').focus()
      expect(await radio(page, 'parts').isChecked()).toBe(true)
      await answer(page)
      expect(await radio(page, 'features').isChecked()).toBe(true)
      await page.locator('input[type="radio"][value="features"]:focus').waitFor({ timeout: 5_000 })
    })
  }, 60_000)

  test('whoever writes the names of the parts goes on writing, also when only the cursor stands there', async () => {
    for (const isTyped of [true, false])
      await fixture.open(async (page) => {
        const names = page.locator('textarea')
        await names.click()
        if (isTyped) await names.fill('Orders')
        await answer(page)
        await page.keyboard.press('ControlOrMeta+End')
        await page.keyboard.type('\nReturns')
        expect(await radio(page, 'parts').isChecked()).toBe(true)
        expect(await names.inputValue()).toEndWith('\nReturns')
        expect(await page.locator('[data-planned-folder="Returns"]').count()).toBe(1)
      })
  }, 60_000)

  test('what was sent stays what the page shows', async () => {
    await fixture.open(async (page) => {
      await page.locator('[data-set-up-create]').click()
      await answer(page)
      const sent = await page.evaluate(() => (window as unknown as SetUpFoldersPage).sent)
      expect(sent).toHaveLength(1)
      expect(await page.locator('[data-planned-folder]').evaluateAll((all) => all.map((folder) => folder.getAttribute('data-planned-folder')))).toEqual(sent[0]!)
    })
  }, 60_000)
})
