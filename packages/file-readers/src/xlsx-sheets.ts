/**
 * Reads the sheets of an Excel workbook as rows of cells (DRD-3), piece by piece: a sheet of a million rows is read as
 * far as `MAX_FILLED_CELLS` allows and only counted after that. A cell knows its column from its address, so a blank
 * one never moves the values beside it. Hidden sheets are read after all others, and hidden rows and columns are marked.
 * Words that nobody sees, such as white on white, stand between the marks of `unseen.ts` (`xlsx-unseen.ts`, SRC-16).
 */
import { columnIndex, shownNumber, storedCells, unescapeXml, xmlAttribute, type StoredCell } from '@nexgile/sheet-cells'
import { type FileBytes } from './bytes.ts'
import { readInPieces } from './office-package.ts'
import { MAX_FORMULA_LINES, SheetFormulas } from './xlsx-formulas.ts'
import { allLines, areaOf, areasOf, isOn, oneLine, openWorkbook, type Area, type Remark, type WorkbookFacts, type WorkbookParts, withOwnResult } from './xlsx-workbook.ts'

/** Filled cells of a workbook that are read at most. */
export const MAX_FILLED_CELLS = 100_000

export interface Cell {
  /** 0 is column A. */
  column: number
  /** The value as Excel shows it. */
  text: string
  kind: 'text' | 'number' | 'date'
  /** Of a workbook: which of its styles the cell has. */
  style?: number
}
export interface Row {
  /** 1 is the first row. */
  number: number
  hidden: boolean
  /** At least one, by column, none of them blank. */
  cells: Cell[]
}
export interface Sheet {
  name: string
  /** Its part of the file. */
  path: string
  hidden: boolean
  isHiddenColumn: (column: number) => boolean
  rows: Row[]
  /** Areas whose cells were made one. */
  merged: Area[]
  /** The notes and comments on its cells, in the file's order. */
  remarks: Remark[]
  formulas: SheetFormulas
  entryRules: EntryRule[]
  /** Set when not every cell was read: the row where reading stopped, and how many filled cells were left out. */
  stopped: { row: number; cells: number } | null
}

/** What Excel lets a person enter in some cells ("data validation"). */
export interface EntryRule {
  /** The cells: areas with spaces between them. */
  cells: string
  type: string
  operator: string
  /** What it compares with; a list's values or where they stand. */
  formulas: string[]
  /** Whether Excel refuses what does not fit, instead of only saying so. */
  isEnforced: boolean
  /** What Excel tells the person before and after an entry. */
  messages: string[]
}

export interface Workbook extends WorkbookFacts {
  /** The part that names the sheets. */
  path: string
  /** In the order Excel shows them, hidden ones last; one that holds only a chart is none of them (`chartSheets`). */
  sheets: Sheet[]
}

/**
 * Hands on each element of the names, whole and without a prefix (`x:row` is `row`), while the part is unpacked. None
 * of the names may stand inside another one.
 */
export function eachElement(bytes: FileBytes, path: string, names: string[], onElement: (name: string, xml: string) => void): boolean {
  const begin = new RegExp(`<((?:[\\w.-]+:)?)(${names.join('|')})(?=[\\s/>])`, 'g')
  let text = ''
  /** The end of an element that is longer than what was unpacked so far, the pieces in which it did not come, and the last characters of them. */
  let [awaited, last] = ['', '']
  let pieces: string[] = []
  return readInPieces(bytes, path, (piece) => {
    pieces.push(piece)
    if (awaited !== '') {
      // looked for in what is new alone: from the element's beginning each time, one long row would take minutes
      const news = last + piece
      last = lastOf(news, awaited.length)
      if (!news.includes(awaited)) return
    }
    text += pieces.join('')
    pieces = []
    awaited = ''
    let read = 0
    for (;;) {
      begin.lastIndex = read
      const found = begin.exec(text)
      if (!found) {
        // the last characters may be the start of a tag
        const tag = text.lastIndexOf('<')
        read = Math.max(read, tag < 0 || text.length - tag > LONGEST_NAME ? text.length : tag)
        break
      }
      read = found.index
      const [, prefix, name] = found as unknown as [string, string, string]
      const end = endOfElement(text, found.index, `</${prefix}${name}>`)
      if (typeof end === 'string') {
        awaited = end
        last = lastOf(text, end.length)
        break
      }
      const xml = text.slice(found.index, end)
      onElement(name, prefix ? xml.replaceAll(`<${prefix}`, '<').replaceAll(`</${prefix}`, '</') : xml)
      read = end
    }
    text = text.slice(read)
  })
}

/** A tag's name with its prefix is shorter. */
const LONGEST_NAME = 1_000
const lastOf = (text: string, length: number) => text.slice(Math.max(0, text.length - length))

