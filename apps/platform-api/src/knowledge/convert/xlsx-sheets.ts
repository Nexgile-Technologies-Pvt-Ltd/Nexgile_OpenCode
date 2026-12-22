/**
 * Reads the sheets of an Excel workbook as rows of cells (DRD-3), piece by piece: a sheet of a million rows is read as
 * far as `MAX_FILLED_CELLS` allows and only counted after that. A cell knows its column from its address, so a blank
 * one never moves the values beside it.
 */
import { cellFormats, columnIndex, richText, storedCells, xmlAttribute, type CellFormat, type StoredCell } from '@nexgile/shared/artifact-types/sheet'
import { openPackage, partText, readInPieces, relationshipId, relationships } from './office-package.ts'
import { attribute, child, children, parseXml } from './xml.ts'

/** Filled cells of a workbook that are read at most. */
export const MAX_FILLED_CELLS = 100_000

export interface Cell {
  /** 0 is column A. */
  column: number
  text: string
  /** Whether the file stores it as a number (a date too). */
  isNumber: boolean
}
export interface Row {
  /** 1 is the first row. */
  number: number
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
  rows: Row[]
  merged: Merged[]
  /** Set when not every cell was read: the row where reading stopped, and how many filled cells were left out. */
  stopped: { row: number; cells: number } | null
}

/** Excel writes characters that XML cannot hold as `_x000D_`. */
const plain = (text: string) => text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))

/** The lines of a cell as one, as a cell of a Word table has them. */
const oneLine = (text: string) =>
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
  sheets: Array<{ name: string; path: string }>
  formats: CellFormat[]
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
  const sheets = children(child(parseXml(text).documentElement, 'sheets')).flatMap((el) => {
    const target = related.find((r) => r.id === relationshipId(el))
    return target?.kind === 'worksheet' ? [{ name: attribute(el, 'name'), path: target.target }] : []
  })
  const styles = related.find((r) => r.kind === 'styles')
  return {
    sheets,
    formats: cellFormats((styles && partText(parts, styles.target)) ?? ''),
    stringsPath: related.find((r) => r.kind === 'sharedStrings')?.target ?? null,
  }
}

/** A cell's value as text; the place of its string for one that names a shared string. */
function valueOf({ type, value, formula }: StoredCell): string | number {
  if (type === 's') return value === undefined ? '' : Number(value)
  if (value === undefined || value === '') return formula ? '(formula without a result)' : ''
  if (type === 'b') return value === '1' ? 'TRUE' : 'FALSE'
  if (type === 'n') return Number.isFinite(Number(value)) ? String(Number(value)) : value
  return oneLine(value)
}

/** The sheets of the workbook in the order Excel shows them; one that holds only a chart is none of them. */
export function readSheets(bytes: Uint8Array, maxCells = MAX_FILLED_CELLS): Sheet[] {
  const workbook = openWorkbook(bytes)
  /** The cells that wait for a shared string, by the string's place. */
  const waiting = new Map<number, Cell[]>()
  let filled = 0
  const sheets = workbook.sheets.map(({ name, path }): Sheet => {
    const sheet: Sheet = { name, rows: [], merged: [], stopped: null }
    let number = 0
    const there = eachElement(bytes, path, ['row', 'mergeCell'], (element, xml) => {
      if (element === 'mergeCell') {
        const area = areaOf(xmlAttribute(xml, 'ref') ?? '')
        if (area) sheet.merged.push(area)
        return
      }
      number = Number(xmlAttribute(xml.slice(0, xml.indexOf('>') + 1), 'r')) || number + 1
      const cells: Cell[] = []
      const places: Array<[place: number, cell: Cell]> = []
      let column = -1
      for (const stored of storedCells(xml)) {
        column = stored.ref ? columnIndex(stored.ref.replace(/[^A-Za-z]/g, '')) : column + 1
        const value = valueOf(stored)
        if (value === '' || column < 0) continue
        const cell: Cell = { column, text: typeof value === 'string' ? value : '', isNumber: stored.type === 'n' && value !== '' && typeof value === 'string' }
        cells.push(cell)
        if (typeof value === 'number') places.push([value, cell])
      }
      if (cells.length === 0) return
      if (sheet.stopped || filled + cells.length > maxCells) {
        sheet.stopped ??= { row: number, cells: 0 }
        sheet.stopped.cells += cells.length
        filled = maxCells
        return
      }
      filled += cells.length
      sheet.rows.push({ number, cells })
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
