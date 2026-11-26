/**
 * The `data` artifact type (ART-34, #267): a dashboard of KPI, chart and table tiles over tables of
 * rows. Content is JSON:
 *
 *   {
 *     "title": "Signups",
 *     "tiles": [
 *       { "kind": "kpi", "label": "Signups this month", "table": "monthly", "column": "signups", "agg": "last", "delta": "+12%" },
 *       { "kind": "chart", "chart": "line", "title": "Signups by month", "takeaway": "Up every month since March.",
 *         "table": "monthly", "x": "month", "y": ["signups"], "xLabel": "Month", "yLabel": "Signups" },
 *       { "kind": "table", "title": "Monthly", "table": "monthly" }
 *     ],
 *     "data": { "tables": { "monthly": { "columns": ["month", "signups"], "rows": [["Jan", 120], ["Feb", 180]] } },
 *               "series": { "daily": [{ "t": "2026-11-01", "v": 12 }] } }
 *   }
 *
 * A chart is bound to a table (`x` column, `y` columns) or to a data-store series (`"series"`,
 * what `write_artifact_data` appends to), or carries its own `labels` and `series` as a chart spec.
 * `compileDataArtifact` resolves the bindings; `checkDashboard` is the Dashboard type's rules
 * (reference `dashboardRules.ts`, adapted to this JSON): at most 4 KPIs in a row, every chart has
 * a title and a takeaway, axes are labelled, no more than 8 series.
 *
 * Pure and browser-safe.
 */

import { CHART_MAX_SERIES, ChartSpecError, chartKindOf, chartTable, isRadial, parseChartSpec, type ChartSpec } from './chart-spec.ts'
import { DESIGN_KIT_FONT_FILES, DESIGN_STYLE_IDS, getDesignStyle, type DesignStyleId } from './design-styles.ts'

export interface DataTable {
  columns: string[]
  rows: (string | number)[][]
}

export interface DataSeriesPoint {
  /** The point's label or time */
  t: string
  v: number
}

export type KpiAggregate = 'last' | 'first' | 'sum' | 'avg' | 'min' | 'max' | 'count'

/** How a KPI card is drawn (ART-56): the figure alone, on the accent, over its trend, or against a target. */
export type KpiVariant = 'plain' | 'accent' | 'sparkline' | 'progress'
export const KPI_VARIANTS: readonly KpiVariant[] = ['plain', 'accent', 'sparkline', 'progress']

/** Whether a delta reads as good news: an increase is good unless `goodWhen` is "down" (costs, churn, latency). */
export type KpiSentiment = 'good' | 'bad' | 'neutral'

export interface KpiTile extends TileSource {
  kind: 'kpi'
  id: string
  label: string
  value: string
  number?: number
  unit?: string
  delta?: string
  tone?: 'up' | 'down' | 'flat'
  note?: string
  variant: KpiVariant
  /** Which way is good for this figure (default up) */
  goodWhen?: 'up' | 'down'
  /** The delta's meaning, from its direction and `goodWhen` */
  sentiment?: KpiSentiment
  /** A sparkline's points, oldest first */
  trend?: number[]
  /** A progress card's target, and the share of it reached (0 to 1, capped) */
  target?: number
  targetLabel?: string
  progress?: number
}

export type CompiledTile =
  | KpiTile
  | ({ kind: 'chart'; id: string; spec: ChartSpec; table: DataTable; /** The table or series the chart is bound to */ binding?: string } & TileSource)
  | ({ kind: 'table'; id: string; title?: string; table: DataTable } & TileSource)

/** Where a tile's numbers come from and when they were read (the guide's "source line"). */
export interface TileSource {
  /** The command, file or query, as written by the agent */
  source?: string
  /** When it was read (ISO 8601) */
  asOf?: string
}

/** The band at the top of a styled dashboard (ART-56): a kicker over the title, the period it covers and when it was read. */
export interface DashboardHeader {
  kicker?: string
  period?: string
  /** ISO 8601 */
  asOf?: string
}

/** The colours a design system gives one theme of a dashboard, by role (any of them may be absent). */
export interface DashboardBrandColours {
  accent?: string
  paper?: string
  ink?: string
  muted?: string
  rule?: string
}

/**
 * The design system in force as a dashboard's brand (ART-56, #293): the app adds it to a `data`
 * dashboard saved while a design system is in force (server-core `withDesignSystemDashboardBrand`),
 * and the renderer draws it over the style, so the design system wins. Colours the renderer cannot
 * read well enough on the cards are moved toward the ink until they do.
 */
export interface DashboardBrand {
  name?: string
  light: DashboardBrandColours
  /** Only what the dark theme sets; the light accent is used in dark when it has none */
  dark: DashboardBrandColours
  /** Further brand colours, first in the chart palette after the accent */
  colors: string[]
  /** Kit families (ART-09) for titles and text */
  fonts: { display?: string; text?: string }
  /** Card corner radius in px */
  radius?: number
}

