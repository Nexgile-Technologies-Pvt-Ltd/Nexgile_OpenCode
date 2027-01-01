/**
 * The runner's drawn exports (RUN-15 step 3): server-core's `ArtifactVisualExporter` on sealed pages.
 * `@nexgile/ui`'s `buildVisualExport` makes each file exactly as on the desktop (apps/electron
 * `main/artifact-export-host.ts`); this gives it what needs a browser engine, each in a sealed page of
 * the export's job:
 *
 * - `rasterize`: an SVG drawn on a canvas, PNG bytes back, the canvas's long side at most 16,384 px;
 * - `printPdf`: the document printed with Chromium's printer (`page.pdf`), with the desktop's sizes:
 *   on the document's own `@page` size with no margins (`cssPageSize`), else A4 with 1 cm margins,
 *   backgrounds printed; a page whose script never stops is not printed;
 * - `renderMermaid`: the kit's Mermaid draws the diagram, a standalone SVG and its size back;
 * - `readKitFile`: the bundled kit's files (a deck's fonts).
 *
 * One export is one job of the sealed queue (`export`, counted with the render checks: the 21st is
 * refused with "Too many exports are running. Try again in a minute."), and so is each print of
 * `export:printHtmlToPdf` (step 5). Each call has 30 s (a print 20 s, as on the desktop, so its error
 * arrives before an RPC's 30 s wait ends). A page crash or a lost browser fails the export with the
 * step it was on (`SealedPageLost`).
 *
 * `buildVisualExport` reaches DOM code of `@nexgile/ui` (its canvas export also saves files in a
 * viewer), and neither this package nor the runner has DOM types, so the module is loaded by a name
 * tsc does not follow, as the render check's page scripts are (`measure-scripts.ts`).
 */

import type { ArtifactExportFile, ArtifactVisualExportRequest } from '@nexgile/server-core/artifacts/export'
import { errorText } from '@nexgile/server-core/artifacts/render-check-page'
import { bundledArtifactKitStore, inlineArtifactKit, kitReaderOf, type KitReader } from '@nexgile/shared/artifacts/kit'
import { SealedPageLost, type SealedJob, type SealedPage, type SealedPages } from './sealed'

/** What `buildVisualExport` asks of its host (`@nexgile/ui/artifacts/visual-export` `VisualExportHost`). */
export interface VisualExportHost {
  rasterize(svg: string, width: number, height: number, scale: number, within?: number): Promise<Uint8Array>
  printPdf(html: string, options: { cssPageSize: boolean }): Promise<Uint8Array>
  renderMermaid(source: string): Promise<{ svg: string; width: number; height: number }>
  readKitFile?(file: string): Promise<Uint8Array | undefined>
}

/** One drawing (a PNG, a diagram) may take this long. */
export const EXPORT_DRAW_TIMEOUT_MS = 30_000
/** A print may take this long, load included (the desktop's `PRINT_TIMEOUT_MS`). */
export const EXPORT_PRINT_TIMEOUT_MS = 20_000
/** The largest side a canvas takes. */
export const EXPORT_MAX_CANVAS_SIDE = 16_384
/** The page a document is printed from: the desktop's print window. */
export const EXPORT_PRINT_VIEWPORT = { width: 1024, height: 1400 } as const
/** Time for a document's scripts to draw after load before it is printed (the desktop's). */
const PRINT_SETTLE_MS = 400
/** How long a loaded document has to answer before it is printed. */
const PRINT_RESPONSIVE_MS = 5_000
/** The page drawings are made in. */
const DRAW_VIEWPORT = { width: 800, height: 600 } as const

const BLANK = '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>'
const MERMAID_PAGE = '<!doctype html><html><head><meta charset="utf-8"><script src="kit:mermaid.js"></script></head><body></body></html>'

/** The words of a print whose page never finished drawing (the desktop's). */
export function notPrintedText(ms: number): string {
  return `The page did not finish drawing in ${Math.round(ms / 1000)} s, so it could not be printed. A script on it may never stop.`
}

/** How a picture gets smaller until it fits: of the full size, and WebP's quality. The last one is what it is. */
const SMALLER = [[1, 0.9], [0.5, 0.9], [0.5, 0.75], [0.4, 0.6], [0.3, 0.45]] as const

/**
 * The script that draws an SVG on a canvas and answers with the PNG as a data URL (the desktop's); with `within`, with a WebP of at most that many bytes.
 * The canvas is emptied at the end: a deck draws one for each slide, and a page keeps the memory of those that are not collected yet.
 */
