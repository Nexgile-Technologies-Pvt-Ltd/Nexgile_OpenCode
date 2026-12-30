/**
 * The line of facts under the name of a feature, a design, a product page and a skill (PGE-5). A press opens it, and every fact stands in
 * it with its words.
 */
import type { Page } from '@playwright/test'
import { expect } from '../../support/fixtures.ts'
import { showTab } from './side-panel.ts'

export async function openFacts(page: Page): Promise<void> {
  const line = page.locator('[data-facts-line="open"], [data-facts-line="closed"]')
  await expect(line).toBeVisible({ timeout: 30_000 })
  if ((await line.getAttribute('data-facts-line')) === 'closed') await line.locator('[data-facts-open]').click()
  await expect(page.locator('[data-facts]')).toBeVisible()
}

/** The file that the document is in the repository: it stands under Connections. */
export async function expectFile(page: Page, name: string, file: string): Promise<void> {
  await expect(page.locator(`[data-project-doc="${name}"]`)).toBeVisible({ timeout: 30_000 })
  await showTab(page, 'connections')
  await expect(page.locator('.frame-panel .side-facts')).toContainText(file)
}
