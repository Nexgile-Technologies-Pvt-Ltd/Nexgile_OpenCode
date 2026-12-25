import type { Locator } from '@playwright/test'

/**
 * Drags one row onto another, as a person who sees both. Playwright's `dragTo` alone scrolls the target into view after it has pressed the
 * mouse on the source, and Chromium starts no drag when the page moved below the pressed mouse.
 */
export async function dragOnto(from: Locator, to: Locator): Promise<void> {
  await to.scrollIntoViewIfNeeded()
  await from.scrollIntoViewIfNeeded()
  await from.dragTo(to)
}
