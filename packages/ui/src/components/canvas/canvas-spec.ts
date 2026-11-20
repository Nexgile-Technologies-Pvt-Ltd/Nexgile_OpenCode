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

import { DESIGN_STYLES, designFontStack, type DesignStyle, type DesignStyleMotif } from '@nexgile/shared/artifacts/design-styles'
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
  // The look of a design style (ART-55, #292). Optional: a theme without them gets values derived
  // from its colours (`themeLook`).
  /** Font stack for titles and big figures (else `fontFamily`) */
  displayFont?: string
  /** Weight of titles (else 700) */
  displayWeight?: number
  /** Letter-spacing of titles, in em */
  displayTracking?: number
  /** The second accent: decoration and highlights only, never text (3:1 on the background) */
  accent2?: string
  /** Fill of cards and panels (else `surface`) */
  card?: string
  /** Borders and dividers */
  rule?: string
  /** The two ends of the title slide's gradient; text on them keeps 4.5:1 */
  heroFrom?: string
  heroTo?: string
  /** Corner radius of cards */
  radius?: number
  /** Cards cast a soft shadow (else a hairline border) */
  shadow?: boolean
  /** The design style the theme was made from */
  style?: string
  /** The style's decoration on title, closing and section slides (else soft shapes, `mesh`) */
  motif?: DesignStyleMotif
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
  /** A numeric weight (100..900) in place of bold's 700 */
  weight?: number
  /** Letter-spacing in em */
  tracking?: number
  /** Drawn in capitals */
  caps?: boolean
  /** Colour of the bullet marks (else the text's) */
  bulletColor?: string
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

export interface ShapeGradient {
  from: string
  to: string
  /** Direction in degrees, clockwise from left-to-right (45 = top left to bottom right) */
  angle: number
}

export interface ShapeElement extends ElementBase {
  type: 'shape'
  shape: ShapeKind
  /** Solid fill; with a gradient, its first colour (what the deck check reads as the ground) */
  fill?: string
  gradient?: ShapeGradient
  /** A drop shadow under the shape */
  shadow?: 'soft' | 'lifted'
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
  /** `grid` (every cell boxed, the default) or `rows` (lines between rows only) */
  lines?: 'grid' | 'rows'
  /** Fill of every other body row */
  stripe?: string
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

/** A canvas theme from a design style (ART-55): its colours, its kit fonts, its corners and shadow. */
export function canvasThemeFromStyle(style: DesignStyle, dark = false): CanvasTheme {
  const c = dark ? style.dark : style.light
  return {
    name: dark ? `${style.id}-dark` : style.id,
    background: c.paper,
    foreground: c.ink,
    muted: c.muted,
    accent: c.accent,
    surface: c.well,
    onAccent: c.accentInk,
    fontFamily: designFontStack(style.fonts.text),
    palette: [...c.chart],
    displayFont: designFontStack(style.fonts.display),
    displayWeight: style.fonts.displayWeight,
    displayTracking: style.fonts.displayTracking,
    accent2: c.accent2,
    card: c.surface,
    rule: c.rule,
    heroFrom: c.heroFrom,
    heroTo: c.heroTo,
    radius: style.radius.md,
    shadow: style.shadow !== 'none' && !dark,
    style: style.id,
    motif: style.motif,
  }
}

// The twelve design styles are deck themes too, light (`studio`) and dark (`studio-dark`). The
// style versions of "sunset" and "mono" replace the older themes of those names.
for (const style of DESIGN_STYLES) {
  CANVAS_THEMES[style.id] = canvasThemeFromStyle(style)
  CANVAS_THEMES[`${style.id}-dark`] = canvasThemeFromStyle(style, true)
}

// ── Colour arithmetic (layouts pick readable colours) ───────────────────────

function rgbOf(hex: string): [number, number, number] {
  const v = hex.replace('#', '')
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)]
}

/** `a` blended toward `b` by `amount` (0..1), as `#RRGGBB`. */
export function mixColor(a: string, b: string, amount: number): string {
  const ca = rgbOf(a)
  const cb = rgbOf(b)
  return '#' + ca.map((v, i) => Math.round(v * (1 - amount) + cb[i]! * amount).toString(16).padStart(2, '0')).join('').toUpperCase()
}

function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map(v => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast of two opaque `#RRGGBB` colours. */
export function colorContrast(a: string, b: string): number {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** `color` when it reads (4.5:1) on every ground, else `fallback`. */
function readable(color: string, grounds: string[], fallback: string): string {
  return grounds.every(ground => colorContrast(color, ground) >= 4.5) ? color : fallback
}

/** A theme's look with every optional value filled in from its colours. */
export interface ThemeLook {
  displayFont: string
  displayWeight: number
  displayTracking: number
  accent2: string
  card: string
  rule: string
  heroFrom: string
  heroTo: string
  radius: number
  shadow: boolean
  motif: DesignStyleMotif
}

export function themeLook(theme: CanvasTheme): ThemeLook {
  const bg = theme.background.slice(0, 7)
  const accent2 = theme.accent2 ?? theme.palette[1] ?? theme.accent
  return {
    displayFont: theme.displayFont ?? theme.fontFamily,
    displayWeight: theme.displayWeight ?? 700,
    displayTracking: theme.displayTracking ?? -0.01,
    accent2,
    card: theme.card ?? theme.surface,
    rule: theme.rule ?? mixColor(bg, theme.foreground.slice(0, 7), 0.14),
    heroFrom: theme.heroFrom ?? mixColor(bg, theme.accent.slice(0, 7), 0.1),
    heroTo: theme.heroTo ?? mixColor(bg, accent2.slice(0, 7), 0.1),
    radius: theme.radius ?? 16,
    shadow: theme.shadow ?? false,
    motif: theme.motif ?? 'mesh',
  }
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
    ...lookOf(value, base, font),
  }
}

/** The look fields of a custom theme: its own, else its base's. A text font of its own with no display font is used for titles too. */
function lookOf(value: Json, base: CanvasTheme, font: string | undefined): Partial<CanvasTheme> {
  const display = fontStack(value.displayFont ?? value.headingFont) ?? font ?? base.displayFont
  const out: Partial<CanvasTheme> = { ...(display && { displayFont: display }) }
  const pick = <K extends 'accent2' | 'card' | 'rule' | 'heroFrom' | 'heroTo'>(key: K) => {
    const v = color(value[key], base[key])
    if (v) out[key] = v
  }
  pick('accent2'); pick('card'); pick('rule'); pick('heroFrom'); pick('heroTo')
  const weight = value.displayWeight ?? base.displayWeight
  if (weight !== undefined) out.displayWeight = num(weight, 700, 100, 900)
  if (base.displayTracking !== undefined) out.displayTracking = base.displayTracking
  const radius = value.radius ?? base.radius
  if (radius !== undefined) out.radius = num(radius, 16, 0, 64)
  const shadow = typeof value.shadow === 'boolean' ? value.shadow : base.shadow
  if (shadow !== undefined) out.shadow = shadow
  if (base.style) out.style = base.style
  const motif = oneOf(value.motif, DECK_MOTIFS, base.motif ?? 'mesh')
  if (motif !== 'mesh' || base.motif) out.motif = motif
  return out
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
        ...textStyle(raw),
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
        ...(!isLine && shapeGradient(raw.gradient)),
        ...(!isLine && (raw.shadow === true || raw.shadow === 'soft' || raw.shadow === 'lifted') && { shadow: raw.shadow === 'lifted' ? 'lifted' as const : 'soft' as const }),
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
        ...(raw.lines === 'rows' && { lines: 'rows' as const }),
        ...(normalizeColor(raw.stripe) && { stripe: normalizeColor(raw.stripe) }),
      }
    }
    default:
      throw new CanvasSpecError(
        `unknown element type ${JSON.stringify(raw.type)} (use text, shape, image, chart or table)`,
        ctx.path,
      )
  }
}

