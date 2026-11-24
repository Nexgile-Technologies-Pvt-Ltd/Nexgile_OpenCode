/**
 * The desktop app's side of artifact exports (ART-36, #269): what needs a browser engine to
 * draw. `@nexgile/ui`'s `buildVisualExport` makes each file from the viewer's own renderers; this
 * gives it a rasterizer (an SVG drawn on a canvas), a PDF printer (`printHtmlToPdf`) and the kit's
 * Mermaid, each in a hidden sandboxed window on the export session, which may not reach the
 * network. Installed with server-core's `setArtifactVisualExporter`.
 *
 * Electron main only.
 */

import { HIDDEN_PAGE_WEB_PREFERENCES } from './hidden-window-guards'
import { BrowserWindow, session } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bundledArtifactKitStore, inlineArtifactKit, kitReaderOf } from '@nexgile/shared/artifacts/kit'
import { buildVisualExport, type VisualExportHost, type VisualExportRequest, type VisualExportFile } from '@nexgile/ui/artifacts/visual-export'

const EXPORT_DRAW_PARTITION = 'nexgile-export-draw'
/** One drawing may take this long before the export fails. */
const DRAW_TIMEOUT_MS = 30_000
/** The largest side a canvas takes. */
const MAX_CANVAS_SIDE = 16_384

let sessionPrepared = false

function drawSession(): Electron.Session {
  const drawing = session.fromPartition(EXPORT_DRAW_PARTITION, { cache: false })
  if (!sessionPrepared) {
    drawing.webRequest.onBeforeRequest((details, callback) => {
      const allowed = details.url.startsWith('file:') || details.url.startsWith('data:') || details.url.startsWith('blob:') || details.url === 'about:blank'
      callback({ cancel: !allowed })
    })
    drawing.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
    sessionPrepared = true
  }
  return drawing
}

function withTimeout<T>(promise: Promise<T>, what: string): Promise<T> {
  promise.catch(() => {})
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${what} timed out after ${DRAW_TIMEOUT_MS / 1000} s`)), DRAW_TIMEOUT_MS)),
  ])
}

function hiddenWindow(): BrowserWindow {
  const win = new BrowserWindow({
    show: false,
    width: 800,
    height: 600,
    webPreferences: {
      session: drawSession(),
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
  return win
}

const BLANK = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"></head><body></body></html>`

/** The script that draws an SVG on a canvas and answers with the PNG as a data URL. */
function rasterScript(svg: string, width: number, height: number): string {
  return `(async () => {
    const svg = ${JSON.stringify(svg)};
    const img = new Image();
    img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
    // A decode failure is a DOMException, which reaches the caller as "[object Object]": say what failed
    try { await img.decode(); } catch (error) { throw new Error('The picture could not be drawn: its SVG is not a picture the browser can read (' + ((error && error.message) || String(error)) + ').'); }
    const canvas = document.createElement('canvas');
    canvas.width = ${Math.max(1, Math.round(width))};
    canvas.height = ${Math.max(1, Math.round(height))};
    const g = canvas.getContext('2d');
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  })()`
}

/** The script that draws a Mermaid diagram with the kit's Mermaid and answers with a standalone SVG and its size. */
function mermaidScript(source: string): string {
  return `(async () => {
    if (typeof mermaid === 'undefined') throw new Error('The Mermaid renderer is not available (the artifact kit has no mermaid.js).');
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'default' });
    const { svg } = await mermaid.render('nx-export-' + Date.now(), ${JSON.stringify(source)});
    const holder = document.createElement('div');
    holder.innerHTML = svg;
    const root = holder.querySelector('svg');
    if (!root) throw new Error('Mermaid drew nothing');
    const box = root.viewBox && root.viewBox.baseVal && root.viewBox.baseVal.width ? root.viewBox.baseVal : null;
    const width = Math.ceil(box ? box.width : (parseFloat(root.getAttribute('width')) || 800));
    const height = Math.ceil(box ? box.height : (parseFloat(root.getAttribute('height')) || 600));
    root.setAttribute('width', String(width));
    root.setAttribute('height', String(height));
    root.removeAttribute('style');
    root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    // XML, not HTML: a label's <br> must be <br/> for the SVG to read as a picture or a file
    return { svg: new XMLSerializer().serializeToString(root), width, height };
  })()`
}

/** A host for one export: its windows are made when first needed and closed by `dispose`. */
export function createArtifactExportHost(): VisualExportHost & { dispose(): Promise<void> } {
  let raster: Promise<BrowserWindow> | null = null
  let mermaid: Promise<BrowserWindow> | null = null
  let dir: string | null = null

  const rasterWindow = () => (raster ??= (async () => {
    const win = hiddenWindow()
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(BLANK)}`)
    return win
  })())

  const mermaidWindow = () => (mermaid ??= (async () => {
    const page = await inlineArtifactKit(
      `<!doctype html><html><head><meta charset="utf-8"><script src="kit:mermaid.js"></script></head><body></body></html>`,
      kitReaderOf(bundledArtifactKitStore()),
    )
    dir ??= await mkdtemp(join(tmpdir(), 'nexgile-export-draw-'))
    const file = join(dir, `${randomUUID()}.html`)
    await writeFile(file, page, 'utf8')
    const win = hiddenWindow()
    await win.loadFile(file)
    return win
  })())

  return {
    async rasterize(svg, width, height, scale) {
      let w = width * scale
      let h = height * scale
      const over = Math.max(w, h) / MAX_CANVAS_SIDE
      if (over > 1) {
        w /= over
        h /= over
      }
      const win = await rasterWindow()
      const url = await withTimeout(win.webContents.executeJavaScript(rasterScript(svg, w, h), true) as Promise<string>, 'Drawing a PNG')
      const base64 = url.slice(url.indexOf(',') + 1)
      return new Uint8Array(Buffer.from(base64, 'base64'))
    },
    async printPdf(html, options) {
      const { printHtmlToPdf } = await import('./export-pdf')
      return new Uint8Array(await withTimeout(printHtmlToPdf(html, { cssPageSize: options.cssPageSize }), 'Printing a PDF'))
    },
    async readKitFile(file) {
      const found = await kitReaderOf(bundledArtifactKitStore())(file)
      return found ? new Uint8Array(found.bytes) : undefined
    },
    async renderMermaid(source) {
      const win = await mermaidWindow()
      return withTimeout(win.webContents.executeJavaScript(mermaidScript(source), true) as Promise<{ svg: string; width: number; height: number }>, 'Drawing the diagram')
    },
    async dispose() {
      for (const pending of [raster, mermaid]) {
        const win = await pending?.catch(() => null)
        if (win && !win.isDestroyed()) win.destroy()
      }
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {})
    },
  }
}

/** The exporter server-core calls (`setArtifactVisualExporter`). */
export async function exportArtifactVisual(request: VisualExportRequest): Promise<VisualExportFile[]> {
  const host = createArtifactExportHost()
  try {
    return await buildVisualExport(request, host)
  } finally {
    await host.dispose()
  }
}