export function rasterScript(svg: string, width: number, height: number, within?: number): string {
  return `(async () => {
    const svg = ${JSON.stringify(svg)};
    const img = new Image();
    img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
    try { await img.decode(); } catch (error) { throw new Error('The picture could not be drawn: its SVG is not a picture the browser can read (' + ((error && error.message) || String(error)) + ').'); }
    const canvas = document.createElement('canvas');
    canvas.width = ${Math.max(1, Math.round(width))};
    canvas.height = ${Math.max(1, Math.round(height))};
    const g = canvas.getContext('2d');
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    let url = '';
    if (${within === undefined}) url = canvas.toDataURL('image/png');
    else for (const [size, quality] of ${JSON.stringify(SMALLER)}) {
      const small = size === 1 ? canvas : document.createElement('canvas');
      if (small !== canvas) {
        small.width = Math.max(1, Math.round(canvas.width * size));
        small.height = Math.max(1, Math.round(canvas.height * size));
        const s = small.getContext('2d');
        s.imageSmoothingQuality = 'high';
        s.drawImage(canvas, 0, 0, small.width, small.height);
      }
      url = small.toDataURL('image/webp', quality);
      if (small !== canvas) small.width = small.height = 0;
      if ((url.length - url.indexOf(',')) * 0.75 <= ${within ?? 0}) break;
    }
    canvas.width = canvas.height = 0;
    return url;
  })()`
}

