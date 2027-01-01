/**
 * Sheet artifacts (ART-43, #276): the content, number formats, and the grid's operations
 * (typing, paste of a TSV range, fill down, sort by column), CSV export and the agent's
 * cell-addressed edits.
 *
 * Content: `{ sheets: [{ name, cells: { A1: { v, f?, fmt? } }, colWidths, frozen }] }`.
 *
 * Pure and browser-safe.
 */

import { z } from 'zod'
import { mergeEntries, mergeValue } from '../merge-edits.ts'
import {
  cellKey,
  columnLetter,
  computeWorkbook,
  dateToSerial,
  formatGeneralNumber,
  formulaForFile,
  formulaPieces,
  isBrokenFormula,
  isSheetError,
  parseCellKey,
  referenceText,
  serialToDate,
  SHEET_MAX_COLS,
  SHEET_MAX_ROWS,
  shiftFormula,
  type CellAddress,
  type CellRange,
  type CellValue,
  type ComputedSheet,
  type ReferenceCorner,
  type Scalar,
  type SheetErrorCode,
} from '@nexgile/sheet-cells'
import { csvLines, csvNumber, type CsvSeparator } from '../../audit/csv.ts'
import { currencyFormatCode, DEFAULT_CURRENCY, formatMoney, parseMoney, parseTypedNumber } from '../../utils/currency.ts'

// ── Content ──────────────────────────────────────────────────────────────────

export const SHEET_FORMATS = ['general', 'number', 'currency', 'percent', 'date', 'text'] as const
export type SheetFormat = (typeof SHEET_FORMATS)[number]

export interface SheetCell {
  v?: Scalar
  /** A formula without the leading `=` (a leading `=` is accepted and dropped). */
  f?: string
  fmt?: SheetFormat
  /** The currency of a `currency` cell, as its ISO code (`EUR`); US dollars without one. */
  cur?: string
}

export interface SheetFrozen {
  rows: number
  cols: number
}

export interface SheetTab {
  name: string
  cells: Record<string, SheetCell>
  /** Column widths in px, by column letter. */
  colWidths?: Record<string, number>
  frozen?: SheetFrozen
}

export interface SheetContent {
  sheets: SheetTab[]
}

const scalar = z.union([z.number().finite(), z.string().max(32_000), z.boolean(), z.null()])

const cellSchema = z
  .object({
    v: scalar.optional(),
    f: z.string().max(8_000).optional(),
    fmt: z.enum(SHEET_FORMATS).optional(),
    cur: z.string().regex(/^[A-Z]{3}$/, 'cur is a currency code like "EUR"').optional(),
  })
  .strict()

const sheetSchema = z.object({
  name: z.string().min(1).max(31),
  cells: z.record(z.string(), cellSchema),
  colWidths: z.record(z.string(), z.number().min(16).max(2_000)).optional(),
  frozen: z.object({ rows: z.number().int().min(0).max(100), cols: z.number().int().min(0).max(26) }).optional(),
})

export const sheetContentSchema = z.object({ sheets: z.array(sheetSchema).min(1).max(50) })

export type SheetParseResult = { ok: true; content: SheetContent } | { ok: false; error: string }

/** Parses and checks sheet content (JSON text or a value): A1 keys, unique sheet names, limits. */
export function parseSheetContent(input: unknown): SheetParseResult {
  let data = input
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input)
    } catch (e) {
      return { ok: false, error: `not JSON: ${(e as Error).message}` }
    }
  }
  const parsed = sheetContentSchema.safeParse(data)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    return { ok: false, error: `${issue.path.join('.') || 'content'}: ${issue.message}` }
  }
  const seen = new Set<string>()
  for (const sheet of parsed.data.sheets) {
    const lower = sheet.name.toLowerCase()
    if (seen.has(lower)) return { ok: false, error: `two sheets are named "${sheet.name}"` }
    seen.add(lower)
    for (const key of Object.keys(sheet.cells)) {
      const at = parseCellKey(key)
      if (!at || key.includes('$')) return { ok: false, error: `sheets.${sheet.name}.cells: "${key}" is not a cell like A1` }
      if (at.row >= SHEET_MAX_ROWS || at.col >= SHEET_MAX_COLS) return { ok: false, error: `${key} is outside the sheet` }
    }
  }
  const sheets: SheetTab[] = parsed.data.sheets.map((sheet) => ({
    ...sheet,
    cells: Object.fromEntries(
      Object.entries(sheet.cells).map(([key, cell]) => [
        key.toUpperCase(),
        cell.f !== undefined ? { ...cell, f: cell.f.replace(/^=/, '') } : cell,
      ]),
    ),
  }))
  return { ok: true, content: { sheets } }
}

export function emptySheetContent(name = 'Sheet1'): SheetContent {
  return { sheets: [{ name, cells: {} }] }
}

/** Every formula of the workbook computed: sheet name → cell key → value. */
export function computeSheetContent(content: SheetContent, now?: () => Date): Map<string, ComputedSheet> {
  return computeWorkbook(
    content.sheets.map((s) => ({ name: s.name, cells: s.cells })),
    now,
  )
}

