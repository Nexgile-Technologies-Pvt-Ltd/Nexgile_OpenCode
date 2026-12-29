/**
 * What the page has put into the clipboard, as another program gets it: pasted with the keys in a window of its own. `navigator.clipboard.readText`
 * needs a permission that Playwright can give in Chromium only, so a test that asks for it says nothing about Firefox and Safari.
 */
import type { BrowserContext, Page } from '@playwright/test'

/** Lets the page write into the clipboard. Firefox and Safari let it do so whenever a person presses something, and know no such permission. */
export async function allowClipboard(context: BrowserContext): Promise<void> {
  if (context.browser()?.browserType().name() === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'])
}

export async function pasted(page: Page): Promise<string> {
  const other = await page.context().newPage()
  try {
    await other.setContent('<textarea></textarea>')
    const box = other.locator('textarea')
    const text = box.evaluate((element: HTMLTextAreaElement) => new Promise<string>((resolve) => {
      element.addEventListener('paste', (event) => resolve(event.clipboardData!.getData('text/plain')), { once: true })
      element.dataset.isReady = ''
    }))
    await box.and(other.locator('[data-is-ready]')).press('ControlOrMeta+v')
    return await text
  } finally {
    await other.close()
    await page.bringToFront()
  }
}
