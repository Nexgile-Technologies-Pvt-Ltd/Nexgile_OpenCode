/**
 * Reads the sheets of an Excel workbook as rows of cells (DRD-3), piece by piece: a sheet of a million rows is read as
 * far as `MAX_FILLED_CELLS` allows and only counted after that. A cell knows its column from its address, so a blank
 * one never moves the values beside it. Hidden sheets are read after all others, and hidden rows and columns are marked.
 */
import { cellFormats, columnIndex, richText, storedCells, xmlAttribute, type CellFormat, type StoredCell } from '@nexgile/shared/artifact-types/sheet'
import { openPackage, partText, readInPieces, relationshipId, relationships, type Parts } from './office-package.ts'
import { shownNumber } from './xlsx-values.ts'
import { attribute, child, children, descendants, parseXml, type XmlElement } from './xml.ts'

/** Filled cells of a workbook that are read at most. */
export const MAX_FILLED_CELLS = 100_000

export interface Cell {
  /** 0 is column A. */
  column: number
  /** The value as Excel shows it. */
  text: string
  kind: 'text' | 'number' | 'date'
}
export interface Row {
  /** 1 is the first row. */
  number: number
  hidden: boolean
  /** At least one, by column, none of them blank. */
  cells: Cell[]
}
/** Cells merged into one, by row number and column, both ends included. */
export interface Merged {
  fromRow: number
  toRow: number
  fromColumn: number
  toColumn: number
}
export interface Sheet {
  name: string
  hidden: boolean
  isHiddenColumn: (column: number) => boolean
  rows: Row[]
  merged: Merged[]
  /** The notes and comments on its cells, in the file's order. */
  remarks: Remark[]
  /** Set when not every cell was read: the row where reading stopped, and how many filled cells were left out. */
  stopped: { row: number; cells: number } | null
}

/** A note or a comment on a cell, without the names of the people who wrote it. */
export interface Remark {
  row: number
  column: number
  text: string
  replies: string[]
  resolved: boolean
}

/** Excel writes characters that XML cannot hold as `_x000D_`. */
const plain = (text: string) => text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))

/** The lines of a cell as one, as a cell of a Word table has them. */
export const oneLine = (text: string) =>
  plain(text)
    .split(/[\r\n\u000b\u2028]+/)
    .map((line) => line.replace(/[\s\u0000-\u001f]+/g, ' ').trim())
    .filter((line) => line !== '')
    .join(' / ')

/**
 * Hands on each element of the names, whole and without a prefix (`x:row` is `row`), while the part is unpacked. None
 * of the names may stand inside another one.
 */
function eachElement(bytes: Uint8Array, path: string, names: string[], onElement: (name: string, xml: string) => void): boolean {
  const begin = new RegExp(`<((?:[\\w.-]+:)?)(${names.join('|')})(?=[\\s/>])`, 'g')
  let text = ''
  return readInPieces(bytes, path, (piece) => {
    text += piece
    let read = 0
    for (;;) {
      begin.lastIndex = read
      const found = begin.exec(text)
      if (!found) {
        // the last characters may be the start of a tag
        read = Math.max(read, text.lastIndexOf('<') < 0 ? text.length : text.lastIndexOf('<'))
        break
      }
      read = found.index
      const [, prefix, name] = found as unknown as [string, string, string]
      const end = endOfElement(text, found.index, `</${prefix}${name}>`)
      if (end === null) break
      const xml = text.slice(found.index, end)
      onElement(name, prefix ? xml.replaceAll(`<${prefix}`, '<').replaceAll(`</${prefix}`, '</') : xml)
      read = end
    }
    text = text.slice(read)
  })
}

/** Where the element that begins at `from` ends; null while its end is still to come. */
function endOfElement(text: string, from: number, closing: string): number | null {
  const tag = text.indexOf('>', from)
  if (tag < 0) return null
  if (text[tag - 1] === '/') return tag + 1
  const end = text.indexOf(closing, tag)
  return end < 0 ? null : end + closing.length
}

/** What a workbook's parts beside the sheets say. */
interface Workbook {
  sheets: Array<{ name: string; path: string; hidden: boolean; remarks: Remark[] }>
  formats: CellFormat[]
  /** Whether days are counted from 1904, as old versions for the Mac did. */
  since1904: boolean
  stringsPath: string | null
}

