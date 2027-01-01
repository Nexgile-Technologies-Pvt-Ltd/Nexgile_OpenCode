/**
 * Draws a chart spec (`chart-spec.ts`) as SVG (ART-34, #267). The one chart drawing in the app:
 * dashboards (`ArtifactChart`), the canvas chart element on slides and designs (`canvas-svg.ts`),
 * and inline ```chart blocks all call `renderChartSvg`, so their charts match.
 *
 * The result is SVG markup (no root element) for a box at (x, y) of w × h, plus the hover targets:
 * where each value is drawn, so a viewer can show its value on hover and focus without reading the
 * SVG back. Every string from the spec is escaped; colours are hex by the time they get here.
 *
 * Pure and browser-safe.
 */

import { ARTIFACT_COLOR_TOKENS, artifactChartColors } from '@nexgile/shared/artifacts/design-tokens'
import { chartShowsLegend, formatChartValue, isRadial, type ChartSpec } from './chart-spec'
import { axisTicks } from './ticks'

export { axisTicks }

export interface ChartBox {
  x: number
  y: number
  w: number
  h: number
}

export interface ChartStyle {
  fontFamily: string
  fontSize: number
  textColor: string
  gridColor: string
  /** Series colours by place (and pie or donut slices) */
  palette: readonly string[]
  /** Pie and donut: colour slices from `palette` even when the first series has its own colour */
  slicesFromPalette?: boolean
  /** The slice edge colour (the ground behind the chart) */
  ground?: string
}

export interface ChartRenderOptions {
  /** Series (by name) the reader turned off in the legend */
  hidden?: ReadonlySet<string>
  /** Draw the legend inside the SVG (exports, canvas); a dashboard draws its own toggles */
  legend?: boolean
  /** Dashed lines from the top to the bottom, at the beginning or the end of these labels: something happened there */
  marks?: readonly ChartMark[]
}
export interface ChartMark {
  at: number
  side: 'start' | 'end'
}

/** Where one value is drawn. */
export interface ChartTarget {
  series: string
  seriesIndex: number
  label: string
  index: number
  value: number
  /** Centre of the mark */
  cx: number
  cy: number
  /** The mark's box (a bar or a slice's bounds) or a point's hit area */
  box: ChartBox
  color: string
}

export interface ChartRender {
  svg: string
  targets: ChartTarget[]
  /** The colour each series (or slice, for pie and donut) is drawn in, in order */
  colors: string[]
}

const DEFAULT_PALETTE = artifactChartColors('light')
/** Slice edges and labels on a slice when the style names no ground: the light artifact paper and the ink on an accent. */
const DEFAULT_GROUND = ARTIFACT_COLOR_TOKENS.light.paper
const ON_COLOUR = ARTIFACT_COLOR_TOKENS.light['accent-ink']

export function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