export interface CompiledDataArtifact {
  title: string
  description?: string
  /** The design style it is drawn in (ART-56); absent: the app's artifact look */
  style?: DesignStyleId
  /** The design system in force when it was saved; drawn over the style */
  brand?: DashboardBrand
  /** A `style` that names no design style: drawn in the app's look, and reported by the check */
  unknownStyle?: string
  header?: DashboardHeader
  tiles: CompiledTile[]
  tables: Record<string, DataTable>
  series: Record<string, DataSeriesPoint[]>
}

/** The most KPI tiles one row holds (the dashboard rule). */
export const DASHBOARD_MAX_KPIS_IN_ROW = 4
export const DATA_LIMITS = { maxTiles: 60, maxRows: 20_000, maxColumns: 100, maxTables: 50 } as const

export class DataArtifactError extends Error {
  constructor(message: string, readonly path?: string) {
    super(path ? `${path}: ${message}` : message)
    this.name = 'DataArtifactError'
  }
}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const str = (value: unknown, max = 300) => (typeof value === 'string' ? value.slice(0, max) : typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined)

function cell(value: unknown): string | number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'boolean') return String(value)
  if (value === null || value === undefined) return ''
  return String(value).slice(0, 2000)
}

/** A table as written: `{ columns, rows: [[…]] }` or rows as objects (columns from their keys). */
export function parseDataTable(raw: unknown, path: string): DataTable {
  const rowsRaw = Array.isArray(raw) ? raw : isObject(raw) && Array.isArray(raw.rows) ? raw.rows : undefined
  if (!rowsRaw) throw new DataArtifactError('a table needs "rows"', path)
  if (rowsRaw.length > DATA_LIMITS.maxRows) throw new DataArtifactError(`at most ${DATA_LIMITS.maxRows} rows`, path)
  let columns = isObject(raw) && Array.isArray(raw.columns) ? raw.columns.map(c => str(c, 200) ?? '') : []
  if (columns.length === 0 && rowsRaw.length > 0 && isObject(rowsRaw[0])) {
    const keys: string[] = []
    for (const row of rowsRaw) if (isObject(row)) for (const key of Object.keys(row)) if (!keys.includes(key)) keys.push(key)
    columns = keys
  }
  columns = columns.slice(0, DATA_LIMITS.maxColumns)
  const rows = rowsRaw.map((row, i) => {
    if (Array.isArray(row)) return columns.map((_, c) => cell(row[c]))
    if (isObject(row)) return columns.map(c => cell(row[c]))
    throw new DataArtifactError('rows must be arrays or objects', `${path}.rows[${i}]`)
  })
  return { columns, rows }
}

const toNumber = (value: string | number): number | undefined => {
  if (typeof value === 'number') return value
  const n = Number(value.replace(/[,_\s%$€£]/g, ''))
  return value.trim() !== '' && Number.isFinite(n) ? n : undefined
}

function columnIndex(table: DataTable, column: unknown, path: string, tableName: string): number {
  const name = str(column, 200)
  const index = name === undefined ? -1 : table.columns.indexOf(name)
  if (index === -1) throw new DataArtifactError(`table "${tableName}" has no column ${JSON.stringify(column)} (its columns are ${table.columns.join(', ')})`, path)
  return index
}

/** One value from a column: the last (default), first, sum, average, min, max or count of its numbers. */
export function aggregate(values: readonly (string | number)[], agg: KpiAggregate): number | undefined {
  if (agg === 'count') return values.length
  const numbers = values.map(toNumber).filter((v): v is number => v !== undefined)
  if (numbers.length === 0) return undefined
  switch (agg) {
    case 'first': return numbers[0]
    case 'sum': return numbers.reduce((a, b) => a + b, 0)
    case 'avg': return numbers.reduce((a, b) => a + b, 0) / numbers.length
    case 'min': return Math.min(...numbers)
    case 'max': return Math.max(...numbers)
    default: return numbers[numbers.length - 1]
  }
}

/**
 * A KPI's number, shortened from 100,000 up with its decimals kept (186,500 makes "186.5K", not
 * "187K"; 1,840,000 makes "1.84M", not "1.8M"), so the figure the person gave still reads true.
 */
export function formatKpi(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1e9) return `${Number((value / 1e9).toFixed(2))}B`
  if (abs >= 1e6) return `${Number((value / 1e6).toFixed(2))}M`
  if (abs >= 1e5) return `${Number((value / 1e3).toFixed(1))}K`
  return Number.isInteger(value) ? value.toLocaleString('en-US') : value.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

