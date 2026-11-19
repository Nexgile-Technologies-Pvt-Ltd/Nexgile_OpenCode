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

/** Resolved image data: element `src` (a local path) → data:image URL. */
export type ImageDataMap = ReadonlyMap<string, string>

export interface RenderOptions {
  fontFamily: string
  images?: ImageDataMap
  /** Shown in place of an image that could not be loaded */
  missingImageLabel?: string
  /** Theme series colors (pie and donut slices) */
  palette?: string[]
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
    `color:${el.color}`, `text-align:${el.align}`, `font-weight:${el.bold ? 700 : 400}`,
    `font-style:${el.italic ? 'italic' : 'normal'}`, 'overflow-wrap:break-word', 'white-space:pre-wrap',
    el.fill ? `background:${el.fill}` : '', el.radius ? `border-radius:${n(el.radius)}px` : '',
  ].filter(Boolean).join(';')

  const paragraphs = el.paragraphs.map(p => {
    if (!el.bullets) return `<div>${p.text ? htmlText(p.text) : '&#160;'}</div>`
    const indent = (p.level - 1) * el.fontSize * 1.2
    const bullet = p.level > 1 ? '&#8211;' : '&#8226;'
    return `<div style="display:flex;gap:${n(el.fontSize * 0.5)}px;margin-left:${n(indent)}px;margin-bottom:${n(el.fontSize * 0.45)}px;text-align:left"><span style="flex:none">${bullet}</span><span style="flex:1;min-width:0">${htmlText(p.text)}</span></div>`
  })
  return `<div xmlns="http://www.w3.org/1999/xhtml" style="${style}">${paragraphs.join('')}</div>`
}

function renderText(el: TextElement, opts: RenderOptions): string {
  return `<g${transformAttr(el)}${opacityAttr(el)}><foreignObject x="${n(el.x)}" y="${n(el.y)}" width="${n(Math.max(el.w, 1))}" height="${n(Math.max(el.h, 1))}">${renderTextHtml(el, el.fontFamily ?? opts.fontFamily)}</foreignObject></g>`
}

// ── Shapes ───────────────────────────────────────────────────────────────────

function renderShape(el: ShapeElement, opts: RenderOptions, defs: string[]): string {
  const fill = el.fill ?? 'none'
  const stroke = el.stroke && el.strokeWidth > 0 ? ` stroke="${el.stroke}" stroke-width="${n(el.strokeWidth)}"` : ''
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

function niceStep(range: number, targetTicks: number): number {
  const raw = range / Math.max(1, targetTicks)
  const power = Math.pow(10, Math.floor(Math.log10(raw)))
  const fraction = raw / power
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10
  return nice * power
}

/** Axis ticks that include zero and cover [min, max]. */
export function axisTicks(min: number, max: number, target = 5): number[] {
  const lo = Math.min(0, min)
  const hi = Math.max(0, max)
  if (hi === lo) return [0, 1]
  const step = niceStep(hi - lo, target)
  const start = Math.floor(lo / step) * step
  const ticks: number[] = []
  for (let v = start; v <= hi + step * 0.5 && ticks.length < 50; v += step) ticks.push(Math.round(v / step) * step)
  if (ticks[ticks.length - 1]! < hi) ticks.push(ticks[ticks.length - 1]! + step)
  return ticks
}

/** 1234 → "1.2K", 2500000 → "2.5M". */
export function compactNumber(value: number): string {
  const abs = Math.abs(value)
  const fmt = (v: number, suffix: string) => `${Number(v.toFixed(Math.abs(v) < 10 ? 1 : 0))}${suffix}`
  if (abs >= 1e12) return fmt(value / 1e12, 'T')
  if (abs >= 1e9) return fmt(value / 1e9, 'B')
  if (abs >= 1e6) return fmt(value / 1e6, 'M')
  if (abs >= 1e4) return fmt(value / 1e3, 'K')
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)))
}