/** Rounds coordinates so the SVG stays compact and stable for tests. */
const n = (value: number) => String(Math.round(value * 100) / 100)
const fontCss = (fontFamily: string) => fontFamily.replace(/"/g, "'")

/** 1234 → "1.2K", 2500000 → "2.5M". */
export const compactNumber = (value: number) => formatChartValue(value)

function truncate(text: string, maxChars: number): string {
  return text.length > maxChars ? text.slice(0, Math.max(1, maxChars - 1)) + '…' : text
}

/**
 * Which labels of the x axis are drawn: every one, or each `atLeast`-th so that they do not overlap. Where the room
 * cuts labels to the same text (six dates all read "2026-1…") or in the middle of a number ("Dec 1…" for December 10), only as many are drawn as fit whole.
 * `maxChars`: the room of one label in characters. With many of them it is less than one.
 */
export function labelStep(labels: readonly string[], maxChars: number, atLeast: number): number {
  const drawn = labels.filter((_, i) => i % atLeast === 0)
  const room = Math.floor(maxChars * atLeast)
  const alike = new Set(drawn.map(label => truncate(label, room))).size < new Set(drawn).size
  const cutsNumber = drawn.some(label => label.length > room && /^\d\d$/.test(label.slice(room - 2, room)))
  if (!alike && !cutsNumber) return atLeast
  const longest = Math.max(...labels.map(label => label.length))
  return Math.max(atLeast, Math.min(labels.length, Math.ceil((longest + 1) / maxChars)))
}

/** The colour of each series (cartesian) or slice (pie, donut). */
export function chartColors(spec: ChartSpec, style: Pick<ChartStyle, 'palette' | 'slicesFromPalette'>): string[] {
  const palette = style.palette.length > 0 ? style.palette : DEFAULT_PALETTE
  if (isRadial(spec.kind)) {
    return spec.labels.map((_, i) =>
      style.slicesFromPalette ? palette[i % palette.length]! : spec.series[i]?.color ?? palette[i % palette.length]!,
    )
  }
  return spec.series.map((s, i) => s.color ?? palette[i % palette.length]!)
}

function textEl(style: ChartStyle, x: number, y: number, text: string, extra = '', size = style.fontSize, color = style.textColor): string {
  return `<text x="${n(x)}" y="${n(y)}" font-family="${escapeXml(fontCss(style.fontFamily))}" font-size="${n(size)}" fill="${color}"${extra}>${escapeXml(text)}</text>`
}

function legendHeight(style: ChartStyle, count: number, width: number): number {
  const fs = style.fontSize * 0.85
  const perRow = Math.max(1, Math.floor(width / (fs * 14)))
  return Math.ceil(count / perRow) * fs * 1.6 + fs * 0.6
}

function renderLegend(style: ChartStyle, items: Array<{ name: string; color: string; off: boolean }>, x: number, y: number, width: number): string {
  const fs = style.fontSize * 0.85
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
    const fade = item.off ? ' opacity="0.35"' : ''
    parts.push(`<rect x="${n(cx)}" y="${n(cy - fs * 0.8)}" width="${n(fs * 0.9)}" height="${n(fs * 0.9)}" rx="2" fill="${item.color}"${fade}/>`)
    parts.push(textEl(style, cx + fs * 1.3, cy, label, fade, fs))
    cx += itemW
  }
  return parts.join('')
}

// ── Cartesian ────────────────────────────────────────────────────────────────

/** Nothing is known for this place, which is not the same as zero. */
const isGap = (series: ChartSpec['series'][number], i: number): boolean => series.gaps?.includes(i) ?? false