/** A magnitude a value or unit can end in: thousands, millions, billions. */
const MAGNITUDE = /^(?:[KkMB]|bn)$/
const ENDS_IN_MAGNITUDE = /\d\s*(?:[KkMB]|bn)$/

/**
 * How a KPI's unit sits around its value: a currency sign leads ("$" makes "$86", "$K" makes
 * "$420K"), a magnitude or a percent sign is joined to the number ("1.84M", "4.6%"), and anything
 * else is a word after it ("1,695 USD/mo").
 */
export function kpiUnitParts(unit: string | undefined): { prefix: string; suffix: string; word: string } {
  const text = (unit ?? '').trim()
  const currency = /^([$€£¥₹])\s*(.*)$/.exec(text)
  const prefix = currency ? currency[1]! : ''
  const rest = currency ? currency[2]! : text
  if (!rest) return { prefix, suffix: '', word: '' }
  if (/^(?:[KkMB]|bn|%|x|×)$/.test(rest)) return { prefix, suffix: rest, word: '' }
  return { prefix, suffix: '', word: rest }
}

/**
 * The unit a KPI keeps once its value is written: a value that already ends in a magnitude
 * (186,500 shortened to "186.5K", or a written "186.5K") drops the unit's own magnitude, so
 * "£K" never makes "£186.5KK". Any other unit is kept as given.
 */
export function kpiUnitFor(value: string, unit: string | undefined): string | undefined {
  if (unit === undefined) return undefined
  const { prefix, suffix } = kpiUnitParts(unit)
  if (!MAGNITUDE.test(suffix) || !ENDS_IN_MAGNITUDE.test(value.trim())) return unit
  return prefix || undefined
}

/** A number written with its unit, as a KPI shows it ("$420K", "50 deals"), its magnitude written once. */
export function withKpiUnit(value: string, unit: string | undefined): string {
  if (value === '—') return value
  const { prefix, suffix, word } = kpiUnitParts(kpiUnitFor(value, unit))
  return `${prefix}${value}${suffix}${word ? ` ${word}` : ''}`
}

function toneOf(delta: string | undefined): 'up' | 'down' | 'flat' | undefined {
  if (!delta) return undefined
  const t = delta.trim()
  if (/^[+↑▲]/.test(t)) return 'up'
  if (/^[-−↓▼]/.test(t)) return 'down'
  return 'flat'
}

