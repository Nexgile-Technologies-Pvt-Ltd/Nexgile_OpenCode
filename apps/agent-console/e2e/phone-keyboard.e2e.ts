/**
 * The keyboard on the screen of a telephone (#2215). On an iPhone it lies over the window, and only the browser's `visualViewport` says so (`@nexgile/ui/phone-keyboard` plays it);
 * on Android the window gets lower. In both, the field that somebody writes in and the button that sends stay in sight.
 */
import type { Locator, Page } from '@playwright/test'
import { layKeyboard, withKeyboardOver } from '@nexgile/ui/phone-keyboard'
import { expect, test } from './support/bench.ts'
import { atWork } from './support/work.ts'

const PHONE = { viewport: { width: 390, height: 750 }, hasTouch: true, isMobile: true, locale: 'en-GB' }
const KEYBOARD = 336
test.skip(({ browserName }) => browserName === 'firefox', 'Firefox of Playwright has no telephone')

/** The whole of it is between these two lines of the window, and nothing lies over it. */
const expectBetween = (one: Locator, top: number, bottom: number): Promise<void> =>
  expect.poll(() => one.evaluate((at, [top, bottom]) => {
    const box = at.getBoundingClientRect()
    const there = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return box.top >= top! - 1 && box.bottom <= bottom! + 1 && (there === at || at.contains(there))
  }, [top, bottom])).toBe(true)

test('a dialog stands above the keyboard of an iPhone, the page is not made larger, and a sentence is still there for whoever closed it by mistake', async ({ bench, browser }) => {
  const context = await browser.newContext(PHONE)
  await withKeyboardOver(context)
  await bench.signInAs(context, 'Adam of telephones', { keybox: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/keybox/access`)
  const opener = page.getByRole('button', { name: /^Take back: Administrator of Adam of telephones/ })
  await opener.tap()
  const dialog = page.getByRole('dialog')
  const reason = dialog.getByLabel('Why? It stands in the record')
  const sends = dialog.getByRole('button', { name: 'Take the role back' })
  await reason.tap()
  // with smaller letters an iPhone makes the page larger for each field, and it stays so
  expect(await reason.evaluate((one) => Number.parseFloat(getComputedStyle(one).fontSize))).toBeGreaterThanOrEqual(16)
  await page.keyboard.type('The step is slow.')
  for (const top of [0, 150]) {
    await layKeyboard(page, KEYBOARD, top)
    for (const one of [reason, sends]) await expectBetween(one, top, 750 - KEYBOARD + top)
  }
  await layKeyboard(page, 0)
  await expectBetween(sends, 0, 750)
  await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-above-keyboard'))).toBe(false)

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await opener.tap()
  await expect(reason).toHaveValue('The step is slow.')
  await context.close()
})

const lastOf = (page: Page): Locator => page.getByRole('main').getByRole('list', { name: 'Messages' }).getByRole('listitem').last()

test('the keyboard of Android takes half of a conversation: its last words stay in front of whoever answers, and its key says that it sends', async ({ bench, browser }) => {
  const context = await browser.newContext(PHONE)
  const { page } = await atWork(bench, context, { area: 'desk-two' })
  const field = page.getByRole('textbox', { name: /^Write to/ })
  for (const text of ['What are the rules?', 'And after that?']) {
    await field.fill(text)
    await page.getByRole('button', { name: 'Send', exact: true }).tap()
    await expect(field).toHaveValue('')
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
  }
  await expect(lastOf(page)).toBeInViewport()
  await field.tap()
  await expect(field).toHaveAttribute('enterkeyhint', 'send')
  await page.setViewportSize({ width: 390, height: 750 - KEYBOARD })
  await expectBetween(field, 0, 750 - KEYBOARD)
  await expectBetween(page.getByRole('button', { name: 'Send', exact: true }), 0, 750 - KEYBOARD)
  await expect(lastOf(page)).toBeInViewport()
  await context.close()
})
