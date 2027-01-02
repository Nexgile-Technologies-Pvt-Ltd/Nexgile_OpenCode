import type { Locator, Page } from '@playwright/test'

/** How long what has the focus may take to pass it on after a key. */
const MOVED_WITHIN_MS = 1_000

const holdsFocus = (one: Locator): Promise<boolean> => one.evaluate((element) => element === document.activeElement)

/**
 * Presses `key` until `target` has the focus, at most `most` times, and no more once a key moves nothing (the end of a
 * menu). A menu moves the focus in a task of its own after the key: a look straight after the press comes too early
 * there, the next press then goes past the target, and the last entry has the focus in the end. So each press waits until
 * the focus is somewhere else. That the target has it is for the test to expect. Tab goes round, as in `tabRound`.
 */
export async function pressUntilFocused(target: Locator, key: string, most: number): Promise<void> {
  const page = target.page()
  for (let presses = 0; presses < most && !(await holdsFocus(target)); presses++) {
    const before = await page.evaluateHandle(() => document.activeElement)
    await page.keyboard.press(key)
    const moved = await page
      .waitForFunction((had) => document.activeElement !== had, before, { timeout: MOVED_WITHIN_MS, polling: 20 })
      .then(() => true, () => false)
    await before.dispose()
    if (!moved && !(key === 'Tab' && ((await hasPlaces(page)) || (await toTheFirst(page))))) return
  }
}

/** A field for a day or a time has several places of its own in Firefox: the next Tab is for the next one of them. */
const hasPlaces = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.activeElement instanceof HTMLInputElement && /date|time|month|week/.test(document.activeElement.type))

/** Where Tab goes from the last place of a page. False: that is where the focus is already, or nothing has it. */
const toTheFirst = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const places = (document.querySelector('dialog[open]') ?? document).querySelectorAll<HTMLElement>('a[href], button:enabled, input:enabled, select:enabled, textarea:enabled')
    const first = [...places].find((one) => one.tabIndex >= 0 && one.checkVisibility({ visibilityProperty: true }))
    if (!first || document.activeElement === document.body || document.activeElement === first) return false
    first.focus()
    return document.activeElement === first
  })

/** A frame, or an element that keeps its tree to itself: the focus may have moved in there, and the page does not see it. */
const keepsItsFocus = (page: Page): Promise<boolean> =>
  page.evaluate(() => !!document.activeElement && (document.activeElement.localName === 'iframe' || (document.activeElement.localName.includes('-') && !document.activeElement.shadowRoot)))

/**
 * Tab, which goes round: behind the last button of a page the next one is the first again. A browser with its own bars goes
 * through them on the way; Firefox without them stays where it is, so the test goes to the first one itself.
 */
export async function tabRound(page: Page): Promise<void> {
  const before = await page.evaluateHandle(() => document.activeElement)
  await page.keyboard.press('Tab')
  if ((await page.evaluate((last) => last === document.activeElement, before)) && !(await hasPlaces(page)) && !(await keepsItsFocus(page))) await toTheFirst(page)
  await before.dispose()
}

/**
 * A command of an editor, `s` or `Shift+z`: with Cmd where the editor takes the browser for one on a Mac, as Playwright's Safari says of
 * itself on every system (`ControlOrMeta` asks the system that the browser runs on), and with Ctrl elsewhere. The editor reads the same words. `End` is what goes to the end of a text, on a Mac Cmd with the arrow down.
 */
export async function pressCommand(page: Page, key: string): Promise<void> {
  const isMac = await page.evaluate(() => navigator.userAgent.includes('Macintosh'))
  await page.keyboard.press(isMac ? `Meta+${key === 'End' ? 'ArrowDown' : key}` : `Control+${key}`)
}