/** Where the element that begins at `from` ends; while its end is still to come, the characters that it waits for. */
function endOfElement(text: string, from: number, closing: string): number | string {
  const tag = text.indexOf('>', from)
  if (tag < 0) return '>'
  if (text[tag - 1] === '/') return tag + 1
  const end = text.indexOf(closing, tag)
  return end < 0 ? closing : end + closing.length
}

/** The last row of a sheet in Excel, and in the other programs that open its files. */
const LAST_ROW = 1_048_576

/** The number of a row, from its tag or one more than `before`. A file that names a row behind the last one is broken, or made to fill the memory. */
export function rowNumber(tag: string, before: number): number {
  const number = Number(xmlAttribute(tag, 'r')) || before + 1
  if (number > LAST_ROW) throw new Error('the sheet names a row that no sheet has')
  return number
}

/** Stands in a cell whose formula has no stored result. */
const NOT_CALCULATED = '(not calculated)'
/** Whether a formula's result is stored; a result that is an empty text is one. */
const isCalculated = ({ type, value }: Pick<StoredCell, 'type' | 'value'>) => type === 'str' || (value !== undefined && value !== '')

/** A cell's value as Excel shows it; the place of its string for one that names a shared string. */
function valueOf({ type, style, value, rich, formula }: StoredCell, { formats, since1904, looks }: WorkbookParts, words: (text: string) => string): Pick<Cell, 'text' | 'kind'> | { string: number } {
  const text = (value: string) => ({ text: value, kind: 'text' as const })
  if (type === 's') return value === undefined ? text('') : { string: Number(value) }
  if (value === undefined || value === '') return text(formula && !isCalculated({ type, value }) ? NOT_CALCULATED : '')
  if (type === 'b') return text(isOn(value) ? 'TRUE' : 'FALSE')
  // a date as text, with a time only when it has one
  if (type === 'd') return { text: value.replace(/T00:00(:00(\.0+)?)?Z?$/, '').replace('T', ' '), kind: 'date' }
  if (type !== 'n' || !Number.isFinite(Number(value))) return text(rich ? looks.asSeen(rich, style, words) : looks.signed(words(value), style))
  const shown = shownNumber(Number(value), formats[style], since1904)
  // a format can show a tick for a 1 and a cross for a 0
  return { text: /\d/.test(shown.text) ? shown.text : looks.signed(shown.text, style), kind: shown.isDate ? 'date' : 'number' }
}

/**
 * `lines`: a cell of several lines keeps them, instead of having them as one. `unseen`: words that nobody sees stand
 * between their marks, for a caller that hands the text to `leaveOut`; for all others they are words as any other.
 */
