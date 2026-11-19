/**
 * Canvas specs for the ```slides and ```design preview blocks.
 *
 * The agent writes a JSON spec in a fenced block (or a JSON file referenced by `src`). This module
 * validates it and compiles it into frames of absolutely positioned elements, which every other
 * part of the feature works from: the SVG renderer (chat view, presenter, PNG/SVG export) and the
 * PowerPoint writer. Slide layouts ("title", "bullets", "two-column", …) are expanded here, so the
 * renderers only know about elements.
 *
 * Pure and browser-safe: no DOM, no Node APIs.
 */

import { chartKindOf, type ChartKind } from '../charts/chart-spec'

// ── Public types ─────────────────────────────────────────────────────────────

export type CanvasKind = 'slides' | 'design'

export interface CanvasTheme {
  name: string
  background: string
  foreground: string
  muted: string
  accent: string
  /** Fill for cards, table headers and placeholders */
  surface: string
  /** Text color on top of `accent` */
  onAccent: string
  /** Font family names, most preferred first */
  fontFamily: string
  /** Series colors for charts */
  palette: string[]
}

export type TextAlign = 'left' | 'center' | 'right'
export type VerticalAlign = 'top' | 'middle' | 'bottom'

export interface TextRun {
  text: string
  /** Bullet nesting level (0 = no bullet for plain text, ≥1 for bullet items) */
  level: number
}

interface ElementBase {
  /** Stable id (`f{frame}-e{n}`), used for React keys and export bookkeeping */
  id: string
  x: number
  y: number
  w: number
  h: number
  /** Rotation in degrees (text, shapes, images) */
  rotate: number
  /** 0..1 */
  opacity: number
  /** The name the spec gave the element (`"name": "headline"`), for edits and design-rule findings */
  name?: string
}

export interface TextElement extends ElementBase {
  type: 'text'
  paragraphs: TextRun[]
  /** True when the paragraphs are bullet items */
  bullets: boolean
  fontSize: number
  color: string
  bold: boolean
  italic: boolean
  align: TextAlign
  valign: VerticalAlign
  lineHeight: number
  fill?: string
  radius: number
  padding: number
  /** A font stack of its own (else the theme's) */
  fontFamily?: string
}

export type ShapeKind = 'rect' | 'roundRect' | 'ellipse' | 'line' | 'arrow'

export interface ShapeElement extends ElementBase {
  type: 'shape'
  shape: ShapeKind
  fill?: string
  stroke?: string
  strokeWidth: number
  radius: number
  text?: string
  textColor: string
  fontSize: number
  bold: boolean
  /** A font stack of its own for the label (else the theme's) */
  fontFamily?: string
}

export interface ImageElement extends ElementBase {
  type: 'image'
  /** Absolute local path, or a data:image URL */
  src: string
  fit: 'cover' | 'contain'
  radius: number
  alt?: string
}

export type { ChartKind }

export interface ChartSeries {
  name: string
  values: number[]
  color: string
}

export interface ChartElement extends ElementBase {
  type: 'chart'
  chart: ChartKind
  title?: string
  labels: string[]
  series: ChartSeries[]
  showLegend: boolean
  showValues: boolean
  textColor: string
  gridColor: string
  fontSize: number
  /** Axis titles with their unit, and a unit for values */
  xLabel?: string
  yLabel?: string
  unit?: string
}

export interface TableElement extends ElementBase {
  type: 'table'
  columns: string[]
  rows: string[][]
  fontSize: number
  headerFill: string
  headerColor: string
  color: string
  borderColor: string
}

export type CanvasElement = TextElement | ShapeElement | ImageElement | ChartElement | TableElement

export interface CanvasFrame {
  /** The slide's or frame's id: its own `"id"` in the spec, else `slide-<n>` / `frame-<n>` (1-based) */
  id: string
  /** Slide title or design frame name (navigation labels, file names) */
  name: string
  width: number
  height: number
  background: string
  elements: CanvasElement[]
  /** Speaker notes (slides only) */
  notes?: string
}

export interface CompiledCanvas {
  kind: CanvasKind
  title: string
  theme: CanvasTheme
  frames: CanvasFrame[]
}

/** A spec problem, with the JSON path that caused it (shown in the block's error state). */
export class CanvasSpecError extends Error {
  constructor(message: string, readonly path?: string) {
    super(path ? `${path}: ${message}` : message)
    this.name = 'CanvasSpecError'
  }
}

// ── Limits ───────────────────────────────────────────────────────────────────

export const CANVAS_LIMITS = {
  maxFrames: 200,
  maxElementsPerFrame: 300,
  maxTextLength: 20_000,
  maxChartPoints: 200,
  maxChartSeries: 12,
  maxTableCells: 2_000,
  minFrameSize: 16,
  maxFrameSize: 8_000,
} as const

// ── Themes ───────────────────────────────────────────────────────────────────

const BASE_FONT = 'Arial, Helvetica, sans-serif'

