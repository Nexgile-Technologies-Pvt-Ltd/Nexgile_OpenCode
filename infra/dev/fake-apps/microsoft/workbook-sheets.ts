/**
 * Ranges, sheets, protection, charts, names, comments and functions of the made-up Excel (BAS-3, #1982; ACT-1, #2135).
 *
 * - https://learn.microsoft.com/en-us/graph/api/resources/worksheet, https://learn.microsoft.com/en-us/graph/api/resources/worksheetprotection
 * - https://learn.microsoft.com/en-us/graph/api/resources/range, https://learn.microsoft.com/en-us/graph/api/resources/rangeformat
 * - https://learn.microsoft.com/en-us/graph/api/resources/chart and its pages for the title, the legend, the axes and the series
 * - https://learn.microsoft.com/en-us/graph/api/resources/nameditem, https://learn.microsoft.com/en-us/graph/api/resources/workbookcomment
 * - https://learn.microsoft.com/en-us/graph/workbook-write-to-workbook#use-functions-that-return-values (the functions of Excel)
 */
import { isRecord } from '../core.ts'
import { CHART_KINDS, LEGEND_PLACES, NO_AXIS, pictureOf, seriesOf, withSheet, type Axis, type Chart } from './xlsx-chart.ts'
import { resultOf } from './workbook-math.ts'
import { closeUp, crosses, holds, isSame, makeRoom, sheetNamed } from './workbook-moves.ts'
import { EMPTY, excel, hindered, missing, notPlayed, taken, wrong, type Do, type Kit } from './workbook-kit.ts'
import { sortRows } from './workbook-sort.ts'
import { addressOf, cellKey, columnName, hiddenRows, isWhole, placeOf, PROTECTED, type Cell, type Look, type Place, type Sheet, type Workbook } from './xlsx.ts'
import type { Answer } from '../core.ts'
import type { GraphCall } from './graph.ts'

/** Points: the usual width of a column and height of a row. */
const [WIDE, HIGH] = [48, 15]
const allows = (name: string) => `allow${name.slice(0, 1).toUpperCase()}${name.slice(1)}`
/** The order of the arguments: their names are those of `$metadata`. */
const FUNCTIONS: Record<string, [name: string, ...args: string[]]> = {
  sum: ['SUM', 'values'], average: ['AVERAGE', 'values'], median: ['MEDIAN', 'values'], min: ['MIN', 'values'], max: ['MAX', 'values'], count: ['COUNT', 'values'], counta: ['COUNTA', 'values'], product: ['PRODUCT', 'values'],
  stdev_s: ['STDEV.S', 'values'], stdev_p: ['STDEV.P', 'values'], var_s: ['VAR.S', 'values'], var_p: ['VAR.P', 'values'], countblank: ['COUNTBLANK', 'range'], countif: ['COUNTIF', 'range', 'criteria'], countifs: ['COUNTIFS', 'values'],
  sumif: ['SUMIF', 'range', 'criteria', 'sumRange'], sumifs: ['SUMIFS', 'sumRange', 'values'], averageif: ['AVERAGEIF', 'range', 'criteria', 'averageRange'], round: ['ROUND', 'number', 'numDigits'], large: ['LARGE', 'array', 'k'], small: ['SMALL', 'array', 'k'],
  percentile_inc: ['PERCENTILE.INC', 'array', 'k'], vlookup: ['VLOOKUP', 'lookupValue', 'tableArray', 'colIndexNum', 'rangeLookup'], pmt: ['PMT', 'rate', 'nper', 'pv', 'fv', 'type'], npv: ['NPV', 'rate', 'values'], irr: ['IRR', 'values', 'guess'],
  subtotal: ['SUBTOTAL', 'functionNum', 'values'], networkdays: ['NETWORKDAYS', 'startDate', 'endDate', 'holidays'], workday: ['WORKDAY', 'startDate', 'days', 'holidays'],
}

