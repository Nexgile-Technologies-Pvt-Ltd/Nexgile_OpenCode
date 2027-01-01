import type { Locator, Page } from '@playwright/test'

/** How long what has the focus may take to pass it on after a key. */
const MOVED_WITHIN_MS = 1_000

const holdsFocus = (one: Locator): Promise<boolean> => one.evaluate((element) => element === document.activeElement)

/**
 * Presses `key` until `target` has the focus, at most `most` times, and no more once a key moves nothing (the end of a
 * menu). A menu moves the focus in a task of its own after the key: a look straight after the press comes too early
 * there, the next press then goes past the target, and the last entry has the focus in the end. So each press waits until
 * the focus is somewhere else. That the target has it is for the test to expect.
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
    if (!moved) return
  }
}

/**
 * Tab, which goes round: behind the last button of a page the next one is the first again. A browser with its own bars goes
 * through them on the way; Firefox without them stays where it is, so the test goes to the first one itself.
 */
export async function tabRound(page: Page): Promise<void> {
  const before = await page.evaluateHandle(() => document.activeElement)
  await page.keyboard.press('Tab')
  await page.evaluate((last) => {
    if (last === document.activeElement && last !== document.body) (document.querySelector('dialog[open]') ?? document).querySelector<HTMLElement>('a[href], button:enabled')?.focus()
  }, before)
  await before.dispose()
}
