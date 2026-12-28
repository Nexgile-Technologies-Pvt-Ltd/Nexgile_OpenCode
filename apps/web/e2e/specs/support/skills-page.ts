/**
 * The Skills page of a project, for tests that run on the screens of before and on the new ones (LRN-2, `NEXGILE_E2E_NEW_SCREENS=0` for the first): what was a
 * button on the page is an entry of the menu of the page, or of the menu of the skill's line.
 */
import type { Locator, Page } from '@playwright/test'
import { en } from '../../support/session-checks.ts'
import { expect, HAS_NEW_SCREENS } from './specs-fixtures.ts'

const DEEDS = { update: 'data-skill-update', merge: 'data-skill-merge', keep: 'data-skill-keep', publish: 'data-publish-skill', rename: 'data-rename-skill', delete: 'data-delete-skill' } as const
export type SkillDeed = keyof typeof DEEDS
const ADD = { upload: '[data-upload-skills-open]', builtin: '[data-add-builtin-open]', library: '[data-add-library-open]' } as const
const pageMenu = (page: Page) => page.locator('[data-page-bar-menu]')

/** The line of a skill, by its name. */
export function skillRow(page: Page, name: string, category?: string): Locator {
  const marked = `[data-skill="${name}"]`
  if (!HAS_NEW_SCREENS) return page.locator(category ? `[data-skill-category-section="${category}"] ${marked}` : marked)
  return page.locator(category ? `[data-skill-area="${category}"] [data-row]` : '[data-row]').filter({ has: page.locator(marked) })
}

/** What a person can do with a skill, in the order of `DEEDS`. */
export async function skillDeeds(row: Locator): Promise<SkillDeed[]> {
  await expect(row).toBeVisible()
  const all = Object.keys(DEEDS) as SkillDeed[]
  if (!HAS_NEW_SCREENS) {
    const there = await Promise.all(all.map((deed) => row.locator(`[${DEEDS[deed]}]`).count()))
    return all.filter((_, i) => there[i]! > 0)
  }
  const page = row.page()
  await row.locator('[data-row-menu]').click()
  const entries = await page.locator('[data-row-actions] [data-row-action]').evaluateAll((list) => list.map((entry) => entry.getAttribute('data-row-action')))
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-row-actions]')).toHaveCount(0)
  return all.filter((deed) => entries.includes(deed))
}

export async function doWithSkill(row: Locator, deed: SkillDeed): Promise<void> {
  if (!HAS_NEW_SCREENS) return row.locator(`[${DEEDS[deed]}]`).click()
  await row.locator('[data-row-menu]').click()
  await row.page().locator(`[data-row-actions] [data-row-action="${deed}"]`).click()
}

export async function openSkillOf(row: Locator): Promise<void> {
  await row.locator(HAS_NEW_SCREENS ? '[data-row-stop="name"]' : '[data-skill-link]').click()
}

/** The line names the kinds of writing that the skill is tied to, or none. */
export async function saysRules(row: Locator, kinds: string | null): Promise<void> {
  if (kinds === null) return expect(row).not.toContainText(en('specs.skills.page.rulesFor', { kinds: '' }).trim())
  await expect(row).toContainText(en('specs.skills.page.rulesFor', { kinds }))
}

/** Whether the person can add skills this way. */
export async function canAdd(page: Page, how: keyof typeof ADD): Promise<boolean> {
  if (!HAS_NEW_SCREENS) return (await page.locator(ADD[how]).count()) > 0
  await pageMenu(page).click()
  await expect(page.getByRole('menuitem').first()).toBeVisible()
  const found = await page.locator(ADD[how]).count()
  await page.keyboard.press('Escape')
  return found > 0
}

/** Opens a dialog that adds skills, with the keyboard. What gets the focus back when it closes is answered. */
export async function openAdd(page: Page, how: keyof typeof ADD): Promise<Locator> {
  const button = page.locator(ADD[how])
  const from = HAS_NEW_SCREENS ? pageMenu(page) : button
  await from.focus()
  await page.keyboard.press('Enter')
  if (HAS_NEW_SCREENS) {
    await button.focus()
    await page.keyboard.press('Enter')
  }
  return from
}