function svgText(x: number, y: number, text: string, el: ChartElement, font: string, extra = ''): string {
  return `<text x="${n(x)}" y="${n(y)}" font-family="${escapeXml(fontCss(font))}" font-size="${n(el.fontSize)}" fill="${el.textColor}"${extra}>${escapeXml(text)}</text>`
}

function truncate(text: string, maxChars: number): string {
  return text.length > maxChars ? text.slice(0, Math.max(1, maxChars - 1)) + '…' : text
}

function renderLegend(el: ChartElement, font: string, items: Array<{ name: string; color: string }>, x: number, y: number, width: number): string {
  const fs = el.fontSize * 0.85
  const parts: string[] = []
  let cx = x
  let cy = y
  for (const item of items) {
    const label = truncate(item.name, 28)
    const itemW = fs * 1.4 + label.length * fs * 0.55 + fs * 1.2
    if (cx + itemW > x + width && cx > x) {
      cx = x
      cy += fs * 1.6
    }
    parts.push(`<rect x="${n(cx)}" y="${n(cy - fs * 0.8)}" width="${n(fs * 0.9)}" height="${n(fs * 0.9)}" rx="2" fill="${item.color}"/>`)
    parts.push(`<text x="${n(cx + fs * 1.3)}" y="${n(cy)}" font-family="${escapeXml(fontCss(font))}" font-size="${n(fs)}" fill="${el.textColor}">${escapeXml(label)}</text>`)
    cx += itemW
  }
  return parts.join('')
}

function legendHeight(el: ChartElement, count: number, width: number): number {
  if (!el.showLegend) return 0
  const fs = el.fontSize * 0.85
  const perRow = Math.max(1, Math.floor(width / (fs * 14)))
  return Math.ceil(count / perRow) * fs * 1.6 + fs * 0.6
}

function renderCartesian(el: ChartElement, font: string, x0: number, y0: number, w: number, h: number): string {
  const parts: string[] = []
  const values = el.series.flatMap(s => s.values)
  const ticks = axisTicks(Math.min(...values, 0), Math.max(...values, 0))
  const lo = ticks[0]!
  const hi = ticks[ticks.length - 1]!
  const axisW = Math.max(...ticks.map(t => compactNumber(t).length)) * el.fontSize * 0.6 + 10
  const labelH = el.fontSize * 1.8
  const plotX = x0 + axisW
  const plotW = Math.max(10, w - axisW)
  const plotH = Math.max(10, h - labelH)
  const yOf = (v: number) => y0 + plotH - ((v - lo) / (hi - lo)) * plotH

  for (const t of ticks) {
    const y = yOf(t)
    parts.push(`<line x1="${n(plotX)}" y1="${n(y)}" x2="${n(plotX + plotW)}" y2="${n(y)}" stroke="${el.gridColor}" stroke-width="1"/>`)
    parts.push(svgText(plotX - 8, y, compactNumber(t), el, font, ' text-anchor="end" dominant-baseline="middle"'))
  }

  const count = el.labels.length
  const slot = plotW / Math.max(1, count)
  const maxLabelChars = Math.max(3, Math.floor(slot / (el.fontSize * 0.55)))
  el.labels.forEach((label, i) => {
    parts.push(svgText(plotX + slot * (i + 0.5), y0 + plotH + el.fontSize * 1.3, truncate(label, maxLabelChars), el, font, ' text-anchor="middle"'))
  })

  if (el.chart === 'bar') {
    const groupW = slot * 0.72
    const barW = groupW / el.series.length
    el.series.forEach((s, si) => {
      s.values.forEach((v, i) => {
        const x = plotX + slot * i + (slot - groupW) / 2 + si * barW
        const y = Math.min(yOf(v), yOf(0))
        const bh = Math.abs(yOf(v) - yOf(0))
        parts.push(`<rect x="${n(x + barW * 0.06)}" y="${n(y)}" width="${n(barW * 0.88)}" height="${n(Math.max(bh, 0.5))}" rx="${n(Math.min(4, barW * 0.15))}" fill="${s.color}"/>`)
        if (el.showValues) parts.push(svgText(x + barW / 2, v >= 0 ? y - 6 : y + bh + el.fontSize, compactNumber(v), el, font, ' text-anchor="middle"'))
      })
    })
  } else {
    el.series.forEach(s => {
      const pts = s.values.map((v, i) => `${n(plotX + slot * (i + 0.5))},${n(yOf(v))}`)
      parts.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="${s.color}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`)
      s.values.forEach((v, i) => {
        const cx = plotX + slot * (i + 0.5)
        parts.push(`<circle cx="${n(cx)}" cy="${n(yOf(v))}" r="4" fill="${s.color}"/>`)
        if (el.showValues) parts.push(svgText(cx, yOf(v) - 10, compactNumber(v), el, font, ' text-anchor="middle"'))
      })
    })
  }
  parts.push(`<line x1="${n(plotX)}" y1="${n(yOf(0))}" x2="${n(plotX + plotW)}" y2="${n(yOf(0))}" stroke="${el.textColor}" stroke-opacity="0.4" stroke-width="1.5"/>`)
  return parts.join('')
}

