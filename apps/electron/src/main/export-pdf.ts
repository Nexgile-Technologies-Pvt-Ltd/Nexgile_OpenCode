/**
 * Print an exported HTML document to PDF (issue #4).
 *
 * The document (a chat or Page export, see @nexgile/shared/export) is loaded
 * from a temporary file into a hidden, sandboxed window on its own session
 * that may not reach the network, then printed with Chromium's PDF printer.
 * Exports carry a no-network CSP already; the request filter here is a
 * second wall so printing can never load or send anything.
 */

import { BrowserWindow, session } from 'electron'
import { randomUUID } from 'crypto'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'

const EXPORT_PARTITION = 'nexgile-export-print'
/** Time for an interactive Page's scripts to render after load (they get their data on load). */
const RENDER_SETTLE_MS = 400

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

/** `cssPageSize`: print on the document's own `@page` size with no margins (a deck: one slide a page). */
export async function printHtmlToPdf(html: string, options: { cssPageSize?: boolean } = {}): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'nexgile-export-'))
  const file = join(dir, `${randomUUID()}.html`)
  await writeFile(file, html, 'utf-8')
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
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  try {
    await win.loadFile(file)
    await new Promise(resolve => setTimeout(resolve, RENDER_SETTLE_MS))
    return await win.webContents.printToPDF(options.cssPageSize
      ? { printBackground: true, preferCSSPageSize: true, margins: { marginType: 'none' } }
      : { printBackground: true, pageSize: 'A4', margins: { marginType: 'default' } })
  } finally {
    if (!win.isDestroyed()) win.destroy()
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
