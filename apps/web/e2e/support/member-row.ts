/** What the page of the members offers for one person, whichever of its two lists is there (docs/agents/members.md). */
import { expect, type Locator } from '@playwright/test'

/** `shown`: the button that the row has while `studio.gaps.org` is off. While it is on, a menu at the end of the row has the same, under the name `action`. */
export async function chooseForMember(row: Locator, action: 'rights' | 'may-do' | 'pass-on' | 'remove', shown: Locator): Promise<void> {
  const menu = row.locator('[data-people-menu]')
  await expect(menu.or(shown).first()).toBeVisible()
  if (await menu.count() === 0) return shown.click()
  await menu.click()
  await row.page().locator(`[data-people-action="${action}"]`).click()
}
