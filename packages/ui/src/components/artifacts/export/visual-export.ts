/**
 * The drawn exports of an artifact (ART-36, #269): PDF, PNG, SVG and PPTX, made from the same
 * renderers the viewer draws with, so a file looks like the artifact in the app. Pure: the host
 * (Electron main) gives it a rasterizer, a PDF printer and a Mermaid renderer.
 *
 * | Type | Drawn here |
 * | --- | --- |
 * | doc, html | PDF of the offline document the server built |
 * | svg | PNG |
 * | mermaid | SVG, PNG (drawn by the kit's Mermaid) |
 * | slides | PPTX (charts and images as pictures), PDF (a page a slide), PNG per slide |
 * | design | PNG and SVG per frame, PDF (a page per frame, its size), PPTX |
 * | data | PNG and SVG per chart |
 * | whiteboard | PNG, SVG, PDF (one page the board's size) |
 */

import { ARTIFACT_STATIC_TOKENS } from '@nexgile/shared/artifacts/design-tokens'
import { artifactExportFileName, artifactExportMime } from '@nexgile/shared/artifacts/export-formats'
import { sanitizeSvg } from '@nexgile/shared/artifacts/svg'
import { parseWhiteboardContent } from '@nexgile/shared/artifact-types/whiteboard'
import { compileCanvasSpec, type CanvasElement, type CanvasFrame, type CompiledCanvas } from '../../canvas/canvas-spec'
import { renderElementSvg, renderFrameSvg } from '../../canvas/canvas-svg'
import { buildPptx, rasterTargets } from '../../canvas/canvas-pptx'
import { buildCanvasPrintHtml, renderOptions } from '../../canvas/canvas-export'
import { loadCanvasFonts } from '../../canvas/canvas-fonts'
import { chartSvgDocument } from '../../charts/chart-svg'
import { CHART_INK, CHART_PAPER, chartPalette } from '../../charts/chart-palette'
import { compileDataArtifact, type DataStoreSeries } from '../../charts/data-artifact'
import { renderWhiteboardSvg, whiteboardPrintHtml, WHITEBOARD_PALETTES } from '../whiteboard/whiteboard-svg'

export interface VisualExportFile {
  name: string
  bytes: Uint8Array
  mime: string
  /** A slide's or a frame's text, for who can not see the picture. */
  words?: string
}

export interface VisualExportRequest {
  type: string
  name: string
  content: string
  format: 'pdf' | 'png' | 'svg' | 'pptx'
  /** doc and html PDFs: the document to print. */
  document?: string
  /** data: the data store's series. */
  store?: { series: Record<string, unknown> }
  /** PNGs of slides and frames for a page that holds them all: the bytes that they may have together. A host that can then draws them as WebP, smaller where they would not fit. */
  pictureBytes?: number
  /** Hears after each picture of a deck or design how many bytes all of them have, and throws when that is too much: the rest is not drawn, and a big deck does not use up the memory. */
  onBytes?: (total: number) => void
}

export interface VisualExportHost {
  /** PNG bytes of an SVG document drawn at `width` × `height` CSS pixels, times `scale`. With `within`, WebP bytes, as large as that many bytes allow. */
  rasterize(svg: string, width: number, height: number, scale: number, within?: number): Promise<Uint8Array>
  /** PDF bytes of an HTML document; `cssPageSize` prints on the document's own `@page` size. */
  printPdf(html: string, options: { cssPageSize: boolean }): Promise<Uint8Array>
  /** A Mermaid diagram drawn by the kit's Mermaid, as an SVG document and its size. */
  renderMermaid(source: string): Promise<{ svg: string; width: number; height: number }>
  /** The bytes of a kit file (`fonts/x.woff2`), for the fonts a deck carries; without it they come from `kit:` by fetch. */
  readKitFile?(file: string): Promise<Uint8Array | undefined>
}

/** The scale a PNG is drawn at: twice the CSS size, as the viewer's own PNG export. */
export const EXPORT_PNG_SCALE = 2
/** A chart's size in a data export. */
export const EXPORT_CHART_SIZE = { width: 960, height: 540 } as const

const FONT = ARTIFACT_STATIC_TOKENS['font-text']!
const utf8 = (text: string) => new TextEncoder().encode(text)

export class VisualExportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'VisualExportError'
  }
}

