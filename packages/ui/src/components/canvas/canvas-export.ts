/**
 * Browser-side export for slide decks and design canvases: PNG and SVG per frame, and the whole
 * canvas as a PowerPoint file (charts and images rasterized from the same SVG the chat shows).
 */

import type { CanvasElement, CanvasFrame, CompiledCanvas } from './canvas-spec'
import { fileStem } from './canvas-spec'
import { renderElementSvg, renderFrameSvg, svgDataUrl, type ImageDataMap, type RenderOptions } from './canvas-svg'
import { buildPptx, rasterTargets } from './canvas-pptx'
import { canvasFontCss, loadCanvasFonts } from './canvas-fonts'

export const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

/** How the canvas's frames are drawn: its theme's font and colours, its images, and the kit fonts read so far. */
export function renderOptions(canvas: CompiledCanvas, images?: ImageDataMap, missingImageLabel?: string): RenderOptions {
  const fontFaceCss = canvasFontCss(canvas)
  return { fontFamily: canvas.theme.fontFamily, palette: canvas.theme.palette, images, missingImageLabel, ...(fontFaceCss && { fontFaceCss }) }
}

/** Draws an SVG into a canvas and returns PNG bytes. */
export async function svgToPng(svg: string, width: number, height: number, scale = 2): Promise<Uint8Array> {
  const img = new Image()
  img.decoding = 'async'
  img.src = svgDataUrl(svg)
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const g = canvas.getContext('2d')
  if (!g) throw new Error('Canvas 2D is not available')
  g.drawImage(img, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Could not encode PNG')
  return new Uint8Array(await blob.arrayBuffer())
}

/** Saves bytes through the browser's download flow (the desktop app shows a save dialog). */
export function downloadBytes(bytes: Uint8Array | string, filename: string, mime: string): void {
  const blob = new Blob([typeof bytes === 'string' ? bytes : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

function frameFileName(canvas: CompiledCanvas, index: number, ext: string): string {
  const frame = canvas.frames[index]
  const label = canvas.kind === 'slides' ? `slide-${index + 1}` : fileStem(frame?.name ?? `frame-${index + 1}`, `frame-${index + 1}`)
  return `${fileStem(canvas.title)}-${label}.${ext}`
}

/** PNG bytes of one frame; `scale` 1 gives the frame's own pixel size (design artifacts), 2 a sharper image (chat). */
export async function frameToPng(canvas: CompiledCanvas, index: number, images?: ImageDataMap, scale = 2): Promise<Uint8Array | undefined> {
  const frame = canvas.frames[index]
  if (!frame) return undefined
  await loadCanvasFonts(canvas)
  return svgToPng(renderFrameSvg(frame, renderOptions(canvas, images)), frame.width, frame.height, scale)
}

export async function exportFramePng(canvas: CompiledCanvas, index: number, images?: ImageDataMap, scale = 2): Promise<void> {
  const png = await frameToPng(canvas, index, images, scale)
  if (!png) return
  downloadBytes(png, frameFileName(canvas, index, 'png'), 'image/png')
}

export async function exportFrameSvg(canvas: CompiledCanvas, index: number, images?: ImageDataMap): Promise<void> {
  const frame = canvas.frames[index]
  if (!frame) return
  await loadCanvasFonts(canvas)
  downloadBytes(renderFrameSvg(frame, renderOptions(canvas, images)), frameFileName(canvas, index, 'svg'), 'image/svg+xml')
}

/** PNG rasters for every chart and image element (what the .pptx embeds as pictures). */
export async function rasterizeElements(canvas: CompiledCanvas, images?: ImageDataMap): Promise<Map<string, Uint8Array>> {
  await loadCanvasFonts(canvas)
  const opts = renderOptions(canvas, images)
  const out = new Map<string, Uint8Array>()
  for (const el of rasterTargets(canvas)) {
    out.set(el.id, await svgToPng(renderElementSvg(el as CanvasElement, opts), Math.abs(el.w), Math.abs(el.h)))
  }
  return out
}

export async function buildCanvasPptx(canvas: CompiledCanvas, images?: ImageDataMap): Promise<Uint8Array> {
  return buildPptx(canvas, { rasters: await rasterizeElements(canvas, images) })
}

export async function exportCanvasPptx(canvas: CompiledCanvas, images?: ImageDataMap): Promise<void> {
  const bytes = await buildCanvasPptx(canvas, images)
  downloadBytes(bytes, `${fileStem(canvas.title)}.pptx`, PPTX_MIME)
}

export function frameLabel(canvas: CompiledCanvas, frame: CanvasFrame, index: number): string {
  return canvas.kind === 'slides' ? `${index + 1}. ${frame.name}` : frame.name
}

// ── PDF ──────────────────────────────────────────────────────────────────────

const PX_PER_INCH = 96

/**
 * One printable HTML document with every frame on a page of its own, the page the frame's size
 * (`@page`), each frame the same SVG image the chat shows. No script, and a CSP that loads nothing
 * but its own data: images.
 */
export function buildCanvasPrintHtml(canvas: CompiledCanvas, images?: ImageDataMap): string {
  const first = canvas.frames[0]
  if (!first) throw new Error('Nothing to export: the canvas has no frames')
  const inches = (px: number) => `${(px / PX_PER_INCH).toFixed(3)}in`
  const opts: RenderOptions = { ...renderOptions(canvas, images), noLigatures: true }
  // Each frame prints on a page its own size (a design's A4 poster beside its square social image):
  // a named page per frame size, so a deck's slides share one
  const sizes: string[] = []
  const pageOf = (frame: CanvasFrame) => {
    const size = `${inches(frame.width)} ${inches(frame.height)}`
    if (!sizes.includes(size)) sizes.push(size)
    return `f${sizes.indexOf(size)}`
  }
  const pages = canvas.frames
    .map(frame => `<section class="${pageOf(frame)}"><img alt="" src="${svgDataUrl(renderFrameSvg(frame, opts))}"></section>`)
    .join('')
  const pageRules = sizes.map((size, i) => {
    const [width, height] = size.split(' ')
    return `@page f${i}{size:${size};margin:0}section.f${i}{page:f${i};width:${width};height:${height}}`
  }).join('')
  const title = canvas.title.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${title}</title><style>@page{size:${inches(first.width)} ${inches(first.height)};margin:0}html,body{margin:0;padding:0;background:#fff}section{page-break-after:always;break-after:page;overflow:hidden}section:last-child{page-break-after:auto;break-after:auto}${pageRules}img{display:block;width:100%;height:100%;object-fit:contain}</style></head><body>${pages}</body></html>`
}

/** Saves the canvas as a PDF, one page a frame, through the platform's printer. */
export type SaveCanvasPdf = (options: { html: string; defaultFileName: string; title?: string; cssPageSize: true }) => Promise<unknown>

export async function exportCanvasPdf(canvas: CompiledCanvas, savePdf: SaveCanvasPdf, images?: ImageDataMap): Promise<void> {
  await loadCanvasFonts(canvas)
  await savePdf({ html: buildCanvasPrintHtml(canvas, images), defaultFileName: `${fileStem(canvas.title)}.pdf`, title: canvas.title, cssPageSize: true })
}