function compileTile(raw: unknown, index: number, tables: Record<string, DataTable>, series: Record<string, DataSeriesPoint[]>): CompiledTile {
  const path = `tiles[${index}]`
  if (!isObject(raw)) throw new DataArtifactError('each tile must be an object', path)
  const id = str(raw.id, 100) ?? `tile-${index + 1}`
  const kind = raw.kind ?? raw.type
  const source = str(raw.source, 300)
  const asOf = typeof raw.asOf === 'string' && !Number.isNaN(Date.parse(raw.asOf)) ? raw.asOf : undefined
  const provenance: TileSource = { ...(source && { source }), ...(asOf && { asOf }) }
  const tableOf = (name: unknown): [string, DataTable] => {
    const key = str(name, 200)
    const table = key !== undefined ? tables[key] : undefined
    if (!key || !table) throw new DataArtifactError(`no table ${JSON.stringify(name)} in data.tables (it has ${Object.keys(tables).join(', ') || 'none'})`, path)
    return [key, table]
  }

  if (kind === 'kpi') {
    const label = str(raw.label ?? raw.title, 120) ?? ''
    const unit = str(raw.unit, 20)
    const delta = str(raw.delta, 40)
    const note = str(raw.note ?? raw.caption, 200)
    let number: number | undefined
    let value: string
    let columnValues: number[] | undefined
    if (raw.table !== undefined) {
      const [name, table] = tableOf(raw.table)
      const c = columnIndex(table, raw.column, `${path}.column`, name)
      const agg = (['last', 'first', 'sum', 'avg', 'min', 'max', 'count'] as const).find(a => a === raw.agg) ?? 'last'
      number = aggregate(table.rows.map(r => r[c]!), agg)
      value = number === undefined ? '—' : formatKpi(number)
      columnValues = table.rows.map(r => toNumber(r[c]!)).filter((v): v is number => v !== undefined)
    } else if (typeof raw.value === 'number' && Number.isFinite(raw.value)) {
      number = raw.value
      value = formatKpi(raw.value)
    } else {
      value = str(raw.value, 40) ?? '—'
      if (number === undefined && typeof raw.value === 'string') number = toNumber(raw.value)
    }
    const tone = toneOf(delta)
    const goodWhen = raw.goodWhen === 'down' || raw.goodWhen === 'lower' ? 'down' : raw.goodWhen === 'up' || raw.goodWhen === 'higher' ? 'up' : undefined
    if (raw.goodWhen !== undefined && !goodWhen) throw new DataArtifactError('"goodWhen" is "up" or "down" (which way is good news for this figure)', `${path}.goodWhen`)
    const sentiment: KpiSentiment | undefined = !tone ? undefined : tone === 'flat' ? 'neutral' : (tone === 'up') === (goodWhen !== 'down') ? 'good' : 'bad'

    // The trend: its own numbers, else a trend column of the KPI's table, else the KPI's own column
    let trend: number[] | undefined
    if (Array.isArray(raw.trend)) {
      trend = raw.trend.map(v => (typeof v === 'number' ? v : typeof v === 'string' ? toNumber(v) : undefined)).filter((v): v is number => v !== undefined && Number.isFinite(v))
    } else if (raw.trendColumn !== undefined) {
      const [name, table] = tableOf(raw.table)
      const c = columnIndex(table, raw.trendColumn, `${path}.trendColumn`, name)
      trend = table.rows.map(r => toNumber(r[c]!)).filter((v): v is number => v !== undefined)
    }
    const target = typeof raw.target === 'number' && Number.isFinite(raw.target) ? raw.target : typeof raw.target === 'string' ? toNumber(raw.target) : undefined
    if (raw.target !== undefined && target === undefined) throw new DataArtifactError('"target" must be a number', `${path}.target`)

    const named = raw.variant ?? raw.style
    if (named !== undefined && !KPI_VARIANTS.includes(named as KpiVariant)) {
      throw new DataArtifactError(`unknown KPI variant ${JSON.stringify(named)} (use ${KPI_VARIANTS.join(', ')})`, `${path}.variant`)
    }
    const variant: KpiVariant = (named as KpiVariant | undefined) ?? (trend ? 'sparkline' : target !== undefined ? 'progress' : 'plain')
    if (variant === 'sparkline') {
      trend ??= columnValues
      if (!trend || trend.length < 2) throw new DataArtifactError('a sparkline KPI needs "trend" (two numbers or more, oldest first), or a "table" and "column" with two rows or more', path)
    }
    if (variant === 'progress') {
      if (target === undefined || target === 0) throw new DataArtifactError('a progress KPI needs a non-zero "target"', path)
      if (number === undefined) throw new DataArtifactError('a progress KPI needs a number as "value" (or a "table" and "column")', path)
    }
    trend = trend?.slice(-60)
    const progress = variant === 'progress' && target && number !== undefined ? Math.max(0, Math.min(1, number / target)) : undefined
    const targetLabel = target !== undefined ? str(raw.targetLabel, 60) ?? withKpiUnit(formatKpi(target), unit) : undefined
    // The value may carry its own magnitude ("186.5K"): the unit then keeps only its currency sign
    const shownUnit = kpiUnitFor(value, unit)
    return {
      kind: 'kpi', id, label, value, variant,
      ...(number !== undefined && { number }), ...(shownUnit && { unit: shownUnit }), ...(delta && { delta }), ...(tone && { tone }),
      ...(goodWhen && { goodWhen }), ...(sentiment && { sentiment }), ...(note && { note }),
      ...(trend && variant === 'sparkline' && { trend }),
      ...(target !== undefined && { target, targetLabel }), ...(progress !== undefined && { progress }),
      ...provenance,
    }
  }

  if (kind === 'table') {
    const [name, table] = tableOf(raw.table)
    const wanted = Array.isArray(raw.columns) ? raw.columns.map(c => columnIndex(table, c, `${path}.columns`, name)) : table.columns.map((_, i) => i)
    return {
      kind: 'table',
      id,
      ...(str(raw.title) && { title: str(raw.title)! }),
      table: { columns: wanted.map(i => table.columns[i]!), rows: table.rows.map(r => wanted.map(i => r[i]!)) },
      ...provenance,
    }
  }

  if (kind === 'chart') {
    const chartKind = chartKindOf(raw.chart ?? raw.chartType) ?? 'bar'
    let specRaw: Json
    let binding: string | undefined
    if (raw.table !== undefined) {
      const [name, table] = tableOf(raw.table)
      const x = columnIndex(table, raw.x, `${path}.x`, name)
      const ys = (Array.isArray(raw.y) ? raw.y : [raw.y]).map(y => columnIndex(table, y, `${path}.y`, name))
      const xValues = table.rows.map(r => r[x]!)
      specRaw = {
        ...raw,
        kind: chartKind,
        labels: xValues.map(String),
        ...(chartKind === 'scatter' && { x: xValues }),
        series: ys.map(y => ({ name: table.columns[y], values: table.rows.map(r => toNumber(r[y]!) ?? 0), color: isObject(raw.colors) ? raw.colors[table.columns[y]!] : undefined })),
        xLabel: raw.xLabel ?? table.columns[x],
      }
      binding = name
    } else if (typeof raw.series === 'string') {
      // A series only the data store will hold draws empty until a point is written
      const points = series[raw.series] ?? []
      specRaw = { ...raw, kind: chartKind, labels: points.map(p => p.t), series: [{ name: str(raw.seriesName) ?? raw.series, values: points.map(p => p.v) }] }
      binding = raw.series
    } else {
      specRaw = { ...raw, kind: chartKind }
    }
    let spec: ChartSpec
    try {
      spec = parseChartSpec(specRaw, path)
    } catch (error) {
      if (error instanceof ChartSpecError) throw new DataArtifactError(error.message)
      throw error
    }
    return { kind: 'chart', id, spec, table: chartTable(spec), ...(binding && { binding }), ...provenance }
  }

  throw new DataArtifactError(`unknown tile kind ${JSON.stringify(kind)} (use kpi, chart or table)`, path)
}