export const CANVAS_THEMES: Record<string, CanvasTheme> = {
  light: {
    name: 'light',
    background: '#FFFFFF',
    foreground: '#1F2937',
    muted: '#5B6371',
    accent: '#4F46E5',
    surface: '#F3F4F6',
    onAccent: '#FFFFFF',
    fontFamily: BASE_FONT,
    palette: ['#4F46E5', '#0EA5E9', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#14B8A6'],
  },
  dark: {
    name: 'dark',
    background: '#0F172A',
    foreground: '#F8FAFC',
    muted: '#94A3B8',
    accent: '#818CF8',
    surface: '#1E293B',
    onAccent: '#0F172A',
    fontFamily: BASE_FONT,
    palette: ['#818CF8', '#38BDF8', '#34D399', '#FBBF24', '#F87171', '#C084FC', '#F472B6', '#2DD4BF'],
  },
  ocean: {
    name: 'ocean',
    background: '#F0F9FF',
    foreground: '#0C4A6E',
    muted: '#0369A1',
    accent: '#0369A1',
    surface: '#E0F2FE',
    onAccent: '#FFFFFF',
    fontFamily: BASE_FONT,
    palette: ['#0369A1', '#0D9488', '#6366F1', '#F59E0B', '#E11D48', '#7C3AED', '#059669', '#64748B'],
  },
  sunset: {
    name: 'sunset',
    background: '#FFF7ED',
    foreground: '#431407',
    muted: '#9A3412',
    accent: '#C2410C',
    surface: '#FFEDD5',
    onAccent: '#FFFFFF',
    fontFamily: BASE_FONT,
    palette: ['#C2410C', '#DB2777', '#CA8A04', '#7C3AED', '#0891B2', '#65A30D', '#DC2626', '#57534E'],
  },
  forest: {
    name: 'forest',
    background: '#F0FDF4',
    foreground: '#14532D',
    muted: '#15803D',
    accent: '#15803D',
    surface: '#DCFCE7',
    onAccent: '#FFFFFF',
    fontFamily: BASE_FONT,
    palette: ['#15803D', '#0891B2', '#CA8A04', '#9333EA', '#DC2626', '#4D7C0F', '#0F766E', '#78716C'],
  },
  mono: {
    name: 'mono',
    background: '#FAFAFA',
    foreground: '#111111',
    muted: '#636363',
    accent: '#111111',
    surface: '#EDEDED',
    onAccent: '#FFFFFF',
    fontFamily: BASE_FONT,
    palette: ['#111111', '#525252', '#A3A3A3', '#404040', '#737373', '#D4D4D4'],
  },
}

// ── Small validators ─────────────────────────────────────────────────────────

type Json = Record<string, unknown>

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/

/**
 * Normalizes a color to `#RRGGBB` or `#RRGGBBAA`. Only hex colors and `transparent` are accepted:
 * everything here ends up in SVG attributes and PowerPoint XML, so free-form strings never pass.
 */
export function normalizeColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const v = value.trim()
  if (v.toLowerCase() === 'transparent') return '#00000000'
  if (!HEX_COLOR.test(v)) return undefined
  if (v.length === 4 || v.length === 5) {
    return ('#' + v.slice(1).split('').map(c => c + c).join('')).toUpperCase()
  }
  return v.toUpperCase()
}

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function num(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function str(value: unknown, max: number = CANVAS_LIMITS.maxTextLength): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value !== 'string') return undefined
  return value.length > max ? value.slice(0, max) : value
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return typeof value === 'string' && (options as readonly string[]).includes(value) ? (value as T) : fallback
}

function color(value: unknown, fallback: string): string
function color(value: unknown, fallback: string | undefined): string | undefined
function color(value: unknown, fallback: string | undefined): string | undefined {
  return normalizeColor(value) ?? fallback
}

