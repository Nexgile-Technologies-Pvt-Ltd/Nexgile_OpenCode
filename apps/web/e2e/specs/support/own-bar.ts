/**
 * What can be done with a whole page of a smaller tool: the main button of the page's bar and the entries of the bar's menu. The filters
 * of a list are behind one button. The pages of the tests' bugs and of a shared document have their buttons on the page.
 */
import type { Locator, Page } from '@playwright/test'
import { expect } from './specs-fixtures.ts'

const menuOf = (page: Page) => page.locator('[data-page-bar-menu]')
const entriesOf = (page: Page) => page.locator('[data-page-bar-entries]')

/** The button or the entry, ready to be pressed: the menu is open when it is in there. */
export async function tool(page: Page, marker: string): Promise<Locator> {
  // a button that has no room in the bar is still in the page, unseen
  const found = page.locator(marker).filter({ visible: true })
  await expect(async () => {
    if (await found.first().isVisible()) return
    if ((await menuOf(page).count()) > 0 && (await entriesOf(page).count()) === 0) await menuOf(page).click({ timeout: 2_000 })
    await expect(found.first()).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
  return found
}

export async function pressTool(page: Page, marker: string): Promise<void> {
  await (await tool(page, marker)).click()
}

/** Escape within some milliseconds after a menu was closed and opened again is lost: the browser still takes the closed one away. */
async function closeMenu(page: Page): Promise<void> {
  await expect(async () => {
    await page.keyboard.press('Escape')
    await expect(entriesOf(page)).toHaveCount(0, { timeout: 500 })
  }).toPass({ timeout: 10_000 })
}

/** Whether this person can do it. The page is there already when this is asked. */
export async function hasTool(page: Page, marker: string): Promise<boolean> {
  const found = page.locator(marker)
  if ((await found.count()) > 0) return true
  if ((await menuOf(page).count()) === 0) return false
  await menuOf(page).click()
  await expect(entriesOf(page)).toBeVisible()
  const isThere = (await found.count()) > 0
  await closeMenu(page)
  return isThere
}

/** What shows that the page has the tool: itself, or the menu that it is in. */
export const toolOrMenu = (page: Page, marker: string): Locator => page.locator(marker).or(menuOf(page)).first()

/** The dialog that the tool opened is closed: the focus is where it was, at the tool or at the menu that it is in. */
export async function expectBackAt(page: Page, marker: string): Promise<void> {
  const itself = page.locator(marker)
  await expect((await itself.count()) > 0 ? itself.first() : menuOf(page)).toBeFocused()
}

/** The filters of a list are in sight, so that they can be chosen. */
export async function openFilters(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  const button = page.locator('[data-filters-open]')
  if ((await button.getAttribute('aria-expanded')) === 'false') await button.click()
  await expect(button).toHaveAttribute('aria-expanded', 'true')
}

/** The button that shows the filters of the themes, and the one that takes them all back. */
export const FILTERS = '[data-filters-open]'
export const CLEAR_FILTERS = '[data-filters-clear]'
