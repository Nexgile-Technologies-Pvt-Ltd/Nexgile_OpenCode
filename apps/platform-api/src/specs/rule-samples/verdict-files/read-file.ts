/**
 * EAS-6: a table of verdicts that comes back, as its rows (docs/specs/rule-checks.md, "Verdicts in Excel"). Pure: bytes in, rows out;
 * what they mean for a sample is `place.ts`.
 *
 * - The columns are found by their headings, in every language a file goes out in, wherever somebody moved them and whatever
 *   stands above them. A row is known by its hidden key, so sorting, filtering and other columns change nothing.
 * - The value of a cell is what the program that saved the file shows: a formula is never worked out here.
 * - A file that is no table of verdicts is refused with the reason, before anything is stored.
 */
import { RULE_SAMPLE_FILE_LIMITS, type VerdictFileFault } from '@nexgile/platform-client'
import { fileKind } from '@nexgile/file-readers/file-kind'
import { fillMerged, readTableSheets, TableFileFault, type RawSheet } from '@nexgile/file-readers/table-file'
import { asksForName, columnOfHeading, type VerdictColumn, verdictOfCell } from '@nexgile/spec-model/verdict-words'

const L = RULE_SAMPLE_FILE_LIMITS

export class VerdictFileRefused extends Error {
  constructor(readonly fault: VerdictFileFault) {
    super(fault)
  }
}

export interface FileRow {
  sheet: string | null
  /** As the program shows it beside the row. */
  row: number
  /** The drawn rule that the key names; null when the row has none. */
  ruleId: string | null
  /** The words of the rule as they stand in the file, and its id in its document. */
  words: string
  ref: string
  said: string
  right: string
  sure: string
  /** What stands over that column. */
  sureHeading: string
  remark: string
  /** Who filled in this row, when it says so. */
  expert: string
}

export interface FileRead {
  /** The name on the first sheet; null when nobody wrote one, or a CSV file. */
  expert: string | null
  rows: FileRow[]
}

