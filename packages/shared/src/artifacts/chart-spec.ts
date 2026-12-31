/**
 * One chart system (ART-34, #267): the spec every chart in the app is drawn from, whether it sits
 * on a `data` artifact's dashboard, on a slide or design canvas (`canvas-spec.ts` chart elements),
 * or in an inline ```chart block. `chart-svg.ts` draws it as SVG, so a chart looks the same in the
 * chat, in an export and in PowerPoint (where it is the same SVG, rasterized).
 *
 * Kinds: bar, line, area, scatter, pie, donut and stacked bar. Rules the drawing keeps by itself
 * (Claude's dataviz guidance): flat colours (no 3D, no gradients), a zero baseline for bars, axes
 * labelled when the spec names them, a legend only when more than one thing is drawn.
 *
 * Pure and browser-safe.
 */

import { spreadsheetText } from '../audit/csv.ts'

export const CHART_KINDS = ['bar', 'line', 'area', 'scatter', 'pie', 'donut', 'stacked-bar'] as const
export type ChartKind = (typeof CHART_KINDS)[number]

export interface ChartSeriesSpec {
  name: string
  values: number[]
  /** Places in `values` where there is none: nothing is drawn there, and a line has a gap. */
  gaps?: readonly number[]
  /** `#RRGGBB`; the palette's colour for its place otherwise */
  color?: string
}

export interface ChartSpec {
  kind: ChartKind
  title?: string
  /** One sentence: what the reader should see in the chart (a dashboard rule asks for it) */
  takeaway?: string
  /** Category labels (x for bar/line/area/stacked bar, slices for pie/donut); for scatter, unused */
  labels: string[]
  series: ChartSeriesSpec[]
  /** Scatter: the x value of each point, by index (series values are the y values) */
  x?: number[]
  /** Axis titles, with their unit, e.g. "Week" and "Signups (thousands)" */
  xLabel?: string
  yLabel?: string
  /** Unit appended to values in tooltips and labels ("%", "ms", " users") */
  unit?: string
  showValues?: boolean
  /** Default: on for more than one series, and for pie and donut */
  showLegend?: boolean
}

export const CHART_LIMITS = {
  maxPoints: 1_000,
  maxSeries: 24,
  maxLabel: 200,
} as const

/** The most series a readable chart has (the dashboard rule; drawing allows more). */
export const CHART_MAX_SERIES = 8

export class ChartSpecError extends Error {
  constructor(message: string, readonly path?: string) {
    super(path ? `${path}: ${message}` : message)
    this.name = 'ChartSpecError'
  }
}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

function text(value: unknown, max: number = CHART_LIMITS.maxLabel): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value !== 'string') return undefined
  return value.length > max ? value.slice(0, max) : value
}

function numberOf(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value.replace(/[,_\s]/g, '')) : NaN
  return Number.isFinite(n) ? Math.max(-1e15, Math.min(1e15, n)) : 0
}

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
function hex(value: unknown): string | undefined {
  if (typeof value !== 'string' || !HEX.test(value.trim())) return undefined
  const v = value.trim()
  return (v.length === 4 ? '#' + [...v.slice(1)].map(c => c + c).join('') : v).toUpperCase()
}

/** The kind a spec names (`kind`, `chart`, `type` or `chartType`), with common spellings. */
export function chartKindOf(value: unknown): ChartKind | undefined {
  if (typeof value !== 'string') return undefined
  const v = value.trim().toLowerCase().replace(/[\s_]+/g, '-')
  if ((CHART_KINDS as readonly string[]).includes(v)) return v as ChartKind
  if (v === 'stacked' || v === 'stackedbar' || v === 'stacked-bars' || v === 'bar-stacked') return 'stacked-bar'
  if (v === 'column' || v === 'bars') return 'bar'
  if (v === 'doughnut') return 'donut'
  if (v === 'points' || v === 'dots') return 'scatter'
  return undefined
}

/**
 * Reads a chart spec as an agent writes it: `{ kind, labels, series: [{ name, values, color? }] }`,
 * or `values` for one series. Unknown fields are ignored; numbers written as strings are read.
 */
