/** What a box says about its words (`use-said-of.ts`), in Chromium. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/said-of-entry.tsx'))

describe.skipIf(fixture.isMissing)('what a box says about its words', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const button = (page: Page, name: string) => page.getByRole('button', { name })
  const drawn = (page: Page) => page.evaluate(() => (window as unknown as { made: { drawn: number } }).made.drawn)

  test('goes with the first letter, and does not come back with the same words', async () => {
    await fixture.open(async (page) => {
      await button(page, 'Send').click()
      await page.getByRole('alert').waitFor()
      await page.getByLabel('Words').pressSequentially('a')
      await page.getByRole('alert').waitFor({ state: 'detached' })
      await page.keyboard.press('Backspace')
      expect(await page.getByLabel('Words').inputValue()).toBe('')
      expect(await page.getByRole('alert').count()).toBe(0)
      await button(page, 'Send').click()
      await page.getByRole('alert').waitFor()
    })
  }, 60_000)

  test('goes with anything else that it was about', async () => {
    await fixture.open(async (page) => {
      await button(page, 'Send').click()
      await page.getByRole('alert').waitFor()
      await button(page, 'Busy').click()
      await page.getByRole('alert').waitFor({ state: 'detached' })
      await button(page, 'Busy').click()
      expect(await page.getByRole('alert').count()).toBe(0)
    })
  }, 60_000)

  test('a letter draws the box once', async () => {
    await fixture.open(async (page) => {
      await page.getByLabel('Words').waitFor()
      const before = await drawn(page)
      await page.getByLabel('Words').pressSequentially('A customer asks for a refund.')
      expect((await drawn(page)) - before).toBe('A customer asks for a refund.'.length)
    })
  }, 60_000)
})