/** A point of the artifact's data store (`write_artifact_data`'s `appendSeries`): `t` in epoch ms. */
export interface StoreSeriesPoint {
  t: number
  v: number
}

/** What the data store holds for a `data` artifact (its `data/snapshot.json`), as far as a dashboard reads it. */
export interface DataStoreSeries {
  series?: Record<string, readonly StoreSeriesPoint[]>
}

/** A store point's label: the UTC date, with the time when it is not midnight ("2026-11-19", "2026-11-19 14:30"). */
export function storePointLabel(t: number): string {
  const date = new Date(t)
  if (Number.isNaN(date.getTime())) return String(t)
  const iso = date.toISOString()
  const time = iso.slice(11, 16)
  return time === '00:00' ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${time}`
}

/**
 * A content series with the store's points laid over it: a point whose label the content has
 * replaces its value, a new one is added after, so an open dashboard grows as points are written.
 */
function withStorePoints(points: DataSeriesPoint[], store: readonly StoreSeriesPoint[]): DataSeriesPoint[] {
  const merged = new Map(points.map(p => [p.t, p.v]))
  for (const point of store) {
    if (typeof point?.v !== 'number' || !Number.isFinite(point.v)) continue
    merged.set(storePointLabel(point.t), point.v)
  }
  return [...merged].map(([t, v]) => ({ t, v })).slice(-DATA_LIMITS.maxRows)
}

/**
 * Compiles a `data` artifact's content (its JSON, parsed), with the data store's series laid over
 * the content's when given. Throws `DataArtifactError` naming the path. A chart bound to a series
 * neither holds yet draws empty until `write_artifact_data` writes one.
 */
export function compileDataArtifact(raw: unknown, titleOverride?: string, store?: DataStoreSeries): CompiledDataArtifact {
  if (!isObject(raw)) throw new DataArtifactError('a data artifact must be a JSON object')
  const data = isObject(raw.data) ? raw.data : {}
  const tables: Record<string, DataTable> = {}
  const tablesRaw = isObject(data.tables) ? data.tables : {}
  const names = Object.keys(tablesRaw)
  if (names.length > DATA_LIMITS.maxTables) throw new DataArtifactError(`at most ${DATA_LIMITS.maxTables} tables`, 'data.tables')
  for (const name of names) tables[name] = parseDataTable(tablesRaw[name], `data.tables.${name}`)
  const series: Record<string, DataSeriesPoint[]> = {}
  if (isObject(data.series)) {
    for (const [name, points] of Object.entries(data.series)) {
      if (!Array.isArray(points)) throw new DataArtifactError('a series is an array of { "t", "v" } points', `data.series.${name}`)
      series[name] = points.filter(isObject).slice(-DATA_LIMITS.maxRows).map(p => ({ t: str(p.t ?? p.label ?? p.x, 100) ?? '', v: toNumber(cell(p.v ?? p.value ?? p.y)) ?? 0 }))
    }
  }
  if (store?.series && isObject(store.series)) {
    for (const [name, points] of Object.entries(store.series)) {
      if (Array.isArray(points)) series[name] = withStorePoints(series[name] ?? [], points)
    }
  }
  if (!Array.isArray(raw.tiles) || raw.tiles.length === 0) throw new DataArtifactError('"tiles" must be a non-empty array')
  if (raw.tiles.length > DATA_LIMITS.maxTiles) throw new DataArtifactError(`at most ${DATA_LIMITS.maxTiles} tiles`, 'tiles')
  const tiles = raw.tiles.map((tile, i) => compileTile(tile, i, tables, series))
  const description = str(raw.description, 500)
  const styleName = str(raw.style ?? raw.theme, 60)
  const style = styleName ? getDesignStyle(styleName)?.id : undefined
  const header = headerOf(raw)
  const brand = brandOf(raw.brand)
  return {
    title: titleOverride || str(raw.title) || 'Dashboard',
    ...(description && { description }),
    ...(style && { style }),
    ...(brand && { brand }),
    ...(styleName && !style && { unknownStyle: styleName }),
    ...(header && { header }),
    tiles,
    tables,
    series,
  }
}

const BRAND_ROLES = ['accent', 'paper', 'ink', 'muted', 'rule'] as const
/** A colour the renderer can read: hex, rgb() or hsl() (what a design system's tokens hold). */
const BRAND_COLOUR = /^(#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|(rgb|hsl)a?\([^()]{1,60}\))$/i

function brandColour(value: unknown): string | undefined {
  return typeof value === 'string' && BRAND_COLOUR.test(value.trim()) ? value.trim() : undefined
}

function brandColours(raw: unknown): DashboardBrandColours {
  const out: DashboardBrandColours = {}
  if (!isObject(raw)) return out
  for (const role of BRAND_ROLES) {
    const colour = brandColour(raw[role])
    if (colour) out[role] = colour
  }
  return out
}

/** A radius in px from a number, `"8px"` or `"0.5rem"` (16 px a rem), 0 to 48. */
function brandRadius(value: unknown): number | undefined {
  const text = typeof value === 'number' ? `${value}px` : typeof value === 'string' ? value.trim() : ''
  const m = /^(\d+(?:\.\d+)?)(px|rem)?$/.exec(text)
  if (!m) return undefined
  const px = Number(m[1]) * (m[2] === 'rem' ? 16 : 1)
  return px <= 48 ? Math.round(px * 10) / 10 : undefined
}

/** The `brand` the app added (or the agent copied); nothing when it holds nothing usable. */
export function brandOf(raw: unknown): DashboardBrand | undefined {
  if (!isObject(raw)) return undefined
  const light = brandColours(raw.light)
  const dark = brandColours(raw.dark)
  const colors = (Array.isArray(raw.colors) ? raw.colors : []).map(brandColour).filter((c): c is string => !!c).slice(0, 8)
  const fonts: DashboardBrand['fonts'] = {}
  if (isObject(raw.fonts)) {
    for (const role of ['display', 'text'] as const) {
      const family = raw.fonts[role]
      if (typeof family === 'string' && DESIGN_KIT_FONT_FILES[family]) fonts[role] = family
    }
  }
  const radius = brandRadius(raw.radius)
  const name = str(raw.name, 80)
  if (Object.keys(light).length + Object.keys(dark).length + colors.length + Object.keys(fonts).length === 0 && radius === undefined) return undefined
  return { ...(name && { name }), light, dark, colors, fonts, ...(radius !== undefined && { radius }) }
}

/** The header band's fields, at the top level or under `"header"`; nothing when none is given. */
function headerOf(raw: Json): DashboardHeader | undefined {
  const from = isObject(raw.header) ? { ...raw, ...raw.header } : raw
  const kicker = str(from.kicker ?? from.eyebrow, 60)
  const period = str(from.period, 60)
  const asOf = typeof from.asOf === 'string' && !Number.isNaN(Date.parse(from.asOf)) ? from.asOf : typeof from.updated === 'string' && !Number.isNaN(Date.parse(from.updated)) ? from.updated : undefined
  if (!kicker && !period && !asOf) return undefined
  return { ...(kicker && { kicker }), ...(period && { period }), ...(asOf && { asOf }) }
}

/** Tiles as the dashboard lays them out: consecutive KPIs share a row, every other tile its own place. */
export function dashboardRows(tiles: readonly CompiledTile[]): CompiledTile[][] {
  const rows: CompiledTile[][] = []
  for (const tile of tiles) {
    const last = rows[rows.length - 1]
    if (tile.kind === 'kpi' && last && last[0]!.kind === 'kpi') last.push(tile)
    else rows.push([tile])
  }
  return rows
}

// ── Dashboard rules ──────────────────────────────────────────────────────────

export type DashboardRule = 'kpis' | 'chart-title' | 'takeaway' | 'series' | 'axes' | 'style' | 'figures'

export interface DashboardFinding {
  rule: DashboardRule
  /** The tile's id (`"id"` in the content, else `tile-<n>`) */
  tileId?: string
  message: string
}

/**
 * The Dashboard type's rules. `request` is what the person asked for (their message): a figure it
 * gives that no tile, chart or table shows is a finding (ART-62, #304: a live run dropped "3.2%"
 * from "conversion rate 3.2%"), as advice, never a refusal.
 */
export function checkDashboard(compiled: CompiledDataArtifact, request?: string): DashboardFinding[] {
  const findings: DashboardFinding[] = []
  if (compiled.unknownStyle) {
    findings.push({ rule: 'style', message: `No design style is called ${JSON.stringify(compiled.unknownStyle)}, so the dashboard is drawn in the app's own look: use one of ${DESIGN_STYLE_IDS.join(', ')}.` })
  }
  for (const row of dashboardRows(compiled.tiles)) {
    if (row[0]!.kind === 'kpi' && row.length > DASHBOARD_MAX_KPIS_IN_ROW) {
      findings.push({
        rule: 'kpis',
        tileId: row[DASHBOARD_MAX_KPIS_IN_ROW]!.id,
        message: `${row.length} KPIs in one row (${row.map(t => t.id).join(', ')}); a row holds at most ${DASHBOARD_MAX_KPIS_IN_ROW}: keep the ones that matter, or put a chart or table between the rows.`,
      })
    }
  }
  for (const tile of compiled.tiles) {
    if (tile.kind !== 'chart') continue
    const { spec } = tile
    const name = spec.title ? `"${spec.title}"` : tile.id
    if (!spec.title) findings.push({ rule: 'chart-title', tileId: tile.id, message: `Chart ${tile.id} has no title: name what it shows.` })
    if (!spec.takeaway) findings.push({ rule: 'takeaway', tileId: tile.id, message: `Chart ${name} has no takeaway: add one sentence with what the reader should see in it.` })
    if (spec.series.length > CHART_MAX_SERIES) {
      findings.push({ rule: 'series', tileId: tile.id, message: `Chart ${name} has ${spec.series.length} series; a chart shows at most ${CHART_MAX_SERIES}: keep the largest and group the rest as "Other", or split it into small multiples.` })
    }
    if (!isRadial(spec.kind) && (!spec.xLabel || !spec.yLabel)) {
      const missing = [!spec.xLabel && 'x', !spec.yLabel && 'y'].filter(Boolean).join(' and ')
      findings.push({ rule: 'axes', tileId: tile.id, message: `Chart ${name} has no ${missing} axis title: label each axis with what it measures and its unit (xLabel, yLabel).` })
    }
  }
  const missing = request ? missingRequestFigures(request, compiled) : []
  if (missing.length > 0) {
    const list = missing.map(f => `"${f}"`).join(', ')
    findings.push({
      rule: 'figures',
      message: `The request gives ${list}, but no KPI, chart or table shows ${missing.length === 1 ? 'it' : 'them'}: add each figure the person gave where it belongs (a KPI, a table row, a chart point), as given.`,
    })
  }
  return findings
}