const KEY = /\bNX1-([0-9a-f]{32})\b/i
/** The key of a drawn rule, as its row has it: it names nothing but that. */
export const keyOf = (ruleId: string): string => `NX1-${ruleId.replaceAll('-', '')}`
export function ruleOfKey(text: string): string | null {
  const hex = KEY.exec(text)?.[1]?.toLowerCase()
  return hex ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` : null
}

/** A text that begins like a formula goes out with a `'` before it. */
const typed = (text: string): string => text.replace(/^'(?=\s*[=+\-@＝＋－＠\t\r\n])/, '').trim()
const cut = (text: string, max: number): string => Array.from(text).slice(0, max).join('')
const line = (text: string): string => typed(text).replace(/\s+/g, ' ').trim()

const TABLE_LIMITS = { cells: L.cells, csvRows: L.rows + 100, partBytes: L.partBytes }

/** A photo of the printed table, a scan, or a table that was saved as a PDF. */
function isPicture(bytes: Uint8Array): boolean {
  const head = Buffer.from(bytes.subarray(0, 16)).toString('latin1')
  return head.startsWith('\u00ff\u00d8\u00ff') || head.startsWith('\u0089PNG') || head.startsWith('GIF8') || head.startsWith('%PDF') || head.startsWith('BM') && bytes[6] === 0 || /^RIFF....WEBP/s.test(head) || /^....ftyp(?:hei|hev|mif|avif)/s.test(head) || /^(?:II\*\0|MM\0\*)/.test(head)
}

function sheetsOf(bytes: Uint8Array): RawSheet[] {
  if (bytes.length === 0) throw new VerdictFileRefused('empty')
  if (isPicture(bytes)) throw new VerdictFileRefused('picture')
  try {
    return readTableSheets(bytes, TABLE_LIMITS, { lines: true })
  } catch (err) {
    if (!(err instanceof TableFileFault)) throw err
    if (err.fault !== 'unreadable' && err.fault !== 'one_column') throw new VerdictFileRefused(err.fault)
    const kind = fileKind(bytes)
    if (kind === 'ods') throw new VerdictFileRefused('open_document')
    // a table whose columns nobody can tell apart is still a table
    throw new VerdictFileRefused(err.fault === 'one_column' && (kind === null || kind === 'table-text') ? 'not_verdicts' : 'unreadable')
  }
}

type Columns = ReadonlyMap<VerdictColumn, number>

/** The row with the headings and which column is what; null for a sheet without a table of verdicts. */
function headingOf(sheet: RawSheet): { at: number; columns: Columns } | null {
  let best: { at: number; columns: Columns } | null = null
  for (const [at, row] of sheet.rows.slice(0, 50).entries()) {
    const columns = new Map<VerdictColumn, number>()
    // the headings that went out with the file before those that somebody wrote anew; of two alike the first, for a copy stands to its right
    for (const isOurs of [true, false]) {
      row.cells.forEach((cell, i) => {
        const found = columnOfHeading(cell)
        if (found?.isOurs === isOurs && !columns.has(found.column) && ![...columns.values()].includes(i)) columns.set(found.column, i)
      })
    }
    const isOurs = columns.has('words') || columns.has('key') || columns.has('verdict')
    if (isOurs && columns.size >= 2 && columns.size > (best?.columns.size ?? 0)) best = { at, columns }
  }
  return best
}

/** The column in which most cells are verdicts, for a table whose heading somebody wrote over. */
function verdictColumn(sheet: RawSheet, from: number, columns: Columns): number | null {
  const known = new Set(columns.values())
  const counts = new Map<number, { yes: number; no: number }>()
  for (const { cells } of sheet.rows.slice(from)) {
    cells.forEach((cell, i) => {
      if (known.has(i) || cell.trim() === '') return
      const n = counts.get(i) ?? { yes: 0, no: 0 }
      if (verdictOfCell(cell)) n.yes++
      else n.no++
      counts.set(i, n)
    })
  }
  const [best] = [...counts].filter(([, n]) => n.yes > n.no).toSorted((a, b) => b[1].yes - a[1].yes)
  return best?.[0] ?? null
}

function nameOnSheet(sheet: RawSheet): string | null {
  for (const { cells } of sheet.rows.slice(0, 100)) {
    const at = cells.findIndex((c) => asksForName(c))
    if (at < 0) continue
    const name = cells.slice(at + 1).map(line).find((c) => c !== '')
    if (name) return cut(name, L.expertChars)
  }
  return null
}

export function readVerdictFile(bytes: Uint8Array): FileRead {
  const sheets = sheetsOf(bytes)
  const tables = sheets.flatMap((sheet) => {
    const heading = headingOf(sheet)
    return heading ? [{ sheet, ...heading }] : []
  })
  if (tables.length === 0) throw new VerdictFileRefused('not_verdicts')
  if (sheets.some((s) => s.isStopped)) throw new VerdictFileRefused('too_many_rows')

  const rows: FileRow[] = []
  let hasVerdicts = false
  for (const { sheet, at, columns } of tables) {
    fillMerged(sheet, L.cells)
    const verdict = columns.get('verdict') ?? verdictColumn(sheet, at + 1, columns)
    if (verdict === null) continue
    hasVerdicts = true
    const sureHeading = line((sheet.rows[at]!.cells[columns.get('sure') ?? -1] ?? '').toWellFormed())
    for (const { number, cells } of sheet.rows.slice(at + 1)) {
      const of = (column: VerdictColumn) => {
        const i = columns.get(column)
        return i === undefined ? '' : (cells[i] ?? '').toWellFormed()
      }
      const ruleId = ruleOfKey(of('key')) ?? cells.map(ruleOfKey).find((id) => id !== null) ?? null
      const row: FileRow = {
        sheet: sheet.name === null ? null : cut(sheet.name, 100),
        row: number,
        ruleId,
        words: line(of('words')),
        ref: line(of('rule')),
        said: cut(line((cells[verdict] ?? '').toWellFormed()), L.saidChars),
        right: line(of('right')),
        sure: line(of('sure')),
        sureHeading,
        remark: typed(of('remark')),
        expert: cut(line(of('name')), L.expertChars),
      }
      // a table that was put together from several has its headings in the middle, too
      if (ruleId === null && columnOfHeading(row.said)?.column === 'verdict') continue
      if (ruleId === null && !row.words && !row.said && !row.right && !row.remark) continue
      rows.push(row)
      if (rows.length > L.rows) throw new VerdictFileRefused('too_many_rows')
    }
  }
  if (!hasVerdicts) throw new VerdictFileRefused('no_verdict_column')
  if (rows.length === 0) throw new VerdictFileRefused('empty')
  const inTables = new Set(tables.map((t) => t.sheet))
  const expert = sheets.filter((s) => !inTables.has(s)).map(nameOnSheet).find((n) => n !== null) ?? null
  return { expert, rows }
}