export function readWorkbook(bytes: FileBytes, maxCells = MAX_FILLED_CELLS, { lines = false, unseen = false }: { lines?: boolean; unseen?: boolean } = {}): Workbook {
  const workbook = openWorkbook(bytes)
  const words = lines ? allLines : oneLine
  /** The cells that wait for a shared string, by the string's place. */
  const waiting = new Map<number, Cell[]>()
  /** The cells of text, by the style that says how they look and the sheet's areas that something else may colour. */
  const looks = new Map<Cell, { style: number; row: number; coloured: Area[]; rich?: string }>()
  let filled = 0
  const room = { lines: MAX_FORMULA_LINES }
  const inOrder = [...workbook.sheets.filter((s) => !s.hidden), ...workbook.sheets.filter((s) => s.hidden)]
  const sheets = inOrder.map(({ name, path, hidden, remarks, tables: coloured }): Sheet => {
    const hiddenColumns: Array<[from: number, to: number]> = []
    const sheet: Sheet = { name, path, hidden, isHiddenColumn: (column) => hiddenColumns.some(([from, to]) => from <= column && column <= to), rows: [], merged: [], remarks, formulas: new SheetFormulas(room), entryRules: [], stopped: null }
    let number = 0
    const there = eachElement(bytes, path, ['col', 'row', 'mergeCell', 'dataValidation', 'conditionalFormatting'], (element, xml) => {
      if (element === 'col') {
        const isHidden = isOn(xmlAttribute(xml, 'hidden') ?? '') || Number(xmlAttribute(xml, 'width') ?? 1) === 0
        if (isHidden) hiddenColumns.push([Number(xmlAttribute(xml, 'min')) - 1, Number(xmlAttribute(xml, 'max')) - 1])
        return
      }
      if (element === 'mergeCell') {
        const area = areaOf(xmlAttribute(xml, 'ref') ?? '')
        if (area) sheet.merged.push(area)
        return
      }
      const tag = xml.slice(0, xml.indexOf('>') + 1)
      if (element === 'conditionalFormatting') {
        coloured.push(...areasOf(xmlAttribute(tag, 'sqref') || insideOf(xml, 'sqref')))
        return
      }
      if (element === 'dataValidation') {
        const rule = entryRuleOf(tag, xml)
        if (rule && room.lines-- > 0) sheet.entryRules.push(rule)
        else if (rule) sheet.formulas.leftOut = true
        return
      }
      number = rowNumber(tag, number)
      const cells: Cell[] = []
      const formulas: Array<[column: number, cell: StoredCell]> = []
      const places: Array<[place: number, cell: Cell]> = []
      const rich = new Map<Cell, string>()
      let column = -1
      for (const given of storedCells(xml)) {
        const stored = withOwnResult(given, workbook)
        column = stored.ref ? columnIndex(stored.ref.replace(/[^A-Za-z]/g, '')) : column + 1
        if (stored.formula && column >= 0) formulas.push([column, stored])
        const value = valueOf(stored, workbook, words)
        if (column < 0 || ('text' in value && value.text === '')) continue
        const cell: Cell = 'text' in value ? { column, ...value, style: stored.style } : { column, text: '', kind: 'text', style: stored.style }
        cells.push(cell)
        if (stored.rich) rich.set(cell, stored.rich)
        if ('string' in value) places.push([value.string, cell])
      }
      if (cells.length === 0 && formulas.length === 0) return
      if (sheet.stopped || filled + cells.length > maxCells) {
        sheet.stopped ??= { row: number, cells: 0 }
        sheet.stopped.cells += cells.length
        filled = maxCells
        return
      }
      filled += cells.length
      // only now: what is left out may be millions of cells
      if (unseen) for (const cell of cells) if (cell.kind === 'text') looks.set(cell, { style: cell.style!, row: number, coloured, rich: rich.get(cell) })
      if (cells.length > 0) sheet.rows.push({ number, hidden: isOn(xmlAttribute(tag, 'hidden') ?? ''), cells })
      for (const [at, stored] of formulas) sheet.formulas.add(number, at, stored.formula!, isCalculated(stored), areaOf(stored.formula!.range ?? ''))
      for (const [place, cell] of places) {
        const same = waiting.get(place)
        if (same) same.push(cell)
        else waiting.set(place, [cell])
      }
    })
    if (!there) throw new Error('a sheet is missing')
    return sheet
  })
  const isColoured = ({ column }: Cell, { row, coloured }: { row: number; coloured: Area[] }) => coloured.some((area) => area.fromRow <= row && row <= area.toRow && area.fromColumn <= column && column <= area.toColumn)
  if (waiting.size > 0 && workbook.stringsPath) {
    let place = 0
    eachElement(bytes, workbook.stringsPath, ['si'], (_, xml) => {
      const cells = waiting.get(place++)
      if (!cells) return
      const text = workbook.looks.ofString(xml, words)
      for (const cell of cells) {
        const look = looks.get(cell)
        const passages = look && workbook.looks.passages(xml, look.style, isColoured(cell, look))
        cell.text = passages ? words(passages) : typeof text === 'string' ? text : text(cell.style)
        if (passages) looks.delete(cell)
      }
    })
  }
  for (const [cell, look] of looks) {
    const passages = look.rich && workbook.looks.passages(look.rich, look.style, isColoured(cell, look))
    cell.text = passages ? words(passages) : workbook.looks.shown(cell.text, look.style, isColoured(cell, look))
  }
  // text of spaces alone is a blank cell; the file may name them in any order
  for (const sheet of sheets) {
    sheet.rows = sheet.rows.flatMap((row) => {
      const cells = row.cells.filter((cell) => cell.text !== '').sort((a, b) => a.column - b.column)
      return cells.length > 0 ? [{ ...row, cells }] : []
    })
  }
  return { path: workbook.path, sheets, names: workbook.names, otherFiles: workbook.otherFiles, chartSheets: workbook.chartSheets, cellsOf: workbook.cellsOf, since1904: workbook.since1904, isUncalculated: workbook.isUncalculated }
}

/** The inside of an element with any prefix; newer versions of Excel write a formula within another element (`<xm:f>`). */
const insideOf = (xml: string, name: string): string => {
  const inside = new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(xml)?.[1] ?? ''
  return unescapeXml(inside.replace(/<[^>]*>/g, '')).trim()
}

/** Null for one that allows everything without a word, or that names cells that are gone. */
function entryRuleOf(tag: string, xml: string): EntryRule | null {
  const set = (name: string) => xmlAttribute(tag, name) ?? ''
  const rule: EntryRule = {
    cells: set('sqref') || insideOf(xml, 'sqref'),
    type: set('type') || 'none',
    operator: set('operator') || 'between',
    formulas: ['formula1', 'formula2'].map((name) => insideOf(xml, name)).filter((formula) => formula !== ''),
    isEnforced: isOn(set('showErrorMessage')) && ['', 'stop'].includes(set('errorStyle')),
    messages: ['prompt', 'error'].map((name) => oneLine(set(name))).filter((text) => text !== ''),
  }
  const saysNothing = (rule.type === 'none' || rule.formulas.length === 0) && rule.messages.length === 0
  return saysNothing || rule.cells.includes('#REF!') || rule.formulas.some((formula) => formula.includes('#REF!')) ? null : rule
}
