/**
 * The keyboard in a dropdown (`<select>`). Where the browser can style one, the shell does
 * (apps/web/src/shell/select.css), and there an arrow key opens the list instead of changing the value: a second one
 * moves in it and Enter takes the option. Elsewhere (Firefox) the arrow key changes the value of the closed dropdown.
 */
import type { Locator } from '@playwright/test'

/** Takes the option after (`ArrowDown`) or before (`ArrowUp`) the chosen one, with the keyboard only. */
export async function pickWithArrow(select: Locator, key: 'ArrowDown' | 'ArrowUp'): Promise<void> {
  const { keyboard } = select.page()
  await select.focus()
  await keyboard.press(key)
  if (!(await select.evaluate(el => CSS.supports('selector(select:open)') && el.matches(':open')))) return
  // the focus is on the options now: `select.press` would take it back
  await keyboard.press(key)
  await keyboard.press('Enter')
}
