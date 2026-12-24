/**
 * An Excel workbook as Markdown, for an agent that reads a file attached to a chat: each sheet as a table with Excel's
 * own column letters and row numbers, so that every value stands in its column, a missing one leaves its place empty,
 * and an answer can name the cell. Values read as Excel shows them (`xlsx-values.ts`); a formula whose result is not in
 * the file is written out. An empty sheet says so. Pure.
 */
import { strFromU8, unzipSync } from 'fflate'
import { columnLetter, parseCellKey } from './refs.ts'
import { XlsxImportError } from './xlsx-import.ts'
import { cellFormats, sharedStrings, storedCells, xmlAttribute, type CellFormat, type StoredCell } from './xlsx-parts.ts'
import { shownNumber } from './xlsx-values.ts'

interface Workbook {
  shared: string[]
  formats: CellFormat[]
  since1904: boolean
}

const PARTS = /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/.*\.xml)$/

/** One line of a table: a line break in a cell reads ` / `. */
const inCell = (text: string): string => text.trim().replace(/\s*[\r\n]+\s*/g, ' / ').replace(/\|/g, '\\|')

function cellText({ type, style, value, formula }: StoredCell, { shared, formats, since1904 }: Workbook): string {
  if (value === undefined || value === '') return formula?.text ? `=${formula.text}` : ''
  if (type === 's') return shared[Number(value)] ?? ''
  if (type === 'b') return value === '1' ? 'TRUE' : 'FALSE'
  if (type !== 'n') return value
  const number = Number(value)
  return Number.isFinite(number) ? shownNumber(number, formats[style], since1904).text : value
}

/** A sheet's table; null when none of its cells says anything. */
function sheetTable(xml: string, workbook: Workbook): string | null {
  const rows = new Map<number, Map<number, string>>()
  let [row, col, columns] = [0, -1, 0]
  for (const [, tag, body] of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    // A row and a cell without an address follow the one before
    row = Number(xmlAttribute(`<row${tag}>`, 'r') ?? row + 1)
    col = -1
    for (const cell of storedCells(body ?? '')) {
      col = (cell.ref ? parseCellKey(cell.ref)?.col : undefined) ?? col + 1
      const text = inCell(cellText(cell, workbook))
      if (!text) continue
      if (!rows.has(row)) rows.set(row, new Map())
      rows.get(row)!.set(col, text)
      columns = Math.max(columns, col + 1)
    }
  }
  if (rows.size === 0) return null
  const line = (first: string, cells: string[]) => `| ${[first, ...cells].join(' | ')} |`
  const places = Array.from({ length: columns }, (_, i) => i)
  return [
    line('', places.map(columnLetter)),
    line('---', places.map(() => '---')),
    ...[...rows].sort(([a], [b]) => a - b).map(([number, cells]) => line(String(number), places.map(at => cells.get(at) ?? ''))),
  ].join('\n')
}

/** Reads `bytes` (an .xlsx or .xlsm file). Throws `XlsxImportError` for a file that is not one. */
export function xlsxToMarkdown(bytes: Uint8Array): string {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes, { filter: file => PARTS.test(file.name) })
  } catch {
    throw new XlsxImportError('The file is not an Excel workbook (it is not a zip package).')
  }
  const part = (name: string) => (files[name] ? strFromU8(files[name]) : '')
  const book = part('xl/workbook.xml')
  if (!book) throw new XlsxImportError('The file is not an Excel workbook (no xl/workbook.xml).')
  const targets = new Map<string, string>()
  for (const [tag] of part('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)) {
    const target = xmlAttribute(tag, 'Target') ?? ''
    targets.set(xmlAttribute(tag, 'Id') ?? '', target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`)
  }
  const workbook: Workbook = {
    shared: sharedStrings(part('xl/sharedStrings.xml')),
    formats: cellFormats(part('xl/styles.xml')),
    since1904: /^(1|true)$/.test(xmlAttribute(/<workbookPr\b[^>]*>/.exec(book)?.[0] ?? '', 'date1904') ?? ''),
  }
  const sheets = [...book.matchAll(/<sheet\b[^>]*>/g)].map(([tag]) => {
    const hidden = /hidden$/i.test(xmlAttribute(tag, 'state') ?? '') ? ' (hidden sheet)' : ''
    const table = sheetTable(part(targets.get(xmlAttribute(tag, 'r:id') ?? '') ?? ''), workbook)
    return `## ${xmlAttribute(tag, 'name') ?? ''}${hidden}\n\n${table ?? '(This sheet is empty.)'}`
  })
  if (sheets.length === 0) throw new XlsxImportError('The workbook has no sheets.')
  return sheets.join('\n\n')
}