export function parseChartSpec(raw: unknown, path = 'chart'): ChartSpec {
  if (!isObject(raw)) throw new ChartSpecError('a chart must be an object', path)
  const kind = chartKindOf(raw.kind ?? raw.chart ?? raw.type ?? raw.chartType) ?? 'bar'
  let seriesRaw: unknown[] = []
  if (Array.isArray(raw.series)) seriesRaw = raw.series
  else if (Array.isArray(raw.values)) seriesRaw = [{ name: text(raw.name) ?? text(raw.title) ?? '', values: raw.values }]
  if (seriesRaw.length === 0) throw new ChartSpecError('a chart needs "series" (or "values")', path)
  if (seriesRaw.length > CHART_LIMITS.maxSeries) throw new ChartSpecError(`at most ${CHART_LIMITS.maxSeries} series`, path)
  const series = seriesRaw.map((s, i): ChartSeriesSpec => {
    if (!isObject(s) || !Array.isArray(s.values)) throw new ChartSpecError('each series needs a "values" array', `${path}.series[${i}]`)
    const color = hex(s.color)
    return {
      name: text(s.name) ?? `Series ${i + 1}`,
      values: s.values.slice(0, CHART_LIMITS.maxPoints).map(numberOf),
      ...(color && { color }),
    }
  })
  const labels = Array.isArray(raw.labels) ? raw.labels.slice(0, CHART_LIMITS.maxPoints).map(l => text(l) ?? '') : []
  const points = Math.max(0, ...series.map(s => s.values.length))
  while (labels.length < points) labels.push(String(labels.length + 1))
  const x = Array.isArray(raw.x) ? raw.x.slice(0, CHART_LIMITS.maxPoints).map(numberOf) : undefined
  const spec: ChartSpec = { kind, labels, series }
  const title = text(raw.title, 300)
  const takeaway = text(raw.takeaway ?? raw.caption, 500)
  const xLabel = text(raw.xLabel ?? (isObject(raw.xAxis) ? raw.xAxis.title : undefined))
  const yLabel = text(raw.yLabel ?? (isObject(raw.yAxis) ? raw.yAxis.title : undefined))
  const unit = text(raw.unit, 20)
  if (title) spec.title = title
  if (takeaway) spec.takeaway = takeaway
  if (x && kind === 'scatter') spec.x = x
  if (xLabel) spec.xLabel = xLabel
  if (yLabel) spec.yLabel = yLabel
  if (unit) spec.unit = unit
  if (typeof raw.showValues === 'boolean') spec.showValues = raw.showValues
  const legend = raw.showLegend ?? raw.legend
  if (typeof legend === 'boolean') spec.showLegend = legend
  return spec
}

export const isRadial = (kind: ChartKind) => kind === 'pie' || kind === 'donut'

/** Whether the chart draws a legend: as set, else for several series and for pie and donut. */
export function chartShowsLegend(spec: ChartSpec): boolean {
  return spec.showLegend ?? (spec.series.length > 1 || isRadial(spec.kind))
}

/** A value as the chart writes it: compact, with the unit. */
export function formatChartValue(value: number, unit?: string): string {
  const abs = Math.abs(value)
  const fmt = (v: number, suffix: string) => `${Number(v.toFixed(Math.abs(v) < 10 ? 1 : 0))}${suffix}`
  const number = abs >= 1e12 ? fmt(value / 1e12, 'T')
    : abs >= 1e9 ? fmt(value / 1e9, 'B')
    : abs >= 1e6 ? fmt(value / 1e6, 'M')
    : abs >= 1e4 ? fmt(value / 1e3, 'K')
    : Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)))
  if (!unit) return number
  return /^[%‰]|^\s/.test(unit) ? `${number}${unit}` : `${number} ${unit}`
}

/** The chart's data as rows (View data, CSV): one row a label, one column a series. */
export function chartTable(spec: ChartSpec): { columns: string[]; rows: (string | number)[][] } {
  if (spec.kind === 'scatter') {
    const columns = [spec.xLabel ?? 'x', ...spec.series.map(s => s.name)]
    const count = Math.max(0, ...spec.series.map(s => s.values.length))
    const rows = Array.from({ length: count }, (_, i) => [spec.x?.[i] ?? i + 1, ...spec.series.map(s => s.values[i] ?? '')])
    return { columns, rows }
  }
  const columns = [spec.xLabel ?? '', ...spec.series.map(s => s.name)]
  const rows = spec.labels.map((label, i) => [label, ...spec.series.map(s => (s.gaps?.includes(i) ? '' : s.values[i] ?? ''))])
  return { columns, rows }
}

/** CSV (RFC 4180) of a table: a field with a comma, quote or line break is quoted. */
export function toCsv(table: { columns: string[]; rows: (string | number)[][] }): string {
  const field = (value: string | number) => {
    const safe = spreadsheetText(String(value))
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  return [table.columns, ...table.rows].map(row => row.map(field).join(',')).join('\r\n') + '\r\n'
}

/** The text of a CSV file: the mark at its start tells Excel that it is UTF-8, else it shows other letters than A to Z wrongly. */
export function csvFileText(csv: string): string {
  return `\uFEFF${csv}`
}

/** Which columns hold numbers (every filled cell a number), so their header lines up with the right-aligned values. */
export function numericColumns(table: { columns: string[]; rows: (string | number)[][] }): boolean[] {
  return table.columns.map((_, c) => {
    const cells = table.rows.map(row => row[c]).filter(v => v !== undefined && v !== '')
    return cells.length > 0 && cells.every(v => typeof v === 'number')
  })
}
