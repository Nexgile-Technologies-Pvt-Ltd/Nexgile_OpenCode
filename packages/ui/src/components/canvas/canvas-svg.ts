/**
 * Renders compiled canvas frames (see canvas-spec.ts) to standalone SVG strings.
 *
 * The same SVG is shown in the chat (as an <img>, so nothing in it can run or reach the network),
 * in the presenter, and is what PNG/SVG export writes. Text uses <foreignObject> HTML so it wraps
 * like it does in PowerPoint text boxes.
 *
 * Every string from the spec is escaped here; colors were already restricted to hex by the parser.
 * Pure and browser-safe.
 */

import type {
  CanvasElement,
  CanvasFrame,
  ChartElement,
  ImageElement,
  ShapeElement,
  TableElement,
  TextElement,
} from './canvas-spec'
import { renderChartSvg } from '../charts/chart-svg'
import type { ChartSpec } from '../charts/chart-spec'

/** Resolved image data: element `src` (a local path) → data:image URL. */
export type ImageDataMap = ReadonlyMap<string, string>

export interface RenderOptions {
  fontFamily: string
  images?: ImageDataMap
  /** Shown in place of an image that could not be loaded */
  missingImageLabel?: string
  /** Theme series colors (pie and donut slices) */
  palette?: string[]
  /**
   * `@font-face` rules with the fonts as data: URLs (`canvas-fonts.ts`), put in the SVG's own
   * `<style>`: an SVG drawn as an <img> loads nothing, so its fonts must travel inside it.
   */
  fontFaceCss?: string
  /**
   * Draw "fi" and "fl" as two letters. For a PDF: Chromium prints the text of an <img> without saying which letters a
   * ligature stands for, so searching for "first" or copying it found "rst".
   */
  noLigatures?: boolean
}

const SAFE_DATA_URL = /^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** Rounds coordinates so the SVG stays compact and stable for tests. */
function n(value: number): string {
  return String(Math.round(value * 100) / 100)
}

