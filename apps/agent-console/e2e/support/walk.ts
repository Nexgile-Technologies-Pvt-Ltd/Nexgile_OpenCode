/** Walks with the Tab key to something, as somebody does who sees where they are. */
import { expect, type Locator, type Page } from '@playwright/test'

/** `each`: what holds at every stop. */
export async function walkTo(page: Page, wanted: Locator, { presses = 120, each }: { presses?: number; each?(): Promise<unknown> } = {}): Promise<void> {
  await expect(wanted).toBeVisible()
  let [key, stays] = ['Tab', 0]
  for (let press = 0; press <= presses; press++) {
    if (await wanted.evaluate((one) => one === document.activeElement)) return
    const before = await page.evaluateHandle(() => document.activeElement)
    await page.keyboard.press(key)
    // Behind the last stop of the page the buttons of the browser come, and then the first one again. Firefox without a window has no such buttons and
    // stays at the last one: from there it goes back. A field for a day has a few stops of its own
    stays = (await before.evaluate((one) => one === document.activeElement && one !== document.body)) ? stays + 1 : 0
    if (stays === 6) key = 'Shift+Tab'
    await each?.()
  }
  throw new Error(`The keyboard does not come to ${wanted}`)
}

/** The focus can be seen: a line stands around it, and it is not outside the window. What a page gives the focus to by itself, to be read on from there, has none. */
export async function focusShows(page: Page): Promise<void> {
  const isSeen = () => page.evaluate(() => {
    const at = document.activeElement
    if (at === null || at === document.body || at.getAttribute('tabindex') === '-1') return true
    const [style, box] = [getComputedStyle(at), at.getBoundingClientRect()]
    // the line stands outside of the box. Firefox scrolls to nothing of whose line of text one pixel is in the window already, on every site
    const line = style.outlineStyle === 'none' ? 0 : Math.max(0, Number.parseFloat(style.outlineOffset) + Number.parseFloat(style.outlineWidth))
    return (style.outlineStyle !== 'none' || style.boxShadow !== 'none') && (box.height === 0 || (box.bottom + line > 0 && box.top - line < innerHeight))
  })
  // Safari scrolls to a field a moment after it has the keyboard
  await expect.poll(isSeen, { message: 'the focus can be seen', timeout: 1000, intervals: [50, 100, 200] }).toBe(true)
}
