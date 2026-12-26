/** The notices in the corner of the window (sonner). */
import type { Locator, Page } from '@playwright/test'

/**
 * Closes the messages that come while a test runs. One about another test of the same person covers the buttons of a phone, or those of the
 * panel beside a document, and it stays while the mouse is over it. Without a press of the mouse, because after that a page rightly leaves the
 * focus alone.
 */
export async function closeMessages(page: Page): Promise<void> {
  const close = (message: Locator) =>
    // One that goes by itself just now has no button any more: the test does not wait for it
    message.locator('[data-close-button]').dispatchEvent('click', undefined, { timeout: 1_000 }).catch(() => {})
  // The next one can be there before this one is gone
  await page.addLocatorHandler(page.locator('[data-sonner-toast]').first(), close, { noWaitAfter: true })
}
