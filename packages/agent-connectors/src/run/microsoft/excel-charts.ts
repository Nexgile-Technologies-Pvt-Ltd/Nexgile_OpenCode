/**
 * Charts of a workbook (ACT-1, #2135): https://learn.microsoft.com/en-us/graph/api/resources/chart
 *
 * Microsoft tells the title, the legend, the axes and the series of a chart, and neither its kind nor the cells that it shows. So another kind is a new
 * chart that gets everything else of the old one, and whoever wants to take that back has to say which kind it was.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotYet } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { each } from '../asking.ts'
import { givenIn, numberOf } from '../cells.ts'
import { inAnswer, isText } from '../common.ts'
import { bytesOfBase64 } from '../files.ts'
import type { AppFunction } from '../index.ts'
import type { Show, ShownBefore } from '../shown.ts'
import { listed } from './common.ts'
import { objects } from './excel-cells.ts'
import { below } from './files.ts'
import { addressOf, areaIn, asked, askedFor, type Book, bookIn, bookShown, cellsAt, change, inSession, nameOfCell, named, sameName, sheetNamed, sheetsOf } from './workbook.ts'

type Asking = Pick<Book, 'ask' | 'place'>
interface Chart { id: string; name: string; top?: number; left?: number; width?: number; height?: number }
interface There { sheet: string; chart: Chart }

/** Our words, and those of Excel: https://learn.microsoft.com/en-us/javascript/api/excel/excel.charttype */
const KINDS: Readonly<Record<string, string>> = {
  columns: 'ColumnClustered', stacked_columns: 'ColumnStacked', share_columns: 'ColumnStacked100', bars: 'BarClustered', stacked_bars: 'BarStacked', share_bars: 'BarStacked100', line: 'Line', line_with_points: 'LineMarkers', area: 'Area', stacked_area: 'AreaStacked',
  pie: 'Pie', ring: 'Doughnut', points: 'XYScatter',
}
const hasAxes = (kind: Json | undefined): boolean => kind !== 'pie' && kind !== 'ring'
const PLACES: Readonly<Record<string, string>> = { top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right', corner: 'Corner' }
const CHART = '/worksheets/{sheet}/charts/{chart}'
/** A name with a stroke would be two parts of the address. */
const keyOf = ({ id, name }: Chart): string => (isText(name) && !/[/\\]/.test(name) ? name : inAnswer(id, 'the number of a chart'))
const at = ({ sheet, chart }: There): JsonObject => ({ sheet, chart: keyOf(chart) })

// ── Which chart ───────────────────────────────────────────────────────────────────────

const chartsOf = async (book: Asking, sheet: string): Promise<Chart[]> => (await listed<Chart>(book, below(book.place, '/workbook/worksheets/{sheet}/charts'), 1_000, { values: { ...book.place.values, sheet: inAnswer(sheet, 'the name of a sheet') }, query: { $select: 'id,name,top,left,width,height' }, page: null })).all
async function allCharts(book: Asking, sheet: Json | undefined): Promise<There[]> {
  const sheets = await sheetsOf(book)
  const wanted = isText(sheet) ? [sheetNamed(sheets, sheet)] : sheets
  return (await each(wanted, async ({ name }) => (await chartsOf(book, name)).map((chart) => ({ sheet: name, chart })), 4)).flat()
}
async function chartIn(book: Asking, { sheet, chart }: JsonObject): Promise<There> {
  const all = await allCharts(book, sheet)
  const where = isText(sheet) ? `The sheet "${sheet}"` : 'This workbook'
  if (all.length === 0) throw new BadInput(`${where} has no chart.`)
  const found = isText(chart) ? all.filter((one) => sameName(one.chart.name, chart)) : all
  if (found.length === 0) throw new BadInput(`${where} has no chart "${startOf(String(chart), 100)}". It has ${named(all.map((one) => one.chart.name))}.`)
  if (found.length > 1) throw new BadInput(isText(chart) ? `Several sheets have a chart "${chart}", so say in "sheet" which one is meant: ${named(found.map((one) => one.sheet))}.` : `There are several charts, so say which one is meant: ${named(all.map((one) => one.chart.name))}.`)
  return found[0]!
}

// ── How it looks ──────────────────────────────────────────────────────────────────────

interface Shown { text?: string | null; visible?: boolean }
interface Legend { visible?: boolean; position?: string }
interface Axis { minimum?: Json; maximum?: Json; majorUnit?: Json }
const titleOf = ({ text, visible }: Shown): string => (visible === false ? '' : (text ?? ''))
const borderOf = (value: Json | undefined): string => (typeof value === 'number' ? numberOf(value) : '')
const seriesOf = async (book: Asking, there: There): Promise<string[]> => (await listed<{ name?: string }>(book, below(book.place, `/workbook${CHART}/series`), 255, { values: { ...book.place.values, ...at(there) }, page: null })).all.map(({ name }) => name ?? '')
async function axisOf(book: Asking, there: There, axis: 'valueAxis' | 'categoryAxis'): Promise<JsonObject | null> {
  const [found, title] = [await askedFor<Axis>(book, `${CHART}/axes/${axis}`, at(there)), await askedFor<Shown>(book, `${CHART}/axes/${axis}/title`, at(there))]
  if (found === null || title === null) return null
  return { title: titleOf(title), ...(axis === 'valueAxis' && { from: borderOf(found.minimum), to: borderOf(found.maximum), step: borderOf(found.majorUnit) }) }
}
const PIECES = ['title', 'legend', 'valueAxis', 'categoryAxis', 'series', 'box'] as const
type Piece = (typeof PIECES)[number]
/** What a chart looks like now, in the words of the input. `series`: the names in their order. */
async function looksOf(book: Asking, there: There, pieces: ReadonlySet<Piece>): Promise<JsonObject> {
  const looks: JsonObject = {}
  if (pieces.has('title')) looks.title = titleOf(await asked<Shown>(book, `${CHART}/title`, at(there)))
  if (pieces.has('legend')) {
    const { visible, position } = await asked<Legend>(book, `${CHART}/legend`, at(there))
    const word = Object.keys(PLACES).find((one) => PLACES[one] === position)
    // a place that somebody has given it by hand has no word
    if (visible === false || word !== undefined) looks.legend = visible === false ? 'none' : word!
  }
  for (const axis of ['valueAxis', 'categoryAxis'] as const) if (pieces.has(axis)) {
    const found = await axisOf(book, there, axis)
    if (found !== null) looks[axis] = found
  }
  if (pieces.has('series')) looks.series = await seriesOf(book, there)
  if (pieces.has('box')) looks.box = Object.fromEntries((['top', 'left', 'width', 'height'] as const).flatMap((side) => (typeof there.chart[side] === 'number' ? [[side, numberOf(there.chart[side])]] : [])))
  return looks
}

const borderIn = (value: Json, what: string): Json => (String(value).trim() === '' ? '' : (givenIn({ number: value }, what, 'UTC', 40).value as number))
interface Box { start: string; end: string }
function placeIn(value: Json | undefined): Box | null {
  if (!isText(value)) return null
  const cells = cellsAt(value.trim())
  if (cells === null || cells.top === cells.bottom || cells.left === cells.right) throw new BadInput(`"${startOf(value, 100)}" is no place for a chart. Write the cells that it covers, such as "E2:L18".`)
  return { start: nameOfCell(cells.top, cells.left), end: nameOfCell(cells.bottom, cells.right) }
}
/** What is wrong in the input is said before anything is changed. */
function checked(wish: JsonObject, kind: Json | undefined): JsonObject {
  placeIn(wish.place)
  const value = wish.valueAxis as JsonObject | undefined
  const [from, to, step] = (['from', 'to', 'step'] as const).map((name) => (isText(value?.[name]) ? borderIn(value[name], `"${name}" of "valueAxis"`) : null))
  if (typeof from === 'number' && typeof to === 'number' && from >= to) throw new BadInput(`"from" of "valueAxis" has to be below "to", and it is ${numberOf(from)}.`)
  if (typeof step === 'number' && step <= 0) throw new BadInput('"step" of "valueAxis" has to be above 0.')
  if (kind !== undefined && !hasAxes(kind) && (wish.valueAxis !== undefined || wish.categoryAxis !== undefined)) throw new BadInput(`A chart of the kind "${String(kind)}" has no axes. Leave out "valueAxis" and "categoryAxis".`)
  return wish
}
/** Each of these does the same when it comes a second time. */
async function writeLooks(book: Book, there: There, wish: JsonObject): Promise<void> {
  const { sheet } = there
  const patch = (path: string, body: JsonObject) => change(book, 'PATCH', `${CHART}${path}`, { sheet, values: at(there), body, how: { mayRepeat: true } })
  if (typeof wish.title === 'string') await patch('/title', wish.title === '' ? { visible: false } : { text: wish.title, visible: true })
  if (isText(wish.legend)) await patch('/legend', wish.legend === 'none' ? { visible: false } : { visible: true, position: PLACES[wish.legend]! })
  for (const axis of ['valueAxis', 'categoryAxis'] as const) {
    const { title, from, to, step } = (wish[axis] ?? {}) as JsonObject
    const borders = Object.fromEntries([['minimum', from], ['maximum', to], ['majorUnit', step]].flatMap(([name, value]) => (value === undefined || value === null ? [] : [[name as string, borderIn(value, `"${axis}"`)]])))
    if (Object.keys(borders).length > 0) await patch(`/axes/${axis}`, borders)
    if (typeof title === 'string') await patch(`/axes/${axis}/title`, title === '' ? { visible: false } : { text: title, visible: true })
  }
  const place = placeIn(wish.place)
  if (place !== null) await change(book, 'POST', `${CHART}/setPosition`, { sheet, values: at(there), body: { startCell: place.start, endCell: place.end }, how: { mayRepeat: true } })
  else if (wish.box !== undefined && wish.box !== null && Object.keys(wish.box).length > 0) await patch('', Object.fromEntries(Object.entries(wish.box as JsonObject).map(([side, value]) => [side, borderIn(value, `"${side}"`)])))
}
/** `wanted`: the new names by their place among the series. */
async function nameSeries(book: Book, there: There, wanted: ReadonlyMap<number, string>): Promise<void> {
  for (const [index, name] of wanted) await change(book, 'PATCH', `${CHART}/series/{series}`, { sheet: there.sheet, values: { ...at(there), series: String(index) }, body: { name }, how: { mayRepeat: true } })
}
function seriesIn(wish: JsonObject, names: readonly string[]): Map<number, string> {
  const wanted = new Map<number, string>()
  for (const { series, name } of objects(wish.series)) {
    const index = names.findIndex((one) => sameName(one, String(series)))
    if (index < 0) throw new BadInput(`This chart has no series "${startOf(String(series), 100)}". It has ${named(names)}.`)
    if (wanted.has(index)) throw new BadInput(`The series "${names[index]}" is there twice.`)
    wanted.set(index, String(name))
  }
  return wanted
}
async function give(book: Book, there: There, name: string): Promise<There> {
  if (there.chart.name === name) return there
  // once in one try: Excel finds a chart by its name, and the second one would hear that there is none. The next try finds it by its number
  await change(book, 'PATCH', CHART, { sheet: there.sheet, values: at(there), body: { name } })
  return { ...there, chart: { ...there.chart, name } }
}
/**
 * The chart that the call before this one has made. Where it could not write down which one that was, it is the new one that still has the name
 * that Excel gives, such as "Chart 3", or has got its own. When a colleague has made one at the same moment, nobody can say which one is ours.
 */
function ours(charts: readonly Chart[], { charts: before, made: id }: JsonObject, name: Json | undefined): Chart | null {
  const written = charts.find((one) => one.id === id)
  if (written !== undefined) return written
  const fresh = Array.isArray(before) ? charts.filter((one) => !before.includes(one.id) && (/\d$/.test(one.name) || (isText(name) && sameName(one.name, name)))) : []
  if (fresh.length > 1) throw new NotYet(`Somebody else has made a chart there in the meantime, so nobody can say which one is from here: ${named(fresh.map(({ name }) => name))}.`)
  return fresh[0] ?? null
}
/** `known`: what was written down before, to which the number of the new chart is added at once. */
async function made(book: Book, sheet: string, kind: Json | undefined, range: string, by: Json | undefined, known: JsonObject): Promise<There> {
  const { value } = await change(book, 'POST', '/worksheets/{sheet}/charts/add', { sheet, values: { sheet }, body: { type: KINDS[String(kind)]!, sourceData: range, seriesBy: by === 'columns' ? 'Columns' : by === 'rows' ? 'Rows' : 'Auto' } })
  const chart = value as unknown as Chart | undefined
  if (!isText(chart?.id) || !isText(chart.name)) throw new TypeError('Excel gave the new chart no name.')
  await book.writeDown({ ...known, made: chart.id })
  return { sheet, chart }
}

// ── Reading ───────────────────────────────────────────────────────────────────────────

const MOST_DETAILS = 50
const listCharts: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const book = await bookIn(parts)
  const all = (await allCharts(book, input.sheet)).slice(0, limit + 1)
  if (all.length > MOST_DETAILS) note(`The titles and the series stand only at the first ${MOST_DETAILS}. Name a "sheet" to see those of its charts.`)
  const details = await each(all.slice(0, MOST_DETAILS), async (there) => ({ title: titleOf(await asked<Shown>(book, `${CHART}/title`, at(there))), series: await seriesOf(book, there) }), 1)
  return { charts: all.map(({ sheet, chart }, index) => ({ sheet, chart: chart.name, ...details[index] })) }
}

