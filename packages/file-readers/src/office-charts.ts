/**
 * Charts of Office files: those of DrawingML (ECMA-376 21.2), and the kinds of 2016, such as a waterfall, which stand in a format of their own (MS-ODRAWXML 2.24). The file keeps the numbers
 * that a chart was drawn from, so a chart reads as its title and a table. Nobody looks at the picture: what somebody has written by hand on a point, the line of a trend and the colours are not
 * in the text.
 */
import { shownNumber } from '@nexgile/sheet-cells'
import type { FileBytes } from './bytes.ts'
import { htmlToMarkdown } from './html-markdown.ts'
import { withoutMarks } from './marks.ts'
import { decoderOf, readPart, relationshipId, type Relationship } from './office-package.ts'
import { escapeHtml } from './pptx-text.ts'
import { attribute, child, children, descendants, parseXml, type XmlElement } from './xml.ts'

/** Points of one chart that are in the text; the text says how many there are. */
const MOST_POINTS = 500
const CHART_MAX_BYTES = 32 * 1024 * 1024
/** In the folder of Excel, PowerPoint or Word; the styles and colours of a chart stand beside it. */
const CHART_PART = /^(?:xl|ppt|word)\/charts\/chart(?:Ex)?\d*\.xml$/i

const KINDS: Readonly<Record<string, string>> = {
  barChart: 'bars', bar3DChart: 'bars', lineChart: 'lines', line3DChart: 'lines', pieChart: 'pie', pie3DChart: 'pie', ofPieChart: 'pie', doughnutChart: 'ring', areaChart: 'areas', area3DChart: 'areas',
  scatterChart: 'points', bubbleChart: 'bubbles', radarChart: 'net', stockChart: 'prices of a stock', surfaceChart: 'surface', surface3DChart: 'surface',
  waterfall: 'waterfall', treemap: 'areas in a box', sunburst: 'rings', boxWhisker: 'boxes', clusteredColumn: 'bars of how often', funnel: 'funnel', regionMap: 'map',
}

interface Points {
  /** What is shown, by the place of the point. */
  shown: Map<number, string>
  count: number
  /** The cells they come from, as a formula has them. */
  from: string
}
const NO_POINTS: Points = { shown: new Map(), count: 0, from: '' }

interface Series {
  name: string
  kind: string
  by: Points
  values: Points
  sizes: Points
}

interface Chart {
  title: string
  /** What stands under the points, and beside the numbers. */
  across: string
  beside: string
  series: Series[]
}

/** `[1]Rates!$B$2`, `'C:\Files\[fees.xlsx]Rates'!$B$2` */
const IN_OTHER_FILE = /^[^!]*\[[^\]]+\][^!]*!/

const isOn = (value: string): boolean => value === '1' || value === 'true'
const inOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The words of a title, an axis or a name: written there, or kept from a cell. Without them, the cell. */
function wordsIn(el: XmlElement | null): string {
  if (!el) return ''
  const inside = descendants(el)
  const named = (name: string): string[] => inside.filter(({ localName }) => localName === name).map((part) => part.textContent ?? '')
  const written = inside.filter(({ localName }) => localName === 'p').map((line) => descendants(line).filter(({ localName }) => localName === 't').map((t) => t.textContent ?? '').join(''))
  return [written, named('v'), named('f')].map((lines) => inOneLine(lines.join(' '))).find((words) => words !== '') ?? ''
}

function numberText(value: string, code: string, since1904: boolean): string {
  const number = Number(value)
  if (value.trim() === '' || !Number.isFinite(number)) return value
  const { text } = shownNumber(number, { id: 0, code }, since1904)
  // a format that shows no number hides the label, and the bar is there all the same
  return text.endsWith(' (hidden)') ? shownNumber(number, undefined).text : text
}