// ── Figures the person gave ──────────────────────────────────────────────────

/** A figure in the person's words: a currency, a percentage, a decimal, a thousands separator, a magnitude, or 3+ digits. */
const FIGURE = /(?<![\w.,])([$£€¥₹]\s?)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?:\s?(%|thousand\b|million\b|billion\b|trillion\b|bn\b|mn\b|[kKmMbB](?![a-zA-Z])))?/gi

export interface RequestFigure {
  /** As the person wrote it ("12,480", "3.2%", "$46", "2.4M") */
  text: string
  /** The values a dashboard may show it as (3.2% is 3.2 or 0.032; 2.4M is 2.4 or 2,400,000) */
  values: number[]
}

/**
 * The figures a request gives, in order, each once. Plain small whole numbers ("6 slides", "30
 * days", "14 March") and bare years are left out: they are rarely data.
 */
export function requestFigures(text: string): RequestFigure[] {
  const out: RequestFigure[] = []
  const seen = new Set<string>()
  for (const m of text.matchAll(FIGURE)) {
    const [whole, currency, digits, fraction, suffix] = m
    const base = Number(`${digits!.replace(/,/g, '')}${fraction ?? ''}`)
    if (!Number.isFinite(base)) continue
    const separated = digits!.includes(',')
    const plain = !currency && !fraction && !suffix && !separated
    if (plain && (digits!.length < 3 || (base >= 1900 && base <= 2100))) continue
    const figure = whole.trim()
    if (seen.has(figure)) continue
    seen.add(figure)
    const values = [base]
    if (suffix === '%') values.push(base / 100)
    // "4.5 million" is 4.5 or 4,500,000, as "4.5M" is
    const magnitude = suffix ? ({ k: 1e3, m: 1e6, b: 1e9, thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12, bn: 1e9, mn: 1e6 } as Record<string, number>)[suffix.toLowerCase()] : undefined
    if (magnitude) values.push(base * magnitude)
    out.push({ text: figure, values })
  }
  return out
}

