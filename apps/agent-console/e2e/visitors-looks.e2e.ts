/**
 * The window and the page for people without an account, on every screen (#2177): a telephone, a dark website, letters twice as large, the keyboard alone,
 * and colours that the browser chooses.
 */
import type { Frame, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { fits, THUMB } from './support/fits.ts'
import { answer, expect, inWindow, opener, test, write } from './support/visitors.ts'

/** The page of the talk inside the window: axe looks at one document. */
const frameOf = (page: Page): Page => page.frames().find((frame: Frame) => frame.url().includes('/talk/')) as unknown as Page

test('on a telephone the window is the whole screen, and nothing is wider than it', async ({ browser, bench }) => {
  for (const width of [390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 700 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, extraHTTPHeaders: { 'x-forwarded-for': `203.0.113.${width % 250}` } })
    const page = await context.newPage()
    await page.goto(`${bench.shop}/lamps`)
    const box = (await opener(page).boundingBox())!
    expect(Math.min(box.width, box.height)).toBeGreaterThan(THUMB)
    await opener(page).tap()
    const talk = inWindow(page)
    // the keyboard would lie over the first words
    await expect(talk.getByRole('heading', { name: 'Help for the shop' })).toBeFocused()
    const window_ = (await page.locator('iframe').boundingBox())!
    expect([window_.x, window_.width]).toEqual([0, width])
    expect(window_.height).toBeGreaterThan(690)
    await write(talk, 'something dangerous')
    await expect(answer(talk).getByRole('cell', { name: '39.90' })).toBeVisible()
    await fits(frameOf(page))
    await expectAccessible(frameOf(page))
    const small = await talk.locator('button:visible, input:visible, textarea:visible').evaluateAll((all) => all.filter((one) => Math.min(one.getBoundingClientRect().width, one.getBoundingClientRect().height) < 43.5).map((one) => one.outerHTML.slice(0, 80)))
    expect(small).toEqual([])
    // the form for a person takes the room of the talk, and its last words stay in sight
    const below = () => talk.getByRole('main').evaluate((talked) => Math.round(talked.scrollHeight - talked.scrollTop - talked.clientHeight))
    await talk.getByRole('button', { name: 'Talk with a person' }).tap()
    await expect(talk.getByLabel('What is it about?')).toBeVisible()
    expect(await below()).toBeLessThanOrEqual(1)
    await talk.getByRole('button', { name: 'Back' }).tap()
    expect(await below()).toBeLessThanOrEqual(1)
    await talk.getByRole('button', { name: 'Close' }).tap()
    await expect(opener(page)).toBeVisible()
    await expect(opener(page)).toBeFocused()
    await context.close()
  }
})

test('light, dark, letters twice as large and the colours of the browser: everything can be read', async ({ page, bench }) => {
  await page.goto(`${bench.address}/talk/finance/help`)
  await write(page, 'Where is my order L-1001?')
  await expect(page.getByLabel('Code from the email')).toBeVisible()
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe('rgb(255, 255, 255)')
  await page.getByRole('button', { name: 'Talk with a person' }).click()
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'light' })
  await expectAccessible(page)
  // 1280 pixels at 200 %
  await page.setViewportSize({ width: 640, height: 400 })
  await fits(page)
  await page.getByLabel('What is it about?').scrollIntoViewIfNeeded()
  await expect(page.getByRole('button', { name: 'Back' })).toBeInViewport()
  await page.getByRole('button', { name: 'Back' }).click()
  await page.emulateMedia({ forcedColors: 'active' })
  await expectAccessible(page)
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
})

test('in German nothing is cut, and the window is as dark as the website around it', async ({ page, bench }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(`${bench.shop}/lampen?lang=de`)
  await opener(page, 'Hilfe im Laden').click()
  const talk = inWindow(page, 'Hilfe im Laden')
  await write(talk, 'Wo ist meine Bestellung L-1001?')
  await expect(talk.getByLabel('Code aus der E-Mail')).toBeVisible()
  await expect(talk.locator('html')).toHaveClass(/dark/)
  await fits(frameOf(page))
  await expectAccessible(frameOf(page))
  await talk.getByRole('button', { name: 'Mehr' }).click()
  await fits(frameOf(page))
  await expectAccessible(frameOf(page))
})