/** Weight, letter-spacing, capitals and bullet colour of a text element, when the spec sets them. */
function textStyle(raw: Json): Pick<TextElement, 'weight' | 'tracking' | 'caps' | 'bulletColor'> {
  const out: Pick<TextElement, 'weight' | 'tracking' | 'caps' | 'bulletColor'> = {}
  if (raw.weight !== undefined || raw.fontWeight !== undefined) out.weight = Math.round(num(raw.weight ?? raw.fontWeight, 400, 100, 900) / 100) * 100
  if (raw.tracking !== undefined || raw.letterSpacing !== undefined) out.tracking = num(raw.tracking ?? raw.letterSpacing, 0, -0.1, 0.5)
  if (raw.caps === true || raw.uppercase === true) out.caps = true
  const bullet = normalizeColor(raw.bulletColor)
  if (bullet) out.bulletColor = bullet
  return out
}

/** `"gradient": { "from", "to", "angle" }` (or `[from, to]`) on a shape. */
function shapeGradient(value: unknown): { gradient?: ShapeGradient; fill?: string } {
  const g: Json | undefined = Array.isArray(value) ? { from: value[0], to: value[1] } : isObject(value) ? value : undefined
  const from = g && normalizeColor(g.from)
  const to = g && normalizeColor(g.to)
  if (!from || !to) return {}
  return { gradient: { from, to, angle: num(g!.angle, 45, -360, 360) }, fill: from }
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

/** The decorations a theme can draw (a design style's motif). */
export const DECK_MOTIFS = ['mesh', 'grid', 'rule', 'glow', 'band', 'dots', 'none'] as const satisfies readonly DesignStyleMotif[]

/** How a title or closing slide is composed (`"composition"`). */
export const TITLE_COMPOSITIONS = ['editorial', 'split', 'full-bleed', 'center'] as const
export type TitleComposition = (typeof TITLE_COMPOSITIONS)[number]

export const SLIDE_LAYOUTS = [
  'title', 'section', 'bullets', 'two-column', 'image', 'chart', 'quote', 'stats',
  'agenda', 'cards', 'timeline', 'comparison', 'big-number', 'table', 'closing', 'blank',
] as const
export type SlideLayout = (typeof SLIDE_LAYOUTS)[number]

const SLIDE_SIZES = { '16:9': { width: 1280, height: 720 }, '4:3': { width: 1024, height: 768 } } as const

interface LayoutContext {
  W: number
  H: number
  theme: CanvasTheme
  look: ThemeLook
  index: number
  path: string
  /** This slide's number among the deck's section slides (1-based, counting this one) */
  section: number
  next: () => string
}

interface Box {
  x: number
  y: number
  w: number
  h: number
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

function shapeEl(ctx: LayoutContext, props: Partial<ShapeElement> & Pick<ShapeElement, 'x' | 'y' | 'w' | 'h'>): ShapeElement {
  return {
    id: ctx.next(),
    type: 'shape',
    shape: 'rect',
    rotate: 0,
    opacity: 1,
    strokeWidth: 0,
    radius: 0,
    textColor: ctx.theme.foreground,
    fontSize: 20,
    bold: false,
    ...props,
  }
}

/** Text in the theme's display face, weight and tracking: titles and big figures. */
function displayText(ctx: LayoutContext, props: Parameters<typeof textEl>[1]): TextElement {
  const { look, theme } = ctx
  return textEl(ctx, {
    bold: true,
    weight: look.displayWeight,
    tracking: look.displayTracking,
    lineHeight: 1.1,
    ...(look.displayFont !== theme.fontFamily && { fontFamily: look.displayFont }),
    ...props,
  })
}

/** A small capitalised line above a title ("Q3 review", "Customers"). */
function kickerText(ctx: LayoutContext, text: string, box: Box, color: string, align: TextAlign = 'left'): TextElement {
  return textEl(ctx, { ...box, text, fontSize: 18, bold: true, weight: 700, caps: true, tracking: 0.12, color, align, lineHeight: 1.2 })
}

/** A card: the theme's card fill and corners, a soft shadow where the style has one, else a hairline. */
function cardEl(ctx: LayoutContext, box: Box, extra: Partial<ShapeElement> = {}): ShapeElement {
  const { look } = ctx
  return shapeEl(ctx, {
    ...box,
    shape: look.radius > 0 ? 'roundRect' : 'rect',
    radius: look.radius,
    fill: look.card,
    ...(look.shadow ? { shadow: 'soft' as const } : { stroke: look.rule, strokeWidth: 1.5 }),
    ...extra,
  })
}

/** About how many lines `text` takes at `size` px in `width` px (a little generous, so boxes do not cut text). */
function lineCount(text: string, size: number, width: number): number {
  const perLine = Math.max(4, Math.floor(width / (size * 0.56)))
  return text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / perLine)), 0)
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

/** The kicker (or a short accent bar) and the title of a content slide; `top` is where the body starts. */
function slideHeader(ctx: LayoutContext, raw: Json, margin: number): { els: CanvasElement[]; top: number } {
  const { W, theme } = ctx
  const title = str(raw.title, 500)
  const kicker = str(raw.kicker ?? raw.eyebrow, 120)
  const w = W - margin * 2
  const els: CanvasElement[] = []
  let y = Math.round(margin * 0.7)
  if (kicker) {
    els.push(kickerText(ctx, kicker, { x: margin, y, w, h: 26 }, readable(theme.accent, [theme.background.slice(0, 7)], theme.foreground)))
    y += 36
  } else if (title) {
    els.push(shapeEl(ctx, { x: margin, y: y + 6, w: 40, h: 5, radius: 2.5, fill: theme.accent }))
    y += 28
  }
  if (title) {
    let size = title.length > 48 ? 36 : 44
    let lines = lineCount(title, size, w)
    if (lines > 2) {
      size = 34
      lines = Math.min(3, lineCount(title, size, w))
    }
    const h = Math.ceil(lines * size * 1.15) + 8
    els.push(displayText(ctx, { x: margin, y, w, h, text: title, fontSize: size }))
    y += h + 28
  }
  return { els, top: title || kicker ? y : margin }
}

interface ColumnOptions {
  heading?: string
  headingColor?: string
  /** Largest font size for the points */
  max?: number
}

