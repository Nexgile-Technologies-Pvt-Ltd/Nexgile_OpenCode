/**
 * Charts in the workbooks of the made-up Microsoft 365 (ACT-1, #2135): which cells each series has, the parts of the file, and a picture.
 *
 * - https://learn.microsoft.com/en-us/graph/api/resources/chart and https://learn.microsoft.com/en-us/graph/api/worksheet-post-charts
 * - https://learn.microsoft.com/en-us/javascript/api/excel/excel.charttype (the kinds)
 * - https://learn.microsoft.com/en-us/openspecs/office_standards/ms-oi29500 (the parts of the file)
 */
import { deflateSync } from 'node:zlib'
import { addressOf, attribute, cellKey, escaped, placeOf, plain, type Place, type Sheet, type Value, type Workbook } from './xlsx.ts'

export interface Axis { least: number | null; most: number | null; step: number | null; title: string | null }
export interface Chart {
  id: number
  name: string
  kind: string
  /** The cells of the data with their sheet: `'Sheet 1'!A1:B4`. */
  source: string
  by: 'Rows' | 'Columns'
  title: { text: string; visible: boolean; overlay: boolean }
  legend: { visible: boolean; position: string; overlay: boolean }
  value: Axis
  category: Axis
  /** Names that somebody gave to a series in place of the one that its cells say. */
  names: Map<number, string>
  /** In points. */
  top: number
  left: number
  width: number
  height: number
}

/** The kinds that are played: how the file says each of them. */
const KINDS: Record<string, { part: string; grouping?: string; direction?: 'col' | 'bar'; marker?: boolean }> = {
  ColumnClustered: { part: 'barChart', direction: 'col', grouping: 'clustered' }, ColumnStacked: { part: 'barChart', direction: 'col', grouping: 'stacked' }, ColumnStacked100: { part: 'barChart', direction: 'col', grouping: 'percentStacked' },
  BarClustered: { part: 'barChart', direction: 'bar', grouping: 'clustered' }, BarStacked: { part: 'barChart', direction: 'bar', grouping: 'stacked' }, BarStacked100: { part: 'barChart', direction: 'bar', grouping: 'percentStacked' },
  Line: { part: 'lineChart', grouping: 'standard', marker: false }, LineMarkers: { part: 'lineChart', grouping: 'standard', marker: true },
  Area: { part: 'areaChart', grouping: 'standard' }, AreaStacked: { part: 'areaChart', grouping: 'stacked' },
  Pie: { part: 'pieChart' }, Doughnut: { part: 'doughnutChart' }, XYScatter: { part: 'scatterChart' },
}
export const CHART_KINDS: readonly string[] = Object.keys(KINDS)
const LEGENDS: Record<string, string> = { Top: 't', Bottom: 'b', Left: 'l', Right: 'r', Corner: 'tr' }
export const LEGEND_PLACES: readonly string[] = Object.keys(LEGENDS)
export const NO_AXIS: Axis = { least: null, most: null, step: null, title: null }

export const sheetInAddress = (address: string): { name: string | null; rest: string } => {
  const found = /^(?:'((?:[^']|'')+)'|([^'!]+))!([^!]+)$/.exec(address)
  return found ? { name: found[1]?.replaceAll("''", "'") ?? found[2]!, rest: found[3]! } : { name: null, rest: address }
}
export const withSheet = (sheet: string, rest: string): string => `${/^[A-Za-z_]\w*$/.test(sheet) && !/^[A-Za-z]{1,3}\d+$/.test(sheet) ? sheet : `'${sheet.replaceAll("'", "''")}'`}!${rest}`

