/**
 * The clipboard as a person uses it: with the keys, in a window of its own beside the page. `navigator.clipboard` needs a permission that
 * Playwright can give in Chromium only, so a test that asks for it says nothing about Firefox and Safari.
 */
import type { Locator, Page } from '@playwright/test'

async function inAnotherWindow<T>(page: Page, use: (box: Locator) => Promise<T>): Promise<T> {
  const other = await page.context().newPage()
  try {
    await other.setContent('<textarea>x</textarea>')
    const box = other.locator('textarea')
    await box.press('ControlOrMeta+a')
    return await use(box)
  } finally {
    await other.close()
    await page.bringToFront()
  }
}

/** Another program copies this text. Its line ends stay as they are, also those of Windows. */
export const copyElsewhere = (page: Page, text: string): Promise<void> => inAnotherWindow(page, async (box) => {
  await box.evaluate((element: HTMLTextAreaElement, text) => element.addEventListener('copy', (event) => {
    event.preventDefault()
    event.clipboardData!.setData('text/plain', text)
  }), text)
  await box.press('ControlOrMeta+c')
})

/** What another program gets when the person pastes there. */
export const pasteElsewhere = (page: Page): Promise<string> => inAnotherWindow(page, async (box) => {
  const pasted = box.evaluate((element: HTMLTextAreaElement) => new Promise<string>((resolve) => {
    element.addEventListener('paste', (event) => resolve(event.clipboardData!.getData('text/plain')), { once: true })
    element.dataset.isReady = ''
  }))
  await box.and(box.page().locator('[data-is-ready]')).press('ControlOrMeta+v')
  return pasted
})
