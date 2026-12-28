/**
 * The pages of Feedback, on the screens of before and on the new ones (FDB-2). There the plain address asks "What should happen?", the list
 * of all messages is `?view=list`, and what the page of a theme held stands in its menu and in "More".
 */
import { expect, type Page } from '@playwright/test'
import { HAS_NEW_SCREENS, specsPaths, type SpecsTeam } from './specs-fixtures.ts'

/** The list of all messages. */
export const allFeedbackPath = (team: SpecsTeam, key: string): string => `${specsPaths.project(team.orgSlug, key)}/feedback${HAS_NEW_SCREENS ? '?view=list' : ''}`

/** Unfolds "More" of the theme that is shown, unless it is open. It is, when it holds something. */
export async function openThemeMore(page: Page): Promise<void> {
  const more = page.locator('[data-desk-more]')
  await expect(more.or(page.locator('[data-theme-details]')).first()).toBeVisible()
  if ((await more.count()) === 0) return
  if ((await more.getAttribute('data-desk-more')) === 'closed') await more.locator('[data-desk-more-toggle]').click()
  await expect(more).toHaveAttribute('data-desk-more', 'open')
}

/** Create work item, of the theme that is shown. */
export async function createWorkItemOfTheme(page: Page): Promise<void> {
  if (!HAS_NEW_SCREENS) return page.locator('[data-theme-create-work-item]').click()
  await page.locator('[data-desk-theme-menu]').click()
  await page.locator('[data-desk-action="work-item"]').click()
}
