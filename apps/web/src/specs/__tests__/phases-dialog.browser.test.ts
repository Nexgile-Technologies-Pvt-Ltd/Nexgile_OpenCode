/**
 * The phases of the roadmap on a busy machine, in Chromium: a change is sent once and the next field takes the letters,
 * and an old answer does not replace a newer one.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'
import type { PhasesPage } from './fixtures/phases-dialog-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/phases-dialog-entry.tsx'))

describe.skipIf(fixture.isMissing)('the phases dialog on a busy machine', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const changes = (page: Page) => page.evaluate(() => (window as unknown as PhasesPage).changes)
  /** The change is stored and read again. The fields stay usable all the while, the buttons that move and delete do not. */
  const isUnlocked = (page: Page) => page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[data-phase-delete="two"]')!.disabled)

  test('a day is sent once, and the name that is typed right after it is not lost', async () => {
    await fixture.open(async (page) => {
      const start = page.locator('[data-phase-start="two"]')
      await start.fill('2027-01-11')
      await start.press('Enter')
      await isUnlocked(page)
      const name = page.locator('[data-phase-name="two"]')
      await name.focus()
      await name.selectText()
      await page.keyboard.type('Sprint 3')
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => (window as unknown as PhasesPage).changes.length > 1)
      expect(await changes(page)).toEqual([{ startDate: '2027-01-11' }, { name: 'Sprint 3' }])
      await isUnlocked(page)
      expect([await start.inputValue(), await name.inputValue()]).toEqual(['2027-01-11', 'Sprint 3'])
    })
  }, 60_000)

  test('a phase that is moved twice goes two places', async () => {
    await fixture.open(async (page) => {
      await page.locator('[data-phase-down="one"]').click()
      await page.locator('[data-phase-down="one"]').click()
      await page.waitForFunction(() => (window as unknown as PhasesPage).changes.length > 1)
      expect(await changes(page)).toEqual([{ position: 1 }, { position: 2 }])
      await isUnlocked(page)
      expect(await page.locator('[data-phase-row]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-phase-row')))).toEqual(['two', 'three', 'one'])
    })
  }, 60_000)

  test('the answer to an earlier question does not replace the one to a later question', async () => {
    await fixture.open(async (page) => {
      const name = page.locator('[data-phase-name="one"]')
      await name.waitFor()
      await page.evaluate(() => {
        const it = window as unknown as PhasesPage
        it.slowReads = [700, 20]
        it.colleague('one', 'Old')
        it.colleague('one', 'New')
      })
      await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[data-phase-name="one"]')!.value === 'New')
      await page.waitForTimeout(1_000)
      expect(await name.inputValue()).toBe('New')
    })
  }, 60_000)
})