/** The script that draws a Mermaid diagram with the kit's Mermaid and answers with a standalone SVG and its size (the desktop's). */
export function mermaidScript(source: string): string {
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
    return { svg: new XMLSerializer().serializeToString(root), width, height };
  })()`
}

/** The canvas size for an SVG of `width` × `height` CSS pixels at `scale`, its long side at most `EXPORT_MAX_CANVAS_SIDE`. */
export function canvasSize(width: number, height: number, scale: number): { width: number; height: number } {
  let w = width * scale
  let h = height * scale
  const over = Math.max(w, h) / EXPORT_MAX_CANVAS_SIDE
  if (over > 1) {
    w /= over
    h /= over
  }
  return { width: w, height: h }
}

/** A page script's error as its own words: Playwright's prefix, the `Error: ` and the stack taken off. */
export function pageErrorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  const lines: string[] = []
  for (const line of text.split('\n')) {
    if (/^\s+at /.test(line) || /^Call log:/.test(line)) break
    lines.push(line)
  }
  return lines.join('\n').replace(/^((page|frame)\.)?(evaluate|pdf|goto|waitForTimeout): /, '').replace(/^\w*Error: /, '').trim()
}

export interface BrowserExportHostOptions {
  /** The kit Mermaid and a deck's fonts come from (the bundled kit unless given; tests: the kit built from source). */
  kit?: KitReader
  /** For tests: how large an export may be, a drawing's and a print's limits. */
  maxBytes?: number
  drawTimeoutMs?: number
  printTimeoutMs?: number
}

/** A host for one export job: a drawing page is opened when first needed and kept for the job's next drawing. */
export function createBrowserExportHost(job: SealedJob, options: BrowserExportHostOptions = {}): VisualExportHost {
  const kit = options.kit ?? kitReaderOf(bundledArtifactKitStore())
  const drawMs = options.drawTimeoutMs ?? EXPORT_DRAW_TIMEOUT_MS
  const printMs = options.printTimeoutMs ?? EXPORT_PRINT_TIMEOUT_MS
  /** The page the job has open, and what it holds; a call that failed leaves none to reuse. */
  let current: { kind: 'raster' | 'mermaid' | 'print'; page: SealedPage } | null = null

  const pageFor = async (kind: 'raster' | 'mermaid', ms: number): Promise<SealedPage> => {
    if (current?.kind === kind) return current.page
    current = null
    const page = await job.open(DRAW_VIEWPORT)
    await page.load(kind === 'raster' ? BLANK : await inlineArtifactKit(MERMAID_PAGE, kit), ms, 'Opening the drawing page')
    current = { kind, page }
    return page
  }

  /** Runs one call; a script's error in its own words, a page that went as it is, and nothing kept after a failure. */
  const call = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work()
    } catch (error) {
      current = null
      if (error instanceof SealedPageLost) throw error
      throw new Error(pageErrorText(error))
    }
  }

  return {
    rasterize: (svg, width, height, scale, within) => call(async () => {
      const size = canvasSize(width, height, scale)
      const page = await pageFor('raster', drawMs)
      const url = await page.evaluate<string>(rasterScript(svg, size.width, size.height, within), drawMs, 'Drawing a PNG')
      return new Uint8Array(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'))
    }),
    renderMermaid: (source) => call(async () => {
      const page = await pageFor('mermaid', drawMs)
      return page.evaluate<{ svg: string; width: number; height: number }>(mermaidScript(source), drawMs, 'Drawing the diagram')
    }),
    printPdf: (html, { cssPageSize }) => call(async () => {
      current = null
      const started = Date.now()
      const left = () => Math.max(1, printMs - (Date.now() - started))
      const page = await job.open(EXPORT_PRINT_VIEWPORT)
      current = { kind: 'print', page }
      // A script that never ends holds the load (the whole limit) or, started after it, the page's answer
      const notPrinted = (ms: number) => (error: unknown): never => {
        if (!(error instanceof SealedPageLost) && /took longer than/.test(errorText(error))) throw new Error(notPrintedText(ms))
        throw error
      }
      await page.load(html, left(), 'Loading the document').catch(notPrinted(printMs))
      await page.step('Printing a PDF', left(), (p) => p.waitForTimeout(PRINT_SETTLE_MS)).catch(notPrinted(printMs))
      // Never start a print on a page whose script is still running: Chromium's print would wait on it
      await page.evaluate('true', Math.min(PRINT_RESPONSIVE_MS, left()), 'Printing a PDF').catch(notPrinted(PRINT_RESPONSIVE_MS))
      const pdf = await page.step('Printing a PDF', left(), (p) => p.pdf(cssPageSize
        ? { printBackground: true, preferCSSPageSize: true, margin: { top: '0', right: '0', bottom: '0', left: '0' } }
        : { printBackground: true, format: 'A4', margin: { top: '1cm', right: '1cm', bottom: '1cm', left: '1cm' } }))
      current = null
      return new Uint8Array(pdf)
    }),
    async readKitFile(file) {
      const found = await kit(file)
      return found ? new Uint8Array(found.bytes) : undefined
    },
  }
}

/** What the pictures of one export may have together. A workspace has 2 GB of memory, and they are held in it until the last one is drawn. */
export const EXPORT_MAX_BYTES = 200 * 1024 * 1024

type BuildVisualExport = (request: ArtifactVisualExportRequest, host: VisualExportHost) => Promise<ArtifactExportFile[]>

const VISUAL_EXPORT_MODULE: string = '@nexgile/ui/artifacts/visual-export'
let loading: Promise<BuildVisualExport> | null = null

/** `buildVisualExport`, loaded once; a load that failed is tried again by the next export. */
function visualExport(): Promise<BuildVisualExport> {
  loading ??= (import(VISUAL_EXPORT_MODULE) as Promise<{ buildVisualExport?: unknown }>).then((module) => {
    if (typeof module.buildVisualExport !== 'function') throw new Error('The drawn exports have no buildVisualExport.')
    return module.buildVisualExport as BuildVisualExport
  }).catch((error: unknown) => {
    loading = null
    throw error
  })
  return loading
}

/** The exporter the runner installs with `setArtifactVisualExporter`: one export, one job. */
export function createBrowserVisualExporter(pool: SealedPages, options: BrowserExportHostOptions = {}): (request: ArtifactVisualExportRequest) => Promise<ArtifactExportFile[]> {
  return async (request) => {
    const build = await visualExport()
    const onBytes = (total: number) => {
      request.onBytes?.(total)
      if (total > (options.maxBytes ?? EXPORT_MAX_BYTES)) throw new Error('The pictures of this export are too large together for this workspace. Export it as a PDF, or with fewer slides.')
    }
    return pool.run('export', (job) => build({ ...request, onBytes }, createBrowserExportHost(job, options)))
  }
}

/** `export:printHtmlToPdf` (step 5): the document printed in a sealed page, as one export job. */
export function printHtmlToPdf(pool: SealedPages, html: string, options: { cssPageSize?: boolean } & BrowserExportHostOptions = {}): Promise<Uint8Array> {
  return pool.run('export', (job) => createBrowserExportHost(job, options).printPdf(html, { cssPageSize: options.cssPageSize === true }))
}
