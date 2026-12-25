/** **Download spec** on the page of a spec (`SpecDownload` of `RepoSyncStatus.tsx`): a menu, whose entries nobody sees until it is open. */
import type { Locator, Page } from '@playwright/test'
import { en } from '../../support/session-checks.ts'
import { expect } from './specs-fixtures.ts'

/** The button that opens the menu. */
export const downloadMenu = (page: Page): Locator => page.locator('summary', { hasText: en('specs.repo.download.spec') })

/** The link of the archive, with its menu open. */
export async function specDownload(page: Page): Promise<Locator> {
  const link = page.locator('[data-download-spec]')
  await expect(downloadMenu(page)).toBeVisible({ timeout: 15_000 })
  if (!(await link.isVisible())) await downloadMenu(page).click()
  await expect(link).toBeVisible()
  return link
}