export interface Series { name: string; nameAt: Place | null; words: Place | null; at: Place; values: Value[]; labels: string[] }
/** As Excel takes data apart: a first row or column of words names the series and the categories. */
export function seriesOf(chart: Pick<Chart, 'source' | 'by' | 'names'>, book: Workbook): { sheet: Sheet | null; all: Series[] } {
  const { name, rest } = sheetInAddress(chart.source)
  const sheet = book.sheets.find(one => one.name === name) ?? null
  const place = placeOf(rest)
  if (!sheet || !place) return { sheet: null, all: [] }
  const value = (row: number, column: number): Value => sheet.cells.get(cellKey(row, column))?.value ?? null
  const range = (at: Place): Value[] => Array.from({ length: at.bottom - at.top + 1 }, (_r, r) => Array.from({ length: at.right - at.left + 1 }, (_c, c) => value(at.top + r, at.left + c))).flat()
  const isWords = (at: Place) => range(at).some(one => typeof one === 'string' && one !== '')
  const head = place.bottom > place.top && (isWords({ ...place, bottom: place.top, left: Math.min(place.left + 1, place.right) }) || value(place.top, place.left) === null)
  const side = place.right > place.left && isWords({ ...place, top: Math.min(place.top + 1, place.bottom), right: place.left })
  const inner = { ...place, top: place.top + (head ? 1 : 0), left: place.left + (side ? 1 : 0) }
  const inRows = chart.by === 'Rows'
  const all = Array.from({ length: inRows ? inner.bottom - inner.top + 1 : inner.right - inner.left + 1 }, (_x, i): Series => {
    const at = inRows ? { ...inner, top: inner.top + i, bottom: inner.top + i } : { ...inner, left: inner.left + i, right: inner.left + i }
    const nameAt = inRows ? (side ? { top: at.top, bottom: at.top, left: place.left, right: place.left } : null) : head ? { top: place.top, bottom: place.top, left: at.left, right: at.left } : null
    const words = inRows ? (head ? { ...inner, top: place.top, bottom: place.top } : null) : side ? { ...inner, left: place.left, right: place.left } : null
    const values = range(at)
    return { name: chart.names.get(i) ?? (nameAt === null ? `Series${i + 1}` : String(range(nameAt)[0] ?? `Series${i + 1}`)), nameAt, words, at, values, labels: words === null ? values.map((_v, n) => String(n + 1)) : range(words).map(one => String(one ?? '')) }
  })
  return { sheet, all }
}

const POINT = 12_700
const fixed = (place: Place) => addressOf(place).replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')
const words = (text: string) => `<c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>${escaped(text)}</a:t></a:r></a:p></c:rich></c:tx>`

