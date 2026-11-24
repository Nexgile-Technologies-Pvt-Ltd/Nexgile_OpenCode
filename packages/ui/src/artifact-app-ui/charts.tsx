/**
 * Charts for app artifacts (ART-69, #311): line, bar, area and pie charts over Recharts (kit:app/
 * recharts.mjs), coloured by the design style. Series take `--chart-1` … `--chart-8` in turn, the grid
 * and axes `--rule` and `--ink-muted`, so a chart follows the style and the light or dark theme with no
 * colour of its own. Hovering, or the arrow keys once the chart has focus, shows each point's values.
 * A table of the same numbers is in the page for screen readers.
 */
import type { ReactNode } from 'react'
import {
  Area,
  AreaChart as RechartsAreaChart,
  Bar,
  BarChart as RechartsBarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart as RechartsLineChart,
  Pie,
  PieChart as RechartsPieChart,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { cx, seriesColor } from './internal'

/** One series of a chart: the field it reads, its name in the legend and tip, and a colour if not the style's next. */
export interface ChartSeries {
  key: string
  label?: string
  /** A CSS colour; the style's chart colours in turn otherwise. Prefer those: they follow the theme. */
  color?: string
}

/** What every chart takes. */
export interface ChartBaseProps {
  /** Says what the chart shows, for screen readers: `Monthly revenue, 2025`. */
  label: string
  /** A line under the chart: the source, the unit. */
  caption?: ReactNode
  /** Height in px; 280 by default. */
  height?: number
  /** The key of colours under the chart; shown when there is more than one series (or slice). */
  legend?: boolean
  /** How values are written in the tip, the axis and the table: `v => "$" + v`. */
  valueFormat?: (value: number) => string
  className?: string
}

export interface CartesianChartProps<Row> extends ChartBaseProps {
  data: Row[]
  /** The field along the horizontal axis: a month, a name. */
  x: keyof Row & string
  /** The fields drawn, each a series. */
  series: Array<ChartSeries | (keyof Row & string)>
  /** How the x values are written. */
  xFormat?: (value: unknown) => string
  /** Lines of the grid behind the series; on by default. */
  grid?: boolean
}

export interface LineChartProps<Row> extends CartesianChartProps<Row> {
  /** A dot on every point (a few points); off by default. */
  dots?: boolean
}

export interface BarChartProps<Row> extends CartesianChartProps<Row> {
  /** Series stacked in one bar instead of side by side. */
  stacked?: boolean
  /** `vertical` lays the bars along the vertical axis, for long names. */
  layout?: 'horizontal' | 'vertical'
}

export interface AreaChartProps<Row> extends CartesianChartProps<Row> {
  stacked?: boolean
}

export interface PieChartProps<Row> extends ChartBaseProps {
  data: Row[]
  /** The field naming each slice. */
  nameKey: keyof Row & string
  /** The field with each slice's value. */
  valueKey: keyof Row & string
  /** A ring instead of a full pie. */
  donut?: boolean
}

interface Resolved {
  key: string
  label: string
  color: string
}

const resolveSeries = (series: Array<ChartSeries | string>): Resolved[] =>
  series.map((item, index) => {
    const one = typeof item === 'string' ? { key: item } : item
    return { key: one.key, label: one.label ?? one.key, color: one.color ?? seriesColor(index) }
  })

const plain = new Intl.NumberFormat()
const formatWith = (format: ((value: number) => string) | undefined) => (value: unknown) =>
  typeof value === 'number' ? (format ? format(value) : plain.format(value)) : value === undefined || value === null ? '' : String(value)

const AXIS_TICK = { fill: 'var(--ink-muted)', fontSize: 12 }
const AXIS_LINE = { stroke: 'var(--rule)' }

interface TipEntry {
  name?: unknown
  value?: unknown
  color?: string
  dataKey?: unknown
  payload?: { fill?: string }
}

/** The tip shown over a hovered point: its label and each series' value, in the style's colours. */
function ChartTip({ active, payload, label, format, labelFormat }: { active?: boolean; payload?: readonly TipEntry[]; label?: unknown; format: (value: unknown) => string; labelFormat?: (value: unknown) => string }) {
  if (!active || !payload || payload.length === 0) return null
  const heading = label === undefined || label === '' ? undefined : labelFormat ? labelFormat(label) : String(label)
  return (
    <div className="ui-chart-tip">
      {heading !== undefined ? <p>{heading}</p> : null}
      <ul>
        {payload.map((entry, index) => (
          <li key={`${String(entry.dataKey ?? entry.name)}-${index}`} style={{ ['--swatch' as string]: entry.color ?? entry.payload?.fill }}>
            <span>{String(entry.name ?? entry.dataKey ?? '')}</span>
            <strong>{format(entry.value)}</strong>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Legend({ items }: { items: Array<{ label: string; color: string }> }) {
  return (
    <ul className="ui-legend">
      {items.map(item => (
        <li key={item.label} style={{ ['--swatch' as string]: item.color }}>
          {item.label}
        </li>
      ))}
    </ul>
  )
}

/** The numbers as a table, for screen readers (the drawing says nothing to them). */
function DataTable({ label, columns, rows }: { label: string; columns: string[]; rows: string[][] }) {
  return (
    <table className="ui-visually-hidden">
      <caption>{label}</caption>
      <thead>
        <tr>
          {columns.map(column => (
            <th key={column} scope="col">
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={index}>
            {row.map((cell, at) => (at === 0 ? <th key={at} scope="row">{cell}</th> : <td key={at}>{cell}</td>))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Figure({ label, caption, height, legend, className, children, table }: { label: string; caption?: ReactNode; height: number; legend?: Array<{ label: string; color: string }>; className?: string; children: ReactNode; table: ReactNode }) {
  return (
    <figure className={cx('ui-figure', className)} aria-label={label}>
      <div className="ui-chart" style={{ ['--chart-height' as string]: `${height}px` }}>
        {children}
      </div>
      {legend ? <Legend items={legend} /> : null}
      {caption !== undefined ? <figcaption>{caption}</figcaption> : null}
      {table}
    </figure>
  )
}

type Kind = 'line' | 'bar' | 'area'

function Cartesian<Row>({ kind, props, dots, stacked, layout }: { kind: Kind; props: CartesianChartProps<Row>; dots?: boolean; stacked?: boolean; layout?: 'horizontal' | 'vertical' }) {
  const { data, x, series, label, caption, height = 280, legend, valueFormat, xFormat, grid = true, className } = props
  const resolved = resolveSeries(series)
  const format = formatWith(valueFormat)
  const xText = (value: unknown) => (xFormat ? xFormat(value) : String(value ?? ''))
  const vertical = kind === 'bar' && layout === 'vertical'
  const Chart = kind === 'line' ? RechartsLineChart : kind === 'bar' ? RechartsBarChart : RechartsAreaChart
  const categoryAxis = { dataKey: x as string, tick: AXIS_TICK, axisLine: AXIS_LINE, tickLine: false, tickFormatter: xText, minTickGap: 12 }
  const valueAxis = { tick: AXIS_TICK, axisLine: false, tickLine: false, tickFormatter: (value: unknown) => format(value), width: 56 }
  const showLegend = legend ?? resolved.length > 1
  return (
    <Figure
      label={label}
      caption={caption}
      height={height}
      className={className}
      legend={showLegend ? resolved : undefined}
      table={<DataTable label={label} columns={[x, ...resolved.map(item => item.label)]} rows={data.map(row => [xText((row as Record<string, unknown>)[x]), ...resolved.map(item => format((row as Record<string, unknown>)[item.key]))])} />}
    >
      <Chart data={data as unknown as Array<Record<string, unknown>>} layout={vertical ? 'vertical' : 'horizontal'} responsive style={{ width: '100%', height: '100%' }} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} title={label}>
        {grid ? <CartesianGrid stroke="var(--rule)" strokeDasharray="3 3" vertical={vertical} horizontal={!vertical} /> : null}
        {vertical ? <XAxis type="number" {...valueAxis} /> : <XAxis {...categoryAxis} />}
        {vertical ? <YAxis type="category" {...categoryAxis} width={96} /> : <YAxis {...valueAxis} />}
        <RechartsTooltip
          content={tip => <ChartTip active={tip.active} payload={tip.payload as readonly TipEntry[] | undefined} label={tip.label} format={format} labelFormat={xText} />}
          cursor={kind === 'bar' ? { fill: 'var(--well)' } : { stroke: 'var(--rule)', strokeWidth: 1 }}
          isAnimationActive={false}
        />
        {resolved.map(item =>
          kind === 'line' ? (
            <Line
              key={item.key}
              type="monotone"
              dataKey={item.key}
              name={item.label}
              stroke={item.color}
              strokeWidth={2.25}
              dot={dots ? { r: 3, fill: 'var(--surface)', stroke: item.color, strokeWidth: 2 } : false}
              activeDot={{ r: 5, fill: item.color, stroke: 'var(--surface)', strokeWidth: 2 }}
              isAnimationActive={false}
            />
          ) : kind === 'bar' ? (
            <Bar key={item.key} dataKey={item.key} name={item.label} fill={item.color} stackId={stacked ? 'stack' : undefined} radius={stacked ? 0 : vertical ? [0, 4, 4, 0] : [4, 4, 0, 0]} maxBarSize={48} isAnimationActive={false} />
          ) : (
            <Area
              key={item.key}
              type="monotone"
              dataKey={item.key}
              name={item.label}
              stroke={item.color}
              strokeWidth={2}
              fill={item.color}
              fillOpacity={0.16}
              stackId={stacked ? 'stack' : undefined}
              activeDot={{ r: 5, fill: item.color, stroke: 'var(--surface)', strokeWidth: 2 }}
              isAnimationActive={false}
            />
          ),
        )}
      </Chart>
    </Figure>
  )
}

/** A line per series over a category or time axis: a trend. */
export function LineChart<Row>({ dots, ...props }: LineChartProps<Row>) {
  return <Cartesian kind="line" props={props} dots={dots} />
}

/** A bar per category, a bar per series in each (or stacked): a comparison. */
export function BarChart<Row>({ stacked, layout, ...props }: BarChartProps<Row>) {
  return <Cartesian kind="bar" props={props} stacked={stacked} layout={layout} />
}

/** Filled lines: a volume over time, or parts of a whole over time when stacked. */
export function AreaChart<Row>({ stacked, ...props }: AreaChartProps<Row>) {
  return <Cartesian kind="area" props={props} stacked={stacked} />
}

/** Slices of a whole; keep to a few (eight colours, then they repeat). */
export function PieChart<Row>({ data, nameKey, valueKey, donut, label, caption, height = 280, legend = true, valueFormat, className }: PieChartProps<Row>) {
  const format = formatWith(valueFormat)
  const slices = data.map((row, index) => ({ label: String((row as Record<string, unknown>)[nameKey] ?? ''), color: seriesColor(index) }))
  return (
    <Figure
      label={label}
      caption={caption}
      height={height}
      className={className}
      legend={legend ? slices : undefined}
      table={<DataTable label={label} columns={[nameKey, valueKey]} rows={data.map(row => [String((row as Record<string, unknown>)[nameKey] ?? ''), format((row as Record<string, unknown>)[valueKey])])} />}
    >
      <RechartsPieChart responsive style={{ width: '100%', height: '100%' }} title={label}>
        <RechartsTooltip content={tip => <ChartTip active={tip.active} payload={tip.payload as readonly TipEntry[] | undefined} format={format} />} isAnimationActive={false} />
        <Pie data={data as unknown as Array<Record<string, unknown>>} dataKey={valueKey} nameKey={nameKey} innerRadius={donut ? '58%' : 0} outerRadius="88%" paddingAngle={donut ? 2 : 0} stroke="var(--surface)" strokeWidth={2} isAnimationActive={false}>
          {slices.map((slice, index) => (
            <Cell key={`${slice.label}-${index}`} fill={slice.color} />
          ))}
        </Pie>
      </RechartsPieChart>
    </Figure>
  )
}