/** https://learn.microsoft.com/en-us/graph/api/chart-image */
const readPicture: AppFunction = async (parts) => {
  const { input } = parts
  const book = await bookIn(parts)
  const there = await chartIn(book, input)
  const { value } = await asked<{ value?: string }>(book, `${CHART}/image(width={width},height=0,fittingMode='fit')`, { ...at(there), width: String(input.width ?? 960) })
  if (!isText(value)) throw new TypeError('Excel gave no picture.')
  const bytes = bytesOfBase64(value)
  const name = `${there.chart.name.replaceAll(/["*:<>?/\\|\s\u0000-\u001f]+/g, ' ').trim() || 'Chart'}.png`
  return { sheet: there.sheet, chart: there.chart.name, name, content: parts.keep({ name, type: 'image/png', bytes }) }
}

// ── Making and changing ───────────────────────────────────────────────────────────────

const makeChart: AppFunction = async (parts) => {
  const { input } = parts
  const wish = checked(input, input.kind)
  return inSession(parts, async (book) => {
    const area = await areaIn(book, input.range, { isWritten: true })
    const sheet = isText(input.sheet) ? sheetNamed(await sheetsOf(book), input.sheet).name : area.sheet
    const charts = await chartsOf(book, sheet)
    const mine = book.known === null ? null : ours(charts, book.known, input.name)
    if (mine === null && isText(input.name) && charts.some((one) => sameName(one.name, String(input.name)))) throw new BadInput(`The sheet "${sheet}" has a chart "${input.name}" already. Take another name.`)
    const now = book.known ?? { charts: charts.map(({ id }) => id) }
    if (book.known === null) await book.writeDown(now)
    const there = mine !== null ? { sheet, chart: mine } : await made(book, sheet, input.kind, addressOf(area), input.by, now)
    await writeLooks(book, there, wish)
    const { chart } = isText(input.name) ? await give(book, there, input.name.trim()) : there
    return { sheet, chart: chart.name }
  })
}

