/** The window for people without an account on a telephone (#2215), with its keyboard open: it lies over the website and over the lower half of the window, and only `visualViewport` of the website says so. */
import { layKeyboard, withKeyboardOver } from '@nexgile/ui/phone-keyboard'
import { answer, expect, fromNewNetwork, inWindow, opener, test, write } from './support/visitors.ts'

const SIZE = { width: 390, height: 750 }
const KEYBOARD = 336
test.skip(({ browserName }) => browserName === 'firefox', 'Firefox of Playwright has no telephone')

test('the window stands above the keyboard with its field and the last words of the talk, wherever the browser has moved the website, and has its room again', async ({ browser, bench }) => {
  const context = await browser.newContext({ viewport: SIZE, hasTouch: true, isMobile: true })
  await fromNewNetwork(context)
  await withKeyboardOver(context)
  const page = await context.newPage()
  await page.goto(`${bench.shop}/lamps`)
  await opener(page).tap()
  const talk = inWindow(page)
  await write(talk, 'A long story about a lamp')
  await expect(answer(talk)).toContainText('Step 1 of many')
  // it has ended, and the page shows its end
  await expect(talk.locator('.write button[type=submit]')).toBeVisible({ timeout: 20_000 })
  const frame = page.locator('iframe')
  const field = talk.getByLabel('Your message')
  const whole = await frame.boundingBox()
  await field.tap()
  for (const top of [0, 150, KEYBOARD]) {
    await layKeyboard(page, KEYBOARD, top)
    await expect.poll(async () => { const box = await frame.boundingBox(); return [box!.y, box!.y + box!.height].map(Math.round) }).toEqual([top, SIZE.height - KEYBOARD + top])
    for (const one of [field, talk.locator('.write button[type=submit]')]) {
      const box = await one.boundingBox()
      expect(box!.y).toBeGreaterThanOrEqual(top)
      expect(box!.y + box!.height).toBeLessThanOrEqual(SIZE.height - KEYBOARD + top)
    }
    await expect.poll(async () => { const box = await answer(talk).boundingBox(); return box!.y + box!.height <= SIZE.height - KEYBOARD + top }).toBe(true)
  }
  await layKeyboard(page, 0)
  await expect.poll(() => frame.boundingBox()).toEqual(whole)
  await context.close()
})