test('the whole way with the keyboard alone, and Escape closes what was opened last', async ({ page, bench }) => {
  await page.goto(`${bench.shop}/lamps`)
  await opener(page).focus()
  await page.keyboard.press('Enter')
  const talk = inWindow(page)
  await expect(talk.getByLabel('Your message')).toBeFocused()
  await page.keyboard.type('Where is my order L-1001?')
  await page.keyboard.press('Enter')
  const code = talk.getByLabel('Code from the email')
  await expect(code).toBeVisible()
  // back from the field over the buttons to the code
  for (let steps = 0; steps < 12 && !(await code.evaluate((one) => one === document.activeElement)); steps++) await page.keyboard.press('Shift+Tab')
  await expect(code).toBeFocused()
  expect(await code.evaluate((one) => getComputedStyle(one).outlineStyle)).not.toBe('none')
  await page.keyboard.type((await bench.tell('code', { to: 'nora@visitor.test' })).code)
  await page.keyboard.press('Enter')
  await expect(answer(talk)).toHaveText('Your order L-1001 arrives on 4 January 2027.')
  // the field of the code is gone, and the focus is not lost with it
  await expect(talk.locator(':focus')).toHaveCount(1)

  const more = talk.getByRole('button', { name: 'More' })
  await more.focus()
  await page.keyboard.press('Enter')
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await expect(more).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(opener(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(opener(page)).toBeFocused()
})

test('a screen reader hears each state and each answer once, and nothing slides with less movement', async ({ page, bench }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(`${bench.address}/talk/finance/help`)
  await page.evaluate(() => {
    const heard: string[] = ((window as unknown as { heardAll: string[] }).heardAll = [])
    const status = document.querySelector('[role=status]')!
    new MutationObserver(() => heard.push(status.textContent)).observe(status, { childList: true, characterData: true, subtree: true })
  })
  await write(page, 'Hello there')
  await expect(answer(page)).toHaveText('You said: Hello there')
  await expect.poll(() => page.evaluate(() => (window as unknown as { heardAll: string[] }).heardAll)).toEqual(['The program writes.', 'You said: Hello there'])
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
})

test('what a model writes without looking at the rules of Markdown is read as it was meant', async ({ page, bench }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto(`${bench.address}/talk/finance/help`)
  await write(page, 'the lamp needs $\\frac{U}{I}$ and 20 m<sup>2</sup>.[^1]\n\n- [x] on\n  - [ ] off\n\n| Lamp | Price |\n|:--|--:|\n| One<br>Two | 39.90 |\n\n> [!TIP]\n> - Let it cool\n\n---\n\n- המנורה\n- 12 %\n\n[^1]: Guide, page 4.')
  const said = answer(page)
  await expect(said.getByText('You said: the lamp needs U/I and 20 m².¹')).toBeVisible()
  await expect(said.getByText('¹ Guide, page 4.')).toBeVisible()
  await expect(said.getByRole('cell')).toHaveText(['One\nTwo', '39.90'], { useInnerText: true })
  await expect(said.locator('blockquote')).toHaveText('TipLet it cool')
  const box = async (words: string) => (await said.getByText(words, { exact: true }).boundingBox())!
  // the answer is drawn once more when its last word came: places that were taken before and after that do not belong together
  await expect(async () => {
    expect((await box('☐ off')).x).toBeGreaterThan((await box('☑ on')).x + 10)
    // a line goes from one side to the other, and the points of Hebrew words stand at their right
    const width = (await said.boundingBox())!.width
    for (const line of await said.locator('hr').all()) expect((await line.boundingBox())!.width).toBeGreaterThan(width - 2)
    const [hebrew, number] = [await box('המנורה'), await box('12 %')]
    expect(Math.round(hebrew.x + hebrew.width)).toBe(Math.round(number.x + number.width))
  }).toPass({ timeout: 5000 })
  await fits(page)
  await expectAccessible(page)
  if (process.env.PICTURES) await said.screenshot({ path: `${process.env.PICTURES}/visitors-meant.png` })
})
