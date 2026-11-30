/**
 * Guards for the hidden windows that draw a page someone else wrote (the render check, gallery
 * thumbnails, PDF and picture exports). The page's own script runs there, so without these an
 * `alert()` or `confirm()` (even one the page contract lint cannot see, such as
 * `window['al' + 'ert']()`) became a message box on the person's screen, and `print()` held the
 * window until the step timed out (and on a desktop opened the print dialog).
 */
import type { BrowserWindow, WebPreferences } from 'electron'

// The host-neutral guards live in server-core since RUN-15 (the runner's sealed pages use them too)
export { NO_DIALOGS_SCRIPT, withNoDialogs } from '@nexgile/server-core/artifacts/hidden-page-guards'

/** webPreferences every such window takes: no JavaScript dialogs at all. */
export const HIDDEN_PAGE_WEB_PREFERENCES: Pick<WebPreferences, 'disableDialogs'> = { disableDialogs: true }

/** The window opens nothing and goes nowhere: the page stays the page that was loaded. */
export function guardHiddenWindow(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
}