function columnContent(ctx: LayoutContext, raw: unknown, box: Box, path: string, options: ColumnOptions = {}): TextElement[] {
  const out: TextElement[] = []
  let { y, h } = box
  if (options.heading) {
    out.push(displayText(ctx, { x: box.x, y, w: box.w, h: 40, text: options.heading, fontSize: 26, color: options.headingColor ?? ctx.theme.accent, tracking: 0 }))
    y += 54
    h -= 54
  }
  if (Array.isArray(raw)) {
    const items = parseBulletItems(raw, path)
    out.push(textEl(ctx, { x: box.x, y, w: box.w, h, items, fontSize: bulletFontSize(items, h, box.w, options.max ?? (box.w > 800 ? 30 : 26)), bulletColor: ctx.theme.accent, lineHeight: 1.3 }))
  } else if (str(raw)) {
    const size = Math.min(options.max ?? 26, 26)
    out.push(textEl(ctx, { x: box.x, y, w: box.w, h, text: str(raw)!, fontSize: size, lineHeight: 1.45 }))
  }
  return out
}

/** About how tall `columnContent` draws `raw` in `width` px. */
function columnHeight(raw: unknown, width: number, max: number, heading: boolean): number {
  let h = heading ? 54 : 0
  if (Array.isArray(raw)) {
    const items = raw.map(item => (typeof item === 'string' || typeof item === 'number' ? String(item) : isObject(item) ? str(item.text) ?? '' : ''))
    h += items.reduce((sum, text) => sum + lineCount(text, max, width - max) * max * 1.3 + max * 0.45, 0)
  } else if (str(raw)) {
    h += lineCount(str(raw)!, Math.min(max, 26), width) * Math.min(max, 26) * 1.45
  }
  return h
}

function chartFromSpec(ctx: LayoutContext, raw: unknown, box: Box, path: string): ChartElement {
  if (!isObject(raw)) throw new CanvasSpecError('"chart" must be an object with labels and series', path)
  // A chart object's own "type" ("line", "bar") names its kind: the element's type is "chart"
  const kind = raw.chart ?? raw.chartType ?? raw.kind ?? (raw.type !== 'chart' ? raw.type : undefined)
  const el = parseElement({ ...raw, type: 'chart', chart: kind, ...box }, { theme: ctx.theme, frameWidth: ctx.W, frameHeight: ctx.H, id: ctx.next(), path })
  return el as ChartElement
}

/** Objects from a list of strings or objects (`{ "title": … }`); a string becomes `{ [key]: it }`. */
function objectsOf(value: unknown, key: string, max: number): Json[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, max).map(item => (isObject(item) ? item : { [key]: item }))
}

/** The layout a slide uses when it names none. */
export function inferSlideLayout(raw: Json): SlideLayout {
  if (typeof raw.layout === 'string' && (SLIDE_LAYOUTS as readonly string[]).includes(raw.layout)) return raw.layout as SlideLayout
  if (raw.cards !== undefined || raw.features !== undefined) return 'cards'
  if (raw.steps !== undefined || raw.milestones !== undefined || raw.timeline !== undefined) return 'timeline'
  if (raw.options !== undefined) return 'comparison'
  if (raw.agenda !== undefined || raw.items !== undefined) return 'agenda'
  if (raw.table !== undefined || (raw.columns !== undefined && raw.rows !== undefined)) return 'table'
  if (raw.value !== undefined) return 'big-number'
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

/**
 * The theme's motif (its design style's decoration) drawn inside `area` in `ink`, with `ink2` for
 * a second mark. Decoration only: callers keep `area` clear of text, so the deck check never reads
 * a decoration as the ground behind a line of text.
 */
function motifShapes(ctx: LayoutContext, area: Box, ink: string, ink2: string, motif: DesignStyleMotif = ctx.look.motif): ShapeElement[] {
  const { x, y, w, h } = area
  const out: ShapeElement[] = []
  const s = Math.min(w, h)
  switch (motif) {
    // Soft overlapping circles, every one inside the area
    case 'mesh':
      out.push(shapeEl(ctx, { shape: 'ellipse', x: x + w - s * 0.9, y: y + h * 0.02, w: s * 0.9, h: s * 0.9, fill: ink, opacity: 0.1 }))
      out.push(shapeEl(ctx, { shape: 'ellipse', x: x + w - s * 0.58, y: y + h - s * 0.6, w: s * 0.55, h: s * 0.55, fill: ink2, opacity: 0.14 }))
      out.push(shapeEl(ctx, { shape: 'ellipse', x: x + w * 0.08, y: y + h * 0.55, w: s * 0.22, h: s * 0.22, stroke: ink, strokeWidth: 2, opacity: 0.4 }))
      break
    case 'glow':
      out.push(shapeEl(ctx, { shape: 'ellipse', x: x + w * 0.5 - s * 0.48, y: y + h * 0.5 - s * 0.48, w: s * 0.96, h: s * 0.96, fill: ink2, opacity: 0.12 }))
      out.push(shapeEl(ctx, { shape: 'ellipse', x: x + w * 0.5 - s * 0.3, y: y + h * 0.5 - s * 0.3, w: s * 0.6, h: s * 0.6, fill: ink, opacity: 0.14 }))
      out.push(shapeEl(ctx, { shape: 'ellipse', x: x + w * 0.5 - s * 0.12, y: y + h * 0.5 - s * 0.12, w: s * 0.24, h: s * 0.24, fill: ink, opacity: 0.22 }))
      break
    case 'grid': {
      const step = Math.max(40, Math.round(s / 6))
      for (let gx = x + step / 2; gx < x + w; gx += step) out.push(shapeEl(ctx, { shape: 'line', x: gx, y, w: 0, h, stroke: ink, strokeWidth: 1, opacity: 0.16 }))
      for (let gy = y + step / 2; gy < y + h; gy += step) out.push(shapeEl(ctx, { shape: 'line', x, y: gy, w, h: 0, stroke: ink, strokeWidth: 1, opacity: 0.16 }))
      const cols = Math.max(1, Math.floor((w - step / 2) / step))
      const cx = x + step / 2 + Math.floor(cols * 0.6) * step
      const cy = y + step / 2 + Math.max(1, Math.floor((h / step) * 0.3)) * step
      out.push(shapeEl(ctx, { x: cx, y: cy, w: step, h: step, fill: ink2, opacity: 0.5 }))
      out.push(shapeEl(ctx, { x: cx - step, y: cy + step, w: step, h: step, stroke: ink, strokeWidth: 2, opacity: 0.45 }))
      break
    }
    case 'rule': {
      const left = x + w * 0.16
      const lines = [0.3, 0.38, 0.46, 0.54, 0.62]
      lines.forEach((f, i) => out.push(shapeEl(ctx, { shape: 'line', x: left, y: y + h * f, w: (x + w - left) * (i % 2 === 0 ? 1 : 0.7), h: 0, stroke: ink, strokeWidth: i === 2 ? 3 : 1.5, opacity: i === 2 ? 0.5 : 0.28 })))
      out.push(shapeEl(ctx, { x: left, y: y + h * 0.7, w: Math.min(120, w * 0.3), h: 10, fill: ink2, opacity: 0.8 }))
      break
    }
    case 'band': {
      const band = Math.max(24, Math.round(s * 0.06))
      out.push(shapeEl(ctx, { x: x + w - band, y, w: band, h, fill: ink, opacity: 0.85 }))
      out.push(shapeEl(ctx, { x: x + w - band * 2.2, y, w: band * 0.6, h, fill: ink2, opacity: 0.75 }))
      out.push(shapeEl(ctx, { x: x + w * 0.45, y, w: w * 0.55 - band * 2.4, h: band * 0.5, fill: ink2, opacity: 0.5 }))
      break
    }
    case 'dots': {
      const step = Math.max(28, Math.round(s / 9))
      const d = Math.max(6, Math.round(step * 0.22))
      for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 6; col++) {
          const dx = x + w - step * (col + 1)
          const dy = y + h * 0.18 + row * step
          if (dx < x || dy + d > y + h) continue
          out.push(shapeEl(ctx, { shape: 'ellipse', x: dx, y: dy, w: d, h: d, fill: row === 2 && col === 2 ? ink2 : ink, opacity: row === 2 && col === 2 ? 0.8 : 0.3 }))
        }
      }
      break
    }
    case 'none':
      break
  }
  return out
}