/** The points of one level; of names in several rows, such as the year and its months, the outer ones stand in front. */
function joined(levels: ReadonlyArray<Map<number, string>>, count: number): Map<number, string> {
  const [inner = new Map<number, string>(), ...outer] = levels
  if (outer.length === 0) return inner
  // a name is written once, and counts until the next one of its level or of a level around it
  const at: string[] = outer.map(() => '')
  return new Map(
    Array.from({ length: Math.min(count, MOST_POINTS) }, (_, place): [number, string] => {
      for (let level = outer.length - 1; level >= 0; level--) {
        const name = outer[level]!.get(place)
        if (name !== undefined) at.fill('', 0, level).splice(level, 1, name)
      }
      return [place, [...at.toReversed(), inner.get(place) ?? ''].filter((name) => name !== '').join(', ')]
    }).filter(([, name]) => name !== ''),
  )
}

const pointsOf = (holder: XmlElement, text: (point: XmlElement) => string): Map<number, string> =>
  new Map(children(holder).filter(({ localName }) => localName === 'pt').map((point) => [Number(attribute(point, 'idx')), inOneLine(text(point))]))
/** As many as the file says, or as there are. */
const countOf = (count: string, levels: ReadonlyArray<Map<number, string>>): number => levels.flatMap((level) => [...level.keys()]).reduce((most, place) => Math.max(most, place + 1), Number(count) || 0)

/** `c:cat`, `c:val` and their like. */
function pointsIn(el: XmlElement | null, since1904: boolean): Points {
  if (!el) return NO_POINTS
  const source = ['numRef', 'strRef', 'multiLvlStrRef'].map((name) => child(el, name)).find((ref) => ref !== null) ?? el
  const kept = children(source).find(({ localName }) => /(?:Cache|Lit)$/.test(localName))
  const from = child(source, 'f')?.textContent?.trim() ?? ''
  if (!kept) return { ...NO_POINTS, from }
  const format = child(kept, 'formatCode')?.textContent || 'General'
  const isNumber = kept.localName.startsWith('num')
  const text = (point: XmlElement): string => {
    const value = child(point, 'v')?.textContent ?? ''
    return isNumber ? numberText(value, attribute(point, 'formatCode') || format, since1904) : value
  }
  const rows = children(kept).filter(({ localName }) => localName === 'lvl')
  const levels = (rows.length > 0 ? rows : [kept]).map((row) => pointsOf(row, text))
  const count = countOf(attribute(child(kept, 'ptCount'), 'val'), levels)
  return { shown: joined(levels, count), count, from }
}

/** `cx:strDim` and `cx:numDim`. */
function dimension(el: XmlElement | undefined): Points {
  if (!el) return NO_POINTS
  const rows = children(el).filter(({ localName }) => localName === 'lvl')
  const levels = rows.map((row) => pointsOf(row, (point) => (el.localName === 'numDim' ? numberText(point.textContent ?? '', attribute(row, 'formatCode') || 'General', false) : (point.textContent ?? ''))))
  const count = countOf(attribute(rows[0], 'ptCount'), levels)
  return { shown: joined(levels, count), count, from: child(el, 'f')?.textContent?.trim() ?? '' }
}

/** The numbers of the newer kinds stand before the chart, and its series name them. */
function newerSeries(space: XmlElement, plot: XmlElement | null): Series[] {
  const data = new Map(children(child(space, 'chartData')).filter(({ localName }) => localName === 'data').map((one) => [attribute(one, 'id'), children(one)]))
  return children(child(plot, 'plotAreaRegion')).flatMap((series): Series[] => {
    const kind = KINDS[attribute(series, 'layoutId')]
    if (series.localName !== 'series' || kind === undefined || isOn(attribute(series, 'hidden'))) return []
    const all = data.get(attribute(child(series, 'dataId'), 'val')) ?? []
    const of = (name: string, ...types: string[]): Points => dimension(all.find((one) => one.localName === name && types.includes(attribute(one, 'type'))))
    return [{ name: wordsIn(child(series, 'tx')), kind, by: of('strDim', 'cat'), values: of('numDim', 'val', 'size', 'colorVal'), sizes: NO_POINTS }]
  })
}