export function chartXml(chart: Chart, book: Workbook): { anchor: (link: string) => string; space: string } {
  const { part, grouping, direction, marker } = KINDS[chart.kind]!
  const { sheet, all } = seriesOf(chart, book)
  const at = (place: Place) => escaped(withSheet(sheet!.name, fixed(place)))
  const isRound = part === 'pieChart' || part === 'doughnutChart'
  const isScatter = part === 'scatterChart'
  const numbers = (one: Series) => `<c:numRef><c:f>${at(one.at)}</c:f><c:numCache><c:ptCount val="${one.values.length}"/>${one.values.map((value, i) => (typeof value === 'number' ? `<c:pt idx="${i}"><c:v>${value}</c:v></c:pt>` : '')).join('')}</c:numCache></c:numRef>`
  const series = all.map((one, i) => {
    const own = chart.names.get(i)
    const name = own !== undefined ? `<c:tx><c:v>${escaped(own)}</c:v></c:tx>` : one.nameAt ? `<c:tx><c:strRef><c:f>${at(one.nameAt)}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${escaped(one.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>` : ''
    const labels = one.words ? `<c:strRef><c:f>${at(one.words)}</c:f><c:strCache><c:ptCount val="${one.labels.length}"/>${one.labels.map((label, n) => `<c:pt idx="${n}"><c:v>${escaped(label)}</c:v></c:pt>`).join('')}</c:strCache></c:strRef>` : ''
    return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${name}${marker === false ? '<c:marker><c:symbol val="none"/></c:marker>' : ''}${labels && (isScatter ? `<c:xVal>${labels}</c:xVal>` : `<c:cat>${labels}</c:cat>`)}${isScatter ? `<c:yVal>${numbers(one)}</c:yVal>` : `<c:val>${numbers(one)}</c:val>`}</c:ser>`
  }).join('')
  const axis = (tag: string, id: number, other: number, place: string, { least, most, step, title }: Axis) =>
    `<c:${tag}><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/>${most === null ? '' : `<c:max val="${most}"/>`}${least === null ? '' : `<c:min val="${least}"/>`}</c:scaling><c:delete val="0"/><c:axPos val="${place}"/>${title === null ? '' : `<c:title>${words(title)}</c:title>`}<c:crossAx val="${other}"/>${step === null ? '' : `<c:majorUnit val="${step}"/>`}</c:${tag}>`
  const isLying = direction === 'bar'
  const plot = `<c:${part}>${isScatter ? '<c:scatterStyle val="lineMarker"/>' : ''}${direction ? `<c:barDir val="${direction}"/>` : ''}${grouping ? `<c:grouping val="${grouping}"/>` : ''}${series}${grouping && grouping !== 'clustered' && direction ? '<c:overlap val="100"/>' : ''}${isRound ? `${part === 'doughnutChart' ? '<c:holeSize val="50"/>' : ''}` : '<c:axId val="1"/><c:axId val="2"/>'}</c:${part}>${isRound ? '' : axis(isScatter ? 'valAx' : 'catAx', 1, 2, isLying ? 'l' : 'b', chart.category) + axis('valAx', 2, 1, isLying ? 'b' : 'l', chart.value)}`
  const legend = chart.legend.visible ? `<c:legend><c:legendPos val="${LEGENDS[chart.legend.position] ?? 'r'}"/><c:overlay val="${chart.legend.overlay ? 1 : 0}"/></c:legend>` : ''
  return {
    space: `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart>${chart.title.visible ? `<c:title>${words(chart.title.text)}<c:overlay val="${chart.title.overlay ? 1 : 0}"/></c:title>` : ''}<c:autoTitleDeleted val="${chart.title.visible ? 0 : 1}"/><c:plotArea>${plot}</c:plotArea>${legend}<c:plotVisOnly val="1"/></c:chart></c:chartSpace>`,
    anchor: link => `<xdr:absoluteAnchor><xdr:pos x="${Math.round(chart.left * POINT)}" y="${Math.round(chart.top * POINT)}"/><xdr:ext cx="${Math.round(chart.width * POINT)}" cy="${Math.round(chart.height * POINT)}"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${chart.id + 1}" name="${escaped(chart.name)}"${chart.title.visible ? '' : ` descr="${escaped(chart.title.text)}"`}/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${link}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:absoluteAnchor>`,
  }
}

/** The chart of a file. The cells of its data are all that its series name. */
export function chartIn(anchor: string, space: string): Chart {
  const valueOf = (xml: string, tag: string): string | null => {
    const found = new RegExp(`<c:${tag}\\s[^>]*>`).exec(xml)
    return found && attribute(found[0], 'val')
  }
  const tag = (name: string, attr: string) => Number(attribute(new RegExp(`<xdr:${name}\\s[^>]*>`).exec(anchor)?.[0] ?? '', attr) ?? 0)
  const part = /<c:(barChart|lineChart|areaChart|pieChart|doughnutChart|scatterChart)>/.exec(space)?.[1] ?? 'barChart'
  const [grouping, direction] = [valueOf(space, 'grouping'), valueOf(space, 'barDir')]
  const plain100 = Object.entries(KINDS).find(([, one]) => one.part === part && (one.grouping ?? null) === grouping && (one.direction ?? null) === direction && (one.marker === undefined || one.marker === !/<c:symbol val="none"/.test(space)))
  const places = [...space.matchAll(/<c:f>(.*?)<\/c:f>/gs)].map(([, one]) => sheetInAddress(plain(one!)))
  const areas = places.flatMap(({ rest }) => placeOf(rest) ?? [])
  const whole = areas.reduce((all, one) => ({ top: Math.min(all.top, one.top), left: Math.min(all.left, one.left), bottom: Math.max(all.bottom, one.bottom), right: Math.max(all.right, one.right) }), { top: Infinity, left: Infinity, bottom: 0, right: 0 })
  const values = [...space.matchAll(/<c:(?:val|yVal)><c:numRef><c:f>(.*?)<\/c:f>/gs)].flatMap(([, one]) => placeOf(sheetInAddress(plain(one!)).rest) ?? [])
  const said = (xml: string | undefined): string | null => (xml === undefined ? null : [...xml.matchAll(/<a:t>(.*?)<\/a:t>/gs)].map(([, one]) => plain(one!)).join(''))
  const [before = '', after = ''] = space.split('<c:plotArea>')
  const [plot = '', rest = ''] = after.split('</c:plotArea>')
  const axes = [...plot.matchAll(/<c:(?:valAx|catAx)>(.*?)<\/c:(?:valAx|catAx)>/gs)].map(([, xml]): Axis => {
    const number = (name: string) => { const held = valueOf(xml!, name); return held === null ? null : Number(held) }
    return { least: number('min'), most: number('max'), step: number('majorUnit'), title: said(/<c:title>(.*?)<\/c:title>/s.exec(xml!)?.[1]) }
  })
  const frame = /<xdr:cNvPr\s[^>]*>/.exec(anchor)?.[0] ?? ''
  const title = said(/<c:title>(.*?)<\/c:title>/s.exec(before)?.[1])
  const place = valueOf(/<c:legend>.*?<\/c:legend>/s.exec(rest)?.[0] ?? '', 'legendPos')
  return {
    id: tag('cNvPr', 'id') - 1, name: attribute(frame, 'name') ?? '', kind: plain100?.[0] ?? 'ColumnClustered', source: areas.length === 0 ? '' : withSheet(places[0]!.name ?? '', addressOf(whole)),
    by: values.some(one => one.right > one.left) || (values.length > 1 && values[1]!.top > values[0]!.top) ? 'Rows' : 'Columns',
    title: { text: title ?? attribute(frame, 'descr') ?? '', visible: title !== null, overlay: /<c:title>.*<c:overlay val="1"\/>/s.test(before) },
    legend: { visible: place !== null, position: Object.keys(LEGENDS).find(one => LEGENDS[one] === place) ?? 'Right', overlay: /<c:overlay val="1"\/>/.test(rest) },
    category: axes[0] ?? NO_AXIS, value: axes[1] ?? NO_AXIS,
    names: new Map([...space.matchAll(/<c:ser><c:idx val="(\d+)"\/><c:order val="\d+"\/><c:tx><c:v>(.*?)<\/c:v>/gs)].map(([, i, name]) => [Number(i), plain(name!)])),
    left: tag('pos', 'x') / POINT, top: tag('pos', 'y') / POINT, width: tag('ext', 'cx') / POINT, height: tag('ext', 'cy') / POINT,
  }
}

// ── A picture ───────────────────────────────────────────────────────────────────────────────────────────────────────

const COLORS = [[68, 114, 196], [237, 125, 49], [165, 165, 165], [255, 192, 0], [91, 155, 213], [112, 173, 71]] as const
const TABLE = Uint32Array.from({ length: 256 }, (_x, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const sumOf = (bytes: Uint8Array) => (bytes.reduce((c, byte) => TABLE[(c ^ byte) & 255]! ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0
function piece(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
  size.writeUInt32BE(data.length)
  sum.writeUInt32BE(sumOf(body))
  return Buffer.concat([size, body, sum])
}
/** A PNG with a bar for each value, whatever the kind of the chart: enough to see that a picture shows the data of today. */
export function pictureOf(chart: Chart, book: Workbook, width: number, height: number): Uint8Array {
  const { all } = seriesOf(chart, book)
  const points = Buffer.alloc(height * (width * 3 + 1), 255)
  for (let y = 0; y < height; y++) points[y * (width * 3 + 1)] = 0
  const fill = (left: number, top: number, right: number, bottom: number, color: readonly number[]) => {
    for (let y = Math.max(0, top); y < Math.min(height, bottom); y++) for (let x = Math.max(0, left); x < Math.min(width, right); x++) color.forEach((part, i) => void (points[y * (width * 3 + 1) + 1 + x * 3 + i] = part))
  }
  const numbers = all.map(one => one.values.map(value => (typeof value === 'number' ? value : 0)))
  const most = Math.max(1e-9, ...numbers.flat().map(Math.abs))
  const count = Math.max(1, numbers.length * (numbers[0]?.length ?? 1))
  const step = (width - 20) / count
  fill(10, height - 11, width - 10, height - 10, [128, 128, 128])
  let n = 0
  for (let i = 0; i < (numbers[0]?.length ?? 0); i++) for (const [s, values] of numbers.entries()) {
    const tall = Math.round((Math.abs(values[i] ?? 0) / most) * (height - 22))
    fill(Math.round(10 + n * step), height - 11 - tall, Math.max(Math.round(10 + n * step) + 1, Math.round(10 + (n + 0.8) * step)), height - 11, COLORS[s % COLORS.length]!)
    n++
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), piece('IHDR', head), piece('IDAT', deflateSync(points)), piece('IEND', Buffer.alloc(0))]))
}