function json(content: string, what: string): unknown {
  try {
    return JSON.parse(content) as unknown
  } catch (error) {
    throw new VisualExportError(`The ${what} cannot be read: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function canvasOf(request: VisualExportRequest): CompiledCanvas {
  const kind = request.type === 'slides' ? 'slides' : 'design'
  let canvas: CompiledCanvas
  try {
    canvas = compileCanvasSpec(json(request.content, kind === 'slides' ? 'deck' : 'design'), kind, request.name)
  } catch (error) {
    if (error instanceof VisualExportError) throw error
    throw new VisualExportError(`The ${kind === 'slides' ? 'deck' : 'design'} cannot be read: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (canvas.frames.length === 0) throw new VisualExportError(`"${request.name}" has no ${kind === 'slides' ? 'slides' : 'frames'} to export.`)
  return canvas
}

function framePart(canvas: CompiledCanvas, frame: CanvasFrame, index: number): string {
  return canvas.kind === 'slides' ? `slide ${index + 1}` : frame.name || `frame ${index + 1}`
}

/** The size an SVG says it is: width and height, else its viewBox, else 800 × 600. */
export function svgDocumentSize(svg: string): { width: number; height: number } {
  const clean = sanitizeSvg(svg)
  const size = clean.ok ? clean.size : {}
  const width = size.width ?? size.viewBox?.[2]
  const height = size.height ?? size.viewBox?.[3]
  if (width && height && width > 0 && height > 0) return { width, height }
  if (width && size.viewBox) return { width, height: (width * size.viewBox[3]) / size.viewBox[2] }
  return { width: 800, height: 600 }
}

const WORDS_MAX = 2_000

function elementWords(el: CanvasElement): string[] {
  switch (el.type) {
    case 'text': return el.paragraphs.map(({ text }) => text)
    case 'shape': return [el.text ?? '']
    case 'image': return [el.alt ?? '']
    case 'chart': return [el.title ?? '', ...el.series.map(({ name, values }) => `${name}: ${values.map((value, i) => `${el.labels[i] ?? ''} ${value}${el.unit ? ` ${el.unit}` : ''}`.trim()).join(', ')}`)]
    case 'table': return [el.columns, ...el.rows].map(row => row.join(', '))
  }
}

/** What stands on a slide or a frame, in the order in which it is drawn. */
export function frameWords(frame: CanvasFrame): string {
  // (a picture's words are often its caption, which stands beside it)
  const words = [...new Set(frame.elements.flatMap(elementWords).map(text => text.replace(/\s+/g, ' ').trim()).filter(Boolean))].join('\n')
  return words.length > WORDS_MAX ? `${words.slice(0, WORDS_MAX - 1).toWellFormed()}…` : words
}

const isPng = (bytes: Uint8Array): boolean => bytes[0] === 0x89 && bytes[1] === 0x50

async function canvasExport(request: VisualExportRequest, host: VisualExportHost): Promise<VisualExportFile[]> {
  const canvas = canvasOf(request)
  const readKitFile = host.readKitFile?.bind(host)
  await loadCanvasFonts(canvas, readKitFile && (async file => {
    const bytes = await readKitFile(`fonts/${file}`)
    if (!bytes) throw new Error(`kit:fonts/${file} is not in the kit`)
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  }))
  const opts = renderOptions(canvas)
  switch (request.format) {
    case 'pptx': {
      const rasters = new Map<string, Uint8Array>()
      for (const el of rasterTargets(canvas)) {
        rasters.set(el.id, await host.rasterize(renderElementSvg(el, opts), Math.abs(el.w), Math.abs(el.h), EXPORT_PNG_SCALE))
      }
      return [{ name: artifactExportFileName(request.name, 'pptx'), bytes: buildPptx(canvas, { rasters }), mime: artifactExportMime('pptx') }]
    }
    case 'pdf':
      return [{ name: artifactExportFileName(request.name, 'pdf'), bytes: await host.printPdf(buildCanvasPrintHtml(canvas), { cssPageSize: true }), mime: 'application/pdf' }]
    case 'svg':
      return canvas.frames.map((frame, i) => ({
        name: artifactExportFileName(request.name, 'svg', framePart(canvas, frame, i)),
        bytes: utf8(renderFrameSvg(frame, opts)),
        mime: 'image/svg+xml',
      }))
    case 'png': {
      const files: VisualExportFile[] = []
      let total = 0
      const add = (file: VisualExportFile) => {
        files.push(file)
        request.onBytes?.(total += file.bytes.byteLength)
      }
      const within = request.pictureBytes && Math.floor(request.pictureBytes / Math.max(1, canvas.frames.length))
      for (const [i, frame] of canvas.frames.entries()) {
        const name = artifactExportFileName(request.name, 'png', framePart(canvas, frame, i))
        const svg = renderFrameSvg(frame, opts)
        if (!within) {
          add({ name, bytes: await host.rasterize(svg, frame.width, frame.height, EXPORT_PNG_SCALE), mime: 'image/png' })
          continue
        }
        const bytes = await host.rasterize(svg, frame.width, frame.height, EXPORT_PNG_SCALE, within)
        add({ name, bytes, mime: isPng(bytes) ? 'image/png' : 'image/webp', words: frameWords(frame) })
      }
      return files
    }
  }
}

/** Each chart of a dashboard as its own SVG document, light scheme, with its title. */
export function dataChartSvgs(content: string, name: string, store?: { series: Record<string, unknown> }): Array<{ part: string; svg: string }> {
  let data
  try {
    data = compileDataArtifact(json(content, 'dashboard'), name, store as DataStoreSeries | undefined)
  } catch (error) {
    if (error instanceof VisualExportError) throw error
    throw new VisualExportError(`The dashboard cannot be read: ${error instanceof Error ? error.message : String(error)}`)
  }
  const paper = CHART_PAPER.light
  const ink = CHART_INK.light
  const style = { fontFamily: FONT, fontSize: 15, textColor: ink.text, gridColor: ink.grid, palette: chartPalette('light', [], paper), slicesFromPalette: true, ground: paper, background: paper }
  const charts = data.tiles.flatMap(tile => (tile.kind === 'chart' ? [tile] : []))
  if (charts.length === 0) throw new VisualExportError(`"${name}" has no chart to export.`)
  return charts.map((tile, i) => ({
    part: tile.spec.title || `chart ${i + 1}`,
    svg: chartSvgDocument(tile.spec, EXPORT_CHART_SIZE.width, EXPORT_CHART_SIZE.height, style, { legend: true }),
  }))
}

function whiteboardSvg(request: VisualExportRequest) {
  const parsed = parseWhiteboardContent(json(request.content, 'whiteboard'))
  if (!parsed.ok) throw new VisualExportError(`The whiteboard cannot be read: ${parsed.error}`)
  return renderWhiteboardSvg(parsed.content, WHITEBOARD_PALETTES.light)
}

/** The files of a drawn export. */
export async function buildVisualExport(request: VisualExportRequest, host: VisualExportHost): Promise<VisualExportFile[]> {
  const { type, name, format } = request
  const one = (ext: string, bytes: Uint8Array): VisualExportFile[] => [{ name: artifactExportFileName(name, ext), bytes, mime: artifactExportMime(ext) }]

  if (type === 'slides' || type === 'design') return canvasExport(request, host)

  switch (`${type}:${format}`) {
    case 'doc:pdf':
    case 'html:pdf':
    // ART-65: an app prints its built page, which the server hands over as the document
    case 'app:pdf':
      if (!request.document) throw new VisualExportError(`No document to print for "${name}".`)
      return one('pdf', await host.printPdf(request.document, { cssPageSize: false }))
    case 'svg:png': {
      const clean = sanitizeSvg(request.content)
      if (!clean.ok) throw new VisualExportError(`The SVG cannot be read: ${clean.message}`)
      const { width, height } = svgDocumentSize(clean.svg)
      return one('png', await host.rasterize(clean.svg, width, height, EXPORT_PNG_SCALE))
    }
    case 'mermaid:svg':
      return one('svg', utf8((await host.renderMermaid(request.content)).svg))
    case 'mermaid:png': {
      const drawn = await host.renderMermaid(request.content)
      return one('png', await host.rasterize(drawn.svg, drawn.width, drawn.height, EXPORT_PNG_SCALE))
    }
    case 'data:svg':
      return dataChartSvgs(request.content, name, request.store).map(({ part, svg }) => ({ name: artifactExportFileName(name, 'svg', part), bytes: utf8(svg), mime: 'image/svg+xml' }))
    case 'data:png': {
      const files: VisualExportFile[] = []
      for (const { part, svg } of dataChartSvgs(request.content, name, request.store)) {
        files.push({ name: artifactExportFileName(name, 'png', part), bytes: await host.rasterize(svg, EXPORT_CHART_SIZE.width, EXPORT_CHART_SIZE.height, EXPORT_PNG_SCALE), mime: 'image/png' })
      }
      return files
    }
    case 'whiteboard:svg':
      return one('svg', utf8(whiteboardSvg(request).svg))
    case 'whiteboard:png': {
      const { svg, width, height } = whiteboardSvg(request)
      return one('png', await host.rasterize(svg, width, height, EXPORT_PNG_SCALE))
    }
    case 'whiteboard:pdf': {
      const { svg, width, height } = whiteboardSvg(request)
      return one('pdf', await host.printPdf(whiteboardPrintHtml(svg, width, height, name), { cssPageSize: true }))
    }
    default:
      throw new VisualExportError(`A ${type} artifact does not export to ${format}.`)
  }
}
