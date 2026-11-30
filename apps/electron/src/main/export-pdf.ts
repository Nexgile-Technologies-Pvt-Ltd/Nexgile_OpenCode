/**
 * Print an exported HTML document to PDF (issue #4).
 *
 * The document (a chat or Page export, see @nexgile/shared/export) is loaded
 * from a temporary file into a hidden, sandboxed window on its own session
 * that may not reach the network, then printed with Chromium's PDF printer.
 * Exports carry a no-network CSP already; the request filter here is a
 * second wall so printing can never load or send anything.
 */

import { HIDDEN_PAGE_WEB_PREFERENCES, withNoDialogs } from './hidden-window-guards'
import { BrowserWindow, session } from 'electron'
import { randomUUID } from 'crypto'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'

const EXPORT_PARTITION = 'nexgile-export-print'
/** Time for an interactive Page's scripts to render after load (they get their data on load). */
const RENDER_SETTLE_MS = 400
/**
 * The longest a print may take, load included. A page whose script never stops never prints:
 * past this its window is closed and the export says why (under the 30 s an RPC waits).
 */
export const PRINT_TIMEOUT_MS = 20_000

let sessionPrepared = false

function exportSession(): Electron.Session {
  const printSession = session.fromPartition(EXPORT_PARTITION, { cache: false })
  if (!sessionPrepared) {
    printSession.webRequest.onBeforeRequest((details, callback) => {
      const allowed = details.url.startsWith('file:') || details.url.startsWith('data:') || details.url.startsWith('blob:')
      callback({ cancel: !allowed })
    })
    printSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
    sessionPrepared = true
  }
  return printSession
}

/** How long a loaded page has to answer before it is printed. */
const RESPONSIVE_TIMEOUT_MS = 5_000

const notDrawn = (ms: number) =>
  new Error(`The page did not finish drawing in ${Math.round(ms / 1000)} s, so it could not be printed. A script on it may never stop.`)

/** Whether the page's renderer runs a script within `ms` (a page stuck in a loop never does). */
async function answers(win: BrowserWindow, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const ping = win.webContents.executeJavaScript('true', true).then(() => true, () => false)
  try {
    return await Promise.race([ping, new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), ms) })])
  } finally {
    clearTimeout(timer)
  }
}

/** `cssPageSize`: print on the document's own `@page` size with no margins (a deck: one slide a page). */
export async function printHtmlToPdf(html: string, options: { cssPageSize?: boolean; timeoutMs?: number } = {}): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'nexgile-export-'))
  const file = join(dir, `${randomUUID()}.html`)
  await writeFile(file, withNoDialogs(html), 'utf-8')
  const win = new BrowserWindow({
    show: false,
    width: 1024,
    height: 1400,
    webPreferences: {
      session: exportSession(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: true,
      spellcheck: false,
      ...HIDDEN_PAGE_WEB_PREFERENCES,
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const print = (async () => {
      await win.loadFile(file)
      await new Promise(resolve => setTimeout(resolve, RENDER_SETTLE_MS))
      // Never start a print on a page whose script is still running: Chromium's print job would
      // wait on it for good, and every later print in the app would fail behind it
      if (!(await answers(win, RESPONSIVE_TIMEOUT_MS))) throw notDrawn(RESPONSIVE_TIMEOUT_MS)
      // No `margins`: printToPDF never read `marginType` (Electron 45's types dropped it, DSK-17). A deck's
      // `@page` rule sets its own margin, and A4 keeps Electron's 0.4 in
      return await win.webContents.printToPDF(options.cssPageSize
        ? { printBackground: true, preferCSSPageSize: true }
        : { printBackground: true, pageSize: 'A4' })
    })()
    print.catch(() => {})
    return await Promise.race([
      print,
      new Promise<never>((_, reject) => {
        const ms = options.timeoutMs ?? PRINT_TIMEOUT_MS
        timer = setTimeout(
          () => {
            // A renderer stuck in a script outlives its window, and the next print on the same
            // site would land in it and fail: end the process, not only the window
            try { if (!win.isDestroyed()) win.webContents.forcefullyCrashRenderer() } catch { /* already gone */ }
            reject(notDrawn(ms))
          },
          ms,
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
    if (!win.isDestroyed()) win.destroy()
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
