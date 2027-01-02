/**
 * The field that narrows a list by a day (DayFilter.tsx), in Chromium: the list follows whole days only, not what stands in the field between two keys.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Locator, Page } from '@playwright/test'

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
if (typeof browser === 'string') console.warn(`[day-filter.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

const SAYS = 'Not a whole day'

describe.skipIf(typeof browser === 'string')('the field that narrows a list by a day', () => {
  async function withList(use: (parts: { page: Page; field: Locator; days: () => Promise<string> }) => Promise<void>): Promise<void> {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'fixtures/day-filter-entry.tsx')], target: 'browser', define: { 'process.env.NODE_ENV': '"production"' } })
    const page = await (browser as Browser).newPage({ locale: 'en-US' })
    try {
      await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>')
      await page.addScriptTag({ content: await built.outputs[0]!.text(), type: 'module' })
      await page.locator('output').waitFor()
      await use({ page, field: page.getByLabel('To this day'), days: () => page.locator('output').innerText() })
    } finally {
      await page.close()
    }
  }
  /** Key by key, from the first part of the field on. */
  async function type(page: Page, field: Locator, keys: string): Promise<void> {
    await field.blur()
    await field.focus()
    await page.keyboard.type(keys)
  }

  test('a day that is typed over another one is taken once it is whole: no empty list in between, and no year 2, 20 or 202', () => withList(async ({ page, field, days }) => {
    await type(page, field, '02282027')
    expect(await field.inputValue()).toBe('2027-02-28')
    // the month alone, and then each figure of the day, make another whole day of the year before
    expect(await days()).toBe('2026-11-01, 2026-02-01, 2026-02-02, 2026-02-28, 2027-02-28')
  }), 60_000)

  test('a day that there is not leaves the list as it is, and says so when the field is left', () => withList(async ({ page, field, days }) => {
    await type(page, field, '0231')
    await field.blur()
    expect(await days()).toBe('2026-11-01, 2026-02-01, 2026-02-03')
    await page.getByText(SAYS).waitFor()
    // whoever shows the whole list again gives up what was begun
    await page.getByRole('button', { name: 'Show all' }).click()
    expect(await days()).toBe('2026-11-01, 2026-02-01, 2026-02-03, all')
    expect(await page.getByText(SAYS).count()).toBe(0)
    expect(await field.evaluate((one: HTMLInputElement) => one.validity.badInput)).toBe(false)
  }), 60_000)

  test('a field that is emptied part by part shows the whole list when it is left', () => withList(async ({ page, field, days }) => {
    await field.focus()
    for (const key of ['Delete', 'Tab', 'Delete', 'Tab', 'Delete']) await page.keyboard.press(key)
    expect(await days()).toBe('2026-11-01')
    await field.blur()
    expect(await days()).toBe('2026-11-01, all')
    expect(await page.getByText(SAYS).count()).toBe(0)
  }), 60_000)
})