/** A font stack from the spec, or undefined: names reach CSS and XML, so only letters, digits, spaces, commas, quotes and dashes pass. */
function fontStack(value: unknown): string | undefined {
  const font = str(value, 200)?.trim()
  return font && /^[\w\s,'"-]+$/.test(font) ? font : undefined
}

// ── Theme resolution ─────────────────────────────────────────────────────────

export function resolveTheme(value: unknown, fallback: CanvasTheme = CANVAS_THEMES.light!): CanvasTheme {
  if (typeof value === 'string') return CANVAS_THEMES[value] ?? fallback
  if (!isObject(value)) return fallback
  const base = (typeof value.base === 'string' && CANVAS_THEMES[value.base]) || fallback
  const palette = Array.isArray(value.palette)
    ? value.palette.map(c => normalizeColor(c)).filter((c): c is string => !!c)
    : []
  const font = fontStack(value.fontFamily ?? value.font)
  return {
    name: 'custom',
    background: color(value.background, base.background),
    foreground: color(value.foreground ?? value.text, base.foreground),
    muted: color(value.muted, base.muted),
    accent: color(value.accent, base.accent),
    surface: color(value.surface, base.surface),
    onAccent: color(value.onAccent, base.onAccent),
    // Font names reach CSS and XML: keep letters, digits, spaces, commas, quotes and dashes only.
    fontFamily: font ?? base.fontFamily,
    palette: palette.length > 0 ? palette : base.palette,
  }
}

/** The first font name of a CSS font-family list, unquoted (used for PowerPoint's typeface). */
export function primaryFontName(fontFamily: string): string {
  const first = fontFamily.split(',')[0]?.trim().replace(/^['"]|['"]$/g, '')
  return first && first !== 'sans-serif' && first !== 'serif' ? first : 'Arial'
}

// ── Element parsing ──────────────────────────────────────────────────────────

interface ElementContext {
  theme: CanvasTheme
  frameWidth: number
  frameHeight: number
  id: string
  path: string
}

function parseParagraphs(raw: Json, path: string): { paragraphs: TextRun[]; bullets: boolean } {
  if (Array.isArray(raw.bullets)) {
    return { paragraphs: parseBulletItems(raw.bullets, `${path}.bullets`), bullets: true }
  }
  const text = str(raw.text)
  if (text === undefined) throw new CanvasSpecError('text elements need "text" or "bullets"', path)
  return { paragraphs: text.split('\n').map(line => ({ text: line, level: 0 })), bullets: false }
}

/** Bullet items: strings, or `{ "text": "…", "level": 2 }` for nested points. */
export function parseBulletItems(items: unknown[], path: string): TextRun[] {
  const runs: TextRun[] = []
  items.slice(0, 100).forEach((item, i) => {
    if (typeof item === 'string' || typeof item === 'number') {
      runs.push({ text: String(item), level: 1 })
    } else if (isObject(item) && str(item.text) !== undefined) {
      runs.push({ text: str(item.text)!, level: Math.round(num(item.level, 1, 1, 4)) })
    } else {
      throw new CanvasSpecError('bullet items must be strings or { "text", "level" } objects', `${path}[${i}]`)
    }
  })
  return runs
}

function parseBox(raw: Json, ctx: ElementContext) {
  const { frameWidth: W, frameHeight: H } = ctx
  return {
    id: ctx.id,
    x: num(raw.x, 0, -W, W * 2),
    y: num(raw.y, 0, -H, H * 2),
    w: num(raw.w ?? raw.width, W / 2, 0, W * 4),
    h: num(raw.h ?? raw.height, H / 4, 0, H * 4),
    rotate: num(raw.rotate, 0, -360, 360),
    opacity: num(raw.opacity, 1, 0, 1),
    ...(typeof raw.name === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(raw.name) ? { name: raw.name } : {}),
  }
}

function parseChartData(raw: Json, ctx: ElementContext): { labels: string[]; series: ChartSeries[] } {
  const labels = Array.isArray(raw.labels)
    ? raw.labels.slice(0, CANVAS_LIMITS.maxChartPoints).map(l => str(l, 200) ?? '')
    : []
  let seriesRaw: unknown[] = []
  if (Array.isArray(raw.series)) seriesRaw = raw.series
  else if (Array.isArray(raw.values)) seriesRaw = [{ name: str(raw.name, 200) ?? '', values: raw.values }]
  if (seriesRaw.length === 0) throw new CanvasSpecError('charts need "series" (or "values")', ctx.path)

  const series = seriesRaw.slice(0, CANVAS_LIMITS.maxChartSeries).map((s, i) => {
    if (!isObject(s) || !Array.isArray(s.values)) {
      throw new CanvasSpecError('each series needs a "values" array', `${ctx.path}.series[${i}]`)
    }
    return {
      name: str(s.name, 200) ?? `Series ${i + 1}`,
      values: s.values.slice(0, CANVAS_LIMITS.maxChartPoints).map(v => num(v, 0, -1e15, 1e15)),
      color: color(s.color, ctx.theme.palette[i % ctx.theme.palette.length]!),
    }
  })
  const points = Math.max(labels.length, ...series.map(s => s.values.length))
  while (labels.length < points) labels.push(String(labels.length + 1))
  return { labels, series }
}

export function parseElement(raw: unknown, ctx: ElementContext): CanvasElement {
  if (!isObject(raw)) throw new CanvasSpecError('elements must be objects', ctx.path)
  const { theme } = ctx
  const box = parseBox(raw, ctx)
  switch (raw.type) {
    case 'text': {
      const { paragraphs, bullets } = parseParagraphs(raw, ctx.path)
      return {
        ...box,
        type: 'text',
        paragraphs,
        bullets,
        fontSize: num(raw.fontSize ?? raw.size, 24, 6, 400),
        color: color(raw.color, theme.foreground),
        bold: bool(raw.bold, false),
        italic: bool(raw.italic, false),
        align: oneOf(raw.align, ['left', 'center', 'right'] as const, 'left'),
        valign: oneOf(raw.valign, ['top', 'middle', 'bottom'] as const, 'top'),
        lineHeight: num(raw.lineHeight, 1.25, 0.8, 3),
        fill: color(raw.fill, undefined),
        radius: num(raw.radius, 0, 0, 1000),
        padding: num(raw.padding, raw.fill ? 16 : 0, 0, 400),
        ...withFont(raw),
      }
    }
    case 'shape': {
      const shape = oneOf(raw.shape, ['rect', 'roundRect', 'ellipse', 'line', 'arrow'] as const, 'rect')
      const isLine = shape === 'line' || shape === 'arrow'
      return {
        ...box,
        // Lines run from (x, y) to (x + w, y + h); negative sizes are allowed for them.
        w: isLine ? num(raw.w ?? raw.width, 100, -ctx.frameWidth * 4, ctx.frameWidth * 4) : box.w,
        h: isLine ? num(raw.h ?? raw.height, 0, -ctx.frameHeight * 4, ctx.frameHeight * 4) : box.h,
        type: 'shape',
        shape,
        fill: isLine ? undefined : color(raw.fill, raw.stroke ? undefined : theme.surface),
        stroke: color(raw.stroke, isLine ? theme.foreground : undefined),
        strokeWidth: num(raw.strokeWidth, isLine ? 3 : 2, 0, 100),
        radius: num(raw.radius, shape === 'roundRect' ? 16 : 0, 0, 1000),
        text: isLine ? undefined : str(raw.text),
        textColor: color(raw.textColor ?? raw.color, theme.foreground),
        fontSize: num(raw.fontSize, 20, 6, 400),
        bold: bool(raw.bold, false),
        ...withFont(raw),
      }
    }
    case 'image': {
      const src = str(raw.src, 10_000_000)
      if (!src) throw new CanvasSpecError('image elements need "src" (an absolute path or a data:image URL)', ctx.path)
      return {
        ...box,
        type: 'image',
        src,
        fit: oneOf(raw.fit, ['cover', 'contain'] as const, 'cover'),
        radius: num(raw.radius, 0, 0, 1000),
        alt: str(raw.alt, 500),
      }
    }
    case 'chart': {
      const data = parseChartData(raw, ctx)
      const chart = chartKindOf(raw.chart ?? raw.chartType ?? raw.kind) ?? 'bar'
      return {
        ...box,
        type: 'chart',
        chart,
        title: str(raw.title, 300),
        ...data,
        showLegend: bool(raw.showLegend ?? raw.legend, data.series.length > 1 || chart === 'pie' || chart === 'donut'),
        showValues: bool(raw.showValues, false),
        textColor: color(raw.textColor ?? raw.color, theme.foreground),
        gridColor: color(raw.gridColor, theme.muted + '40'),
        fontSize: num(raw.fontSize, 18, 6, 120),
        ...(str(raw.xLabel, 200) && { xLabel: str(raw.xLabel, 200) }),
        ...(str(raw.yLabel, 200) && { yLabel: str(raw.yLabel, 200) }),
        ...(str(raw.unit, 20) && { unit: str(raw.unit, 20) }),
      }
    }
    case 'table': {
      if (!Array.isArray(raw.rows)) throw new CanvasSpecError('table elements need "rows"', ctx.path)
      const columns = Array.isArray(raw.columns) ? raw.columns.map(c => str(c, 500) ?? '') : []
      const rows = raw.rows.map((row, i) => {
        if (!Array.isArray(row)) throw new CanvasSpecError('table rows must be arrays', `${ctx.path}.rows[${i}]`)
        return row.map(cell => str(cell, 2000) ?? (cell === null || cell === undefined ? '' : String(cell)))
      })
      const width = Math.max(columns.length, ...rows.map(r => r.length), 1)
      if (width * (rows.length + 1) > CANVAS_LIMITS.maxTableCells) {
        throw new CanvasSpecError(`tables are limited to ${CANVAS_LIMITS.maxTableCells} cells`, ctx.path)
      }
      return {
        ...box,
        type: 'table',
        columns: columns.length > 0 ? padRow(columns, width) : [],
        rows: rows.map(r => padRow(r, width)),
        fontSize: num(raw.fontSize, 16, 6, 120),
        headerFill: color(raw.headerFill, theme.accent),
        headerColor: color(raw.headerColor, theme.onAccent),
        color: color(raw.color, theme.foreground),
        borderColor: color(raw.borderColor, theme.muted + '55'),
      }
    }
    default:
      throw new CanvasSpecError(
        `unknown element type ${JSON.stringify(raw.type)} (use text, shape, image, chart or table)`,
        ctx.path,
      )
  }
}

function withFont(raw: Json): { fontFamily?: string } {
  const font = fontStack(raw.fontFamily ?? raw.font)
  return font ? { fontFamily: font } : {}
}

function padRow(row: string[], width: number): string[] {
  const out = row.slice(0, width)
  while (out.length < width) out.push('')
  return out
}

function parseElements(raw: unknown, frame: { width: number; height: number; index: number; path: string }, theme: CanvasTheme, startAt = 0): CanvasElement[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new CanvasSpecError('"elements" must be an array', frame.path)
  if (raw.length > CANVAS_LIMITS.maxElementsPerFrame) {
    throw new CanvasSpecError(`at most ${CANVAS_LIMITS.maxElementsPerFrame} elements per frame`, frame.path)
  }
  return raw.map((el, i) =>
    parseElement(el, {
      theme,
      frameWidth: frame.width,
      frameHeight: frame.height,
      id: `f${frame.index}-e${startAt + i}`,
      path: `${frame.path}.elements[${i}]`,
    }),
  )
}

// ── Slide layouts ────────────────────────────────────────────────────────────

export const SLIDE_LAYOUTS = ['title', 'section', 'bullets', 'two-column', 'image', 'chart', 'quote', 'stats', 'blank'] as const
export type SlideLayout = (typeof SLIDE_LAYOUTS)[number]

const SLIDE_SIZES = { '16:9': { width: 1280, height: 720 }, '4:3': { width: 1024, height: 768 } } as const

interface LayoutContext {
  W: number
  H: number
  theme: CanvasTheme
  index: number
  path: string
  next: () => string
}

function textEl(ctx: LayoutContext, props: Partial<TextElement> & Pick<TextElement, 'x' | 'y' | 'w' | 'h'> & { text?: string; items?: TextRun[] }): TextElement {
  const { text, items, ...rest } = props
  return {
    id: ctx.next(),
    rotate: 0,
    opacity: 1,
    type: 'text',
    paragraphs: items ?? (text ?? '').split('\n').map(line => ({ text: line, level: 0 })),
    bullets: !!items,
    fontSize: 24,
    color: ctx.theme.foreground,
    bold: false,
    italic: false,
    align: 'left',
    valign: 'top',
    lineHeight: 1.25,
    radius: 0,
    padding: 0,
    ...rest,
  }
}

/** Font size for a bullet list so it fits the body area. */
function bulletFontSize(items: TextRun[], height: number, width: number, max = 30): number {
  const chars = items.reduce((sum, item) => sum + Math.max(item.text.length, 20), 0)
  for (let size = max; size > 14; size -= 2) {
    const perLine = Math.max(10, Math.floor(width / (size * 0.52)))
    const lines = items.reduce((sum, item) => sum + Math.max(1, Math.ceil(item.text.length / perLine)), 0)
    const needed = lines * size * 1.35 + items.length * size * 0.45
    if (needed <= height && chars / perLine < 40) return size
  }
  return 14
}

function slideTitle(ctx: LayoutContext, title: string | undefined, margin: number): CanvasElement[] {
  if (!title) return []
  return [
    textEl(ctx, {
      x: margin,
      y: margin * 0.7,
      w: ctx.W - margin * 2,
      h: 90,
      text: title,
      fontSize: title.length > 48 ? 34 : 42,
      bold: true,
      valign: 'bottom',
    }),
    {
      id: ctx.next(), type: 'shape', shape: 'rect', x: margin, y: margin * 0.7 + 100, w: 72, h: 6,
      rotate: 0, opacity: 1, fill: ctx.theme.accent, strokeWidth: 0, radius: 0, textColor: ctx.theme.foreground, fontSize: 20, bold: false,
    },
  ]
}

function columnContent(ctx: LayoutContext, raw: unknown, box: { x: number; y: number; w: number; h: number }, path: string, heading?: string): TextElement[] {
  const out: TextElement[] = []
  let { y, h } = box
  if (heading) {
    out.push(textEl(ctx, { x: box.x, y, w: box.w, h: 44, text: heading, fontSize: 26, bold: true, color: ctx.theme.accent }))
    y += 56
    h -= 56
  }
  if (Array.isArray(raw)) {
    const items = parseBulletItems(raw, path)
    out.push(textEl(ctx, { x: box.x, y, w: box.w, h, items, fontSize: bulletFontSize(items, h, box.w, box.w > 800 ? 32 : 26) }))
  } else if (str(raw)) {
    out.push(textEl(ctx, { x: box.x, y, w: box.w, h, text: str(raw)!, fontSize: 24, lineHeight: 1.4 }))
  }
  return out
}

function chartFromSpec(ctx: LayoutContext, raw: unknown, box: { x: number; y: number; w: number; h: number }, path: string): ChartElement {
  if (!isObject(raw)) throw new CanvasSpecError('"chart" must be an object with labels and series', path)
  const el = parseElement({ ...raw, type: 'chart', ...box }, { theme: ctx.theme, frameWidth: ctx.W, frameHeight: ctx.H, id: ctx.next(), path })
  return el as ChartElement
}

/** The layout a slide uses when it names none. */
export function inferSlideLayout(raw: Json): SlideLayout {
  if (typeof raw.layout === 'string' && (SLIDE_LAYOUTS as readonly string[]).includes(raw.layout)) return raw.layout as SlideLayout
  if (raw.bullets !== undefined && raw.chart !== undefined) return 'chart'
  if (raw.bullets !== undefined && raw.image !== undefined) return 'image'
  if (raw.bullets !== undefined || raw.body !== undefined || raw.text !== undefined) return 'bullets'
  if (raw.left !== undefined || raw.right !== undefined) return 'two-column'
  if (raw.chart !== undefined) return 'chart'
  if (raw.image !== undefined) return 'image'
  if (raw.quote !== undefined) return 'quote'
  if (raw.stats !== undefined) return 'stats'
  if (raw.title !== undefined && !(Array.isArray(raw.elements) && raw.elements.length > 0)) return 'title'
  return 'blank'
}

function compileSlide(raw: Json, layout: SlideLayout, ctx: LayoutContext): CanvasElement[] {
  const { W, H, theme } = ctx
  const margin = Math.round(W / 16)
  const title = str(raw.title, 500)
  const subtitle = str(raw.subtitle, 1000)
  const bodyTop = title ? margin * 0.7 + 140 : margin
  const bodyH = H - bodyTop - margin
  const bodyW = W - margin * 2
  const els: CanvasElement[] = []

  switch (layout) {
    case 'title': {
      els.push(textEl(ctx, { x: margin, y: H * 0.26, w: bodyW, h: H * 0.24, text: title ?? '', fontSize: (title?.length ?? 0) > 40 ? 52 : 64, bold: true, align: 'center', valign: 'bottom' }))
      els.push({ id: ctx.next(), type: 'shape', shape: 'rect', x: W / 2 - 48, y: H * 0.54, w: 96, h: 6, rotate: 0, opacity: 1, fill: theme.accent, strokeWidth: 0, radius: 3, textColor: theme.foreground, fontSize: 20, bold: false })
      if (subtitle) els.push(textEl(ctx, { x: margin, y: H * 0.59, w: bodyW, h: H * 0.2, text: subtitle, fontSize: 28, color: theme.muted, align: 'center' }))
      break
    }
    case 'section': {
      els.push({ id: ctx.next(), type: 'shape', shape: 'rect', x: 0, y: 0, w: W, h: H, rotate: 0, opacity: 1, fill: theme.accent, strokeWidth: 0, radius: 0, textColor: theme.onAccent, fontSize: 20, bold: false })
      els.push(textEl(ctx, { x: margin, y: H * 0.3, w: bodyW, h: H * 0.25, text: title ?? '', fontSize: 56, bold: true, color: theme.onAccent, valign: 'bottom' }))
      if (subtitle) els.push(textEl(ctx, { x: margin, y: H * 0.58, w: bodyW, h: H * 0.2, text: subtitle, fontSize: 26, color: theme.onAccent }))
      break
    }
    case 'bullets': {
      els.push(...slideTitle(ctx, title, margin))
      const body = raw.bullets ?? raw.body ?? raw.text
      els.push(...columnContent(ctx, body, { x: margin, y: bodyTop, w: bodyW, h: bodyH }, `${ctx.path}.bullets`))
      break
    }
    case 'two-column': {
      els.push(...slideTitle(ctx, title, margin))
      const gap = margin * 0.6
      const colW = (bodyW - gap) / 2
      els.push(...columnContent(ctx, raw.left, { x: margin, y: bodyTop, w: colW, h: bodyH }, `${ctx.path}.left`, str(raw.leftTitle, 200)))
      els.push(...columnContent(ctx, raw.right, { x: margin + colW + gap, y: bodyTop, w: colW, h: bodyH }, `${ctx.path}.right`, str(raw.rightTitle, 200)))
      break
    }
    case 'image': {
      els.push(...slideTitle(ctx, title, margin))
      const src = str(raw.image, 10_000_000)
      if (!src) throw new CanvasSpecError('the image layout needs "image" (an absolute path or a data:image URL)', ctx.path)
      const caption = str(raw.caption, 500)
      const side = raw.bullets !== undefined
      const imgBox = side
        ? { x: margin + bodyW * 0.48, y: bodyTop, w: bodyW * 0.52, h: bodyH }
        : { x: margin, y: bodyTop, w: bodyW, h: bodyH - (caption ? 50 : 0) }
      if (side) els.push(...columnContent(ctx, raw.bullets, { x: margin, y: bodyTop, w: bodyW * 0.44, h: bodyH }, `${ctx.path}.bullets`))
      els.push({ id: ctx.next(), type: 'image', ...imgBox, rotate: 0, opacity: 1, src, fit: oneOf(raw.fit, ['cover', 'contain'] as const, 'contain'), radius: 12, alt: caption ?? title })
      if (caption && !side) els.push(textEl(ctx, { x: margin, y: bodyTop + imgBox.h + 10, w: bodyW, h: 36, text: caption, fontSize: 18, color: theme.muted, align: 'center' }))
      break
    }
    case 'chart': {
      els.push(...slideTitle(ctx, title, margin))
      const side = raw.bullets !== undefined
      if (side) els.push(...columnContent(ctx, raw.bullets, { x: margin, y: bodyTop, w: bodyW * 0.36, h: bodyH }, `${ctx.path}.bullets`))
      const box = side ? { x: margin + bodyW * 0.4, y: bodyTop, w: bodyW * 0.6, h: bodyH } : { x: margin, y: bodyTop, w: bodyW, h: bodyH }
      els.push(chartFromSpec(ctx, raw.chart, box, `${ctx.path}.chart`))
      break
    }
    case 'quote': {
      const quote = str(raw.quote ?? raw.text) ?? title ?? ''
      els.push(textEl(ctx, { x: margin, y: H * 0.12, w: bodyW, h: 120, text: '“', fontSize: 160, color: theme.accent, align: 'center', bold: true }))
      els.push(textEl(ctx, { x: margin * 1.5, y: H * 0.3, w: W - margin * 3, h: H * 0.38, text: quote, fontSize: quote.length > 160 ? 30 : 38, italic: true, align: 'center', valign: 'middle', lineHeight: 1.35 }))
      const author = str(raw.author ?? raw.attribution, 300)
      if (author) els.push(textEl(ctx, { x: margin, y: H * 0.72, w: bodyW, h: 50, text: `— ${author}`, fontSize: 24, color: theme.muted, align: 'center' }))
      break
    }
    case 'stats': {
      els.push(...slideTitle(ctx, title, margin))
      const stats = Array.isArray(raw.stats) ? raw.stats.slice(0, 4) : []
      if (stats.length === 0) throw new CanvasSpecError('the stats layout needs "stats": [{ "value", "label" }]', ctx.path)
      const gap = 32
      const cardW = (bodyW - gap * (stats.length - 1)) / stats.length
      const cardH = Math.min(bodyH, 300)
      const cardY = bodyTop + (bodyH - cardH) / 2
      stats.forEach((stat, i) => {
        const s: Json = isObject(stat) ? stat : { value: stat }
        const x = margin + i * (cardW + gap)
        els.push({ id: ctx.next(), type: 'shape', shape: 'roundRect', x, y: cardY, w: cardW, h: cardH, rotate: 0, opacity: 1, fill: theme.surface, strokeWidth: 0, radius: 20, textColor: theme.foreground, fontSize: 20, bold: false })
        els.push(textEl(ctx, { x: x + 20, y: cardY + 40, w: cardW - 40, h: cardH * 0.4, text: str(s.value, 40) ?? '', fontSize: stats.length > 3 ? 54 : 64, bold: true, color: color(s.color, theme.accent), align: 'center', valign: 'bottom' }))
        els.push(textEl(ctx, { x: x + 20, y: cardY + 40 + cardH * 0.42, w: cardW - 40, h: cardH * 0.4, text: str(s.label, 200) ?? '', fontSize: 22, color: theme.muted, align: 'center' }))
      })
      break
    }
    case 'blank':
      els.push(...slideTitle(ctx, title, margin))
      break
  }
  return els
}

// ── Top-level compile ───────────────────────────────────────────────────────

/** A slide's id: its own `"id"` (trimmed, at most 100 characters), else `slide-<n>` (1-based). */
export function slideIdOf(raw: unknown, index: number): string {
  const id = isObject(raw) ? raw.id : undefined
  return typeof id === 'string' && id.trim() ? id.trim().slice(0, 100) : `slide-${index + 1}`
}

function compileSlides(spec: Json, theme: CanvasTheme): CanvasFrame[] {
  const slides = spec.slides
  if (!Array.isArray(slides) || slides.length === 0) {
    throw new CanvasSpecError('"slides" must be a non-empty array')
  }
  if (slides.length > CANVAS_LIMITS.maxFrames) throw new CanvasSpecError(`at most ${CANVAS_LIMITS.maxFrames} slides`)
  const { width: W, height: H } = SLIDE_SIZES[oneOf(spec.aspectRatio, ['16:9', '4:3'] as const, '16:9')]
  const slideNumbers = bool(spec.slideNumbers, true)
  const footer = str(spec.footer, 200)

  return slides.map((raw, index) => {
    const path = `slides[${index}]`
    if (!isObject(raw)) throw new CanvasSpecError('each slide must be an object', path)
    let n = 0
    const ctx: LayoutContext = { W, H, theme, index, path, next: () => `f${index}-l${n++}` }
    const layout = inferSlideLayout(raw)
    const elements = compileSlide(raw, layout, ctx)
    elements.push(...parseElements(raw.elements, { width: W, height: H, index, path }, theme))
    const decorated = layout !== 'title' && layout !== 'section'
    if (decorated && (slideNumbers || footer)) {
      const margin = Math.round(W / 16)
      if (footer) elements.push(textEl(ctx, { x: margin, y: H - 60, w: W / 2, h: 28, text: footer, fontSize: 14, color: theme.muted }))
      if (slideNumbers) elements.push(textEl(ctx, { x: W - margin - 120, y: H - 60, w: 120, h: 28, text: String(index + 1), fontSize: 14, color: theme.muted, align: 'right' }))
    }
    const title = str(raw.title, 200)
    return {
      id: slideIdOf(raw, index),
      name: title || `Slide ${index + 1}`,
      width: W,
      height: H,
      background: color(raw.background, layout === 'section' ? theme.accent : theme.background),
      elements,
      notes: str(raw.notes),
    }
  })
}

function compileDesign(spec: Json, theme: CanvasTheme): CanvasFrame[] {
  const framesRaw: unknown[] = Array.isArray(spec.frames)
    ? spec.frames
    : spec.elements !== undefined
      ? [{ name: spec.title, width: spec.width, height: spec.height, background: spec.background, elements: spec.elements }]
      : []
  if (framesRaw.length === 0) throw new CanvasSpecError('designs need "frames" (or top-level "width", "height" and "elements")')
  if (framesRaw.length > CANVAS_LIMITS.maxFrames) throw new CanvasSpecError(`at most ${CANVAS_LIMITS.maxFrames} frames`)

  return framesRaw.map((raw, index) => {
    const path = `frames[${index}]`
    if (!isObject(raw)) throw new CanvasSpecError('each frame must be an object', path)
    const preset = typeof raw.preset === 'string' ? FRAME_PRESETS[raw.preset] : undefined
    const width = num(raw.width ?? preset?.width, 1440, CANVAS_LIMITS.minFrameSize, CANVAS_LIMITS.maxFrameSize)
    const height = num(raw.height ?? preset?.height, 900, CANVAS_LIMITS.minFrameSize, CANVAS_LIMITS.maxFrameSize)
    return {
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 100) : `frame-${index + 1}`,
      name: str(raw.name, 200) || `Frame ${index + 1}`,
      width,
      height,
      background: color(raw.background, theme.background),
      elements: parseElements(raw.elements, { width, height, index, path }, theme),
    }
  })
}

/** Common artboard sizes a design frame can name with `"preset"`. */
export const FRAME_PRESETS: Record<string, { width: number; height: number }> = {
  desktop: { width: 1440, height: 900 },
  laptop: { width: 1280, height: 800 },
  tablet: { width: 834, height: 1194 },
  mobile: { width: 390, height: 844 },
  'social-square': { width: 1080, height: 1080 },
  'social-story': { width: 1080, height: 1920 },
  'social-landscape': { width: 1200, height: 630 },
  'a4-portrait': { width: 794, height: 1123 },
  'a4-landscape': { width: 1123, height: 794 },
  letter: { width: 816, height: 1056 },
  slide: { width: 1280, height: 720 },
}

/** A spec that points at a JSON file instead of holding the content inline. */
export interface CanvasSourceRef {
  src: string
  title?: string
}

/**
 * Parses the fenced block's text. Returns either a compiled canvas, or a `src` reference the caller
 * must load (then call `compileCanvasSpec` on the file's JSON, keeping the block's title).
 */
export function parseCanvasBlock(code: string, kind: CanvasKind): CompiledCanvas | CanvasSourceRef {
  let raw: unknown
  try {
    raw = JSON.parse(code)
  } catch (error) {
    throw new CanvasSpecError(`invalid JSON (${error instanceof Error ? error.message : 'parse error'})`)
  }
  if (isObject(raw) && typeof raw.src === 'string' && raw.slides === undefined && raw.frames === undefined && raw.elements === undefined) {
    return { src: raw.src, title: str(raw.title, 300) }
  }
  return compileCanvasSpec(raw, kind)
}

export function isCanvasSourceRef(value: CompiledCanvas | CanvasSourceRef): value is CanvasSourceRef {
  return 'src' in value && !('frames' in value)
}

export interface CompileCanvasOptions {
  /**
   * The theme a spec without its own `"theme"` uses (the design system in force, ART-32), and the
   * base a theme object without `"base"` builds on. A spec that names a theme keeps it.
   */
  defaultTheme?: CanvasTheme
}

export function compileCanvasSpec(raw: unknown, kind: CanvasKind, titleOverride?: string, options: CompileCanvasOptions = {}): CompiledCanvas {
  // A bare array is shorthand for the slide list / frame list.
  const spec: Json = Array.isArray(raw) ? (kind === 'slides' ? { slides: raw } : { frames: raw }) : isObject(raw) ? raw : {}
  if (!isObject(raw) && !Array.isArray(raw)) throw new CanvasSpecError('the spec must be a JSON object')
  const theme = resolveTheme(spec.theme, options.defaultTheme)
  const frames = kind === 'slides' ? compileSlides(spec, theme) : compileDesign(spec, theme)
  const fallbackTitle = kind === 'slides' ? frames[0]?.name ?? 'Presentation' : 'Design'
  return {
    kind,
    title: titleOverride || str(spec.title, 300) || fallbackTitle,
    theme,
    frames,
  }
}

/** Every local image path the canvas references (to resolve into data URLs before rendering). */
export function collectImageSources(canvas: CompiledCanvas): string[] {
  const out = new Set<string>()
  for (const frame of canvas.frames) {
    for (const el of frame.elements) {
      if (el.type === 'image' && !el.src.startsWith('data:')) out.add(el.src)
    }
  }
  return [...out]
}

/** A safe file name stem from a title ("Q3 Review: Draft" → "Q3-Review-Draft"). */
export function fileStem(title: string, fallback = 'canvas'): string {
  const stem = title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80)
  return stem || fallback
}
