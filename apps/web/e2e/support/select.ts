/**
 * The keyboard in a dropdown (`<select>`). Where the browser can style one, the shell does
 * (apps/web/src/shell/select.css; Chromium and WebKit), and there an arrow key opens the list instead of changing the
 * value: a second one moves in it and Enter takes the option. Elsewhere (Firefox) the arrow key changes the value of
 * the closed dropdown, and nothing opens. Its style says which it is, not the value: that one may stay as it was until the
 * service has answered. Playwright's WebKit on Linux (26.6) does nothing at an arrow key on a styled dropdown: there Space
 * opens the list. Home and End are the same as the arrows, for the first and the last.
 */
import { expect, type Locator } from '@playwright/test'

/** Takes the option after (`ArrowDown`) or before (`ArrowUp`) the chosen one, or the first (`Home`) or last (`End`) of all, with the keyboard only. */
export async function pickWithArrow(select: Locator, key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End'): Promise<void> {
  const { keyboard } = select.page()
  await select.focus()
  await keyboard.press(key)
  if ((await select.evaluate((el) => getComputedStyle(el).appearance)) !== 'base-select') return
  const opened = await expect.poll(() => select.evaluate((el) => el.matches(':open')), { timeout: 1_000 }).toBe(true).then(() => true, () => false)
  if (!opened) await keyboard.press('Space')
  // the focus goes to the chosen option, in WebKit a moment after the list shows: a key before it would be lost
  await expect
    .poll(() => select.evaluate((el) => document.activeElement !== el && el.contains(document.activeElement)), { message: 'the focus in the open list' })
    .toBe(true)
  // `select.press` would take the focus back
  await keyboard.press(key)
  await keyboard.press('Enter')
}