const seriesNames = (looks: JsonObject): string[] => (Array.isArray(looks.series) ? looks.series.map(String) : [])
/** The change itself, in the words of the input: also for what puts a chart back. */
async function changed(book: Book, input: JsonObject, wish: JsonObject): Promise<{ sheet: string; chart: string; before: JsonObject; renamed: Map<number, string> }> {
  const { known } = book
  const isOther = isText(wish.kind)
  const old = known === null ? await chartIn(book, input) : null
  const sheet = old?.sheet ?? String(known!.sheet)
  const charts = await chartsOf(book, sheet)
  const wants = (piece: Piece): boolean => (piece === 'box' ? wish.place !== undefined || wish.box !== undefined : wish[piece] !== undefined)
  // another kind is another chart, and that one gets everything of the old one
  const looks = (known?.looks as JsonObject | undefined) ?? (await looksOf(book, old!, new Set(PIECES.filter((piece) => isOther || wants(piece)))))
  const name = old?.chart.name ?? String(known!.name)
  const wantedName = isText(wish.name) ? wish.name.trim() : name
  const renamed = seriesIn(wish, seriesNames(looks))
  if (known === null) {
    if (!sameName(wantedName, name) && charts.some((one) => sameName(one.name, wantedName))) throw new BadInput(`The sheet "${sheet}" has a chart "${wantedName}" already. Take another name.`)
    for (const axis of ['valueAxis', 'categoryAxis'] as const) if (wish[axis] !== undefined && !isOther && looks[axis] === undefined) throw new BadInput(`The chart "${name}" has no axes. Leave out "${axis}".`)
  }
  const range = isText(wish.range) ? addressOf(await areaIn(book, wish.range, { isWritten: true })) : null
  const now = known ?? { sheet, id: old!.chart.id, name, looks, charts: charts.map(({ id }) => id) }
  if (known === null) await book.writeDown(now)
  const its = charts.find(({ id }) => id === (old?.chart.id ?? known!.id))
  let there: There
  if (isOther) {
    const mine = known === null ? null : ours(charts, known, wantedName)
    if (mine === null && its === undefined) throw new NotYet(`Somebody has deleted the chart "${name}" in the meantime.`)
    there = mine === null ? await made(book, sheet, wish.kind, range!, wish.by, now) : { sheet, chart: mine }
    const { valueAxis, categoryAxis, series: _, ...others } = looks
    const axes = hasAxes(wish.kind) ? { ...(valueAxis !== undefined && { valueAxis }), ...(categoryAxis !== undefined && { categoryAxis }) } : {}
    await writeLooks(book, there, { ...others, ...axes, ...wish })
    const names = await seriesOf(book, there)
    // a name that somebody gave to a series goes along where the new chart has the same number of them
    const kept = seriesNames(looks).length === names.length ? seriesNames(looks) : names
    await nameSeries(book, there, new Map(kept.flatMap((one, index) => { const wanted = renamed.get(index) ?? one; return wanted === names[index] ? [] : [[index, wanted] as const] })))
    if (its !== undefined) await change(book, 'DELETE', CHART, { sheet, values: { sheet, chart: keyOf(its) }, takes: [404] })
  } else {
    if (its === undefined) throw new NotYet(`Somebody has deleted the chart "${name}" in the meantime.`)
    there = { sheet, chart: its }
    if (range !== null) await change(book, 'POST', `${CHART}/setData`, { sheet, values: at(there), body: { sourceData: range, seriesBy: wish.by === 'columns' ? 'Columns' : wish.by === 'rows' ? 'Rows' : 'Auto' }, how: { mayRepeat: true } })
    await writeLooks(book, there, wish)
    await nameSeries(book, there, renamed)
  }
  there = await give(book, there, wantedName)
  const old_ = Object.fromEntries(PIECES.filter((piece) => piece !== 'series' && wants(piece) && looks[piece] !== undefined).map((piece) => [piece, looks[piece]!]))
  return { sheet, chart: there.chart.name, renamed, before: { ...old_, ...(wantedName !== name && { name }), ...(renamed.size > 0 && { series: [...renamed].map(([index, now]) => ({ series: now, name: seriesNames(looks)[index]! })) }) } }
}
const WISHES = ['name', 'kind', 'range', 'title', 'legend', 'valueAxis', 'categoryAxis', 'series', 'place'] as const
const wishIn = (input: JsonObject): JsonObject => Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null && value !== undefined))
const changeChart: AppFunction = async (parts) => {
  const { input } = parts
  const wish = checked(wishIn(input), input.kind ?? undefined)
  if (!WISHES.some((name) => wish[name] !== undefined)) throw new BadInput(`Say what is to change: ${named(WISHES)}.`)
  if (isText(wish.kind) && !isText(wish.range)) throw new BadInput('Excel does not say which cells a chart shows. Name them in "range", because another kind is a new chart in the place of this one.')
  if (isText(wish.was) && !isText(wish.kind)) throw new BadInput('"was" says which kind the chart has now, and is only for another "kind".')
  return inSession(parts, async (book) => {
    const { sheet, chart, before } = await changed(book, input, wish)
    // the kind is only known when somebody has said it, and the cells never are
    const isLost = isText(wish.kind) ? !isText(wish.was) : isText(wish.range)
    return { sheet, chart, before: { ...before, ...(isText(wish.kind) && isText(wish.was) && { kind: wish.was, range: wish.range!, ...(isText(wish.by) && { by: wish.by }) }), ...(isLost && { lost: true }) } }
  })
}
const putChartBack: AppFunction = async (parts) => {
  const before = wishIn((parts.input.before ?? {}) as JsonObject)
  if (before.lost === true) throw new BadInput('Excel did not say which kind the chart had, or which cells it showed, so nobody can put that back. "change-chart" gives it another kind or other cells again.')
  return inSession(parts, async (book) => {
    const { sheet, chart } = await changed(book, parts.input, before)
    return { sheet, chart }
  })
}

