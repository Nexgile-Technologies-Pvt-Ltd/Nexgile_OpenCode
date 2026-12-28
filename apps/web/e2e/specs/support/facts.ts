/**
 * The line of facts under the name of a feature, a design, a product page and a skill, on the new screens (PGE-5). A press opens it; what
 * was a block of its own above the text of the pages of before stands in it then. On a page of before this does nothing.
 */
import type { Page } from '@playwright/test'
import { expect } from '../../support/fixtures.ts'
import { isNewPage, showTab } from './side-panel.ts'

export async function openFacts(page: Page): Promise<void> {
  await expect(page.locator('[data-document-frame], [data-side-panel-tab]').first()).toBeAttached({ timeout: 30_000 })
  if (!(await isNewPage(page))) return
  const line = page.locator('[data-facts-line="open"], [data-facts-line="closed"]')
  await expect(line).toBeVisible({ timeout: 30_000 })
  if ((await line.getAttribute('data-facts-line')) === 'closed') await line.locator('[data-facts-open]').click()
  await expect(page.locator('[data-facts]')).toBeVisible()
}

/** The file that the document is in the repository: above the text of a page of before, under Connections on the new screens. */
export async function expectFile(page: Page, name: string, file: string): Promise<void> {
  const paper = page.locator(`[data-project-doc="${name}"]`)
  await expect(paper).toBeVisible({ timeout: 30_000 })
  await showTab(page, 'connections')
  await expect((await isNewPage(page)) ? page.locator('.frame-panel .side-facts') : paper).toContainText(file)
}
