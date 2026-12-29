/**
 * Where a person begins something new in a project: the door to **New change** on its home (HLP-2). The dialog with the fields of a spec
 * stands behind "More choices" there.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, openShown, specsPaths, type SpecsTeam } from './specs-fixtures.ts'

/** The door on the project's home. Nobody has it who may not write. */
export const BEGIN_NEW = '[data-new-change-door]'

/** Opens the dialog with the fields of a new spec, from the project's home. */
export async function openNewSpec(page: Page, team: SpecsTeam, key: string): Promise<Locator> {
  const begin = page.locator(BEGIN_NEW).first()
  await openShown(page, team, specsPaths.project(team.orgSlug, key), begin)
  await begin.click()
  await page.locator('[data-more-choices]').click()
  const dialog = page.locator('[data-settings-dialog="new-spec"]')
  await expect(dialog).toBeVisible()
  return dialog
}