/** Parts that no one reads here and that can be large; sheets and strings are read in pieces. */
const NOT_UNPACKED = /(^|\/)(worksheets|pivotCache|pivotTables|externalLinks|queryTables|tables|charts|drawings|customXml|model)\/[^/]+\.xml$|sharedStrings[^/]*\.xml$|calcChain\.xml$/i

function openWorkbook(bytes: Uint8Array): Workbook {
  const parts = openPackage(bytes, (path) => !NOT_UNPACKED.test(path))
  const main = relationships(parts, '').find((r) => r.kind === 'officeDocument' && !r.external)?.target ?? 'xl/workbook.xml'
  const text = partText(parts, main)
  if (text === null) throw new Error('the file holds no workbook')
  const related = relationships(parts, main).filter((r) => !r.external)
  const workbook = parseXml(text).documentElement
  const sheets = children(child(workbook, 'sheets')).flatMap((el) => {
    const target = related.find((r) => r.id === relationshipId(el))
    return target?.kind === 'worksheet' ? [{ name: attribute(el, 'name'), path: target.target, hidden: /hidden$/i.test(attribute(el, 'state')), remarks: remarksOf(parts, target.target) }] : []
  })
  const styles = related.find((r) => r.kind === 'styles')
  return {
    sheets,
    since1904: isOn(attribute(child(workbook, 'workbookPr'), 'date1904')),
    formats: cellFormats((styles && partText(parts, styles.target)) ?? ''),
    stringsPath: related.find((r) => r.kind === 'sharedStrings')?.target ?? null,
  }
}

const isOn = (value: string) => value === '1' || value === 'true'

/** The threaded comments of a sheet, and its notes; Excel keeps a copy of each thread among the notes, which is left out. */
function remarksOf(parts: Parts, sheet: string): Remark[] {
  const related = relationships(parts, sheet).filter((r) => !r.external)
  const roots = (kind: string) => related.filter((r) => r.kind === kind).flatMap((r) => partText(parts, r.target) ?? []).map((text) => parseXml(text).documentElement)
  const remarks: Remark[] = []
  const threads = new Map<string, Remark>()
  for (const el of roots('threadedComment').flatMap(children)) {
    const text = oneLine(withoutMentions(el)) || '(no text)'
    const parent = threads.get(attribute(el, 'parentId'))
    const at = placeOf(attribute(el, 'ref'))
    if (parent) parent.replies.push(text)
    else if (at) {
      const remark = { ...at, text, replies: [], resolved: isOn(attribute(el, 'done')) }
      remarks.push(remark)
      threads.set(attribute(el, 'id'), remark)
    }
  }
  const isThread = new Set(remarks.map(({ row, column }) => `${row} ${column}`))
  for (const root of roots('comments')) {
    const authors = children(child(root, 'authors')).map((el) => el.textContent ?? '')
    for (const el of children(child(root, 'commentList'))) {
      const at = placeOf(attribute(el, 'ref'))
      if (!at || isThread.has(`${at.row} ${at.column}`)) continue
      // Excel begins a note with its author's name
      const author = authors[Number(attribute(el, 'authorId'))]?.trim() ?? ''
      const whole = descendants(child(el, 'text') ?? el, (e) => e.localName !== 'rPh').filter((e) => e.localName === 't').map((e) => e.textContent ?? '').join('')
      const text = author !== '' && whole.trimStart().startsWith(`${author}:`) ? whole.trimStart().slice(author.length + 1) : whole
      remarks.push({ ...at, text: oneLine(text) || '(no text)', replies: [], resolved: false })
    }
  }
  return remarks
}

/** A comment's text, in which a person who is named (`@Ada Example`) is "@someone". */
function withoutMentions(comment: XmlElement): string {
  let text = child(comment, 'text')?.textContent ?? ''
  const mentions = children(child(comment, 'mentions')).map((el) => [Number(attribute(el, 'startIndex')), Number(attribute(el, 'length'))] as const)
  for (const [start, length] of mentions.sort((a, b) => b[0] - a[0])) text = `${text.slice(0, start)}@someone${text.slice(start + length)}`
  return text
}

function placeOf(ref: string): { row: number; column: number } | null {
  const m = /^([A-Z]{1,3})(\d+)$/i.exec(ref)
  return m && { row: Number(m[2]), column: columnIndex(m[1]!) }
}