/** Every number a dashboard shows: KPI values, deltas, notes, trends and targets, chart points and labels, table cells, titles. */
export function dashboardShownNumbers(compiled: CompiledDataArtifact): number[] {
  const words: string[] = [compiled.title, compiled.description ?? '']
  const numbers: number[] = []
  const cell = (v: unknown) => {
    if (typeof v === 'number') numbers.push(v)
    else if (typeof v === 'string') words.push(v)
  }
  for (const tile of compiled.tiles) {
    if (tile.kind === 'kpi') {
      ;[tile.label, tile.value, tile.delta, tile.note, tile.targetLabel].forEach(cell)
      ;[tile.number, tile.target, ...(tile.trend ?? [])].forEach(cell)
    } else if (tile.kind === 'chart') {
      ;[tile.spec.title, tile.spec.takeaway, ...tile.spec.labels].forEach(cell)
      for (const series of tile.spec.series) series.values.forEach(cell)
      ;(tile.spec.x ?? []).forEach(cell)
      for (const row of tile.table.rows) row.forEach(cell)
    } else {
      cell(tile.title)
      for (const row of tile.table.rows) row.forEach(cell)
    }
  }
  for (const word of words) {
    for (const figure of requestFigures(word)) numbers.push(...figure.values)
    // Plain numbers in text count too ("up 12 points", a year in a label)
    for (const m of word.matchAll(/\d+(?:\.\d+)?/g)) numbers.push(Number(m[0]))
  }
  return numbers
}