/** The composition a title or closing slide asks for (`composition`, or `align: "center"`). */
function titleComposition(raw: Json, closing: boolean): TitleComposition {
  const named = raw.composition ?? raw.variant
  if (typeof named === 'string') {
    const key = named.trim().toLowerCase().replace(/[\s_]+/g, '-')
    if (key === 'fullbleed' || key === 'full') return 'full-bleed'
    if (key === 'left') return 'editorial'
    if ((TITLE_COMPOSITIONS as readonly string[]).includes(key)) return key as TitleComposition
  }
  return raw.align === 'center' || closing ? 'center' : 'editorial'
}

/** `color` pushed away from `from` (darker when `from` is light, lighter when it is dark), so text in `from` reads better on it. */
function deepen(color: string, from: string, amount: number): string {
  return mixColor(color, luminance(from) > 0.4 ? '#000000' : '#FFFFFF', amount)
}

/**
 * The title and closing slides, in one of four compositions:
 * - `editorial` (the default): the style's hero gradient, the title left-aligned, the motif on the right.
 * - `split`: the title on the paper, a colour panel (or the slide's `image`) on the right.
 * - `full-bleed`: the accent edge to edge (or the slide's `image` under a dark scrim), the title large in the accent's ink.
 * - `center` (`align: "center"`, the closing default): the gradient, the title centred, the motif in two corners.
 */
function heroSlide(ctx: LayoutContext, raw: Json, margin: number, closing: boolean): CanvasElement[] {
  const { W, H, theme, look } = ctx
  const els: CanvasElement[] = []
  const composition = titleComposition(raw, closing)
  const image = str(raw.image, 10_000_000)
  const bg = theme.background.slice(0, 7)
  const accent = theme.accent.slice(0, 7)
  let grounds: string[]
  let ink = theme.foreground
  let textW: number
  let titleMax = 80
  switch (composition) {
    case 'split': {
      const panelX = Math.round(W * 0.6)
      grounds = [bg]
      if (image) {
        els.push({ id: ctx.next(), type: 'image', x: panelX, y: 0, w: W - panelX, h: H, rotate: 0, opacity: 1, src: image, fit: 'cover', radius: 0, alt: str(raw.title, 500) })
      } else {
        const to = deepen(accent, theme.onAccent.slice(0, 7), 0.3)
        els.push(shapeEl(ctx, { x: panelX, y: 0, w: W - panelX, h: H, fill: theme.accent, gradient: { from: theme.accent, to, angle: 60 } }))
        els.push(...motifShapes(ctx, { x: panelX, y: 0, w: W - panelX, h: H }, theme.onAccent, theme.onAccent))
      }
      textW = panelX - margin - 56
      titleMax = 64
      break
    }
    case 'full-bleed': {
      if (image) {
        els.push({ id: ctx.next(), type: 'image', x: 0, y: 0, w: W, h: H, rotate: 0, opacity: 1, src: image, fit: 'cover', radius: 0, alt: str(raw.title, 500) })
        els.push(shapeEl(ctx, { x: 0, y: 0, w: W, h: H, fill: '#0B0B0F', opacity: 0.6 }))
        ink = '#FFFFFF'
        grounds = ['#0B0B0F']
      } else {
        const to = deepen(accent, theme.onAccent.slice(0, 7), 0.35)
        els.push(shapeEl(ctx, { x: 0, y: 0, w: W, h: H, fill: theme.accent, gradient: { from: theme.accent, to, angle: 35 } }))
        els.push(...motifShapes(ctx, { x: W * 0.66, y: 0, w: W * 0.34, h: H }, theme.onAccent, theme.onAccent))
        ink = theme.onAccent
        grounds = [accent, to]
      }
      textW = Math.round(W * 0.62)
      titleMax = 96
      break
    }
    case 'center':
      grounds = [look.heroFrom.slice(0, 7), look.heroTo.slice(0, 7)]
      els.push(shapeEl(ctx, { x: 0, y: 0, w: W, h: H, fill: look.heroFrom, gradient: { from: look.heroFrom, to: look.heroTo, angle: 35 } }))
      // The motif in two corners, mostly off the slide: what shows stays above and below the centred text
      els.push(...motifShapes(ctx, { x: -W * 0.12, y: -H * 0.2, w: W * 0.3, h: H * 0.5 }, theme.accent, look.accent2))
      els.push(...motifShapes(ctx, { x: W * 0.82, y: H * 0.7, w: W * 0.3, h: H * 0.5 }, theme.accent, look.accent2))
      textW = W - margin * 2
      break
    default:
      grounds = [look.heroFrom.slice(0, 7), look.heroTo.slice(0, 7)]
      els.push(shapeEl(ctx, { x: 0, y: 0, w: W, h: H, fill: look.heroFrom, gradient: { from: look.heroFrom, to: look.heroTo, angle: 35 } }))
      els.push(...motifShapes(ctx, { x: W * 0.64, y: 0, w: W * 0.36, h: H }, theme.accent, look.accent2))
      textW = Math.round(W * 0.58)
  }
  const align: TextAlign = composition === 'center' ? 'center' : 'left'
  const onImage = composition === 'full-bleed' && !!image
  const onAccent = composition === 'full-bleed'
  const title = str(raw.title, 500) ?? (closing ? 'Thank you' : '')
  const kicker = str(raw.kicker ?? raw.eyebrow, 120)
  const subtitle = str(raw.subtitle, 1000)
  const meta = str(raw.meta ?? raw.byline ?? raw.date, 200)
  const accentText = onAccent ? ink : readable(accent, grounds, theme.foreground)
  const mutedText = onAccent ? ink : readable(theme.muted.slice(0, 7), grounds, theme.foreground)
  const size = title.length <= 22 ? titleMax : title.length <= 44 ? Math.round(titleMax * 0.8) : Math.round(titleMax * 0.65)
  const titleH = Math.ceil(Math.min(3, lineCount(title, size, textW)) * size * 1.08) + 8
  const subH = subtitle ? Math.ceil(Math.min(3, lineCount(subtitle, 26, textW)) * 26 * 1.35) + 8 : 0
  const block = (kicker ? 40 : 0) + titleH + 34 + subH
  let y = Math.max(margin * 0.8, (H - block) / 2 - 10)
  if (composition === 'full-bleed') y = Math.max(margin * 0.8, Math.min(y + H * 0.08, H - margin - 48 - block))
  if (kicker) {
    els.push(kickerText(ctx, kicker, { x: margin, y, w: textW, h: 28 }, accentText, align))
    y += 40
  }
  els.push(displayText(ctx, { x: margin, y, w: textW, h: titleH, text: title, fontSize: size, align, lineHeight: 1.05, color: ink }))
  y += titleH + 10
  els.push(shapeEl(ctx, { x: align === 'center' ? W / 2 - 32 : margin, y, w: 64, h: 6, radius: 3, fill: onAccent ? ink : theme.accent }))
  y += 24
  if (subtitle) els.push(textEl(ctx, { x: margin, y, w: textW, h: subH, text: subtitle, fontSize: 26, lineHeight: 1.35, color: onImage ? ink : mutedText, align }))
  if (meta) {
    // A long line wraps to two, growing upwards from the bottom margin
    const metaH = Math.min(2, lineCount(meta, 20, textW)) * 24 + 6 // 20: semibold runs wider than the 18 px regular the estimate assumes
    els.push(textEl(ctx, { x: margin, y: H - margin + 2 - metaH, w: textW, h: metaH, text: meta, fontSize: 18, weight: 600, color: onImage ? ink : mutedText, align, lineHeight: 1.3 }))
  }
  return els
}

