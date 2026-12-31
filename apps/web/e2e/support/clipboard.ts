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

async function inAnotherWindow<T>(page: Page, use: (box: Locator) => Promise<T>, field = '<textarea>x</textarea>'): Promise<T> {
  const other = await page.context().newPage()
  try {
    await other.setContent(field)
    const box = other.locator('textarea, [contenteditable]')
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

const pasted = (page: Page, field?: string): Promise<{ text: string; html: string }> => inAnotherWindow(page, async (box) => {
  const got = box.evaluate((element: HTMLElement) => new Promise<{ text: string; html: string }>((resolve) => {
    element.addEventListener('paste', (event) => resolve({ text: event.clipboardData!.getData('text/plain'), html: event.clipboardData!.getData('text/html') }), { once: true })
    element.dataset.isReady = ''
  }))
  await box.and(box.page().locator('[data-is-ready]')).press('ControlOrMeta+v')
  return got
}, field)

/** The text that another program gets when the person pastes there. */
export const pasteElsewhere = async (page: Page): Promise<string> => (await pasted(page)).text

/**
 * The text and the table that a spreadsheet gets, which takes the table first. It is no field for plain text: Playwright's WebKit gave such a
 * field the text without the table, and gives both to a page where a person writes (`specs-copy-out.e2e.ts`).
 */
export const pasteIntoSheet = (page: Page): Promise<{ text: string; html: string }> => pasted(page, '<div contenteditable style="height: 100px">x</div>')