const olderSeries = (plot: XmlElement | null, since1904: boolean): Series[] =>
  children(plot).flatMap((group) => {
    const kind = KINDS[group.localName]
    return kind === undefined ? [] : children(group).filter(({ localName }) => localName === 'ser').map((series): Series => ({
      name: wordsIn(child(series, 'tx')),
      kind,
      by: pointsIn(child(series, 'cat') ?? child(series, 'xVal'), since1904),
      values: pointsIn(child(series, 'val') ?? child(series, 'yVal'), since1904),
      sizes: pointsIn(child(series, 'bubbleSize'), since1904),
    }))
  })

const isNamesAxis = ({ localName }: XmlElement): boolean => localName === 'catAx' || localName === 'dateAx'
const isUnder = (axis: XmlElement): boolean => ['b', 't'].includes(attribute(child(axis, 'axPos'), 'val'))

function chartOf(xml: string): Chart {
  const space = parseXml(withoutMarks(xml)).documentElement
  const chart = child(space, 'chart')
  const plot = child(chart, 'plotArea')
  const series = child(space, 'chartData') ? newerSeries(space, plot) : olderSeries(plot, isOn(attribute(child(space, 'date1904'), 'val')))
  const axes = children(plot).filter(({ localName }) => /^(?:cat|date|val|ser)Ax$/.test(localName))
  const across = axes.find(isNamesAxis) ?? axes.find(isUnder)
  const titleOf = (axis: XmlElement | undefined): string => (axis && !isOn(attribute(child(axis, 'delete'), 'val')) ? wordsIn(child(axis, 'title')) : '')
  return { title: wordsIn(child(chart, 'title')), across: titleOf(across), beside: axes.filter((axis) => axis !== across).map(titleOf).filter((words) => words !== '').join(', '), series }
}

/** The line above the numbers. */
const lineOf = ({ title, beside, series }: Chart): string => `Chart${title === '' ? '' : ` "${title}"`} (${[...new Set(series.map(({ kind }) => kind))].join(' and ')}${beside === '' ? '' : `; ${beside}`})`
const rowHtml = (cells: readonly string[], name: 'th' | 'td'): string => `<tr>${cells.map((cell) => `<${name}>${escapeHtml(cell)}</${name}>`).join('')}</tr>`
const isSame = (one: Points, other: Points): boolean => one.shown.size === other.shown.size && one.shown.entries().every(([place, name]) => other.shown.get(place) === name)

/** The chart as its title and the tables of its numbers, as HTML: series whose points have the same names share one. */
function inTables(chart: Chart): string {
  const { across, series } = chart
  const tables: Series[][] = []
  for (const one of series) {
    const same = tables.find(([first]) => one.sizes.shown.size === 0 && first!.sizes.shown.size === 0 && isSame(first!.by, one.by))
    if (same) same.push(one)
    else tables.push([one])
  }
  const lengthOf = (table: Series[]): number => Math.max(...table.flatMap(({ by, values }) => [by.count, values.count]))
  const all = tables.reduce((sum, table) => sum + lengthOf(table), 0)
  let left = MOST_POINTS
  const written = tables.map((table) => {
    const [{ by, sizes }] = table as [Series, ...Series[]]
    const length = Math.min(lengthOf(table), left)
    left -= length
    const places = Array.from({ length }, (_, place) => place).filter((place) => table.some(({ values }) => values.shown.has(place)))
    if (places.length === 0) return ''
    const names = table.map((one) => one.name || (series.length === 1 ? 'Value' : `Series ${series.indexOf(one) + 1}`))
    const hasSizes = sizes.shown.size > 0
    const rows = places.map((place) => rowHtml([by.shown.get(place) ?? String(place + 1), ...table.map(({ values }) => values.shown.get(place) ?? ''), ...(hasSizes ? [sizes.shown.get(place) ?? ''] : [])], 'td'))
    return `<table><thead>${rowHtml([across, ...names, ...(hasSizes ? ['Size'] : [])], 'th')}</thead><tbody>${rows.join('')}</tbody></table>`
  })
  const more = all > MOST_POINTS ? `, the first ${MOST_POINTS} of ${all.toLocaleString('en-US')} points` : ''
  return `<p>${escapeHtml(`${lineOf(chart)}${more}:`)}</p>${written.join('')}`
}

