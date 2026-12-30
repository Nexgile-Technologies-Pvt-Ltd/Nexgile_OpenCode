/**
 * Who writes Japanese, Chinese or Korean picks a word with Enter and gives it up with Escape, and writes 12 as １２. Chromium composes the words
 * itself, as with an input method of the system. Older versions of Safari say such an Enter by its code alone.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/bench.ts'
import { atWork } from './support/work.ts'

const main = (page: Page): Locator => page.getByRole('main')
const field = (page: Page): Locator => page.getByRole('textbox', { name: /^Write to/ })
const messages = (page: Page): Locator => main(page).getByRole('list', { name: 'Messages' })
/** The word as it stands in the field while somebody puts it together, and the word that they pick. */
async function writer(page: Page) {
  const system = await page.context().newCDPSession(page)
  return {
    compose: (text: string) => system.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }),
    pick: (text: string) => system.send('Input.insertText', { text }),
    /** A key that the input method takes for itself: the page hears of it, and the browser writes nothing. */
    key: (key: 'Enter' | 'Escape') => system.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key, windowsVirtualKeyCode: 229 }),
  }
}

test.skip(({ browserName }) => browserName !== 'chromium', 'only Chromium can be told to compose a word')

test('the Enter that picks a word sends no message, and the next one sends the whole sentence once', async ({ bench, browser }) => {
  const context = await browser.newContext({ locale: 'en-GB' })
  const { page } = await atWork(bench, context, { area: 'desk-one' })
  const sent: string[] = []
  page.on('request', (one) => {
    if (one.method() === 'POST' && one.url().includes('/conversations')) sent.push(one.postData() ?? '')
  })
  await field(page).focus()
  const { compose, pick, key } = await writer(page)
  await compose('へんぴん')
  await key('Enter')
  await pick('返品')
  await expect(field(page)).toHaveValue('返品')
  // Safari: the word is done already when its Enter comes, and only the code 229 tells it from another
  await field(page).evaluate((box) => box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 229, bubbles: true, cancelable: true })))
  await compose('できますか')
  await key('Enter')
  await pick('できますか？')
  await expect(field(page)).toHaveValue('返品できますか？')
  await expect(main(page).getByRole('list', { name: 'Messages' })).toHaveCount(0)
  expect(sent).toEqual([])

  await page.keyboard.press('Enter')
  await expect(field(page)).toHaveValue('')
  await expect(messages(page).getByText('返品できますか？')).toHaveCount(1)
  expect(sent.filter((one) => one.includes('返品'))).toHaveLength(1)
  await context.close()
})

test('Escape gives up the word and not the dialog, and a number is one in the digits of any keyboard', async ({ bench, context }) => {
  await bench.signInAs(context, 'Adam Admin', { treasury: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/treasury/limits?new=yes`)
  const box = main(page).getByRole('region', { name: 'New limit', exact: true })
  await box.getByLabel('At most').fill('20')
  await box.getByRole('button', { name: 'Keep', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const reason = dialog.getByLabel('Reason, for the record')
  const { compose, pick, key } = await writer(page)
  await reason.focus()
  await compose('よさん')
  await key('Escape')
  await compose('')
  await expect(reason).toHaveValue('')
  await expect(dialog).toBeVisible()

  await dialog.getByRole('button', { name: 'Go back' }).click()
  await expect(dialog).toHaveCount(0)
  const amount = box.getByLabel('At most')
  await amount.fill('')
  await amount.focus()
  await compose('１２．５')
  await expect(amount).toHaveValue('１２．５')
  await pick('１２．５')
  await expect(amount).toHaveValue('12.5')
  await amount.fill('')
  await page.keyboard.type('٣٥')
  await expect(amount).toHaveValue('35')
  await expect(amount).not.toHaveAttribute('aria-invalid', 'true')
  // the next Escape is one of the page
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})
