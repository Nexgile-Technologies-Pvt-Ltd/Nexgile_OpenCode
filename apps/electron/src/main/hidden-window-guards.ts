/**
 * Guards for the hidden windows that draw a page someone else wrote (the render check, gallery
 * thumbnails, PDF and picture exports). The page's own script runs there, so without these an
 * `alert()` or `confirm()` (even one the page contract lint cannot see, such as
 * `window['al' + 'ert']()`) became a message box on the person's screen, and `print()` held the
 * window until the step timed out (and on a desktop opened the print dialog).
 */
import type { BrowserWindow, WebPreferences } from 'electron'

/** webPreferences every such window takes: no JavaScript dialogs at all. */
export const HIDDEN_PAGE_WEB_PREFERENCES: Pick<WebPreferences, 'disableDialogs'> = { disableDialogs: true }

/**
 * Runs before the page's own scripts: `alert`, `confirm`, `prompt` and `print` answer at once and
 * cannot be put back (`confirm` says no, `prompt` gives nothing).
 */
export const NO_DIALOGS_SCRIPT =
  "(()=>{const set=(name,value)=>{try{Object.defineProperty(window,name,{value,writable:false,configurable:false})}catch{}};" +
  "set('alert',function(){});set('confirm',function(){return false});set('prompt',function(){return null});set('print',function(){})})()"

/** `html` with `NO_DIALOGS_SCRIPT` first in its head (a head is made when there is none). */
export function withNoDialogs(html: string): string {
  const first = `<script>${NO_DIALOGS_SCRIPT}</script>`
  const head = /<head\b[^>]*>/i.exec(html)
  if (head) return html.slice(0, head.index + head[0].length) + first + html.slice(head.index + head[0].length)
  const root = /<html\b[^>]*>/i.exec(html)
  if (root) return html.slice(0, root.index + root[0].length) + `<head>${first}</head>` + html.slice(root.index + root[0].length)
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)
  if (doctype) return html.slice(0, doctype[0].length) + first + html.slice(doctype[0].length)
  return first + html
}

/** The window opens nothing and goes nowhere: the page stays the page that was loaded. */
export function guardHiddenWindow(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
}
