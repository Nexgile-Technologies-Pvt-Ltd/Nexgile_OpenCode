/** The Templates page of a project's settings. */
import type { Page } from '@playwright/test'

/** Shows what belongs to the pages of a change: with specs.full_depth it has a tab of its own (DPH-2), before it stands in the one list. */
export async function openChangeTemplates(page: Page): Promise<void> {
  const tab = page.locator('[data-template-tab="change"]')
  const standard = page.locator('[data-writing-standard]')
  await tab.or(standard).first().waitFor()
  if ((await tab.count()) > 0) await tab.click()
  await standard.waitFor()
}
