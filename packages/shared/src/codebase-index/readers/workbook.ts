/**
 * The first sheet of an Excel workbook as text, a line for each of its rows with a tab between its cells (CIX-8): Drools
 * reads its decision tables from there, and so do a search, an agent and the evidence of a rule. The number of a line is
 * the number of the row. A cell that covers several columns stands in each of them, because what is above several conditions
 * of a decision table holds for each of them.
 *
 * Only the newer format (`.xlsx`): a `.xls` is no zip package and answers null. Browser-safe and free of Node imports.
 */
import { strFromU8, unzipSync } from 'fflate'
import { parseCellKey, parseRangeKey } from '../../artifact-types/sheet/refs.ts'
import { serialToDate } from '../../artifact-types/sheet/formula.ts'
import { cellFormats, sharedStrings, sheetFormatOf, storedCells, xmlAttribute } from '../../artifact-types/sheet/xlsx-parts.ts'
import type { TableRow } from './drools.ts'

/** The largest part of a workbook that is unpacked, and the rows and columns that are read. */
const PART_BYTES = 32 * 1024 * 1024
const ROWS_MAX = 20_000
const COLUMNS_MAX = 200
/** Cells that merged ranges fill, all together. */
const FILLED_MAX = 50_000

/** The parts of the package that are asked for, but for those that say they are larger than `PART_BYTES`. */
function partsOf(bytes: Uint8Array, wanted: (name: string) => boolean): Map<string, string> {
  const files = unzipSync(bytes, { filter: file => wanted(file.name) && file.originalSize <= PART_BYTES })
  return new Map(Object.entries(files).map(([name, content]) => [name, strFromU8(content)] as const))
}

/** The part that holds the first sheet. */
function firstSheet(bytes: Uint8Array): string | null {
  const parts = partsOf(bytes, name => name === 'xl/workbook.xml' || name === 'xl/_rels/workbook.xml.rels')
  const id = xmlAttribute(/<sheet\b[^>]*>/.exec(parts.get('xl/workbook.xml') ?? '')?.[0] ?? '', 'r:id')
  for (const [tag] of (parts.get('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\b[^>]*>/g)) {
    if (id === undefined || xmlAttribute(tag, 'Id') !== id) continue
    const target = xmlAttribute(tag, 'Target') ?? ''
    return target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`
  }
  return null
}

const clean = (text: string): string => text.replace(/[\t\r\n]+/g, ' ').trim()

/** The first sheet of a workbook as text; null when the file is none that can be read. */
export function workbookText(bytes: Uint8Array): string | null {
  try {
    const path = firstSheet(bytes)
    if (path === null) return null
    const parts = partsOf(bytes, name => name === path || name === 'xl/sharedStrings.xml' || name === 'xl/styles.xml')
    const sheet = parts.get(path)
    if (sheet === undefined) return null
    const shared = sharedStrings(parts.get('xl/sharedStrings.xml') ?? '')
    const formats = cellFormats(parts.get('xl/styles.xml') ?? '')
    const rows: string[][] = []
    for (const { ref, type, style, value } of storedCells(sheet)) {
      const at = ref ? parseCellKey(ref) : undefined
      if (!at || at.row >= ROWS_MAX || at.col >= COLUMNS_MAX || value === undefined) continue
      const text = clean(type === 's' ? (shared[Number(value)] ?? '') : type === 'b' ? String(value === '1') : type === 'n' ? numberText(value, formats[style]) : value)
      if (text) (rows[at.row] ??= [])[at.col] = text
    }
    let filled = 0
    for (const [tag] of sheet.matchAll(/<mergeCell\b[^>]*>/g)) {
      const range = parseRangeKey(xmlAttribute(tag, 'ref') ?? '')
      const row = range && rows[range.start.row]
      const text = row?.[range!.start.col]
      // Drools reads a cell that covers several rows for the first of them only
      if (!range || !row || !text || range.start.row !== range.end.row) continue
      for (let col = range.start.col + 1; col <= Math.min(range.end.col, COLUMNS_MAX - 1) && filled < FILLED_MAX; col++, filled++) row[col] = text
    }
    return Array.from(rows, row => Array.from(row ?? [], cell => cell ?? '').join('\t')).join('\n')
  } catch {
    // no zip package, or one that ends before it should
    return null
  }
}

/** A number as people see it; a day as `2026-12-31`, with its time where it has one. */
function numberText(value: string, format: { id: number; code: string | undefined } | undefined): string {
  const number = Number(value)
  if (value.trim() === '' || !Number.isFinite(number)) return ''
  if (format === undefined || sheetFormatOf(format.id, format.code) !== 'date') return String(number)
  const text = serialToDate(number).toISOString()
  return text.endsWith('T00:00:00.000Z') ? text.slice(0, 10) : text.slice(0, 16).replace('T', ' ')
}

/** The rows of `workbookText`. */
export const workbookRows = (text: string): TableRow[] => text.split('\n').map((line, i) => ({ cells: line.split('\t'), from: i + 1, to: i + 1 }))
