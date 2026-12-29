/** **Download spec** on the page of a spec (`SpecDownload` of `RepoSyncStatus.tsx`), an entry of the page's menu. Nobody sees its entries until it is open. */
import type { Locator, Page } from '@playwright/test'
import { en } from '../../support/session-checks.ts'
import { expect } from './specs-fixtures.ts'

/** The button that opens the menu. */
export const downloadMenu = (page: Page): Locator => page.locator('[data-page-bar-menu]')

/** What says that this is the archive. */
export const ARCHIVE_WORDS = [en('specs.frame.menu.specZip')]

/** The link of the archive, with its menu open. */
export async function specDownload(page: Page): Promise<Locator> {
  const link = page.locator('[data-download-spec]')
  await expect(downloadMenu(page)).toBeVisible({ timeout: 15_000 })
  if (!(await link.isVisible())) await downloadMenu(page).click()
  await expect(link).toBeVisible()
  return link
}
