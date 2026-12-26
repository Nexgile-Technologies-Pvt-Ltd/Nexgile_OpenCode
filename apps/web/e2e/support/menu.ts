import { expect, type Locator } from '@playwright/test'

/** Closes a menu with Escape. It hears the key a moment after it is seen, and on a slow computer that is later than a test presses it. */
export async function closeMenu(menu: Locator): Promise<void> {
  const page = menu.page()
  await expect(async () => {
    // only while it is open: a second Escape would go to what is under it, such as the agent's drawer
    if ((await menu.and(page.locator('[data-state="open"]')).count()) > 0) await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0, { timeout: 250 })
  }).toPass({ timeout: 15_000 })
}
