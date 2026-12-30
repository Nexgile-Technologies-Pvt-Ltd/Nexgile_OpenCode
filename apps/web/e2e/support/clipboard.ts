/**
 * The clipboard as a person uses it: with the keys, in a window of its own beside the page. `navigator.clipboard` needs a permission that
 * Playwright can give in Chromium only, so a test that asks for it says nothing about Firefox and Safari.
 */
import type { Locator, Page } from '@playwright/test'

/**
 * Lets the page read and write the clipboard by itself, where a test can give that right: false in Firefox and Safari, whose names for it
 * Playwright refuses. Both let a page write what a person copies with a press.
 */
export async function allowClipboard(page: Page): Promise<boolean> {
  if (page.context().browser()?.browserType().name() !== 'chromium') return false
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  return true
}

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

/** What another program gets when the person pastes there: the text, or with `text/html` the table that a spreadsheet takes first. */
export const pasteElsewhere = (page: Page, type: 'text/plain' | 'text/html' = 'text/plain'): Promise<string> => inAnotherWindow(page, async (box) => {
  const pasted = box.evaluate((element: HTMLTextAreaElement, type) => new Promise<string>((resolve) => {
    element.addEventListener('paste', (event) => resolve(event.clipboardData!.getData(type)), { once: true })
    element.dataset.isReady = ''
  }), type)
  await box.and(box.page().locator('[data-is-ready]')).press('ControlOrMeta+v')
  return pasted
})
