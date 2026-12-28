/**
 * Where a person begins something new in a project, on both screens: **New spec** on its home before, and on the new screens the door to
 * **New change** (HLP-2), where the dialog with the fields of a spec stands behind "More choices".
 */
import type { Locator, Page } from '@playwright/test'
import { expect, openShown, specsPaths, type SpecsTeam } from './specs-fixtures.ts'

const DOOR = '[data-new-change-door]'
/** The buttons of a project's home that begin something new. Nobody has one who may not write. */
export const BEGIN_NEW = `[data-new-spec], ${DOOR}`

/** Opens the dialog with the fields of a new spec, from the project's home. */
export async function openNewSpec(page: Page, team: SpecsTeam, key: string): Promise<Locator> {
  const begin = page.locator(BEGIN_NEW).first()
  await openShown(page, team, specsPaths.project(team.orgSlug, key), begin)
  const isDoor = await begin.evaluate((button, door) => button.matches(door), DOOR)
  await begin.click()
  if (isDoor) await page.locator('[data-more-choices]').click()
  const dialog = page.locator('[data-settings-dialog="new-spec"]')
  await expect(dialog).toBeVisible()
  return dialog
}