// ── Deleting ──────────────────────────────────────────────────────────────────────────

const isGone = async (book: Asking, known: JsonObject): Promise<boolean> => !(await chartsOf(book, String(known.sheet))).some(({ id }) => id === known.id)
const shownChart: Show = async (parts): Promise<ShownBefore> => {
  const { input, known } = parts
  const book = await bookShown(parts)
  if (known !== null && (await isGone(book, known))) return { parts: [] }
  const there = await chartIn(book, input)
  const title = titleOf(await asked<Shown>(book, `${CHART}/title`, at(there)))
  return { parts: [{ title: `${there.sheet}, ${there.chart.name}`, text: [title, (await seriesOf(book, there)).join(', ')].filter((one) => one !== '').join('\n') }], facts: [{ kind: 'stands_in', value: String(input.file) }] }
}
const deleteChart: AppFunction = async (parts) => inSession(parts, async (book) => {
  if (book.known !== null && (await isGone(book, book.known))) return { sheet: book.known.sheet!, chart: book.known.chart! }
  const { sheet, chart } = await chartIn(book, parts.input)
  if (book.known === null) await book.writeDown({ sheet, chart: chart.name, id: chart.id })
  await change(book, 'DELETE', CHART, { sheet, values: { sheet, chart: keyOf(chart) }, takes: [404] })
  return { sheet, chart: chart.name }
})

export const RUN: Readonly<Record<string, AppFunction>> = { 'list-charts': listCharts, 'read-chart-as-picture': readPicture, 'make-chart': makeChart, 'change-chart': changeChart, 'put-chart-back': putChartBack, 'delete-chart': deleteChart }
export const SHOW: Readonly<Record<string, Show>> = { 'chart-that-goes': shownChart }
