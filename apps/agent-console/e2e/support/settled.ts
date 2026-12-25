import { expect, type Page } from '@playwright/test'

/**
 * A page takes no press of its button in the first moment: it can be the second one of a double click on the page before (src/inbox/use-send.ts).
 * That moment begins with the button, and a slow machine draws it long after the page has come.
 */
export async function settled(page: Page): Promise<void> {
  await expect(page.getByRole('main').getByRole('button').first()).toBeVisible()
  await page.waitForTimeout(800)
}