/** A bullets slide as numbered cards (`"style": "cards"` or `"numbered": true`): one card a point, its number in the display face. */
function numberedCards(ctx: LayoutContext, raw: unknown, box: Box, path: string): CanvasElement[] {
  const { theme, look } = ctx
  if (!Array.isArray(raw)) throw new CanvasSpecError('numbered cards need "bullets": ["…", …]', path)
  const runs = parseBulletItems(raw, path)
  const points: { text: string; detail: string[] }[] = []
  for (const run of runs) {
    if (run.level <= 1 || points.length === 0) points.push({ text: run.text, detail: [] })
    else points[points.length - 1]!.detail.push(run.text)
  }
  if (points.length < 2 || points.length > 6) throw new CanvasSpecError('numbered cards take two to six points', path)
  const cols = points.length <= 3 ? points.length : points.length === 4 ? 2 : 3
  const rows = Math.ceil(points.length / cols)
  const gap = 24
  const pad = 28
  const cardW = (box.w - gap * (cols - 1)) / cols
  const innerW = cardW - pad * 2
  const fontSize = rows > 1 ? 22 : 24
  const need = Math.max(...points.map(p => pad * 2 + 56 + 12 + lineCount(p.text, fontSize, innerW) * fontSize * 1.3 + (p.detail.length ? 8 + p.detail.reduce((sum, d) => sum + lineCount(d, 18, innerW) * 24, 0) : 0)))
  const cardH = rows === 1 ? Math.min(box.h, Math.max(box.h * 0.6, need)) : (box.h - gap) / 2
  const card = look.card.slice(0, 7)
  const numberColor = readable(theme.accent.slice(0, 7), [card], theme.foreground)
  const out: CanvasElement[] = []
  points.forEach((p, i) => {
    const x = box.x + (i % cols) * (cardW + gap)
    const y = box.y + Math.floor(i / cols) * (cardH + gap)
    out.push(cardEl(ctx, { x, y, w: cardW, h: cardH }))
    out.push(shapeEl(ctx, { x, y: y + pad, w: 5, h: 44, fill: theme.accent }))
    out.push(displayText(ctx, { x: x + pad, y: y + pad, w: innerW, h: 52, text: String(i + 1).padStart(2, '0'), fontSize: 40, color: numberColor, tracking: 0, lineHeight: 1.1 }))
    let ty = y + pad + 56 + 12
    const textH = lineCount(p.text, fontSize, innerW) * fontSize * 1.3 + 4
    out.push(textEl(ctx, { x: x + pad, y: ty, w: innerW, h: Math.min(textH, y + cardH - pad - ty), text: p.text, fontSize, bold: true, weight: 600, lineHeight: 1.3 }))
    ty += textH + 8
    if (p.detail.length && ty < y + cardH - pad - 20) out.push(textEl(ctx, { x: x + pad, y: ty, w: innerW, h: y + cardH - pad - ty, text: p.detail.join('\n'), fontSize: 18, color: theme.muted, lineHeight: 1.35 }))
  })
  return out
}

