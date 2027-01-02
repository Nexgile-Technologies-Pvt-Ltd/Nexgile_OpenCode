/**
 * An Excel workbook as sheet artifact content (ART-44, #277: Save as artifact on an `.xlsx`):
 * every sheet's values and formulas, the number formats a sheet knows (number, currency,
 * percent, date, text), column widths and frozen panes. Best effort: what a sheet artifact has
 * no place for (charts, images, merged cells, fonts and fills, conditional formats, comments) is
 * dropped and named in `dropped`, so the person is told.
 *
 * Reads the workbook's XML parts directly (`xlsx-parts.ts` of `@nexgile/sheet-cells`), so it runs in the app and on the server alike. Pure.
 */

import { strFromU8, unzipSync } from 'fflate'
import { cellFormats, cellKey, parseCellKey, SHEET_MAX_COLS, SHEET_MAX_ROWS, sharedStrings, shiftFormula, storedCells, xmlAttribute as attr } from '@nexgile/sheet-cells'
import type { SheetCell, SheetContent, SheetTab } from './sheet.ts'
import { currencyOfFormatCode, DEFAULT_CURRENCY } from '../../utils/currency.ts'
import { sheetFormatOf } from './xlsx-formats.ts'

export { sheetFormatOf }

export interface XlsxImport {
  content: SheetContent
  /** What the workbook had that the sheet does not keep, in plain words (English, for the note) */
  dropped: string[]
}

export class XlsxImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'XlsxImportError'
  }
}

const MAX_SHEETS = 50
/** Column width in Excel characters to pixels, as `sheetToXlsxSpec` divides by 7 */
const PX_PER_CHAR = 7

/** Workbooks that began on an old Mac count their days from 1904. */
const DAYS_UNTIL_1904 = 1_462

/** Excel writes a newer function as `_xlfn.XLOOKUP`, and shows `XLOOKUP`. */
const withoutPrefix = (formula: string): string => formula.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'|\b_xl(?:fn|ws|pm)\./g, (found) => (found.startsWith('_') ? '' : found))

interface WorkbookSheet {
  name: string
  path: string
}