function arcPath(cx: number, cy: number, r: number, inner: number, a0: number, a1: number): string {
  const large = a1 - a0 > Math.PI ? 1 : 0
  const p = (radius: number, a: number) => `${n(cx + radius * Math.sin(a))},${n(cy - radius * Math.cos(a))}`
  if (a1 - a0 >= Math.PI * 2 - 1e-6) {
    // Full circle: two half arcs (a single arc with equal endpoints draws nothing).
    const outer = `M${p(r, 0)} A${n(r)},${n(r)} 0 1 1 ${p(r, Math.PI)} A${n(r)},${n(r)} 0 1 1 ${p(r, 0)}`
    return inner > 0 ? `${outer} M${p(inner, 0)} A${n(inner)},${n(inner)} 0 1 0 ${p(inner, Math.PI)} A${n(inner)},${n(inner)} 0 1 0 ${p(inner, 0)} Z` : `${outer} Z`
  }
  if (inner <= 0) return `M${n(cx)},${n(cy)} L${p(r, a0)} A${n(r)},${n(r)} 0 ${large} 1 ${p(r, a1)} Z`
  return `M${p(r, a0)} A${n(r)},${n(r)} 0 ${large} 1 ${p(r, a1)} L${p(inner, a1)} A${n(inner)},${n(inner)} 0 ${large} 0 ${p(inner, a0)} Z`
}

function renderPie(el: ChartElement, font: string, x0: number, y0: number, w: number, h: number, palette: string[]): string {
  const values = (el.series[0]?.values ?? []).map(v => Math.max(0, v))
  const total = values.reduce((a, b) => a + b, 0)
  const r = Math.max(4, Math.min(w, h) / 2 - 4)
  const cx = x0 + w / 2
  const cy = y0 + h / 2
  const inner = el.chart === 'donut' ? r * 0.58 : 0
  if (total <= 0) return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${el.gridColor}"/>`
  const parts: string[] = []
  let a = 0
  values.forEach((v, i) => {
    if (v <= 0) return
    const sweep = (v / total) * Math.PI * 2
    parts.push(`<path d="${arcPath(cx, cy, r, inner, a, a + sweep)}" fill="${palette[i % palette.length]}" fill-rule="evenodd" stroke="#FFFFFF" stroke-opacity="0.6" stroke-width="1.5"/>`)
    if (el.showValues && sweep > 0.25) {
      const mid = a + sweep / 2
      const lr = inner > 0 ? (r + inner) / 2 : r * 0.62
      parts.push(svgText(cx + lr * Math.sin(mid), cy - lr * Math.cos(mid), `${Math.round((v / total) * 100)}%`, { ...el, textColor: '#FFFFFF' }, font, ' text-anchor="middle" dominant-baseline="middle" font-weight="700"'))
    }
    a += sweep
  })
  return parts.join('')
}