function fontCss(fontFamily: string): string {
  // Already restricted to [\w\s,'"-] by the parser; quotes are swapped so the CSS sits in a "…" attribute.
  return fontFamily.replace(/"/g, "'")
}

/** The data URL to draw for an image element, or undefined when it is missing or unsafe. */
export function resolveImageData(el: ImageElement, images?: ImageDataMap): string | undefined {
  const data = el.src.startsWith('data:') ? el.src : images?.get(el.src)
  return data && SAFE_DATA_URL.test(data) ? data : undefined
}

function transformAttr(el: CanvasElement): string {
  if (!el.rotate) return ''
  const cx = el.x + el.w / 2
  const cy = el.y + el.h / 2
  return ` transform="rotate(${n(el.rotate)} ${n(cx)} ${n(cy)})"`
}

function opacityAttr(el: CanvasElement): string {
  return el.opacity < 1 ? ` opacity="${n(el.opacity)}"` : ''
}

// ── Text ─────────────────────────────────────────────────────────────────────

function htmlText(text: string): string {
  return escapeXml(text)
}

function renderTextHtml(el: TextElement, font: string): string {
  const justify = el.valign === 'middle' ? 'center' : el.valign === 'bottom' ? 'flex-end' : 'flex-start'
  const style = [
    'width:100%', 'height:100%', 'box-sizing:border-box', 'display:flex', 'flex-direction:column',
    `justify-content:${justify}`, `padding:${n(el.padding)}px`, 'overflow:hidden',
    `font-family:${fontCss(font)}`, `font-size:${n(el.fontSize)}px`, `line-height:${n(el.lineHeight)}`,
    `color:${el.color}`, `text-align:${el.align}`, `font-weight:${el.weight ?? (el.bold ? 700 : 400)}`,
    `font-style:${el.italic ? 'italic' : 'normal'}`, 'overflow-wrap:break-word', 'white-space:pre-wrap',
    el.tracking ? `letter-spacing:${n(el.tracking)}em` : '', el.caps ? 'text-transform:uppercase' : '',
    el.fill ? `background:${el.fill}` : '', el.radius ? `border-radius:${n(el.radius)}px` : '',
  ].filter(Boolean).join(';')

  const paragraphs = el.paragraphs.map(p => {
    if (!el.bullets) return `<div>${p.text ? htmlText(p.text) : '&#160;'}</div>`
    const indent = (p.level - 1) * el.fontSize * 1.2
    const bullet = p.level > 1 ? '&#8211;' : '&#8226;'
    const mark = el.bulletColor ? `flex:none;color:${el.bulletColor}` : 'flex:none'
    return `<div style="display:flex;gap:${n(el.fontSize * 0.5)}px;margin-left:${n(indent)}px;margin-bottom:${n(el.fontSize * 0.45)}px;text-align:left"><span style="${mark}">${bullet}</span><span style="flex:1;min-width:0">${htmlText(p.text)}</span></div>`
  })
  return `<div xmlns="http://www.w3.org/1999/xhtml" style="${style}">${paragraphs.join('')}</div>`
}

function renderText(el: TextElement, opts: RenderOptions): string {
  return `<g${transformAttr(el)}${opacityAttr(el)}><foreignObject x="${n(el.x)}" y="${n(el.y)}" width="${n(Math.max(el.w, 1))}" height="${n(Math.max(el.h, 1))}">${renderTextHtml(el, el.fontFamily ?? opts.fontFamily)}</foreignObject></g>`
}

// ── Shapes ───────────────────────────────────────────────────────────────────

/** A linear gradient's end points in the shape's box, from its angle (clockwise from left-to-right). */
function gradientDef(el: ShapeElement, defs: string[]): string | undefined {
  if (!el.gradient) return undefined
  const id = `grad-${el.id}`
  const rad = (el.gradient.angle * Math.PI) / 180
  const dx = Math.cos(rad) / 2
  const dy = Math.sin(rad) / 2
  defs.push(`<linearGradient id="${id}" x1="${n(0.5 - dx)}" y1="${n(0.5 - dy)}" x2="${n(0.5 + dx)}" y2="${n(0.5 + dy)}"><stop offset="0" stop-color="${el.gradient.from}"/><stop offset="1" stop-color="${el.gradient.to}"/></linearGradient>`)
  return `url(#${id})`
}

const SHADOWS = {
  soft: '<filter id="shadow-soft" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="4" stdDeviation="8" flood-color="#0F1724" flood-opacity="0.08"/></filter>',
  lifted: '<filter id="shadow-lifted" x="-10%" y="-10%" width="120%" height="135%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#0F1724" flood-opacity="0.14"/></filter>',
} as const

function shadowAttr(el: ShapeElement, defs: string[]): string {
  if (!el.shadow) return ''
  const def = SHADOWS[el.shadow]
  if (!defs.includes(def)) defs.push(def)
  return ` filter="url(#shadow-${el.shadow})"`
}

function renderShape(el: ShapeElement, opts: RenderOptions, defs: string[]): string {
  const fill = gradientDef(el, defs) ?? el.fill ?? 'none'
  const stroke = (el.stroke && el.strokeWidth > 0 ? ` stroke="${el.stroke}" stroke-width="${n(el.strokeWidth)}"` : '') + shadowAttr(el, defs)
  let body: string
  if (el.shape === 'line' || el.shape === 'arrow') {
    let marker = ''
    if (el.shape === 'arrow') {
      const id = `arrow-${el.id}`
      defs.push(`<marker id="${id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${el.stroke ?? '#000000'}"/></marker>`)
      marker = ` marker-end="url(#${id})"`
    }
    body = `<line x1="${n(el.x)}" y1="${n(el.y)}" x2="${n(el.x + el.w)}" y2="${n(el.y + el.h)}" stroke="${el.stroke ?? '#000000'}" stroke-width="${n(el.strokeWidth)}" stroke-linecap="round"${marker}/>`
  } else if (el.shape === 'ellipse') {
    body = `<ellipse cx="${n(el.x + el.w / 2)}" cy="${n(el.y + el.h / 2)}" rx="${n(el.w / 2)}" ry="${n(el.h / 2)}" fill="${fill}"${stroke}/>`
  } else {
    const r = el.shape === 'roundRect' ? Math.min(el.radius, el.w / 2, el.h / 2) : Math.min(el.radius, el.w / 2, el.h / 2)
    body = `<rect x="${n(el.x)}" y="${n(el.y)}" width="${n(el.w)}" height="${n(el.h)}"${r ? ` rx="${n(r)}"` : ''} fill="${fill}"${stroke}/>`
  }
  if (el.text) {
    const label: TextElement = {
      id: el.id, type: 'text', x: el.x, y: el.y, w: el.w, h: el.h, rotate: 0, opacity: 1,
      paragraphs: el.text.split('\n').map(text => ({ text, level: 0 })), bullets: false,
      fontSize: el.fontSize, color: el.textColor, bold: el.bold, italic: false, align: 'center', valign: 'middle',
      lineHeight: 1.2, radius: 0, padding: Math.min(16, el.w / 8),
    }
    body += `<foreignObject x="${n(el.x)}" y="${n(el.y)}" width="${n(Math.max(el.w, 1))}" height="${n(Math.max(el.h, 1))}">${renderTextHtml(label, el.fontFamily ?? opts.fontFamily)}</foreignObject>`
  }
  return `<g${transformAttr(el)}${opacityAttr(el)}>${body}</g>`
}

// ── Images ───────────────────────────────────────────────────────────────────

function renderImage(el: ImageElement, opts: RenderOptions, defs: string[]): string {
  const data = resolveImageData(el, opts.images)
  if (!data) {
    const label = escapeXml(opts.missingImageLabel ?? 'Image')
    return `<g${transformAttr(el)}${opacityAttr(el)}><rect x="${n(el.x)}" y="${n(el.y)}" width="${n(el.w)}" height="${n(el.h)}" rx="${n(el.radius)}" fill="#E5E7EB" stroke="#9CA3AF" stroke-dasharray="8 6"/><text x="${n(el.x + el.w / 2)}" y="${n(el.y + el.h / 2)}" text-anchor="middle" dominant-baseline="middle" font-family="${escapeXml(fontCss(opts.fontFamily))}" font-size="18" fill="#6B7280">${label}</text></g>`
  }
  let clip = ''
  if (el.radius > 0) {
    const id = `clip-${el.id}`
    defs.push(`<clipPath id="${id}"><rect x="${n(el.x)}" y="${n(el.y)}" width="${n(el.w)}" height="${n(el.h)}" rx="${n(el.radius)}"/></clipPath>`)
    clip = ` clip-path="url(#${id})"`
  }
  const aspect = el.fit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet'
  return `<g${transformAttr(el)}${opacityAttr(el)}><image x="${n(el.x)}" y="${n(el.y)}" width="${n(el.w)}" height="${n(el.h)}" preserveAspectRatio="${aspect}" href="${escapeXml(data)}"${clip}/></g>`
}

// ── Charts ───────────────────────────────────────────────────────────────────

// One chart drawing for the app (ART-34): the canvas chart element is drawn by the dashboards' renderer.
export { axisTicks, compactNumber } from '../charts/chart-svg'

const DEFAULT_SLICE_COLORS = ['#4F46E5', '#0EA5E9', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#14B8A6']

/** The chart spec a canvas chart element draws. */
export function chartSpecOfElement(el: ChartElement): ChartSpec {
  return {
    kind: el.chart,
    ...(el.title && { title: el.title }),
    labels: el.labels,
    series: el.series.map(s => ({ name: s.name, values: s.values, color: s.color })),
    showValues: el.showValues,
    showLegend: el.showLegend,
    ...(el.xLabel && { xLabel: el.xLabel }),
    ...(el.yLabel && { yLabel: el.yLabel }),
    ...(el.unit && { unit: el.unit }),
  }
}

/** Draws a chart with its top-left corner at (x, y) of the given size. */
export function renderChartBody(el: ChartElement, font: string, palette?: string[]): string {
  const fromPalette = !!palette && palette.length > 0
  return renderChartSvg(
    chartSpecOfElement(el),
    { x: el.x, y: el.y, w: el.w, h: el.h },
    { fontFamily: font, fontSize: el.fontSize, textColor: el.textColor, gridColor: el.gridColor, palette: fromPalette ? palette : DEFAULT_SLICE_COLORS, slicesFromPalette: fromPalette },
  ).svg
}

function renderChart(el: ChartElement, opts: RenderOptions): string {
  return `<g${transformAttr(el)}${opacityAttr(el)}>${renderChartBody(el, opts.fontFamily, opts.palette)}</g>`
}

// ── Tables ───────────────────────────────────────────────────────────────────

function renderTable(el: TableElement, opts: RenderOptions): string {
  const rowsOnly = el.lines === 'rows'
  const border = rowsOnly ? `border:0;border-bottom:1px solid ${el.borderColor}` : `border:1px solid ${el.borderColor}`
  const cell = (text: string, header: boolean, stripe?: string) =>
    `<${header ? 'th' : 'td'} style="${border};padding:${n(el.fontSize * 0.45)}px ${n(el.fontSize * 0.6)}px;text-align:left;vertical-align:${rowsOnly ? 'middle' : 'top'};overflow-wrap:break-word;${header ? `background:${el.headerFill};color:${el.headerColor};font-weight:700` : stripe ? `background:${stripe}` : ''}">${htmlText(text)}</${header ? 'th' : 'td'}>`
  const head = el.columns.length > 0 ? `<thead><tr>${el.columns.map(c => cell(c, true)).join('')}</tr></thead>` : ''
  const body = `<tbody>${el.rows.map((r, i) => `<tr>${r.map(c => cell(c, false, i % 2 === 1 ? el.stripe : undefined)).join('')}</tr>`).join('')}</tbody>`
  const html = `<div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;overflow:hidden;font-family:${fontCss(opts.fontFamily)};font-size:${n(el.fontSize)}px;color:${el.color};line-height:1.3"><table style="width:100%;height:100%;border-collapse:collapse;table-layout:fixed">${head}${body}</table></div>`
  return `<g${transformAttr(el)}${opacityAttr(el)}><foreignObject x="${n(el.x)}" y="${n(el.y)}" width="${n(Math.max(el.w, 1))}" height="${n(Math.max(el.h, 1))}">${html}</foreignObject></g>`
}

// ── Frames ───────────────────────────────────────────────────────────────────

export function renderElement(el: CanvasElement, opts: RenderOptions, defs: string[]): string {
  switch (el.type) {
    case 'text': return renderText(el, opts)
    case 'shape': return renderShape(el, opts, defs)
    case 'image': return renderImage(el, opts, defs)
    case 'chart': return renderChart(el, opts)
    case 'table': return renderTable(el, opts)
  }
}

/** Font rules safe to put in the SVG's <style>: nothing that could close the element or start markup. */
function fontStyle(css: string | undefined): string {
  return css && !/[<>&]/.test(css) ? `<style>${css}</style>` : ''
}

function wrapSvg(width: number, height: number, background: string | undefined, defs: string[], body: string, opts: RenderOptions): string {
  const bg = background ? `<rect width="${n(width)}" height="${n(height)}" fill="${background}"/>` : ''
  const style = fontStyle(opts.fontFaceCss) + (opts.noLigatures ? '<style>svg{font-variant-ligatures:none}</style>' : '')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}">${defs.length || style ? `<defs>${style}${defs.join('')}</defs>` : ''}${bg}${body}</svg>`
}

/** One frame (slide or design artboard) as a standalone SVG document. */
export function renderFrameSvg(frame: CanvasFrame, opts: RenderOptions): string {
  const defs: string[] = []
  const body = frame.elements.map(el => renderElement(el, opts, defs)).join('')
  return wrapSvg(frame.width, frame.height, frame.background, defs, body, opts)
}

/**
 * One element alone, moved to the origin and without rotation/opacity (PowerPoint applies those
 * itself). Used to rasterize charts and images for the .pptx export.
 */
export function renderElementSvg(el: CanvasElement, opts: RenderOptions): string {
  const moved = { ...el, x: 0, y: 0, rotate: 0, opacity: 1 } as CanvasElement
  const defs: string[] = []
  const body = renderElement(moved, opts, defs)
  return wrapSvg(Math.max(1, Math.abs(el.w)), Math.max(1, Math.abs(el.h)), undefined, defs, body, opts)
}

/** SVG markup → data URL usable as an <img> src. */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
