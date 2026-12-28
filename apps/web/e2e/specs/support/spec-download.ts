/** **Download spec** on the page of a spec (`SpecDownload` of `RepoSyncStatus.tsx`): a menu of its own, on the new screens the menu of the page. Nobody sees its entries until it is open. */
import type { Locator, Page } from '@playwright/test'
import { en } from '../../support/session-checks.ts'
import { expect } from './specs-fixtures.ts'

/** The button that opens the menu. */
export const downloadMenu = (page: Page): Locator => page.locator('summary', { hasText: en('specs.repo.download.spec') }).or(page.locator('[data-page-bar-menu]'))

/** What says that this is the archive, on the screens of before and on the new ones. */
export const ARCHIVE_WORDS = [en('specs.repo.download.specZip'), en('specs.frame.menu.specZip')]

/** The link of the archive, with its menu open. */
export async function specDownload(page: Page): Promise<Locator> {
  const link = page.locator('[data-download-spec]')
  await expect(downloadMenu(page)).toBeVisible({ timeout: 15_000 })
  if (!(await link.isVisible())) await downloadMenu(page).click()
  await expect(link).toBeVisible()
  return link
}