function compileSlide(raw: Json, layout: SlideLayout, ctx: LayoutContext): CanvasElement[] {
  const { W, H, theme, look } = ctx
  const margin = Math.round(W / 16)
  const title = str(raw.title, 500)
  const subtitle = str(raw.subtitle, 1000)
  const bodyW = W - margin * 2
  const els: CanvasElement[] = []
  const bg = theme.background.slice(0, 7)
  const card = look.card.slice(0, 7)
  /** The header, and the body area under it */
  const header = () => {
    const { els: head, top } = slideHeader(ctx, raw, margin)
    els.push(...head)
    return { top, h: H - top - margin }
  }

  switch (layout) {
    case 'title':
    case 'closing':
      els.push(...heroSlide(ctx, raw, margin, layout === 'closing'))
      break
    case 'section': {
      els.push(shapeEl(ctx, { x: 0, y: 0, w: W, h: H, fill: theme.accent, textColor: theme.onAccent }))
      els.push(...motifShapes(ctx, { x: W * 0.68, y: 0, w: W * 0.32, h: H }, theme.onAccent, theme.onAccent))
      const number = raw.number === false ? undefined : (str(raw.number, 6) ?? String(ctx.section).padStart(2, '0'))
      let y = number ? H * 0.2 : H * 0.32
      if (number) {
        els.push(displayText(ctx, { x: margin, y, w: W * 0.4, h: 116, text: number, fontSize: 104, color: theme.onAccent, lineHeight: 1 }))
        y += 132
      }
      els.push(shapeEl(ctx, { x: margin, y, w: 56, h: 5, radius: 2.5, fill: theme.onAccent }))
      y += 24
      const text = title ?? ''
      const titleH = Math.ceil(Math.min(3, lineCount(text, 56, W * 0.6)) * 56 * 1.1) + 8
      els.push(displayText(ctx, { x: margin, y, w: W * 0.6, h: titleH, text, fontSize: 56, color: theme.onAccent }))
      y += titleH + 12
      if (subtitle) els.push(textEl(ctx, { x: margin, y, w: W * 0.6, h: Math.max(40, H - margin - y), text: subtitle, fontSize: 24, lineHeight: 1.35, color: theme.onAccent }))
      break
    }
    case 'bullets': {
      const body = header()
      if (raw.style === 'cards' || raw.numbered === true) {
        els.push(...numberedCards(ctx, raw.bullets ?? raw.points, { x: margin, y: body.top, w: bodyW, h: body.h }, `${ctx.path}.bullets`))
        break
      }
      els.push(...columnContent(ctx, raw.bullets ?? raw.body ?? raw.text, { x: margin, y: body.top, w: Math.min(bodyW, 1000), h: body.h }, `${ctx.path}.bullets`))
      break
    }
    case 'two-column': {
      const body = header()
      const gap = 32
      const colW = (bodyW - gap) / 2
      const pad = 36
      const headingColor = readable(theme.accent.slice(0, 7), [card], theme.foreground)
      // A side is its points or a paragraph, or an object of them: { "title", "bullets" | "text" }
      const side = (value: unknown, heading: unknown): [unknown, unknown] => isObject(value)
        ? [value.bullets ?? value.points ?? value.items ?? value.text ?? value.body, heading ?? value.title ?? value.heading]
        : [value, heading]
      const columns = [[...side(raw.left, raw.leftTitle), 'left'], [...side(raw.right, raw.rightTitle), 'right']] as const
      // Cards as tall as the taller column needs (at least 60% of the body), not the whole body
      const need = Math.max(...columns.map(([content, heading]) => columnHeight(content, colW - pad * 2, 26, !!str(heading, 200))))
      const cardH = Math.min(body.h, Math.max(body.h * 0.6, need + pad * 2 + 24))
      columns.forEach(([content, heading, side], i) => {
        const x = margin + i * (colW + gap)
        els.push(cardEl(ctx, { x, y: body.top, w: colW, h: cardH }))
        els.push(...columnContent(ctx, content, { x: x + pad, y: body.top + pad, w: colW - pad * 2, h: cardH - pad * 2 }, `${ctx.path}.${side}`, { heading: str(heading, 200), headingColor, max: 26 }))
      })
      break
    }
    case 'image': {
      const body = header()
      const src = str(raw.image, 10_000_000)
      if (!src) throw new CanvasSpecError('the image layout needs "image" (an absolute path or a data:image URL)', ctx.path)
      const caption = str(raw.caption, 500)
      const side = raw.bullets !== undefined
      const imgBox = side
        ? { x: margin + bodyW * 0.48, y: body.top, w: bodyW * 0.52, h: body.h }
        : { x: margin, y: body.top, w: bodyW, h: body.h - (caption ? 50 : 0) }
      if (side) els.push(...columnContent(ctx, raw.bullets, { x: margin, y: body.top, w: bodyW * 0.44, h: body.h }, `${ctx.path}.bullets`))
      els.push({ id: ctx.next(), type: 'image', ...imgBox, rotate: 0, opacity: 1, src, fit: oneOf(raw.fit, ['cover', 'contain'] as const, side ? 'cover' : 'contain'), radius: look.radius, alt: caption ?? title })
      if (caption && !side) els.push(textEl(ctx, { x: margin, y: body.top + imgBox.h + 12, w: bodyW, h: 36, text: caption, fontSize: 18, color: theme.muted, align: 'center' }))
      break
    }
    case 'chart': {
      const body = header()
      const side = raw.bullets !== undefined
      if (side) els.push(...columnContent(ctx, raw.bullets, { x: margin, y: body.top, w: bodyW * 0.36, h: body.h }, `${ctx.path}.bullets`, { max: 26 }))
      const box = side ? { x: margin + bodyW * 0.4, y: body.top, w: bodyW * 0.6, h: body.h } : { x: margin, y: body.top, w: bodyW, h: body.h }
      els.push(cardEl(ctx, box))
      const pad = 24
      els.push(chartFromSpec(ctx, raw.chart, { x: box.x + pad, y: box.y + pad, w: box.w - pad * 2, h: box.h - pad * 2 }, `${ctx.path}.chart`))
      break
    }
    case 'quote': {
      const quote = str(raw.quote ?? raw.text) ?? title ?? ''
      const accentText = readable(theme.accent.slice(0, 7), [bg], theme.foreground)
      els.push(displayText(ctx, { x: margin - 6, y: H * 0.08, w: 220, h: 200, text: '“', fontSize: 220, color: accentText, lineHeight: 1, tracking: 0 }))
      const size = quote.length > 200 ? 30 : quote.length > 120 ? 36 : 44
      els.push(displayText(ctx, { x: margin, y: H * 0.3, w: bodyW - W * 0.06, h: H * 0.38, text: quote, fontSize: size, bold: false, weight: look.displayWeight >= 600 ? 500 : 400, lineHeight: 1.25, valign: 'middle' }))
      const author = str(raw.author ?? raw.attribution, 300)
      const role = str(raw.role, 200)
      if (author) {
        const y = H * 0.73
        els.push(shapeEl(ctx, { x: margin, y: y + 14, w: 48, h: 4, radius: 2, fill: theme.accent }))
        els.push(textEl(ctx, { x: margin + 68, y, w: bodyW - 68, h: 32, text: author, fontSize: 22, bold: true }))
        if (role) els.push(textEl(ctx, { x: margin + 68, y: y + 34, w: bodyW - 68, h: 30, text: role, fontSize: 20, color: theme.muted }))
      }
      break
    }
    case 'stats': {
      const body = header()
      const stats = objectsOf(raw.stats, 'value', 4)
      if (stats.length === 0) throw new CanvasSpecError('the stats layout needs "stats": [{ "value", "label" }]', ctx.path)
      const gap = 24
      const pad = 32
      const cardW = (bodyW - gap * (stats.length - 1)) / stats.length
      const cardH = Math.min(body.h, 270)
      const cardY = body.top + (body.h - cardH) * 0.3
      stats.forEach((s, i) => {
        const x = margin + i * (cardW + gap)
        const value = str(s.value, 40) ?? ''
        const innerW = cardW - pad * 2
        const size = Math.max(36, Math.min(stats.length > 3 ? 52 : 64, Math.floor(innerW / Math.max(1, value.length * 0.6))))
        els.push(cardEl(ctx, { x, y: cardY, w: cardW, h: cardH }))
        els.push(shapeEl(ctx, { x: x + pad, y: cardY + pad, w: 32, h: 5, radius: 2.5, fill: color(s.color, theme.accent) }))
        els.push(displayText(ctx, { x: x + pad, y: cardY + pad + 22, w: innerW, h: size * 1.2, text: value, fontSize: size, color: readable(color(s.color, theme.accent).slice(0, 7), [card], theme.foreground), lineHeight: 1 }))
        let y = cardY + pad + 22 + size * 1.2 + 10
        els.push(textEl(ctx, { x: x + pad, y, w: innerW, h: 56, text: str(s.label, 200) ?? '', fontSize: 20, weight: 600, bold: true, lineHeight: 1.3 }))
        y += 60
        const note = str(s.note ?? s.detail ?? s.delta, 200)
        if (note) els.push(textEl(ctx, { x: x + pad, y, w: innerW, h: Math.max(28, cardY + cardH - pad - y), text: note, fontSize: 18, color: theme.muted, lineHeight: 1.35 }))
      })
      break
    }
    case 'agenda': {
      if (!title) raw = { ...raw, title: 'Agenda' }
      const body = header()
      const items = objectsOf(raw.items ?? raw.agenda, 'title', 8)
      if (items.length === 0) throw new CanvasSpecError('the agenda layout needs "items": ["…", …] or [{ "title", "detail" }]', ctx.path)
      const cols = items.length > 4 ? 2 : 1
      const perCol = Math.ceil(items.length / cols)
      const gap = 56
      const colW = (bodyW - gap * (cols - 1)) / cols
      const rowH = Math.min(104, body.h / perCol)
      const numberColor = readable(theme.accent.slice(0, 7), [bg], theme.foreground)
      items.forEach((item, i) => {
        const x = margin + Math.floor(i / perCol) * (colW + gap)
        const y = body.top + (i % perCol) * rowH
        const detail = str(item.detail ?? item.text, 300)
        els.push(displayText(ctx, { x, y: y + 6, w: 70, h: 40, text: str(item.number, 4) ?? String(i + 1).padStart(2, '0'), fontSize: 30, color: numberColor, tracking: 0 }))
        els.push(textEl(ctx, { x: x + 84, y: y + 8, w: colW - 84, h: 34, text: str(item.title, 200) ?? '', fontSize: 26, bold: true, weight: 600, lineHeight: 1.2 }))
        if (detail && rowH >= 80) els.push(textEl(ctx, { x: x + 84, y: y + 46, w: colW - 84, h: rowH - 54, text: detail, fontSize: 18, color: theme.muted, lineHeight: 1.3 }))
        if (i % perCol !== perCol - 1 && i !== items.length - 1) els.push(shapeEl(ctx, { shape: 'line', x, y: y + rowH - 4, w: colW, h: 0, stroke: look.rule, strokeWidth: 1.5 }))
      })
      break
    }
    case 'cards': {
      const body = header()
      const cards = objectsOf(raw.cards ?? raw.features, 'title', 6)
      if (cards.length === 0) throw new CanvasSpecError('the cards layout needs "cards": [{ "title", "text" }]', ctx.path)
      const cols = cards.length <= 4 ? cards.length : 3
      const rows = Math.ceil(cards.length / cols)
      const gap = 24
      const pad = 30
      const cardW = (bodyW - gap * (cols - 1)) / cols
      const innerW = cardW - pad * 2
      const estimate = Math.max(...cards.map(c => {
        const t = str(c.text ?? c.detail ?? c.body, 400) ?? ''
        return pad * 2 + 48 + 22 + lineCount(str(c.title, 200) ?? '', 26, innerW) * 32 + 12 + (t ? lineCount(t, 20, innerW) * 28 : 0)
      }))
      const cardH = rows === 1 ? Math.max(Math.min(body.h, 240), Math.min(body.h, estimate)) : (body.h - gap) / 2
      const top = rows === 1 ? body.top + (body.h - cardH) * 0.35 : body.top
      cards.forEach((c, i) => {
        const x = margin + (i % cols) * (cardW + gap)
        const y = top + Math.floor(i / cols) * (cardH + gap)
        els.push(cardEl(ctx, { x, y, w: cardW, h: cardH }))
        const tile = mixColor(card, theme.accent.slice(0, 7), 0.14)
        const mark = str(c.icon ?? c.number, 3) ?? String(i + 1)
        els.push(shapeEl(ctx, {
          shape: 'roundRect', x: x + pad, y: y + pad, w: 48, h: 48, radius: Math.min(12, look.radius), fill: tile,
          text: mark, textColor: readable(theme.accent.slice(0, 7), [tile], theme.foreground), fontSize: 20, bold: true,
          ...(look.displayFont !== theme.fontFamily && { fontFamily: look.displayFont }),
        }))
        let ty = y + pad + 48 + 22
        const cardTitle = str(c.title, 200) ?? ''
        const titleH = lineCount(cardTitle, 26, innerW) * 32 + 4
        els.push(displayText(ctx, { x: x + pad, y: ty, w: innerW, h: titleH, text: cardTitle, fontSize: 26, tracking: 0, lineHeight: 1.2 }))
        ty += titleH + 10
        const text = str(c.text ?? c.detail ?? c.body, 400)
        if (text) els.push(textEl(ctx, { x: x + pad, y: ty, w: innerW, h: Math.max(28, y + cardH - pad - ty), text, fontSize: 20, color: theme.muted, lineHeight: 1.4 }))
      })
      break
    }
    case 'timeline': {
      const body = header()
      const steps = objectsOf(raw.steps ?? raw.milestones ?? raw.timeline, 'title', 6)
      if (steps.length === 0) throw new CanvasSpecError('the timeline layout needs "steps": [{ "label", "title", "detail" }]', ctx.path)
      const colW = bodyW / steps.length
      const lineY = body.top + Math.max(72, body.h * 0.36)
      const states = steps.map(s => oneOf(s.state ?? s.status, ['done', 'now', 'next'] as const, 'done'))
      const tracked = steps.some(s => s.state !== undefined || s.status !== undefined)
      const labelColor = readable(theme.accent.slice(0, 7), [bg], theme.foreground)
      els.push(shapeEl(ctx, { shape: 'line', x: margin, y: lineY, w: bodyW, h: 0, stroke: look.rule, strokeWidth: 3 }))
      const reached = tracked ? states.map(s => s !== 'next').lastIndexOf(true) : -1
      // One row for the titles: every detail starts under the tallest title
      const titleRow = Math.max(...steps.map(s => lineCount(str(s.title ?? s.text, 200) ?? '', 22, colW - 28) * 28 + 4))
      if (reached >= 0) els.push(shapeEl(ctx, { shape: 'line', x: margin, y: lineY, w: reached * colW + 12, h: 0, stroke: theme.accent, strokeWidth: 3 }))
      steps.forEach((s, i) => {
        const x = margin + i * colW
        const state = states[i]!
        const label = str(s.label ?? s.date ?? s.when, 60)
        if (label) els.push(textEl(ctx, { x, y: lineY - 58, w: colW - 20, h: 28, text: label, fontSize: 18, bold: true, weight: 700, caps: true, tracking: 0.08, color: labelColor }))
        if (state === 'now') els.push(shapeEl(ctx, { shape: 'ellipse', x: x - 8, y: lineY - 20, w: 40, h: 40, stroke: theme.accent, strokeWidth: 2 }))
        els.push(shapeEl(ctx, state === 'next'
          ? { shape: 'ellipse', x, y: lineY - 12, w: 24, h: 24, fill: look.card, stroke: look.rule, strokeWidth: 3 }
          : { shape: 'ellipse', x, y: lineY - 12, w: 24, h: 24, fill: theme.accent }))
        const stepTitle = str(s.title ?? s.text, 200) ?? ''
        els.push(textEl(ctx, { x, y: lineY + 34, w: colW - 28, h: titleRow, text: stepTitle, fontSize: 22, bold: true, weight: 700, lineHeight: 1.25 }))
        const detail = str(s.detail ?? s.body, 300)
        const dy = lineY + 34 + titleRow + 8
        if (detail) els.push(textEl(ctx, { x, y: dy, w: colW - 28, h: Math.max(28, H - margin - dy), text: detail, fontSize: 18, color: theme.muted, lineHeight: 1.35 }))
      })
      break
    }
    case 'comparison': {
      const body = header()
      const options = objectsOf(raw.options, 'title', 4)
      if (options.length < 2) throw new CanvasSpecError('the comparison layout needs "options": two to four { "title", "points" }', ctx.path)
      const gap = 24
      const pad = 32
      const colW = (bodyW - gap * (options.length - 1)) / options.length
      const need = Math.max(...options.map(o =>
        (o.recommended === true || o.highlight === true ? 48 : 0) + lineCount(str(o.title ?? o.name, 200) ?? '', 28, colW - pad * 2) * 34 + 10
        + (str(o.subtitle ?? o.price ?? o.summary, 200) ? 36 : 0) + 26 + columnHeight(o.points ?? o.bullets ?? o.text, colW - pad * 2, 22, false)))
      const cardH = Math.min(body.h, Math.max(body.h * 0.62, need + pad * 2 + 16))
      options.forEach((o, i) => {
        const x = margin + i * (colW + gap)
        const picked = o.recommended === true || o.highlight === true
        els.push(cardEl(ctx, { x, y: body.top, w: colW, h: cardH }, picked ? { stroke: theme.accent, strokeWidth: 3, shadow: look.shadow ? 'lifted' : undefined } : {}))
        let y = body.top + pad
        if (picked) {
          const badge = str(o.badge, 30) ?? 'Recommended'
          els.push(shapeEl(ctx, { shape: 'roundRect', x: x + pad, y, w: Math.min(colW - pad * 2, badge.length * 12 + 52), h: 34, radius: 17, fill: theme.accent, text: badge, textColor: theme.onAccent, fontSize: 17, bold: true }))
          y += 48
        }
        const optionTitle = str(o.title ?? o.name, 200) ?? ''
        const titleH = lineCount(optionTitle, 28, colW - pad * 2) * 34 + 4
        els.push(displayText(ctx, { x: x + pad, y, w: colW - pad * 2, h: titleH, text: optionTitle, fontSize: 28, tracking: 0, lineHeight: 1.2 }))
        y += titleH + 6
        const sub = str(o.subtitle ?? o.price ?? o.summary, 200)
        if (sub) {
          els.push(textEl(ctx, { x: x + pad, y, w: colW - pad * 2, h: 30, text: sub, fontSize: 20, color: theme.muted }))
          y += 36
        }
        els.push(shapeEl(ctx, { shape: 'line', x: x + pad, y: y + 8, w: colW - pad * 2, h: 0, stroke: look.rule, strokeWidth: 1.5 }))
        y += 26
        els.push(...columnContent(ctx, o.points ?? o.bullets ?? o.text, { x: x + pad, y, w: colW - pad * 2, h: body.top + cardH - pad - y }, `${ctx.path}.options[${i}].points`, { max: 22 }))
      })
      break
    }
    case 'big-number': {
      const value = str(raw.value ?? raw.stat, 16)
      if (!value) throw new CanvasSpecError('the big-number layout needs "value" (the figure, e.g. "24%")', ctx.path)
      const leftW = W * 0.5 - margin - 40
      const size = Math.max(96, Math.min(220, Math.floor(leftW / Math.max(1, value.length * 0.6))))
      const valueY = H * 0.2
      els.push(displayText(ctx, { x: margin, y: valueY, w: leftW, h: H * 0.42, text: value, fontSize: size, color: readable(theme.accent.slice(0, 7), [bg], theme.foreground), lineHeight: 1, valign: 'bottom' }))
      const label = str(raw.label ?? raw.caption, 200)
      if (label) els.push(textEl(ctx, { x: margin, y: valueY + H * 0.42 + 16, w: leftW, h: 64, text: label, fontSize: 22, color: theme.muted, lineHeight: 1.3 }))
      els.push(shapeEl(ctx, { shape: 'line', x: W * 0.5, y: H * 0.2, w: 0, h: H * 0.6, stroke: look.rule, strokeWidth: 2 }))
      const rx = W * 0.5 + 48
      const rw = W - rx - margin
      let y = H * 0.24
      const kicker = str(raw.kicker ?? raw.eyebrow, 120)
      if (kicker) {
        els.push(kickerText(ctx, kicker, { x: rx, y, w: rw, h: 26 }, readable(theme.accent.slice(0, 7), [bg], theme.foreground)))
        y += 40
      }
      if (title) {
        const titleH = Math.ceil(Math.min(4, lineCount(title, 40, rw)) * 40 * 1.15) + 8
        els.push(displayText(ctx, { x: rx, y, w: rw, h: titleH, text: title, fontSize: 40 }))
        y += titleH + 20
      }
      const detail = str(raw.detail ?? raw.text ?? raw.body, 600)
      if (detail) els.push(textEl(ctx, { x: rx, y, w: rw, h: Math.max(40, H * 0.82 - y), text: detail, fontSize: 22, color: theme.muted, lineHeight: 1.45 }))
      break
    }
    case 'table': {
      const body = header()
      const spec: Json = isObject(raw.table) ? raw.table : { columns: raw.columns, rows: raw.rows }
      if (!Array.isArray(spec.rows)) throw new CanvasSpecError('the table layout needs "table": { "columns": [...], "rows": [[...]] }', ctx.path)
      const rowCount = spec.rows.length + (Array.isArray(spec.columns) ? 1 : 0)
      const fontSize = num(spec.fontSize, rowCount > 7 ? 18 : 20, 12, 40)
      const h = Math.min(body.h, rowCount * fontSize * 2.6)
      els.push(parseElement({
        ...spec,
        type: 'table',
        x: margin, y: body.top, w: bodyW, h,
        fontSize,
        headerFill: spec.headerFill ?? theme.surface,
        headerColor: spec.headerColor ?? theme.foreground,
        borderColor: spec.borderColor ?? look.rule,
        lines: spec.lines ?? 'rows',
      }, { theme, frameWidth: W, frameHeight: H, id: ctx.next(), path: `${ctx.path}.table` }))
      break
    }
    case 'blank':
      els.push(...slideHeader(ctx, raw, margin).els)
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
  const look = themeLook(theme)
  let section = 0

  return slides.map((raw, index) => {
    const path = `slides[${index}]`
    if (!isObject(raw)) throw new CanvasSpecError('each slide must be an object', path)
    let n = 0
    const layout = inferSlideLayout(raw)
    if (layout === 'section') section += 1
    const ctx: LayoutContext = { W, H, theme, look, index, path, section, next: () => `f${index}-l${n++}` }
    const elements = compileSlide(raw, layout, ctx)
    elements.push(...parseElements(raw.elements, { width: W, height: H, index, path }, theme))
    const decorated = layout !== 'title' && layout !== 'section' && layout !== 'closing'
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