export function sheetsOf(kit: Kit): Record<string, Do> {
  const { base, open, set, grid, common, rangeShown, usedIn, sheetIn, rangeIn, sheetShown, range, list, colorIn } = kit
  const place = (work: (at: { sheet: Sheet; place: Place }, book: Workbook, c: GraphCall) => Answer): Do => (book, at, c) => work(rangeIn(book, at.address!, sheetIn(book, at.sheet!)), book, c)
  const ON = "/worksheets/{sheet}/range(address='{+address}')"
  const [readRange, writeRange] = range((book, at) => rangeIn(book, at.address!, sheetIn(book, at.sheet!)))
  const used = (valuesOnly: boolean): Do => range((book, at) => ({ sheet: sheetIn(book, at.sheet!), place: usedIn(sheetIn(book, at.sheet!), valuesOnly) }))[0]
  /** A look of a whole column is kept for the cells that are in use: nobody sees the others. */
  const inUse = (sheet: Sheet, at: Place): Place => {
    if (!isWhole(at)) return at
    const used = usedIn(sheet, false)
    return { top: at.top, left: at.left, bottom: Math.max(at.top, Math.min(at.bottom, used.bottom)), right: Math.max(at.left, Math.min(at.right, used.right)) }
  }
  const cellsIn = (sheet: Sheet, whole: Place): Cell[] => grid(inUse(sheet, whole), (row, column) => sheet.cells.get(cellKey(row, column)) ?? EMPTY).flat()
  const looks = (sheet: Sheet, whole: Place, change: (look: Look) => Look) => {
    const at = inUse(sheet, whole)
    for (let row = at.top; row <= at.bottom; row++) for (let column = at.left; column <= at.right; column++) set(sheet, row, column, { look: change(sheet.cells.get(cellKey(row, column))?.look ?? {}) })
  }
  const oneOf = (value: unknown, all: readonly string[], what: string): string => {
    if (typeof value !== 'string' || !all.includes(value)) throw wrong(`${what} is one of ${all.join(', ')}.`)
    return value
  }
  const sizeIn = (value: unknown, most: number, what: string): number => {
    if (typeof value !== 'number' || value < 0 || value > most) throw wrong(`${what} is a number from 0 to ${most}.`)
    return value
  }
  const lines = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_x, i) => from + i)
  const formatShown = (sheet: Sheet, at: Place) => {
    const cells = cellsIn(sheet, at)
    return {
      columnWidth: common(lines(at.left, at.right).map(column => sheet.widths?.get(column) ?? WIDE)), rowHeight: common(lines(at.top, inUse(sheet, at).bottom).map(row => sheet.heights?.get(row) ?? HIGH)),
      horizontalAlignment: common(cells.map(({ look }) => look?.horizontal ?? 'General')), verticalAlignment: common(cells.map(({ look }) => look?.vertical ?? 'Bottom')), wrapText: common(cells.map(({ look }) => look?.wrap ?? false)),
    }
  }
  const fontShown = (sheet: Sheet, at: Place) => {
    const all = cellsIn(sheet, at).map(({ look = {} }) => look)
    return { bold: common(all.map(one => one.bold ?? false)), italic: common(all.map(one => one.italic ?? false)), underline: common(all.map(one => one.underline ?? 'None')), color: common(all.map(one => one.color ?? '#000000')), size: common(all.map(one => one.size ?? 11)), name: common(all.map(one => one.font ?? 'Calibri')) }
  }

  // ── Sheets ────────────────────────────────────────────────────────────────────────────────────────────────────────

  function nameIn(book: Workbook, name: string, own: Sheet | null): string {
    if (name === '' || name.length > 31 || /[\\/?*[\]:]/.test(name) || /^'|'$/.test(name) || isSame(name, 'history')) throw wrong('A worksheet has a name of 1 to 31 characters without \\ / ? * [ ] : and without an apostrophe at its ends.')
    if (book.sheets.some(s => s !== own && isSame(s.name, name))) throw taken()
    return name
  }
  const newSheet: Do = (book, _at, c) => {
    let n = book.sheets.length + 1
    while (c.body.name === undefined && book.sheets.some(s => isSame(s.name, `Sheet${n}`))) n++
    const sheet: Sheet = { name: nameIn(book, c.body.name === undefined ? `Sheet${n}` : String(c.body.name), null), hidden: false, cells: new Map() }
    book.sheets.push(sheet)
    return { status: 201, body: sheetShown(book, sheet) }
  }
  const isLastSeen = (book: Workbook, sheet: Sheet) => !sheet.hidden && book.sheets.filter(one => !one.hidden).length === 1
  const protectionShown = (sheet: Sheet) => ({ id: '', protected: sheet.protection !== undefined, options: sheet.protection ? Object.fromEntries(PROTECTED.map(name => [allows(name), sheet.protection!.allows.includes(name)])) : null })

  // ── Charts ────────────────────────────────────────────────────────────────────────────────────────────────────────

  const chartShown = (chart: Chart) => ({ id: `{${String(chart.id).padStart(8, '0')}-0000-4000-A000-000000000000}`, name: chart.name, height: chart.height, left: chart.left, top: chart.top, width: chart.width })
  const chart = (work: (chart: Chart, sheet: Sheet, book: Workbook, at: Record<string, string>, c: GraphCall) => Answer): Do => (book, at, c) => {
    const sheet = sheetIn(book, at.sheet!)
    const found = (sheet.charts ?? []).find((one, i) => isSame(one.name, at.chart!) || isSame(chartShown(one).id, at.chart!) || String(i) === at.chart)
    if (!found) throw missing(`the chart ${JSON.stringify(at.chart!.slice(0, 80))}`)
    if (c.call.method !== 'GET') open(sheet)
    return work(found, sheet, book, at, c)
  }
  function dataIn(book: Workbook, sheet: Sheet, source: unknown, by: unknown): Pick<Chart, 'source' | 'by'> {
    if (typeof source !== 'string') throw wrong('sourceData is the address of the data, such as Sheet1!A1:C5.')
    const found = rangeIn(book, source, sheet)
    if (by !== undefined && !['Auto', 'Columns', 'Rows'].includes(String(by))) throw wrong('seriesBy is Auto, Columns or Rows.')
    const { top, bottom, left, right } = found.place
    // "Auto": the longer side holds the categories
    return { source: withSheet(found.sheet.name, addressOf(found.place)), by: by === 'Rows' || (by !== 'Columns' && right - left > bottom - top) ? 'Rows' : 'Columns' }
  }
  const pointsOf = (sheet: Sheet, at: Place) => ({
    left: lines(0, at.left - 1).reduce((sum, column) => sum + (sheet.widths?.get(column) ?? WIDE), 0), top: lines(0, at.top - 1).reduce((sum, row) => sum + (sheet.heights?.get(row) ?? HIGH), 0),
    width: lines(at.left, at.right).reduce((sum, column) => sum + (sheet.widths?.get(column) ?? WIDE), 0), height: lines(at.top, at.bottom).reduce((sum, row) => sum + (sheet.heights?.get(row) ?? HIGH), 0),
  })
  const KINDS_OF_EXCEL = /^(Column|Bar|Line|Area|Pie|Doughnut|XYScatter|Radar|Surface|Bubble|Stock|Cylinder|Cone|Pyramid|3DColumn|3D|Treemap|Sunburst|Waterfall|Funnel|Histogram|Pareto|Boxwhisker|RegionMap)/i
  const ofAxis = (work: (axis: Axis, c: GraphCall) => Answer): Do => chart((one, _sheet, _book, at, c) => {
    if (/^(Pie|Doughnut)$/.test(one.kind)) throw missing('an axis: a chart of this kind has none')
    const name = /^value/i.test(at.axis!) ? 'value' : /^category/i.test(at.axis!) ? 'category' : null
    if (!name) throw at.axis === 'seriesAxis' ? missing('the axis of the series') : wrong('valueAxis, categoryAxis or seriesAxis.')
    if (one[name] === NO_AXIS) one[name] = { ...NO_AXIS }
    return work(one[name], c)
  })
  const axisShown = (axis: Axis) => ({ id: '', maximum: axis.most ?? '', minimum: axis.least ?? '', majorUnit: axis.step ?? '', minorUnit: '' })
  /** A number, or "" to let Excel choose. */
  const borderIn = (value: unknown): number | null => {
    if (value === null || value === '') return null
    if (typeof value !== 'number') throw wrong('A border of an axis is a number, or "" for one that Excel chooses.')
    return value
  }

  return {
    // ── Ranges
    [`GET ${ON}`]: readRange,
    [`PATCH ${ON}`]: writeRange,
    [`GET ${ON}/format`]: place(({ sheet, place: at }, _book, c) => base.one(c, formatShown(sheet, at))),
    [`PATCH ${ON}/format`]: place(({ sheet, place: at }, _book, c) => {
      const { columnWidth, rowHeight, horizontalAlignment, verticalAlignment, wrapText } = c.body
      if ([columnWidth, rowHeight, horizontalAlignment, verticalAlignment, wrapText].every(one => one === undefined)) throw wrong('Nothing here is a format of a range.')
      if (columnWidth !== undefined) {
        open(sheet, 'formatColumns')
        for (const column of lines(at.left, at.right)) (sheet.widths ??= new Map()).set(column, sizeIn(columnWidth, 1790, 'columnWidth'))
      }
      if (rowHeight !== undefined) {
        open(sheet, 'formatRows')
        for (const row of lines(at.top, inUse(sheet, at).bottom)) (sheet.heights ??= new Map()).set(row, sizeIn(rowHeight, 409, 'rowHeight'))
      }
      if ([horizontalAlignment, verticalAlignment, wrapText].some(one => one !== undefined)) {
        open(sheet, 'formatCells')
        const across = horizontalAlignment === undefined ? undefined : oneOf(horizontalAlignment, ['General', 'Left', 'Center', 'Right', 'Fill', 'Justify', 'CenterAcrossSelection', 'Distributed'], 'horizontalAlignment')
        const down = verticalAlignment === undefined ? undefined : oneOf(verticalAlignment, ['Top', 'Center', 'Bottom', 'Justify', 'Distributed'], 'verticalAlignment')
        looks(sheet, at, look => ({ ...look, ...(across && { horizontal: across === 'General' ? undefined : across }), ...(down && { vertical: down === 'Bottom' ? undefined : down }), ...(wrapText !== undefined && { wrap: wrapText === true }) }))
      }
      return base.one(c, formatShown(sheet, at))
    }),
    [`GET ${ON}/format/font`]: place(({ sheet, place: at }, _book, c) => base.one(c, fontShown(sheet, at))),
    [`PATCH ${ON}/format/font`]: place(({ sheet, place: at }, _book, c) => {
      open(sheet, 'formatCells')
      const { bold, italic, underline, color, size, name } = c.body
      const line = underline === undefined ? undefined : oneOf(underline, ['None', 'Single', 'Double'], 'underline')
      const change: Look = {
        ...(bold !== undefined && { bold: bold === true }), ...(italic !== undefined && { italic: italic === true }), ...(line !== undefined && { underline: line === 'None' ? undefined : (line as 'Single' | 'Double') }), ...(color !== undefined && { color: colorIn(color) === '#000000' ? undefined : colorIn(color) }),
        ...(size !== undefined && { size: sizeIn(size, 409, 'size') === 11 ? undefined : Number(size) }), ...(name !== undefined && { font: String(name) === 'Calibri' ? undefined : String(name) }),
      }
      looks(sheet, at, look => ({ ...look, ...change }))
      return base.one(c, fontShown(sheet, at))
    }),
    [`GET ${ON}/format/fill`]: place(({ sheet, place: at }, _book, c) => base.one(c, { color: common(cellsIn(sheet, at).map(({ look }) => look?.fill ?? '#FFFFFF')) ?? '' })),
    [`PATCH ${ON}/format/fill`]: place(({ sheet, place: at }, _book, c) => {
      open(sheet, 'formatCells')
      const fill = colorIn(c.body.color)
      looks(sheet, at, look => ({ ...look, fill }))
      return base.one(c, { color: fill })
    }),
    [`POST ${ON}/format/fill/clear`]: place(({ sheet, place: at }) => {
      open(sheet, 'formatCells')
      looks(sheet, at, look => ({ ...look, fill: undefined }))
      return { status: 200 }
    }),
    [`POST ${ON}/format/autofitColumns`]: place(({ sheet, place: at }) => {
      open(sheet, 'formatColumns')
      // about five and a half points for each sign
      for (const column of lines(at.left, at.right)) (sheet.widths ??= new Map()).set(column, Math.min(1000, Math.max(12, ...lines(at.top, Math.min(at.bottom, usedIn(sheet, true).bottom)).map(row => String(kit.valueAt(sheet, row, column)).length * 5.25 + 5.25))))
      return { status: 200 }
    }),
    [`POST ${ON}/insert`]: place(({ sheet, place: at }, book, c) => {
      const shift = oneOf(c.body.shift, ['Down', 'Right'], 'shift') as 'Down' | 'Right'
      open(sheet, shift === 'Down' && at.left === 0 && at.right === 16_383 ? 'insertRows' : shift === 'Right' && at.top === 0 && at.bottom === 1_048_575 ? 'insertColumns' : undefined)
      hindered(makeRoom(book, sheet, at, shift))
      return base.one(c, rangeShown(book, sheet, at, c.query.get('$select')))
    }),
    [`POST ${ON}/delete`]: place(({ sheet, place: at }, book, c) => {
      const shift = oneOf(c.body.shift, ['Up', 'Left'], 'shift') as 'Up' | 'Left'
      open(sheet)
      const table = book.tables.find(one => one.sheet === sheet && holds(at, one.place))
      if (table) throw notPlayed('deleting the cells of a whole table')
      hindered(closeUp(book, sheet, at, shift))
      return { status: 204 }
    }),
    [`POST ${ON}/clear`]: place(({ sheet, place: at }, _book, c) => {
      const what = c.body.applyTo === undefined || c.body.applyTo === '' ? 'All' : oneOf(c.body.applyTo, ['All', 'Formats', 'Contents'], 'applyTo')
      open(sheet, what === 'Formats' ? 'formatCells' : undefined)
      for (const [key, cell] of sheet.cells) {
        const [row, column] = key.split(',').map(Number) as [number, number]
        if (row < at.top || row > at.bottom || column < at.left || column > at.right) continue
        if (what === 'All') sheet.cells.delete(key)
        else if (what === 'Contents') set(sheet, row, column, { value: null, formula: null })
        else set(sheet, row, column, { value: cell.value, format: null, look: undefined as never })
      }
      if (what !== 'Contents' && sheet.merged) sheet.merged = sheet.merged.filter(one => !crosses(one, at))
      return { status: 200 }
    }),
    [`POST ${ON}/merge`]: place(({ sheet, place: at }, book, c) => {
      open(sheet)
      if (c.body.across !== undefined && typeof c.body.across !== 'boolean') throw wrong('across is true or false.')
      if (book.tables.some(one => one.sheet === sheet && crosses(one.place, at))) throw wrong('Cells of a table can not be merged.')
      const areas = c.body.across === true ? lines(at.top, at.bottom).map(row => ({ ...at, top: row, bottom: row })) : [at]
      sheet.merged = (sheet.merged ?? []).filter(one => !crosses(one, at))
      for (const area of areas) {
        if (area.top === area.bottom && area.left === area.right) continue
        // "only the upper-left value is kept": https://support.microsoft.com/en-us/office/merge-and-unmerge-cells-5cbd15d5-9375-4540-907f-c673a93fcedf
        const first = grid(area, (row, column) => ({ row, column, cell: sheet.cells.get(cellKey(row, column)) })).flat().find(({ cell }) => cell && (cell.value !== null || cell.formula !== null))
        for (const row of lines(area.top, area.bottom)) for (const column of lines(area.left, area.right)) if (first?.row !== row || first.column !== column) set(sheet, row, column, { value: null, formula: null })
        if (first?.cell && (first.row !== area.top || first.column !== area.left)) {
          set(sheet, first.row, first.column, { value: null, formula: null })
          set(sheet, area.top, area.left, { value: first.cell.value, formula: first.cell.formula })
        }
        sheet.merged.push(area)
      }
      return { status: 200 }
    }),
    [`POST ${ON}/unmerge`]: place(({ sheet, place: at }) => {
      open(sheet)
      if (sheet.merged) sheet.merged = sheet.merged.filter(one => !crosses(one, at))
      return { status: 204 }
    }),
    // the rows that no filter hides: https://learn.microsoft.com/en-us/graph/api/workbookrange-visibleview
    [`GET ${ON}/visibleView`]: place(({ sheet, place: at }, book, c) => {
      const hidden = new Set(book.tables.filter(one => one.sheet === sheet).flatMap(hiddenRows))
      const rows = lines(at.top, at.bottom).filter(row => !hidden.has(row))
      const each = <T>(one: (row: number, column: number) => T) => rows.map(row => lines(at.left, at.right).map(column => one(row, column)))
      return base.one(c, { '@odata.type': '#microsoft.graph.workbookRangeView', cellAddresses: each((row, column) => withSheet(sheet.name, `${columnName(column)}${row + 1}`)), columnCount: at.right - at.left + 1, index: 0, rowCount: rows.length, values: each((row, column) => kit.valueAt(sheet, row, column)) })
    }),
    [`POST ${ON}/sort/apply`]: place(({ sheet, place: at }, book, c) => {
      open(sheet)
      const tables = book.tables.filter(one => one.sheet === sheet && crosses(one.place, at))
      if (tables.some(one => !holds({ ...one.place, top: one.place.top + (one.header ? 1 : 0), bottom: one.place.bottom - (one.totals ? 1 : 0) }, at))) throw excel(409, 'conflict', 'conflictUncategorized', 'The range is partly in a table: sort the table.')
      sortRows(kit, sheet, at, c.body, new Set(tables.flatMap(hiddenRows)))
      return { status: 200 }
    }),
    'GET /worksheets/{sheet}/usedRange': used(false),
    'GET /worksheets/{sheet}/usedRange(valuesOnly=true)': used(true),
    'GET /worksheets/{sheet}/usedRange(valuesOnly=false)': used(false),

    // ── Sheets
    'GET /worksheets': (book, _at, c) => list(c, book.sheets.map(s => sheetShown(book, s))),
    'POST /worksheets': newSheet,
    'POST /worksheets/add': newSheet,
    'GET /worksheets/{sheet}': (book, at, c) => base.one(c, sheetShown(book, sheetIn(book, at.sheet!))),
    'PATCH /worksheets/{sheet}': (book, at, c) => {
      const sheet = sheetIn(book, at.sheet!)
      const { name, position, visibility } = c.body
      if (name === undefined && position === undefined && visibility === undefined) throw wrong('name, position or visibility is what can be changed here.')
      const newName = name === undefined ? null : nameIn(book, String(name), sheet)
      if (position !== undefined && (!Number.isInteger(position) || Number(position) < 0 || Number(position) >= book.sheets.length)) throw wrong(`position is from 0 to ${book.sheets.length - 1}.`)
      if (visibility !== undefined) {
        const seen = oneOf(visibility, ['Visible', 'Hidden', 'VeryHidden'], 'visibility')
        if (seen !== 'Visible' && isLastSeen(book, sheet)) throw excel(400, 'badRequest', 'unsupportedOperation', 'A workbook has at least one sheet that can be seen.')
        sheet.hidden = seen !== 'Visible'
      }
      if (newName !== null) sheetNamed(book, sheet, newName)
      if (position !== undefined) {
        book.sheets.splice(book.sheets.indexOf(sheet), 1)
        book.sheets.splice(Number(position), 0, sheet)
      }
      return base.one(c, sheetShown(book, sheet))
    },
    'DELETE /worksheets/{sheet}': (book, at) => {
      const sheet = sheetIn(book, at.sheet!)
      if (book.sheets.length === 1 || isLastSeen(book, sheet)) throw excel(400, 'badRequest', 'unsupportedOperation', 'A workbook has at least one sheet that can be seen.')
      sheetNamed(book, sheet, null)
      return { status: 204 }
    },
    'GET /worksheets/{sheet}/protection': (book, at, c) => base.one(c, protectionShown(sheetIn(book, at.sheet!))),
    'POST /worksheets/{sheet}/protection/protect': (book, at, c) => {
      const sheet = sheetIn(book, at.sheet!)
      if (sheet.protection) throw excel(400, 'badRequest', 'invalidOperation', 'The worksheet is protected already.')
      const options = c.body.options ?? {}
      if (!isRecord(options) || Object.entries(options).some(([name, value]) => !name.startsWith('@') && (!PROTECTED.some(one => allows(one) === name) || typeof value !== 'boolean'))) throw wrong('options is a record such as { "allowSort": true }.')
      sheet.protection = { hash: null, allows: PROTECTED.filter(name => options[allows(name)] === true) }
      return { status: 200 }
    },
    'POST /worksheets/{sheet}/protection/unprotect': (book, at) => {
      const sheet = sheetIn(book, at.sheet!)
      // Graph takes no password here, so only a person can end such a protection
      if (sheet.protection?.hash) throw excel(403, 'forbidden', 'accessDenied', 'The password you supplied is not correct.')
      delete sheet.protection
      return { status: 200 }
    },

    // ── Charts
    'GET /worksheets/{sheet}/charts': (book, at, c) => list(c, (sheetIn(book, at.sheet!).charts ?? []).map(chartShown)),
    'POST /worksheets/{sheet}/charts/add': (book, at, c) => {
      const sheet = sheetIn(book, at.sheet!)
      open(sheet)
      const kind = String(c.body.type)
      if (!CHART_KINDS.includes(kind)) throw KINDS_OF_EXCEL.test(kind) ? notPlayed(`a chart of the kind ${kind}`) : wrong('type is a kind of chart such as ColumnClustered, Line or Pie.')
      const data = dataIn(book, sheet, c.body.sourceData, c.body.seriesBy)
      const id = Math.max(0, ...book.sheets.flatMap(one => (one.charts ?? []).map(other => other.id))) + 1
      let n = (sheet.charts?.length ?? 0) + 1
      while (sheet.charts?.some(one => isSame(one.name, `Chart ${n}`))) n++
      const made: Chart = { id, name: `Chart ${n}`, kind, ...data, names: new Map(), title: { text: 'Chart Title', visible: true, overlay: false }, legend: { visible: true, position: 'Bottom', overlay: false }, value: { ...NO_AXIS }, category: { ...NO_AXIS }, top: 75, left: 192, width: 360, height: 216 }
      const { all } = seriesOf(made, book)
      if (all.length === 1) Object.assign(made, { title: { ...made.title, text: all[0]!.name }, legend: { ...made.legend, visible: /^(Pie|Doughnut)$/.test(kind) } })
      ;(sheet.charts ??= []).push(made)
      return { status: 201, body: chartShown(made) }
    },
    'GET /worksheets/{sheet}/charts/{chart}': chart((one, _sheet, _book, _at, c) => base.one(c, chartShown(one))),
    'PATCH /worksheets/{sheet}/charts/{chart}': chart((one, sheet, _book, _at, c) => {
      const { name } = c.body
      if (name !== undefined) {
        if (typeof name !== 'string' || name === '' || name.length > 255) throw wrong('A chart has a name of 1 to 255 characters.')
        if (sheet.charts!.some(other => other !== one && isSame(other.name, name))) throw taken()
        one.name = name
      }
      for (const key of ['top', 'left', 'width', 'height'] as const) if (c.body[key] !== undefined) one[key] = sizeIn(c.body[key], 100_000, key)
      return base.one(c, chartShown(one))
    }),
    'DELETE /worksheets/{sheet}/charts/{chart}': chart((one, sheet) => {
      sheet.charts!.splice(sheet.charts!.indexOf(one), 1)
      if (sheet.charts!.length === 0) delete sheet.charts
      return { status: 200 }
    }),
    'POST /worksheets/{sheet}/charts/{chart}/setData': chart((one, sheet, book, _at, c) => {
      Object.assign(one, dataIn(book, sheet, c.body.sourceData, c.body.seriesBy), { names: new Map() })
      return { status: 200 }
    }),
    'POST /worksheets/{sheet}/charts/{chart}/setPosition': chart((one, sheet, book, _at, c) => {
      const first = rangeIn(book, String(c.body.startCell ?? ''), sheet).place
      const last = c.body.endCell === undefined || c.body.endCell === null ? null : rangeIn(book, String(c.body.endCell), sheet).place
      const points = pointsOf(sheet, { ...first, bottom: last?.bottom ?? first.bottom, right: last?.right ?? first.right })
      Object.assign(one, { top: points.top, left: points.left, ...(last && { width: points.width, height: points.height }) })
      return { status: 200 }
    }),
    'GET /worksheets/{sheet}/charts/{chart}/title': chart((one, _sheet, _book, _at, c) => base.one(c, { ...one.title })),
    'PATCH /worksheets/{sheet}/charts/{chart}/title': chart((one, _sheet, _book, _at, c) => {
      one.title = { text: typeof c.body.text === 'string' ? c.body.text : one.title.text, visible: typeof c.body.visible === 'boolean' ? c.body.visible : c.body.text === undefined ? one.title.visible : true, overlay: typeof c.body.overlay === 'boolean' ? c.body.overlay : one.title.overlay }
      return base.one(c, { ...one.title })
    }),
    'GET /worksheets/{sheet}/charts/{chart}/legend': chart((one, _sheet, _book, _at, c) => base.one(c, { ...one.legend })),
    'PATCH /worksheets/{sheet}/charts/{chart}/legend': chart((one, _sheet, _book, _at, c) => {
      const { visible, position, overlay } = c.body
      one.legend = { visible: typeof visible === 'boolean' ? visible : one.legend.visible, position: position === undefined ? one.legend.position : oneOf(position, LEGEND_PLACES, 'position'), overlay: typeof overlay === 'boolean' ? overlay : one.legend.overlay }
      return base.one(c, { ...one.legend })
    }),
    'GET /worksheets/{sheet}/charts/{chart}/axes/{axis}': ofAxis((axis, c) => base.one(c, axisShown(axis))),
    'PATCH /worksheets/{sheet}/charts/{chart}/axes/{axis}': ofAxis((axis, c) => {
      const { minimum, maximum, majorUnit } = c.body
      const to = { least: minimum === undefined ? axis.least : borderIn(minimum), most: maximum === undefined ? axis.most : borderIn(maximum), step: majorUnit === undefined ? axis.step : borderIn(majorUnit) }
      if (to.least !== null && to.most !== null && to.least >= to.most) throw wrong('minimum is below maximum.')
      Object.assign(axis, to)
      return base.one(c, axisShown(axis))
    }),
    'GET /worksheets/{sheet}/charts/{chart}/axes/{axis}/title': ofAxis((axis, c) => base.one(c, { text: axis.title ?? '', visible: axis.title !== null })),
    'PATCH /worksheets/{sheet}/charts/{chart}/axes/{axis}/title': ofAxis((axis, c) => {
      if (typeof c.body.text === 'string') axis.title = c.body.text === '' ? null : c.body.text
      if (c.body.visible === false) axis.title = null
      return base.one(c, { text: axis.title ?? '', visible: axis.title !== null })
    }),
    'GET /worksheets/{sheet}/charts/{chart}/series': chart((one, _sheet, book, _at, c) => list(c, seriesOf(one, book).all.map(({ name }) => ({ name })))),
    'PATCH /worksheets/{sheet}/charts/{chart}/series/{series}': chart((one, _sheet, book, at, c) => {
      const all = seriesOf(one, book).all
      const index = /^\d+$/.test(at.series!) ? Number(at.series) : all.findIndex(({ name }) => isSame(name, at.series!))
      if (!all[index]) throw missing(`the series ${at.series!.slice(0, 40)}`)
      if (typeof c.body.name !== 'string') throw wrong('name is a text.')
      one.names.set(index, c.body.name)
      return base.one(c, { name: c.body.name })
    }),
    ...Object.fromEntries(['image', "image(width={width},height={height},fittingMode='{mode}')", 'image(width={width},height={height})', 'image(width={width})'].map((name): [string, Do] => [`GET /worksheets/{sheet}/charts/{chart}/${name}`, chart((one, _sheet, book, at) => {
      const [width, height] = [at.width, at.height].map(size => (size === undefined ? 0 : Number(size))) as [number, number]
      if (![width, height].every(size => Number.isInteger(size) && size >= 0 && size <= 10_000) || (at.mode !== undefined && !['Fit', 'FitAndCenter', 'Fill'].some(mode => isSame(mode, at.mode!)))) throw wrong('width and height are numbers of points, and fittingMode is Fit, FitAndCenter or Fill.')
      // it keeps its shape and fits into both
      const by = at.mode !== undefined && isSame(at.mode, 'Fill') ? null : Math.min(width ? width / one.width : Infinity, height ? height / one.height : Infinity)
      const [wide, high] = by === null ? [width || one.width, height || one.height] : by === Infinity ? [one.width, one.height] : [one.width * by, one.height * by]
      return { status: 200, body: { value: Buffer.from(pictureOf(one, book, Math.max(1, Math.round(wide)), Math.max(1, Math.round(high)))).toString('base64') } }
    })])),

    // ── Names, comments, functions
    'GET /names': (book, _at, c) => list(c, (book.names ?? []).filter(one => one.sheet === null).map(one => nameShown(one))),
    'GET /worksheets/{sheet}/names': (book, at, c) => list(c, (book.names ?? []).filter(one => one.sheet === sheetIn(book, at.sheet!)).map(one => nameShown(one))),
    // https://learn.microsoft.com/en-us/graph/api/nameditem-get
    'GET /names/{name}': (book, at, c) => {
      const found = (book.names ?? []).find(one => one.sheet === null && isSame(one.name, at.name!))
      if (!found) throw missing(`the name ${JSON.stringify(at.name!.slice(0, 80))}`)
      return base.one(c, nameShown(found))
    },
    'GET /names/{name}/range': (book, at, c) => {
      const found = (book.names ?? []).find(one => one.sheet === null && isSame(one.name, at.name!))
      if (!found) throw missing(`the name ${at.name!.slice(0, 80)}`)
      const address = found.value.replace(/^=/, '')
      if (!placeOf(address.slice(address.lastIndexOf('!') + 1))) throw missing('a range: this name is a value')
      const { sheet, place: where } = rangeIn(book, address, null)
      return base.one(c, rangeShown(book, sheet, where, c.query.get('$select')))
    },
    'GET /comments': (book, _at, c) => list(c, (book.comments ?? []).map(({ id, text }) => ({ id, content: text, contentType: 'plain' }))),
    'GET /comments/{comment}/replies': (book, at, c) => {
      const found = (book.comments ?? []).find(({ id }) => isSame(id, at.comment!))
      if (!found) throw missing('the comment')
      return list(c, found.replies.map(({ id, text }) => ({ id, content: text, contentType: 'plain' })))
    },
    'POST /functions/{function}': (book, at, c) => {
      const known = FUNCTIONS[at.function!.toLowerCase()]
      if (!known) throw notPlayed(`the function ${at.function!}`)
      const [name, ...names] = known
      const strange = Object.keys(c.body).find(key => !names.some(one => isSame(one, key)))
      if (strange) throw wrong(`${name} has no argument ${JSON.stringify(strange.slice(0, 40))}.`)
      const given = names.map(one => Object.entries(c.body).find(([key]) => isSame(key, one))?.[1])
      while (given.length > 0 && (given.at(-1) === undefined || given.at(-1) === null)) given.pop()
      const args = given.flatMap((value, i) => (names[i] === 'values' && Array.isArray(value) ? value : [value]))
      for (const arg of args) if (isRecord(arg)) rangeIn(book, String(arg.Address ?? arg.address ?? ''), null)
      const found = resultOf(book, name, args.map(arg => (isRecord(arg) ? { Address: String(arg.Address ?? arg.address) } : arg)), kit.now)
      if (!found) throw notPlayed(`the function ${name}`)
      return { status: 200, body: { '@odata.type': '#microsoft.graph.workbookFunctionResult', ...found } }
    },
  }
  function nameShown({ name, value, comment, hidden, sheet }: NonNullable<Workbook['names']>[number]) {
    const text = value.replace(/^=/, '')
    const isPlace = placeOf(text.slice(text.lastIndexOf('!') + 1)) !== null
    const type = isPlace ? 'Range' : /^"/.test(text) ? 'String' : /^-?[\d.]+$/.test(text) ? 'Double' : /^(TRUE|FALSE)$/i.test(text) ? 'Boolean' : 'Range'
    return { name, comment, scope: sheet ? 'Worksheet' : 'Workbook', type, value: type === 'Double' ? Number(text) : type === 'String' ? text.slice(1, -1) : value, visible: !hidden }
  }
}
