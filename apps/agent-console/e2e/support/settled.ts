import { expect, type Locator, type Page } from '@playwright/test'

/**
 * A page takes no press of its button in the first moment: it can be the second one of a double click on the page before (src/ui/too-soon.ts).
 * That moment begins with the button, and a slow machine draws it long after the page has come.
 */
export async function settled(page: Page, where: Locator = page.getByRole('main')): Promise<void> {
  await expect(where.getByRole('button').first()).toBeVisible()
  await page.waitForTimeout(800)
}

/** A second after a change the page asks once more for all that it shows. After this it has, so what somebody else does now it does not know yet. */
export const askedOnceMore = (page: Page): Promise<void> => page.waitForTimeout(1_500)
