/**
 * A template was stored, but the answer got lost, in Chromium. "Save" again finds the very text there and says "saved", also when the page
 * reads the template a second time meanwhile (the project tells every page that the template changed) and that reading comes first.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/save-again-entry.tsx'))
const CHANGED = (en as Record<string, string>)['specs.project.templates.changedMeanwhile']!

describe.skipIf(fixture.isMissing)('a template that is saved again after a lost answer', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const waiting = (page: Page, count: number) =>
    page.waitForFunction((wanted) => (window as unknown as { readings: unknown[] }).readings.length === wanted, count, { timeout: 5_000 })
  const letGo = (page: Page, index: number) => page.evaluate((one) => (window as unknown as { readings: (() => void)[] }).readings[one]!(), index)
  const says = (page: Page, words: string) => page.waitForFunction((wanted) => document.querySelector('[data-said]')?.textContent === wanted, words, { timeout: 5_000 })

  /** Typed, saved without an answer, saved again; the page's own reading is overtaken by a second one. */
  async function overtaken(page: Page): Promise<void> {
    await page.waitForFunction(() => document.querySelector('textarea')?.value === 'Before.\n')
    await page.locator('textarea').fill('Mine.\n')
    await page.locator('[data-save]').click()
    await page.waitForFunction(() => document.querySelector('[data-said]')?.textContent !== '')
    await page.locator('[data-save]').click()
    await waiting(page, 1)
    await page.locator('[data-read]').click()
    await waiting(page, 2)
    await letGo(page, 1)
    await letGo(page, 0)
  }

  test('is saved, and nobody else is blamed', async () => {
    await fixture.open(async (page) => {
      await overtaken(page)
      await says(page, 'saved')
      expect(await page.locator('textarea').inputValue()).toBe('Mine.\n')
      expect(await page.locator('[data-dirty]').textContent()).toBe('false')
    })
  }, 60_000)

  test('somebody else\'s text is still said, and the one typed here stays', async () => {
    await fixture.open(async (page) => {
      await page.goto(`${page.url()}?theirs`)
      await overtaken(page)
      await says(page, CHANGED)
      expect(await page.locator('textarea').inputValue()).toBe('Mine.\n')
      expect(await page.locator('[data-dirty]').textContent()).toBe('true')
    })
  }, 60_000)
})