function renderCartesian(spec: ChartSpec, style: ChartStyle, colors: string[], hidden: ReadonlySet<string>, box: ChartBox, targets: ChartTarget[], marks: readonly ChartMark[] = []): string {
  const parts: string[] = []
  const fs = style.fontSize
  const visible = spec.series.map((s, i) => ({ s, i, color: colors[i]! })).filter(({ s }) => !hidden.has(s.name))
  const stacked = spec.kind === 'stacked-bar'
  const scatter = spec.kind === 'scatter'
  const count = scatter ? Math.max(0, ...spec.series.map(s => s.values.length)) : spec.labels.length

  // The y range: stacked bars stack positives up and negatives down
  let values: number[]
  if (stacked) {
    values = [0]
    for (let i = 0; i < count; i++) {
      let up = 0
      let down = 0
      for (const { s } of visible) {
        const v = s.values[i] ?? 0
        if (v >= 0) up += v
        else down += v
      }
      values.push(up, down)
    }
  } else {
    values = visible.flatMap(({ s }) => s.values.filter((_, i) => !isGap(s, i)))
  }
  if (values.length === 0) values = [0, 1]
  const ticks = axisTicks(Math.min(...values, 0), Math.max(...values, 0))
  const lo = ticks[0]!
  const hi = ticks[ticks.length - 1]!

  const yTitleW = spec.yLabel ? fs * 1.6 : 0
  const xTitleH = spec.xLabel ? fs * 1.6 : 0
  const axisW = Math.max(...ticks.map(t => formatChartValue(t).length)) * fs * 0.6 + 10
  const labelH = fs * 1.8
  const plotX = box.x + yTitleW + axisW
  const plotW = Math.max(10, box.w - yTitleW - axisW)
  const plotH = Math.max(10, box.h - labelH - xTitleH)
  const top = box.y
  const yOf = (v: number) => top + plotH - ((v - lo) / (hi - lo)) * plotH

  for (const t of ticks) {
    const y = yOf(t)
    parts.push(`<line x1="${n(plotX)}" y1="${n(y)}" x2="${n(plotX + plotW)}" y2="${n(y)}" stroke="${style.gridColor}" stroke-width="1"/>`)
    parts.push(textEl(style, plotX - 8, y, formatChartValue(t), ' text-anchor="end" dominant-baseline="middle"'))
  }
  if (spec.yLabel) {
    const cx = box.x + fs * 0.8
    const cy = top + plotH / 2
    parts.push(textEl(style, cx, cy, truncate(spec.yLabel, 60), ` text-anchor="middle" dominant-baseline="middle" transform="rotate(-90 ${n(cx)} ${n(cy)})"`))
  }
  if (spec.xLabel) parts.push(textEl(style, plotX + plotW / 2, top + plotH + labelH + fs * 1.1, truncate(spec.xLabel, 80), ' text-anchor="middle"'))

  // x positions: categories in slots, or a numeric axis for scatter
  let xOf: (i: number) => number
  const slot = plotW / Math.max(1, count)
  if (scatter) {
    const xs = Array.from({ length: count }, (_, i) => spec.x?.[i] ?? i + 1)
    const xt = axisTicks(Math.min(...xs), Math.max(...xs), 6, false)
    const xlo = xt[0]!
    const xhi = xt[xt.length - 1]!
    xOf = i => plotX + ((xs[i]! - xlo) / (xhi - xlo || 1)) * plotW
    for (const t of xt) {
      const x = plotX + ((t - xlo) / (xhi - xlo || 1)) * plotW
      parts.push(textEl(style, x, top + plotH + fs * 1.3, formatChartValue(t), ' text-anchor="middle"'))
    }
  } else {
    xOf = i => plotX + slot * (i + 0.5)
    const room = Math.max(0.01, slot) / (fs * 0.55)
    const every = labelStep(spec.labels, room, Math.max(1, Math.ceil(4 / room)))
    spec.labels.forEach((label, i) => {
      if (i % every === 0) parts.push(textEl(style, xOf(i), top + plotH + fs * 1.3, truncate(label, Math.max(3, Math.floor(room * every))), ' text-anchor="middle"'))
    })
  }

  const point = (si: number, color: string, i: number, value: number, cx: number, cy: number, markBox?: ChartBox) =>
    targets.push({
      series: spec.series[si]!.name,
      seriesIndex: si,
      label: scatter ? formatChartValue(spec.x?.[i] ?? i + 1) : spec.labels[i] ?? String(i + 1),
      index: i,
      value,
      cx,
      cy,
      box: markBox ?? { x: cx - 8, y: cy - 8, w: 16, h: 16 },
      color,
    })

  if (spec.kind === 'bar') {
    const groupW = slot * 0.72
    const barW = groupW / Math.max(1, visible.length)
    visible.forEach(({ s, i: si, color }, vi) => {
      s.values.forEach((v, i) => {
        if (isGap(s, i)) return
        const x = plotX + slot * i + (slot - groupW) / 2 + vi * barW
        const y = Math.min(yOf(v), yOf(0))
        const bh = Math.abs(yOf(v) - yOf(0))
        const mark = { x: x + barW * 0.06, y, w: barW * 0.88, h: Math.max(bh, 0.5) }
        parts.push(`<rect x="${n(mark.x)}" y="${n(mark.y)}" width="${n(mark.w)}" height="${n(mark.h)}" rx="${n(Math.min(4, barW * 0.15))}" fill="${color}"/>`)
        if (spec.showValues) parts.push(textEl(style, x + barW / 2, v >= 0 ? y - 6 : y + bh + fs, formatChartValue(v), ' text-anchor="middle"'))
        point(si, color, i, v, x + barW / 2, v >= 0 ? y : y + bh, mark)
      })
    })
  } else if (stacked) {
    const barW = slot * 0.62
    for (let i = 0; i < count; i++) {
      let up = 0
      let down = 0
      const x = plotX + slot * i + (slot - barW) / 2
      for (const { s, i: si, color } of visible) {
        if (isGap(s, i)) continue
        const v = s.values[i] ?? 0
        const from = v >= 0 ? up : down
        const to = from + v
        if (v >= 0) up = to
        else down = to
        const y = Math.min(yOf(from), yOf(to))
        const bh = Math.abs(yOf(to) - yOf(from))
        const mark = { x, y, w: barW, h: Math.max(bh, 0.5) }
        parts.push(`<rect x="${n(mark.x)}" y="${n(mark.y)}" width="${n(mark.w)}" height="${n(mark.h)}" fill="${color}" stroke="${style.ground ?? DEFAULT_GROUND}" stroke-width="1"/>`)
        point(si, color, i, v, x + barW / 2, y + bh / 2, mark)
      }
      if (spec.showValues) parts.push(textEl(style, x + barW / 2, yOf(up) - 6, formatChartValue(up), ' text-anchor="middle"'))
    }
  } else {
    visible.forEach(({ s, i: si, color }) => {
      const all = s.values.map((v, i) => [xOf(i), yOf(v)] as const)
      // a line for each stretch between two gaps
      const stretches: Array<Array<readonly [number, number]>> = [[]]
      all.forEach((at, i) => { if (isGap(s, i)) stretches.push([]); else stretches.at(-1)!.push(at) })
      for (const pts of stretches.filter(one => one.length > 0)) {
        if (spec.kind === 'area') {
          const base = yOf(Math.max(lo, Math.min(0, hi)))
          const d = `M${n(pts[0]![0])},${n(base)} ${pts.map(([x, y]) => `L${n(x)},${n(y)}`).join(' ')} L${n(pts[pts.length - 1]![0])},${n(base)} Z`
          parts.push(`<path d="${d}" fill="${color}" fill-opacity="0.18" stroke="none"/>`)
        }
        if (!scatter) {
          parts.push(`<polyline points="${pts.map(([x, y]) => `${n(x)},${n(y)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`)
        }
      }
      s.values.forEach((v, i) => {
        if (isGap(s, i)) return
        const [cx, cy] = all[i]!
        parts.push(`<circle cx="${n(cx)}" cy="${n(cy)}" r="${scatter ? 5 : 4}" fill="${color}"${scatter ? ' fill-opacity="0.85"' : ''}/>`)
        if (spec.showValues) parts.push(textEl(style, cx, cy - 10, formatChartValue(v), ' text-anchor="middle"'))
        point(si, color, i, v, cx, cy)
      })
    })
  }
  for (const { at, side } of scatter ? [] : marks) {
    const x = plotX + slot * (at + (side === 'end' ? 1 : 0))
    parts.push(`<line x1="${n(x)}" y1="${n(top)}" x2="${n(x)}" y2="${n(top + plotH)}" stroke="${style.textColor}" stroke-width="1.5" stroke-dasharray="4 3"/>`)
  }
  parts.push(`<line x1="${n(plotX)}" y1="${n(yOf(0))}" x2="${n(plotX + plotW)}" y2="${n(yOf(0))}" stroke="${style.textColor}" stroke-opacity="0.4" stroke-width="1.5"/>`)
  return parts.join('')
}

// ── Pie and donut ────────────────────────────────────────────────────────────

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

function renderRadial(spec: ChartSpec, style: ChartStyle, colors: string[], hidden: ReadonlySet<string>, box: ChartBox, targets: ChartTarget[]): string {
  const series = spec.series[0]
  const values = (series?.values ?? []).map((v, i) => (hidden.has(spec.labels[i] ?? '') ? 0 : Math.max(0, v)))
  const total = values.reduce((a, b) => a + b, 0)
  const r = Math.max(4, Math.min(box.w, box.h) / 2 - 4)
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  const inner = spec.kind === 'donut' ? r * 0.58 : 0
  if (total <= 0) return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${style.gridColor}"/>`
  const parts: string[] = []
  let a = 0
  values.forEach((v, i) => {
    if (v <= 0) return
    const sweep = (v / total) * Math.PI * 2
    parts.push(`<path d="${arcPath(cx, cy, r, inner, a, a + sweep)}" fill="${colors[i % colors.length]}" fill-rule="evenodd" stroke="${style.ground ?? DEFAULT_GROUND}" stroke-opacity="0.6" stroke-width="1.5"/>`)
    const mid = a + sweep / 2
    const lr = inner > 0 ? (r + inner) / 2 : r * 0.62
    const lx = cx + lr * Math.sin(mid)
    const ly = cy - lr * Math.cos(mid)
    if (spec.showValues && sweep > 0.25) {
      parts.push(textEl(style, lx, ly, `${Math.round((v / total) * 100)}%`, ' text-anchor="middle" dominant-baseline="middle" font-weight="700"', style.fontSize, ON_COLOUR))
    }
    const hit = Math.max(12, Math.min(r - inner, r * sweep) * 0.6)
    targets.push({
      series: spec.labels[i] ?? String(i + 1),
      seriesIndex: 0,
      label: spec.labels[i] ?? String(i + 1),
      index: i,
      value: series?.values[i] ?? v,
      cx: lx,
      cy: ly,
      box: { x: lx - hit / 2, y: ly - hit / 2, w: hit, h: hit },
      color: colors[i % colors.length]!,
    })
    a += sweep
  })
  return parts.join('')
}

// ── The chart ────────────────────────────────────────────────────────────────

/** Draws `spec` into `box`: its title, the chart, and (when asked) its legend. */
export function renderChartSvg(spec: ChartSpec, box: ChartBox, style: ChartStyle, options: ChartRenderOptions = {}): ChartRender {
  const parts: string[] = []
  const targets: ChartTarget[] = []
  const hidden = options.hidden ?? new Set<string>()
  const pad = 8
  let top = box.y + pad
  if (spec.title) {
    parts.push(textEl(style, box.x + box.w / 2, top + style.fontSize * 1.05, spec.title, ' text-anchor="middle" font-weight="700"'))
    top += style.fontSize * 1.9
  }
  const innerW = box.w - pad * 2
  const radial = isRadial(spec.kind)
  const colors = chartColors(spec, style)
  const showLegend = (options.legend ?? true) && chartShowsLegend(spec)
  const legendItems = radial
    ? spec.labels.map((name, i) => ({ name, color: colors[i % colors.length]!, off: hidden.has(name) }))
    : spec.series.map((s, i) => ({ name: s.name, color: colors[i]!, off: hidden.has(s.name) }))
  const lh = showLegend ? legendHeight(style, legendItems.length, innerW) : 0
  const body: ChartBox = { x: box.x + pad, y: top, w: innerW, h: box.y + box.h - pad - lh - top }
  parts.push(radial ? renderRadial(spec, style, colors, hidden, body, targets) : renderCartesian(spec, style, colors, hidden, body, targets, options.marks))
  if (lh > 0) parts.push(renderLegend(style, legendItems, box.x + pad, box.y + box.h - pad - lh + style.fontSize * 0.95, innerW))
  return { svg: parts.join(''), targets, colors }
}

/** A standalone SVG document of the chart (export, an <img>). */
export function chartSvgDocument(spec: ChartSpec, width: number, height: number, style: ChartStyle & { background?: string }, options: ChartRenderOptions = {}): string {
  const { svg } = renderChartSvg(spec, { x: 0, y: 0, w: width, h: height }, style, options)
  const title = spec.title ? `<title>${escapeXml(spec.title)}</title>` : ''
  const bg = style.background ? `<rect width="100%" height="100%" fill="${style.background}"/>` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}" role="img">${title}${bg}${svg}</svg>`
}