/** The rows and columns a sheet uses (its bounding box), at least 1×1. */
export function sheetExtent(sheet: SheetTab): { rows: number; cols: number } {
  let rows = 0
  let cols = 0
  for (const key of Object.keys(sheet.cells)) {
    const at = parseCellKey(key)
    if (!at) continue
    rows = Math.max(rows, at.row + 1)
    cols = Math.max(cols, at.col + 1)
  }
  return { rows: Math.max(rows, 1), cols: Math.max(cols, 1) }
}

// ── Display ──────────────────────────────────────────────────────────────────

export interface SheetFormatOptions {
  locale?: string
  currency?: string
}

const numberFormats = new Map<string, Intl.NumberFormat>()

/** One formatter per locale and format: a grid formats thousands of cells per frame. */
function numberFormat(locale: string | undefined, kind: 'number' | 'percent'): Intl.NumberFormat {
  const key = `${locale ?? ''}|${kind}`
  let format = numberFormats.get(key)
  if (!format) {
    const options: Intl.NumberFormatOptions =
      kind === 'number'
        ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
        : { style: 'percent', maximumFractionDigits: 2 }
    format = new Intl.NumberFormat(locale, options)
    numberFormats.set(key, format)
  }
  return format
}

/** A computed value as the grid shows it in its format. */
export function formatCellValue(value: CellValue | undefined, fmt: SheetFormat = 'general', options: SheetFormatOptions = {}): string {
  if (value === undefined || value === null) return ''
  if (isSheetError(value)) return value.code
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (typeof value === 'string') return value
  const locale = options.locale
  switch (fmt) {
    case 'number':
      return numberFormat(locale, 'number').format(value)
    case 'currency':
      return formatMoney(value, options.currency, { locale })
    case 'percent':
      return numberFormat(locale, 'percent').format(value)
    case 'date': {
      const d = serialToDate(value)
      return Number.isNaN(d.getTime()) ? String(value) : d.toISOString().slice(0, 10)
    }
    default:
      return formatGeneralNumber(value)
  }
}

/** What the formula bar and an edit start with: `=formula` or the raw value (a share as its percentage). */
export function cellInputText(cell: SheetCell | undefined): string {
  if (!cell) return ''
  if (cell.f !== undefined) return `=${cell.f}`
  if (cell.v === undefined || cell.v === null) return ''
  if (typeof cell.v === 'boolean') return cell.v ? 'TRUE' : 'FALSE'
  if (typeof cell.v === 'number' && cell.fmt === 'date') return formatCellValue(cell.v, 'date')
  if (typeof cell.v === 'number' && cell.fmt === 'percent') return `${Number((cell.v * 100).toPrecision(15))}%`
  return String(cell.v)
}

/**
 * What a person typed into a cell, read as a cell: `=…` a formula, numbers (with `,`,
 * a currency's sign or code or a trailing % that also sets the format), TRUE/FALSE, ISO dates,
 * else text. An empty input clears the cell (undefined). Keeps the cell's format; a typed sign
 * says which money a currency cell holds.
 */
export function cellFromInput(text: string, previous?: SheetCell): SheetCell | undefined {
  const fmt = previous?.fmt
  const format = fmt ? { fmt, ...(previous?.cur ? { cur: previous.cur } : {}) } : undefined
  const keep = (cell: SheetCell): SheetCell => ({ ...cell, ...format })
  if (text === '') return format
  if (fmt === 'text') return { v: text, fmt }
  if (text.startsWith('=') && text.length > 1) {
    // A day, or some days from it, shows as a date, as in Excel; any other formula as its number
    const day = /^\s*TODAY\(\s*\)\s*([+-]\s*\d+\s*)?$/i.test(text.slice(1))
    return keep({ f: text.slice(1), ...(day ? { fmt: 'date' as const } : {}) })
  }
  const trimmed = text.trim()
  const upper = trimmed.toUpperCase()
  if (upper === 'TRUE' || upper === 'FALSE') return keep({ v: upper === 'TRUE' })
  const pct = /^(-?)([\d.,]+)\s*%$/.exec(trimmed)
  const share = pct ? parseTypedNumber(pct[2]!) : undefined
  if (pct && share !== undefined) return keep({ v: (pct[1] ? -share : share) / 100, fmt: 'percent' })
  const money = parseMoney(trimmed)
  if (money) {
    if (fmt && fmt !== 'currency') return keep({ v: money.value })
    return { v: money.value, fmt: 'currency', ...(money.currency === DEFAULT_CURRENCY ? {} : { cur: money.currency }) }
  }
  if (/^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?(e[+-]?\d+)?$/i.test(trimmed) || /^-?\.\d+$/.test(trimmed)) {
    return keep({ v: Number(trimmed.replace(/,/g, '')) })
  }
  // `12,50` may be a text ("chapters 1,2"), but not in a cell that is to show a number
  const comma = fmt === 'number' || fmt === 'currency' || fmt === 'percent' ? /^(-?)([\d.]+,\d{1,2})$/.exec(trimmed) : null
  const amount = comma ? parseTypedNumber(comma[2]!) : undefined
  if (comma && amount !== undefined) return keep({ v: comma[1] ? -amount : amount })
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed)
  if (iso) {
    const d = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])))
    if (!Number.isNaN(d.getTime())) return { v: dateToSerial(d), fmt: fmt ?? 'date' }
  }
  return keep({ v: text })
}