/** A cell's value as Excel shows it; the place of its string for one that names a shared string. */
function valueOf({ type, style, value, formula }: StoredCell, { formats, since1904 }: Workbook): Pick<Cell, 'text' | 'kind'> | { string: number } {
  const text = (words: string) => ({ text: words, kind: 'text' as const })
  if (type === 's') return value === undefined ? text('') : { string: Number(value) }
  if (value === undefined || value === '') return text(formula ? '(formula without a result)' : '')
  if (type === 'b') return text(isOn(value) ? 'TRUE' : 'FALSE')
  // a date as text, with a time only when it has one
  if (type === 'd') return { text: value.replace(/T00:00(:00(\.0+)?)?Z?$/, '').replace('T', ' '), kind: 'date' }
  if (type !== 'n' || !Number.isFinite(Number(value))) return text(oneLine(value))
  const shown = shownNumber(Number(value), formats[style], since1904)
  return { text: shown.text, kind: shown.isDate ? 'date' : 'number' }
}

/** The sheets of the workbook in the order Excel shows them, hidden ones last; one that holds only a chart is none of them. */
export function readSheets(bytes: Uint8Array, maxCells = MAX_FILLED_CELLS): Sheet[] {
  const workbook = openWorkbook(bytes)
  /** The cells that wait for a shared string, by the string's place. */
  const waiting = new Map<number, Cell[]>()
  let filled = 0
  const inOrder = [...workbook.sheets.filter((s) => !s.hidden), ...workbook.sheets.filter((s) => s.hidden)]
  const sheets = inOrder.map(({ name, path, hidden, remarks }): Sheet => {
    const hiddenColumns: Array<[from: number, to: number]> = []
    const sheet: Sheet = { name, hidden, isHiddenColumn: (column) => hiddenColumns.some(([from, to]) => from <= column && column <= to), rows: [], merged: [], remarks, stopped: null }
    let number = 0
    const there = eachElement(bytes, path, ['col', 'row', 'mergeCell'], (element, xml) => {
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
      number = Number(xmlAttribute(tag, 'r')) || number + 1
      const cells: Cell[] = []
      const places: Array<[place: number, cell: Cell]> = []
      let column = -1
      for (const stored of storedCells(xml)) {
        column = stored.ref ? columnIndex(stored.ref.replace(/[^A-Za-z]/g, '')) : column + 1
        const value = valueOf(stored, workbook)
        if (column < 0 || ('text' in value && value.text === '')) continue
        const cell: Cell = 'text' in value ? { column, ...value } : { column, text: '', kind: 'text' }
        cells.push(cell)
        if ('string' in value) places.push([value.string, cell])
      }
      if (cells.length === 0) return
      if (sheet.stopped || filled + cells.length > maxCells) {
        sheet.stopped ??= { row: number, cells: 0 }
        sheet.stopped.cells += cells.length
        filled = maxCells
        return
      }
      filled += cells.length
      sheet.rows.push({ number, hidden: isOn(xmlAttribute(tag, 'hidden') ?? ''), cells })
      for (const [place, cell] of places) {
        const same = waiting.get(place)
        if (same) same.push(cell)
        else waiting.set(place, [cell])
      }
    })
    if (!there) throw new Error('a sheet is missing')
    return sheet
  })
  if (waiting.size > 0 && workbook.stringsPath) {
    let place = 0
    eachElement(bytes, workbook.stringsPath, ['si'], (_, xml) => {
      const cells = waiting.get(place++)
      if (!cells) return
      const text = oneLine(richText(xml))
      for (const cell of cells) cell.text = text
    })
  }
  // text of spaces alone is a blank cell; the file may name them in any order
  for (const sheet of sheets) {
    sheet.rows = sheet.rows.flatMap((row) => {
      const cells = row.cells.filter((cell) => cell.text !== '').sort((a, b) => a.column - b.column)
      return cells.length > 0 ? [{ ...row, cells }] : []
    })
  }
  return sheets
}

/** `B2:D4` as rows and columns; null for anything else. */
function areaOf(ref: string): Merged | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d+):\$?([A-Z]{1,3})\$?(\d+)$/i.exec(ref)
  if (!m) return null
  return { fromColumn: columnIndex(m[1]!), fromRow: Number(m[2]), toColumn: columnIndex(m[3]!), toRow: Number(m[4]) }
}