const sameNumber = (a: number, b: number) => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-9

/** The figures of `request` no tile, chart or table of the dashboard shows (as written in the request). */
export function missingRequestFigures(request: string, compiled: CompiledDataArtifact): string[] {
  const shown = dashboardShownNumbers(compiled)
  return requestFigures(request)
    .filter(figure => !figure.values.some(v => shown.some(s => sameNumber(s, v))))
    .map(figure => figure.text)
}

/** What the agent is told with the version. */
export function dashboardCheckText(version: number, compiled: CompiledDataArtifact, findings: readonly DashboardFinding[], options: { fixPass?: boolean } = {}): string {
  const counts = { kpi: 0, chart: 0, table: 0 }
  for (const tile of compiled.tiles) counts[tile.kind]++
  const summary = `${counts.kpi} KPIs, ${counts.chart} charts, ${counts.table} tables`
  if (findings.length === 0) return `Dashboard check of version ${version}: ${summary}, no findings. Do not check the dashboard further unless the person asks.`
  const lines = findings.map(f => `- [${f.rule}${f.tileId ? ` ${f.tileId}` : ''}] ${f.message}`).join('\n')
  const count = `${findings.length} finding${findings.length === 1 ? '' : 's'}`
  // A fix pass's own findings stay: a check that asked again would chain versions made only to pass it
  if (options.fixPass) return `Dashboard check of version ${version} (${summary}): ${count}. The version is saved.\n${lines}\nThese findings stay on this fix pass: tell the person about them in one line instead of another update.`
  return `Dashboard check of version ${version} (${summary}): ${count}. The version is saved; fix these in one update:\n${lines}`
}

/** Appends points to a data-store series (what `write_artifact_data` does to a `data` artifact), keeping the newest `max`. */
export function appendSeriesPoints(content: unknown, name: string, points: readonly DataSeriesPoint[], max: number = DATA_LIMITS.maxRows): Json {
  if (!isObject(content)) throw new DataArtifactError('a data artifact must be a JSON object')
  const data = isObject(content.data) ? content.data : {}
  const all = isObject(data.series) ? data.series : {}
  const existing = Array.isArray(all[name]) ? (all[name] as unknown[]) : []
  return { ...content, data: { ...data, series: { ...all, [name]: [...existing, ...points].slice(-max) } } }
}

/**
 * What a dashboard's exports have to write (ART-36): PNG and SVG write a file per chart, CSV a file
 * per table (its named tables, else its table tiles), as the export builds them. A dashboard with
 * KPIs and a table but no chart has no PNG or SVG to give, so the Export menus leave those out
 * (parity audit, 25 Nov 2026: Export offered PNG, which failed with "has no chart to export").
 * Undefined when the content cannot be read: the export itself then says why.
 */
export function dataExportParts(content: string, store?: DataStoreSeries): { charts: number; tables: number } | undefined {
  let compiled: CompiledDataArtifact
  try {
    compiled = compileDataArtifact(JSON.parse(content) as unknown, undefined, store)
  } catch {
    return undefined
  }
  const charts = compiled.tiles.filter(tile => tile.kind === 'chart').length
  const named = Object.keys(compiled.tables).length
  const tables = named > 0 ? named : compiled.tiles.filter(tile => tile.kind === 'table').length
  return { charts, tables }
}

/** Whether a dashboard export in `format` has anything to write; true when the content cannot be read. */
export function dataExportHasParts(content: string, format: string, store?: DataStoreSeries): boolean {
  const parts = dataExportParts(content, store)
  if (!parts) return true
  if (format === 'png' || format === 'svg') return parts.charts > 0
  if (format === 'csv') return parts.tables > 0
  return true
}