function workbookSheets(files: Record<string, Uint8Array>): WorkbookSheet[] {
  const workbook = files['xl/workbook.xml']
  if (!workbook) throw new XlsxImportError('The file is not an Excel workbook (no xl/workbook.xml).')
  const rels = files['xl/_rels/workbook.xml.rels'] ? strFromU8(files['xl/_rels/workbook.xml.rels']) : ''
  const targets = new Map<string, string>()
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], 'Id')
    const target = attr(m[0], 'Target')
    if (id && target) targets.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`)
  }
  const sheets: WorkbookSheet[] = []
  for (const m of strFromU8(workbook).matchAll(/<sheet\b[^>]*>/g)) {
    const name = attr(m[0], 'name')
    const rid = attr(m[0], 'r:id')
    const path = rid ? targets.get(rid) : undefined
    if (name && path && files[path]) sheets.push({ name, path })
  }
  return sheets
}

/** Reads `bytes` (an .xlsx file) as sheet content. Throws `XlsxImportError` for a file that is not one. */
export function xlsxToSheetContent(bytes: Uint8Array): XlsxImport {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes)
  } catch {
    throw new XlsxImportError('The file is not an Excel workbook (it is not a zip package).')
  }
  const shared = files['xl/sharedStrings.xml'] ? sharedStrings(strFromU8(files['xl/sharedStrings.xml'])) : []
  const formats = files['xl/styles.xml'] ? cellFormats(strFromU8(files['xl/styles.xml'])).map(({ id, code }) => {
    const fmt = sheetFormatOf(id, code)
    const cur = fmt === 'currency' && code ? currencyOfFormatCode(code) : undefined
    return { fmt, ...(cur && cur !== DEFAULT_CURRENCY ? { cur } : {}) }
  }) : []
  const isSince1904 = /^(?:1|true)$/.test(attr(/<workbookPr\b[^>]*>/.exec(files['xl/workbook.xml'] ? strFromU8(files['xl/workbook.xml']) : '')?.[0] ?? '', 'date1904') ?? '')
  const dropped = new Set<string>()
  const list = workbookSheets(files)
  if (list.length === 0) throw new XlsxImportError('The workbook has no sheets.')
  if (list.length > MAX_SHEETS) dropped.add(`sheets after the first ${MAX_SHEETS}`)
  if (Object.keys(files).some((k) => k.startsWith('xl/charts/'))) dropped.add('charts')
  if (Object.keys(files).some((k) => k.startsWith('xl/media/'))) dropped.add('images')
  if (Object.keys(files).some((k) => /^xl\/(comments|threadedComments)/.test(k))) dropped.add('comments')

  const usedNames = new Set<string>()
  const sheets: SheetTab[] = list.slice(0, MAX_SHEETS).map(({ name, path }) => {
    const xml = strFromU8(files[path]!)
    let sheetName = name.slice(0, 31)
    for (let n = 2; usedNames.has(sheetName.toLowerCase()); n += 1) sheetName = `${name.slice(0, 27)} (${n})`
    usedNames.add(sheetName.toLowerCase())
    if (/<mergeCell\b/.test(xml)) dropped.add('merged cells (each keeps its top-left value)')
    if (/<conditionalFormatting\b/.test(xml)) dropped.add('conditional formatting')
    if (/<dataValidation\b/.test(xml)) dropped.add('data validation')

    const cells: Record<string, SheetCell> = {}
    /** A formula that somebody filled down has its text in its first cell only. */
    const masters = new Map<string, { text: string; row: number; col: number }>()
    let sharedFormulas = false
    for (const { ref, type, style, value, formula } of storedCells(xml)) {
      const at = ref ? parseCellKey(ref) : undefined
      if (!at) continue
      if (formula?.text && formula.group !== undefined) masters.set(formula.group, { text: formula.text, ...at })
      if (at.row >= SHEET_MAX_ROWS || at.col >= SHEET_MAX_COLS) {
        dropped.add('cells past the sheet size limit')
        continue
      }
      const cell: SheetCell = {}
      const master = formula?.shared && !formula.text ? masters.get(formula.group ?? '') : undefined
      if (formula?.text) cell.f = withoutPrefix(formula.text)
      else if (master) cell.f = withoutPrefix(shiftFormula(master.text, at.row - master.row, at.col - master.col))
      else if (formula?.shared) sharedFormulas = true
      if (cell.f === undefined) {
        if (type === 's' && value !== undefined) cell.v = shared[Number(value)] ?? ''
        else if ((type === 'inlineStr' || type === 'str') && value !== undefined) cell.v = value
        else if (type === 'b' && value !== undefined) cell.v = value === '1'
        else if (type === 'e') cell.v = value ?? ''
        else if (value !== undefined && value !== '' && Number.isFinite(Number(value))) cell.v = Number(value)
      }
      const format = formats[style]
      if (format && format.fmt !== 'general') Object.assign(cell, format)
      if (cell.v === undefined && cell.f === undefined) continue
      if (isSince1904 && cell.fmt === 'date' && typeof cell.v === 'number') cell.v += DAYS_UNTIL_1904
      cells[cellKey(at.row, at.col)] = cell
    }
    if (sharedFormulas) dropped.add('shared formulas copied across cells (their computed values are kept)')

    const tab: SheetTab = { name: sheetName, cells }
    const widths: Record<string, number> = {}
    for (const c of xml.matchAll(/<col\b[^>]*>/g)) {
      const min = Number(attr(c[0], 'min'))
      const max = Math.min(Number(attr(c[0], 'max')), min + 50)
      const width = Number(attr(c[0], 'width'))
      if (!attr(c[0], 'customWidth') || !Number.isFinite(width) || !Number.isFinite(min)) continue
      for (let col = min; col <= max && col <= SHEET_MAX_COLS; col += 1) {
        const px = Math.round(Math.min(2_000, Math.max(16, width * PX_PER_CHAR)))
        widths[cellKey(0, col - 1).replace(/\d+$/, '')] = px
      }
    }
    if (Object.keys(widths).length > 0) tab.colWidths = widths
    const pane = /<pane\b[^>]*>/.exec(xml)?.[0]
    if (pane && /state="frozen(?:Split)?"/.test(pane)) {
      const rows = Math.min(100, Math.max(0, Math.round(Number(attr(pane, 'ySplit') ?? 0))))
      const cols = Math.min(26, Math.max(0, Math.round(Number(attr(pane, 'xSplit') ?? 0))))
      if (rows > 0 || cols > 0) tab.frozen = { rows, cols }
    }
    return tab
  })

  return { content: { sheets }, dropped: [...dropped] }
}