/** Colors for the slices of a pie/donut: the series' own color first, then the series palette order. */
function pieColors(el: ChartElement): string[] {
  return el.labels.map((_, i) => el.series[i]?.color ?? DEFAULT_SLICE_COLORS[i % DEFAULT_SLICE_COLORS.length]!)
}

const DEFAULT_SLICE_COLORS = ['#4F46E5', '#0EA5E9', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#14B8A6']

/** Draws a chart with its top-left corner at (x, y) of the given size. */
export function renderChartBody(el: ChartElement, font: string, palette?: string[]): string {
  const parts: string[] = []
  const pad = 8
  let top = el.y + pad
  if (el.title) {
    parts.push(svgText(el.x + el.w / 2, top + el.fontSize * 1.05, el.title, el, font, ' text-anchor="middle" font-weight="700"'))
    top += el.fontSize * 1.9
  }
  const innerW = el.w - pad * 2
  const isPie = el.chart === 'pie' || el.chart === 'donut'
  const colors = isPie ? (palette && palette.length > 0 ? palette : pieColors(el)) : []
  const legendItems = isPie
    ? el.labels.map((name, i) => ({ name, color: colors[i % colors.length]! }))
    : el.series.map(s => ({ name: s.name, color: s.color }))
  const lh = legendHeight(el, legendItems.length, innerW)
  const bodyH = el.y + el.h - pad - lh - top
  if (isPie) parts.push(renderPie(el, font, el.x + pad, top, innerW, bodyH, colors))
  else parts.push(renderCartesian(el, font, el.x + pad, top, innerW, bodyH))
  if (lh > 0) parts.push(renderLegend(el, font, legendItems, el.x + pad, el.y + el.h - pad - lh + el.fontSize * 0.95, innerW))
  return parts.join('')
}

function renderChart(el: ChartElement, opts: RenderOptions): string {
  return `<g${transformAttr(el)}${opacityAttr(el)}>${renderChartBody(el, opts.fontFamily, opts.palette)}</g>`
}

// ── Tables ───────────────────────────────────────────────────────────────────

function renderTable(el: TableElement, opts: RenderOptions): string {
  const cell = (text: string, header: boolean) =>
    `<${header ? 'th' : 'td'} style="border:1px solid ${el.borderColor};padding:${n(el.fontSize * 0.45)}px ${n(el.fontSize * 0.6)}px;text-align:left;vertical-align:top;overflow-wrap:break-word;${header ? `background:${el.headerFill};color:${el.headerColor};font-weight:700` : ''}">${htmlText(text)}</${header ? 'th' : 'td'}>`
  const head = el.columns.length > 0 ? `<thead><tr>${el.columns.map(c => cell(c, true)).join('')}</tr></thead>` : ''
  const body = `<tbody>${el.rows.map(r => `<tr>${r.map(c => cell(c, false)).join('')}</tr>`).join('')}</tbody>`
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

function wrapSvg(width: number, height: number, background: string | undefined, defs: string[], body: string): string {
  const bg = background ? `<rect width="${n(width)}" height="${n(height)}" fill="${background}"/>` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}">${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${bg}${body}</svg>`
}

/** One frame (slide or design artboard) as a standalone SVG document. */
export function renderFrameSvg(frame: CanvasFrame, opts: RenderOptions): string {
  const defs: string[] = []
  const body = frame.elements.map(el => renderElement(el, opts, defs)).join('')
  return wrapSvg(frame.width, frame.height, frame.background, defs, body)
}

/**
 * One element alone, moved to the origin and without rotation/opacity (PowerPoint applies those
 * itself). Used to rasterize charts and images for the .pptx export.
 */
export function renderElementSvg(el: CanvasElement, opts: RenderOptions): string {
  const moved = { ...el, x: 0, y: 0, rotate: 0, opacity: 1 } as CanvasElement
  const defs: string[] = []
  const body = renderElement(moved, opts, defs)
  return wrapSvg(Math.max(1, Math.abs(el.w)), Math.max(1, Math.abs(el.h)), undefined, defs, body)
}

/** SVG markup → data URL usable as an <img> src. */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