const hasNumbers = ({ series }: Chart): boolean => series.some(({ values }) => values.shown.size > 0)

/** Null for a chart that cannot be read: it is not worth the file around it. */
function readChart(bytes: Uint8Array | null): Chart | null {
  if (!bytes) return null
  try {
    return chartOf(decoderOf(bytes).decode(bytes))
  } catch {
    return null
  }
}

/** The element of a drawing that leads to a chart. */
const isChart = ({ localName, namespaceURI }: XmlElement): boolean => localName === 'chart' && /\/chart(?:ex)?$/.test(namespaceURI ?? '')
export const hasChart = (el: XmlElement): boolean => descendants(el).some(isChart)

type Related = ReadonlyMap<string, Relationship>
type PartReader = (path: string, max: number) => Uint8Array | null

/** The charts in a drawing: several in a group. */
const chartsOf = (drawing: XmlElement, related: Related, part: PartReader): Chart[] =>
  descendants(drawing).filter(isChart).flatMap((el) => {
    const link = related.get(relationshipId(el))
    const chart = link && !link.external ? readChart(part(link.target, CHART_MAX_BYTES)) : null
    return chart ? [chart] : []
  })

/** The charts in a drawing, as HTML; '' for none, and for those without numbers. */
export const chartHtml = (drawing: XmlElement, related: Related, part: PartReader): string => chartsOf(drawing, related, part).filter(hasNumbers).map(inTables).join('')

/**
 * The charts in a drawing on a sheet, as Markdown. The cells have their numbers, so each says which ones it shows; where they stand in another workbook, or in the chart only, it is a table.
 * `named` gives the cells of a name of the workbook: Excel makes one for each column of a newer chart.
 */
export function chartsOnSheet(drawing: XmlElement, related: Related, part: PartReader, named: (name: string) => string | undefined): string[] {
  const cellsOf = ({ from }: Points): string => named(from) ?? from
  const isHere = ({ values }: Series): boolean => cellsOf(values) !== '' && !IN_OTHER_FILE.test(cellsOf(values))
  return chartsOf(drawing, related, part).filter(({ series }) => series.length > 0).flatMap((chart) => {
    if (!chart.series.every(isHere)) return hasNumbers(chart) ? [htmlToMarkdown(inTables(chart))] : []
    const shows = chart.series.map(({ name, values, by, sizes }) => `${name === '' ? '' : `${name} = `}${cellsOf(values)}${cellsOf(by) === '' ? '' : ` by ${cellsOf(by)}`}${cellsOf(sizes) === '' ? '' : `, sizes ${cellsOf(sizes)}`}`)
    return [htmlToMarkdown(`<p>${escapeHtml(`${lineOf(chart)} shows ${shows.join('; ')}`)}</p>`)]
  })
}

/** How many charts of a file have no numbers that can be read. */
export function chartsWithoutNumbers(bytes: FileBytes, names: readonly string[]): number {
  return names.filter((name) => CHART_PART.test(name)).filter((name) => {
    const chart = readChart(readPart(bytes, name, CHART_MAX_BYTES))
    return !chart || !(hasNumbers(chart) || (/^xl\//i.test(name) && chart.series.some(({ values }) => values.from !== '')))
  }).length
}
