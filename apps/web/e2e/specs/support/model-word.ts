/**
 * The word for the model (Recommended, Strong, Quick) in the row of an item, in the window of a run or in a form: a list, or with
 * `specs.full_depth` a button with a menu (TIM-2). A test that uses these holds both ways.
 */
import type { Locator, Page } from '@playwright/test'
import { expect } from './specs-fixtures.ts'

const picker = (at: Locator): Locator => at.locator('select, button[data-model-word-choice]')

export const expectWord = (at: Locator, word: string): Promise<void> =>
  expect
    .poll(() => picker(at).evaluate((one) => (one instanceof HTMLSelectElement ? one.value : one.getAttribute('data-model-word-choice'))), { timeout: 15_000 })
    .toBe(word)

export async function chooseWord(page: Page, at: Locator, word: string): Promise<void> {
  await expect(picker(at)).toBeVisible()
  const list = at.locator('select')
  if ((await list.count()) > 0) return void (await list.selectOption(word))
  await picker(at).click()
  await page.locator(`[data-model-word-menu] [data-model-word="${word}"]`).click()
}