/** As `cellFromInput`, for the grid: 25 typed into a percent cell is 25%, not 2500% (a share below 1 stays one, as in Excel). */
export function cellFromTyping(text: string, previous?: SheetCell): SheetCell | undefined {
  const cell = cellFromInput(text, previous)
  if (previous?.fmt !== 'percent' || typeof cell?.v !== 'number' || text.includes('%') || Math.abs(cell.v) < 1) return cell
  return { ...cell, v: Number((cell.v / 100).toPrecision(15)) }
}

// ── Edits ────────────────────────────────────────────────────────────────────

/** A copy of the content with one sheet replaced. */
function withSheet(content: SheetContent, index: number, sheet: SheetTab): SheetContent {
  return { sheets: content.sheets.map((s, i) => (i === index ? sheet : s)) }
}

export function setCell(content: SheetContent, sheetIndex: number, key: string, cell: SheetCell | undefined): SheetContent {
  const sheet = content.sheets[sheetIndex]
  if (!sheet) return content
  const cells = { ...sheet.cells }
  if (cell === undefined || (cell.v === undefined && cell.f === undefined && !cell.fmt)) delete cells[key]
  else cells[key] = cell
  return withSheet(content, sheetIndex, { ...sheet, cells })
}

/** Rows of a TSV clipboard (Excel, Sheets and the grid's own copy): tabs and newlines, quoted fields. */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let i = 0
  let quoted = false
  const src = text.replace(/\r\n?/g, '\n')
  while (i < src.length) {
    const ch = src[i]!
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"'
        i += 2
        continue
      }
      if (ch === '"') {
        quoted = false
        i++
        continue
      }
      field += ch
      i++
      continue
    }
    if (ch === '"' && field === '') {
      quoted = true
      i++
      continue
    }
    if (ch === '\t') {
      row.push(field)
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
    i++
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

function quoteDelimited(text: string, delimiter: string): string {
  return text.includes(delimiter) || /[\r\n"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** A range as TSV for the clipboard: what the cells show (formulas' values), like a spreadsheet's copy. */
export function rangeToTsv(content: SheetContent, sheetIndex: number, range: CellRange, computed?: Map<string, ComputedSheet>): string {
  const sheet = content.sheets[sheetIndex]
  if (!sheet) return ''
  const values = (computed ?? computeSheetContent(content)).get(sheet.name)
  const lines: string[] = []
  for (let r = range.start.row; r <= range.end.row; r++) {
    const cols: string[] = []
    for (let c = range.start.col; c <= range.end.col; c++) {
      const key = cellKey(r, c)
      const cell = sheet.cells[key]
      cols.push(quoteDelimited(formatCellValue(values?.get(key), cell?.fmt === 'date' ? 'date' : 'general'), '\t'))
    }
    lines.push(cols.join('\t'))
  }
  return lines.join('\n')
}

/** Pastes TSV text with its top-left at `at`; each field is read as typed input. */
export function pasteTsv(content: SheetContent, sheetIndex: number, at: CellAddress, text: string): { content: SheetContent; range: CellRange } {
  const rows = parseTsv(text)
  const sheet = content.sheets[sheetIndex]
  if (!sheet || rows.length === 0) return { content, range: { start: at, end: at } }
  const cells = { ...sheet.cells }
  let maxCol = 0
  rows.forEach((fields, r) => {
    fields.forEach((field, c) => {
      const key = cellKey(at.row + r, at.col + c)
      const cell = cellFromInput(field, cells[key])
      if (cell) cells[key] = cell
      else delete cells[key]
      maxCol = Math.max(maxCol, c)
    })
  })
  return {
    content: withSheet(content, sheetIndex, { ...sheet, cells }),
    range: { start: at, end: { row: at.row + rows.length - 1, col: at.col + maxCol } },
  }
}

/** What was copied in the grid itself: the text that the clipboard got, and the cells, which hold more than it. */
export interface CopiedRange {
  text: string
  cells: (SheetCell | undefined)[][]
  from: CellAddress
  /** The tab out of which it was cut. Null: the cells are still there. */
  cutFrom: number | null
}

export function copyRange(content: SheetContent, sheetIndex: number, { start, end }: CellRange, text: string, isCut = false): CopiedRange {
  const cells = content.sheets[sheetIndex]?.cells ?? {}
  const rows = Array.from({ length: end.row - start.row + 1 }, (_, r) => Array.from({ length: end.col - start.col + 1 }, (_cell, c) => cells[cellKey(start.row + r, start.col + c)]))
  return { text, cells: rows, from: start, cutFrom: isCut ? sheetIndex : null }
}

/**
 * As `pasteTsv`, with the formulas, the formats and the currencies, and with a text such as `007` as that text. A copied formula means the cells
 * beside its new place. Cells that were cut move, as in every spreadsheet: their formulas mean the same cells as before, and the formulas that
 * mean a moved one find it where it is now.
 */
export function pasteRange(content: SheetContent, sheetIndex: number, at: CellAddress, { cells: rows, from, cutFrom }: CopiedRange): { content: SheetContent; range: CellRange } {
  const sheet = content.sheets[sheetIndex]
  const last = { row: at.row + rows.length - 1, col: at.col + (rows[0]?.length ?? 0) - 1 }
  if (!sheet || rows.length === 0 || last.row >= SHEET_MAX_ROWS || last.col >= SHEET_MAX_COLS) return { content, range: { start: at, end: at } }
  const [dRow, dCol] = [at.row - from.row, at.col - from.col]
  // whoever took the cut back has the cells twice, and the formulas mean the first ones
  const isMoved = cutFrom === sheetIndex && rows.every((row, r) => row.every((_, c) => sheet.cells[cellKey(from.row + r, from.col + c)] === undefined))
  const isIn = (corner: ReferenceCorner | null) => corner === null || (corner.row !== null && corner.col !== null
    && corner.row >= from.row && corner.row < from.row + rows.length && corner.col >= from.col && corner.col < from.col + rows[0]!.length)
  const follow = (formula: string, isHere: boolean): string => formulaPieces(formula).map((piece) => {
    if (typeof piece === 'string') return piece
    const isMeant = (piece.sheet === '' ? isHere : sheetNamed(piece.sheet) === sheet.name.toLowerCase()) && isIn(piece.from) && isIn(piece.to)
    return referenceText(piece, ({ row, col, rowFixed, colFixed }) => `${colFixed ? '$' : ''}${col === null ? '' : columnLetter(col + (isMeant ? dCol : 0))}${rowFixed ? '$' : ''}${row === null ? '' : row + 1 + (isMeant ? dRow : 0)}`)
  }).join('')
  const followed = (cells: Record<string, SheetCell>, isHere: boolean) => Object.fromEntries(Object.entries(cells).map(([key, cell]) => [key, cell.f === undefined ? cell : { ...cell, f: follow(cell.f, isHere) }]))

  const sheets = isMoved ? content.sheets.map((one) => ({ ...one, cells: followed(one.cells, one === sheet) })) : [...content.sheets]
  const cells = isMoved ? sheets[sheetIndex]!.cells : { ...sheet.cells }
  rows.forEach((row, r) => row.forEach((cell, c) => {
    const key = cellKey(at.row + r, at.col + c)
    if (!cell) delete cells[key]
    else cells[key] = cell.f === undefined ? cell : { ...cell, f: isMoved ? follow(cell.f, true) : shiftFormula(cell.f, dRow, dCol) }
  }))
  sheets[sheetIndex] = { ...sheet, cells }
  return { content: { sheets }, range: { start: at, end: last } }
}
const sheetNamed = (written: string): string => written.replace(/^'([^]*)'$/, '$1').replaceAll("''", "'").toLowerCase()

/** Fill down: each column of the range takes its first row, formulas shifted per row. */
export function fillDown(content: SheetContent, sheetIndex: number, range: CellRange): SheetContent {
  const sheet = content.sheets[sheetIndex]
  if (!sheet || range.end.row <= range.start.row) return content
  const cells = { ...sheet.cells }
  for (let c = range.start.col; c <= range.end.col; c++) {
    const source = sheet.cells[cellKey(range.start.row, c)]
    for (let r = range.start.row + 1; r <= range.end.row; r++) {
      const key = cellKey(r, c)
      if (!source) delete cells[key]
      else if (source.f !== undefined) cells[key] = { ...source, f: shiftFormula(source.f, r - range.start.row, 0), v: undefined }
      else cells[key] = { ...source }
    }
  }
  for (const key of Object.keys(cells)) if (cells[key]!.v === undefined && cells[key]!.f === undefined && !cells[key]!.fmt) delete cells[key]
  return withSheet(content, sheetIndex, { ...sheet, cells })
}

/** Clears every cell of a range (formats too). */
export function clearRange(content: SheetContent, sheetIndex: number, range: CellRange): SheetContent {
  const sheet = content.sheets[sheetIndex]
  if (!sheet) return content
  const cells = { ...sheet.cells }
  for (let r = range.start.row; r <= range.end.row; r++) for (let c = range.start.col; c <= range.end.col; c++) delete cells[cellKey(r, c)]
  return withSheet(content, sheetIndex, { ...sheet, cells })
}

/** Gives a range one format; `cur` is the currency of the `currency` format (US dollars without one). */
export function setRangeFormat(content: SheetContent, sheetIndex: number, range: CellRange, fmt: SheetFormat, cur?: string): SheetContent {
  const sheet = content.sheets[sheetIndex]
  if (!sheet) return content
  const cells = { ...sheet.cells }
  for (let r = range.start.row; r <= range.end.row; r++) {
    for (let c = range.start.col; c <= range.end.col; c++) {
      const key = cellKey(r, c)
      const { fmt: _fmt, cur: _cur, ...rest } = cells[key] ?? {}
      if (fmt !== 'general') cells[key] = { ...rest, fmt, ...(fmt === 'currency' && cur && cur !== DEFAULT_CURRENCY ? { cur } : {}) }
      else if (rest.v === undefined && rest.f === undefined) delete cells[key]
      else cells[key] = rest
    }
  }
  return withSheet(content, sheetIndex, { ...sheet, cells })
}

/**
 * Sorts the rows below the frozen header by one column (computed values: numbers before
 * text, blanks last). Rows move whole; formulas in moved rows are shifted by the distance
 * they moved, as a spreadsheet's sort does.
 */
export function sortByColumn(content: SheetContent, sheetIndex: number, col: number, direction: 'asc' | 'desc', computed?: Map<string, ComputedSheet>): SheetContent {
  const sheet = content.sheets[sheetIndex]
  if (!sheet) return content
  const values = (computed ?? computeSheetContent(content)).get(sheet.name) ?? new Map()
  const header = sheet.frozen?.rows ?? 0
  const { rows, cols } = sheetExtent(sheet)
  const order = Array.from({ length: Math.max(rows - header, 0) }, (_, i) => header + i)
  const keyOf = (row: number) => values.get(cellKey(row, col)) ?? null
  const rank = (v: CellValue) => (v === null || v === '' ? 2 : typeof v === 'number' ? 0 : 1)
  order.sort((a, b) => {
    const va = keyOf(a)
    const vb = keyOf(b)
    const ra = rank(va)
    const rb = rank(vb)
    if (ra !== rb || ra === 2) return ra - rb
    let c = 0
    if (typeof va === 'number' && typeof vb === 'number') c = va - vb
    else c = String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' })
    return direction === 'asc' ? c : -c
  })
  const cells: Record<string, SheetCell> = {}
  for (const [key, cell] of Object.entries(sheet.cells)) {
    const at = parseCellKey(key)
    if (at && at.row < header) cells[key] = cell
  }
  order.forEach((fromRow, i) => {
    const toRow = header + i
    for (let c = 0; c < cols; c++) {
      const cell = sheet.cells[cellKey(fromRow, c)]
      if (!cell) continue
      cells[cellKey(toRow, c)] = cell.f !== undefined ? { ...cell, f: shiftFormula(cell.f, toRow - fromRow, 0) } : cell
    }
  })
  return withSheet(content, sheetIndex, { ...sheet, cells })
}

export function addSheet(content: SheetContent): { content: SheetContent; index: number } {
  const names = new Set(content.sheets.map((s) => s.name.toLowerCase()))
  let n = content.sheets.length + 1
  while (names.has(`sheet${n}`)) n++
  return { content: { sheets: [...content.sheets, { name: `Sheet${n}`, cells: {} }] }, index: content.sheets.length }
}

// ── Two people, or a person and the agent ────────────────────────────────────

/** `mine`, made on `base`, put into `theirs`: cell by cell, so nobody's cells are lost. Tabs go by their names. */
export function mergeSheetContents(base: SheetContent, mine: SheetContent, theirs: SheetContent): SheetContent {
  const tabs = (content: SheetContent) => new Map(content.sheets.map((s) => [s.name.toLowerCase(), s]))
  const baseTabs = tabs(base)
  const mineTabs = tabs(mine)
  const theirTabs = tabs(theirs)
  const changed = (a: SheetTab | undefined, b: SheetTab) => JSON.stringify(a) !== JSON.stringify(b)
  const sheets: SheetTab[] = []
  for (const tab of theirs.sheets) {
    const key = tab.name.toLowerCase()
    const own = mineTabs.get(key)
    const before = baseTabs.get(key)
    // A tab that I removed goes, unless they wrote in it
    if (!own) {
      if (!before || changed(before, tab)) sheets.push(tab)
      continue
    }
    const colWidths = mergeEntries(before?.colWidths ?? {}, own.colWidths ?? {}, tab.colWidths ?? {})
    const frozen = mergeValue(before?.frozen, own.frozen, tab.frozen)
    sheets.push({
      name: tab.name,
      cells: mergeEntries(before?.cells ?? {}, own.cells, tab.cells),
      ...(Object.keys(colWidths).length > 0 ? { colWidths } : {}),
      ...(frozen ? { frozen } : {}),
    })
  }
  for (const tab of mine.sheets) {
    const key = tab.name.toLowerCase()
    if (theirTabs.has(key)) continue
    // Mine alone: a new tab, or one that they removed while I wrote in it
    const before = baseTabs.get(key)
    if (!before || changed(before, tab)) sheets.push(tab)
  }
  return sheets.length > 0 ? { sheets } : mine
}

// ── CSV ──────────────────────────────────────────────────────────────────────

/** One sheet as CSV (RFC 4180): computed values in each cell's format, CRLF line ends. `separator`: for the spreadsheet of a person, `separatorOf(navigator.language)`. */
export function sheetToCsv(content: SheetContent, sheetIndex: number, separator?: CsvSeparator): string {
  const sheet = content.sheets[sheetIndex]
  if (!sheet) return ''
  const values = computeSheetContent(content).get(sheet.name)
  const { rows, cols } = sheetExtent(sheet)
  const lines: string[][] = []
  for (let r = 0; r < rows; r++) {
    const fields: string[] = []
    for (let c = 0; c < cols; c++) {
      const key = cellKey(r, c)
      const cell = sheet.cells[key]
      const v = values?.get(key)
      // Numbers stay plain (no grouping) so the CSV reads back as numbers; dates as ISO.
      fields.push(typeof v === 'number' && cell?.fmt !== 'date' ? csvNumber(formatGeneralNumber(v), separator) : formatCellValue(v, cell?.fmt === 'date' ? 'date' : 'general'))
    }
    lines.push(fields)
  }
  // a word that a spreadsheet would calculate stays a word there
  return csvLines(lines, separator, { keepsNumbers: true })
}

/** A file name for a sheet's CSV: the artifact's title and the sheet's name. */
export function csvFileName(title: string, sheetName: string): string {
  const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'sheet'
  return `${safe(title)} - ${safe(sheetName)}.csv`
}

// ── Agent edits ──────────────────────────────────────────────────────────────

/**
 * One cell-addressed edit from the agent: `{ path: "cells.B3", cell: { v | f | fmt } }`,
 * optionally on a named sheet (`sheet`, else the first). `cell: null` clears it. Agents
 * edit cells, never rewrite the whole sheet (ART-43).
 */
export const sheetCellEditSchema = z.object({
  sheet: z.string().min(1).max(31).optional(),
  path: z.string().regex(/^cells\.[A-Za-z]{1,3}\d{1,6}$/, 'path is cells.<A1 key>'),
  cell: cellSchema.nullable(),
})
export type SheetCellEdit = z.infer<typeof sheetCellEditSchema>

export type SheetEditResult = { ok: true; content: SheetContent; changed: string[] } | { ok: false; error: string }

export function applySheetCellEdits(content: SheetContent, edits: readonly SheetCellEdit[]): SheetEditResult {
  let next = content
  const changed: string[] = []
  for (const raw of edits) {
    const parsed = sheetCellEditSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]!.message }
    const edit = parsed.data
    const index = edit.sheet ? next.sheets.findIndex((s) => s.name.toLowerCase() === edit.sheet!.toLowerCase()) : 0
    if (index < 0) return { ok: false, error: `no sheet named "${edit.sheet}"` }
    const key = edit.path.slice('cells.'.length).toUpperCase()
    const cell = edit.cell ? (edit.cell.f !== undefined ? { ...edit.cell, f: edit.cell.f.replace(/^=/, '') } : edit.cell) : undefined
    next = setCell(next, index, key, cell)
    changed.push(`${next.sheets[index]!.name}!${key}`)
  }
  return { ok: true, content: next, changed }
}

/** `cells.B3`, or `Budget!cells.B3` for a named sheet: an `update_artifact` edit that addresses a cell. */
const TOOL_CELL_PATH = /^\s*(?:(.{1,31})!)?cells\.([A-Za-z]{1,3}\d{1,6})\s*$/

/** Whether an `update_artifact` edit's `old` addresses a cell (`cells.B3`) rather than quoting text. */
export function isSheetCellPath(old: string): boolean {
  return TOOL_CELL_PATH.test(old)
}

/**
 * The agent's `update_artifact` edits on a sheet, addressed by cell (ART-43): `old` is the cell
 * (`cells.B3`, `Budget!cells.B3`) and `new` what a person would type there (`1200`, `=SUM(B2:B10)`,
 * `Rent`, `12%`; `""` clears it, keeping its format) or a cell as JSON (`{"v": 1200, "fmt": "currency"}`).
 * Null when no edit addresses a cell (they are text edits of the JSON); an error when only some do.
 */
export function applySheetToolEdits(content: SheetContent, edits: readonly { old: string; new: string }[]): SheetEditResult | null {
  const cellEdits = edits.filter((e) => isSheetCellPath(e.old))
  if (cellEdits.length === 0) return null
  if (cellEdits.length !== edits.length) {
    return { ok: false, error: 'mix of cell edits (old "cells.B3") and text edits; on a sheet, give every edit as a cell' }
  }
  const resolved: SheetCellEdit[] = []
  let working = content
  for (const edit of edits) {
    const match = TOOL_CELL_PATH.exec(edit.old)!
    const sheetName = match[1]?.trim()
    const key = match[2]!.toUpperCase()
    const index = sheetName ? working.sheets.findIndex((s) => s.name.toLowerCase() === sheetName.toLowerCase()) : 0
    if (index < 0) return { ok: false, error: `no sheet named "${sheetName}" (sheets: ${working.sheets.map((s) => s.name).join(', ')})` }
    const previous = working.sheets[index]!.cells[key]
    let cell: SheetCell | undefined
    const text = edit.new
    if (text.trim().startsWith('{')) {
      let raw: unknown
      try {
        raw = JSON.parse(text)
      } catch {
        return { ok: false, error: `${key}: new starts with "{" but is not JSON; give a cell like {"v": 120} or what a person types` }
      }
      const parsed = cellSchema.safeParse(raw)
      if (!parsed.success) return { ok: false, error: `${key}: ${parsed.error.issues[0]!.message} (a cell is {"v"?, "f"?, "fmt"?, "cur"?})` }
      cell = parsed.data
    } else {
      cell = cellFromInput(text, previous)
    }
    const one: SheetCellEdit = { path: `cells.${key}`, cell: cell ?? null, ...(sheetName ? { sheet: working.sheets[index]!.name } : {}) }
    const applied = applySheetCellEdits(working, [one])
    if (!applied.ok) return applied
    working = applied.content
    resolved.push(one)
  }
  return applySheetCellEdits(content, resolved)
}

/**
 * The cells of a sheet as the agent reads them: one line per cell with its key, input and
 * computed value (`B4 =SUM(B2:B3) → 300`), so `read_artifact` shows what the person sees.
 */
export function describeSheetForAgent(content: SheetContent, maxCells = 2_000): string {
  const computed = computeSheetContent(content)
  const lines: string[] = []
  let count = 0
  for (const sheet of content.sheets) {
    const { rows, cols } = sheetExtent(sheet)
    lines.push(`Sheet "${sheet.name}" (${rows} rows × ${cols} columns, ${columnLetter(0)}1:${cellKey(rows - 1, cols - 1)})`)
    const values = computed.get(sheet.name)
    const keys = Object.keys(sheet.cells).sort((a, b) => {
      const pa = parseCellKey(a)!
      const pb = parseCellKey(b)!
      return pa.row - pb.row || pa.col - pb.col
    })
    for (const key of keys) {
      if (count++ >= maxCells) {
        lines.push(`… ${Object.keys(sheet.cells).length - (count - 1)} more cells`)
        break
      }
      const cell = sheet.cells[key]!
      const value = formatCellValue(values?.get(key), cell.fmt, { currency: cell.cur })
      lines.push(cell.f !== undefined ? `${key} =${cell.f} → ${value}` : `${key} ${value}${cell.fmt && cell.fmt !== 'general' ? ` (${cell.fmt})` : ''}`)
    }
  }
  return lines.join('\n')
}

/**
 * What the formulas of a sheet show, one line each (`B13 =COUNT(A2:A11) → 0`): the write of a sheet
 * answers with it, so that the agent reads the numbers off the sheet and does not guess them. Totals
 * (a formula over a range) come first; at most `max`. Empty for a sheet without formulas.
 */
export function describeFormulaResults(content: SheetContent, max = 30): string {
  const computed = computeSheetContent(content)
  const totals: string[] = []
  const others: string[] = []
  for (const sheet of content.sheets) {
    const values = computed.get(sheet.name)
    for (const [key, cell] of Object.entries(sheet.cells)) {
      if (cell.f === undefined) continue
      const where = content.sheets.length > 1 ? `${sheet.name}!${key}` : key
      const line = `${where} =${cell.f} → ${formatCellValue(values?.get(key), cell.fmt, { currency: cell.cur })}`
      ;(cell.f.includes(':') ? totals : others).push(line)
    }
  }
  const lines = [...totals, ...others]
  if (lines.length > max) lines.splice(max, lines.length - max, `… ${lines.length - max} more formulas (read_artifact lists every cell)`)
  return lines.join('\n')
}

const FORMULA_ERROR_MEANS: Partial<Record<SheetErrorCode, string>> = {
  '#VALUE!': 'text where a number is needed',
  '#REF!': 'a cell or sheet that is not there',
  '#DIV/0!': 'a division by an empty or zero cell',
  '#NAME?': 'a function the sheet does not know',
  '#CIRC!': 'the cell depends on itself',
}

/** The cells of this sheet a formula names (`B5`, each cell of `F12:F15`; not another sheet's), at most 10,000. */
function formulaCellsOnSheet(formula: string): string[] {
  const cells: string[] = []
  const ref = /(?<![!A-Za-z0-9_.])\$?([A-Za-z]{1,3})\$?(\d{1,6})(?::\$?([A-Za-z]{1,3})\$?(\d{1,6}))?(?![A-Za-z0-9_(!])/g
  for (const m of formula.matchAll(ref)) {
    const a = parseCellKey(`${m[1]}${m[2]}`)
    if (!a) continue
    const b = m[3] && m[4] ? parseCellKey(`${m[3]}${m[4]}`) : a
    if (!b) continue
    for (let row = Math.min(a.row, b.row); row <= Math.max(a.row, b.row) && cells.length < 10_000; row++) {
      for (let col = Math.min(a.col, b.col); col <= Math.max(a.col, b.col) && cells.length < 10_000; col++) cells.push(cellKey(row, col))
    }
  }
  return cells
}

/**
 * The first `COUNT` of a formula whose cells hold text and no number: it counts 0 of ten names.
 * Undefined when there is none, or when it names cells of another sheet.
 */
function countOfText(formula: string, values: ReadonlyMap<string, unknown> | undefined): string | undefined {
  for (const m of formula.matchAll(/(?<![A-Za-z0-9_.])COUNT\(([^()!]*)\)/gi)) {
    const counted = formulaCellsOnSheet(m[1]!).map(key => values?.get(key))
    if (counted.some(value => typeof value === 'string' && value !== '') && !counted.some(value => typeof value === 'number')) return m[1]!
  }
  return undefined
}

/**
 * The formulas that show an error (`#VALUE!`, `#REF!`, `#DIV/0!`, `#NAME?`, `#CIRC!`; not `#N/A`,
 * which a lookup may mean), as the render check reports them: the cells where an error starts (none
 * of the cells their formula names shows one), else every cell that shows one; at most `max`.
 * After them each `COUNT` over text, which shows a wrong 0. Undefined when every formula computes.
 */
export function sheetFormulaErrors(content: SheetContent, max = 5): string | undefined {
  const computed = computeSheetContent(content)
  const failing: Array<{ sheet: string; key: string; f: string; code: SheetErrorCode; origin: boolean }> = []
  const counts: string[] = []
  for (const sheet of content.sheets) {
    const values = computed.get(sheet.name)
    for (const [key, cell] of Object.entries(sheet.cells)) {
      if (cell.f === undefined) continue
      const value = values?.get(key)
      const text = countOfText(cell.f, values)
      if (text) counts.push(`${content.sheets.length > 1 ? `${sheet.name}!${key}` : key} =${cell.f} counts numbers only, and ${text} holds text: COUNTA counts every filled cell.`)
      if (!isSheetError(value) || value.code === '#N/A') continue
      const origin = !formulaCellsOnSheet(cell.f).some(ref => isSheetError(values?.get(ref)))
      failing.push({ sheet: sheet.name, key, f: cell.f, code: value.code, origin })
    }
  }
  if (failing.length === 0) return counts.length > 0 ? counts.slice(0, max).join(' ') : undefined
  const origins = failing.filter(each => each.origin)
  const shown = (origins.length > 0 ? origins : failing).slice(0, max)
  const where = (each: (typeof failing)[number]) => (content.sheets.length > 1 ? `${each.sheet}!${each.key}` : each.key)
  const cells = shown.map(each => `${where(each)} =${each.f} shows ${each.code}${FORMULA_ERROR_MEANS[each.code] ? ` (${FORMULA_ERROR_MEANS[each.code]})` : ''}`)
  const more = failing.length > shown.length ? ` ${failing.length} cells show an error in all.` : ''
  return [
    `Formula errors: ${cells.join('; ')}.${more} Fix the formula or the cells it names, so the sheet shows numbers, not errors.`,
    ...counts.slice(0, max),
  ].join(' ')
}

// ── XLSX ─────────────────────────────────────────────────────────────────────

const XLSX_NUMBER_FORMATS: Record<Exclude<SheetFormat, 'general'>, string> = {
  number: 'decimal',
  currency: 'currency',
  percent: 'percent2',
  date: 'date',
  text: 'text',
}

/**
 * The workbook spec `xlsx_tool.py build` writes (`xlsx-tool schema`): every cell with its
 * value or its formula (kept as a formula), number formats, column widths and frozen panes. A
 * formula nobody can read (`=SUM(B2:B4`) is written as text: Excel reports the whole file as damaged
 * when a cell holds one.
 */
export function sheetToXlsxSpec(content: SheetContent): { sheets: Array<Record<string, unknown>> } {
  return {
    sheets: content.sheets.map((sheet) => {
      const cells: Record<string, unknown> = {}
      for (const [key, cell] of Object.entries(sheet.cells)) {
        const style = !cell.fmt || cell.fmt === 'general' ? {}
          : { number_format: cell.fmt === 'currency' && cell.cur ? currencyFormatCode(cell.cur) : XLSX_NUMBER_FORMATS[cell.fmt] }
        if (cell.f !== undefined) cells[key] = isBrokenFormula(cell.f) ? { value: `=${cell.f}`, type: 'text' } : { value: `=${formulaForFile(cell.f)}`, type: 'formula', ...style }
        // an empty one keeps how it shows what somebody writes into it
        else if (cell.v === undefined || cell.v === null) { if (cell.fmt && cell.fmt !== 'general') cells[key] = { ...style } }
        // `text` writes "=1+1" and "#N/A" as words, which `string` would make a formula and an error of
        else if (cell.fmt === 'text') cells[key] = { value: typeof cell.v === 'boolean' ? String(cell.v).toUpperCase() : String(cell.v), type: 'text', ...style }
        // a day as its number, with the time that it may have: no day is too early or too late for that
        else cells[key] = { value: cell.v, ...(typeof cell.v === 'string' ? { type: 'text' } : {}), ...style }
      }
      const columns: Record<string, number> = {}
      for (const [col, px] of Object.entries(sheet.colWidths ?? {})) columns[col.toUpperCase()] = Math.round((px / 7) * 10) / 10
      const frozen = sheet.frozen
      const freeze = frozen && (frozen.rows > 0 || frozen.cols > 0) ? cellKey(frozen.rows, frozen.cols) : undefined
      return {
        name: sheet.name,
        cells,
        ...(Object.keys(columns).length > 0 ? { columns } : {}),
        ...(freeze ? { freeze } : {}),
      }
    }),
  }
}
