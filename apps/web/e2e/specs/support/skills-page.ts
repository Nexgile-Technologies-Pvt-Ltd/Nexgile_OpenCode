/**
 * The Skills page of a project (LRN-2): what can be done with a skill is an entry of the menu of its line, and what adds one an entry of
 * the menu of the page.
 */
import type { Locator, Page } from '@playwright/test'
import { en } from '../../support/session-checks.ts'
import { expect } from './specs-fixtures.ts'

const DEEDS = ['update', 'merge', 'keep', 'publish', 'rename', 'delete'] as const
export type SkillDeed = (typeof DEEDS)[number]
const ADD = { upload: '[data-upload-skills-open]', builtin: '[data-add-builtin-open]', library: '[data-add-library-open]' } as const
const pageMenu = (page: Page) => page.locator('[data-page-bar-menu]')

/** The line of a skill, by its name. */
export function skillRow(page: Page, name: string, category?: string): Locator {
  const marked = `[data-skill="${name}"]`
  return page.locator(category ? `[data-skill-area="${category}"] [data-row]` : '[data-row]').filter({ has: page.locator(marked) })
}

/** What a person can do with a skill, in the order of `DEEDS`. */
export async function skillDeeds(row: Locator): Promise<SkillDeed[]> {
  await expect(row).toBeVisible()
  const page = row.page()
  await row.locator('[data-row-menu]').click()
  const entries = await page.locator('[data-row-actions] [data-row-action]').evaluateAll((list) => list.map((entry) => entry.getAttribute('data-row-action')))
  // the menu takes the keys once it has the focus, in Safari a moment after its entries are there
  await expect(page.locator('[data-row-actions]:focus-within')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-row-actions]')).toHaveCount(0)
  return DEEDS.filter((deed) => entries.includes(deed))
}

export async function doWithSkill(row: Locator, deed: SkillDeed): Promise<void> {
  await row.locator('[data-row-menu]').click()
  await row.page().locator(`[data-row-actions] [data-row-action="${deed}"]`).click()
}

export async function openSkillOf(row: Locator): Promise<void> {
  await row.locator('[data-row-stop="name"]').click()
}

/** The line names the kinds of writing that the skill is tied to, or none. */
export async function saysRules(row: Locator, kinds: string | null): Promise<void> {
  if (kinds === null) return expect(row).not.toContainText(en('specs.skills.page.rulesFor', { kinds: '' }).trim())
  await expect(row).toContainText(en('specs.skills.page.rulesFor', { kinds }))
}

/** Whether the person can add skills this way. */
export async function canAdd(page: Page, how: keyof typeof ADD): Promise<boolean> {
  await expect(page.locator('[data-row]').first()).toBeVisible()
  // where the search has a place of its own (in full depth) a reader's menu would be empty, so there is none
  if ((await pageMenu(page).count()) === 0) return false
  await pageMenu(page).click()
  await expect(page.getByRole('menuitem').first()).toBeVisible()
  const found = await page.locator(ADD[how]).count()
  await page.keyboard.press('Escape')
  return found > 0
}

/** Opens a dialog that adds skills, with the keyboard. What gets the focus back when it closes is answered. */
export async function openAdd(page: Page, how: keyof typeof ADD): Promise<Locator> {
  const button = page.locator(ADD[how])
  const from = pageMenu(page)
  await from.focus()
  await page.keyboard.press('Enter')
  await button.focus()
  await page.keyboard.press('Enter')
  return from
}
