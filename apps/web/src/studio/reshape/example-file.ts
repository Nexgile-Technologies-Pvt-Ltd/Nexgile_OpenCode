/**
 * The table in a file that somebody chooses as an example (FIL-3): its sheets, a proposal for its columns, and the rows that a run would take
 * out of it. The file is read in the browser and is sent nowhere. Nothing here draws, and it runs in a worker (`example-worker.ts`).
 */
import { noSheet, type OnlyRows, rowsOfFile, type RowsRead } from '@nexgile/agent-spec/data-step'
import { proposeTable, type EachRow, type ProposedTable } from '@nexgile/agent-spec/example-table'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { FileTable } from '@nexgile/agent-spec/schema'
import { eachRowOfText, eachRowOfWorkbook, NoSuchSheet, TooManyTexts } from '@nexgile/file-readers/table-rows'
import { openWorkbook } from '@nexgile/file-readers/xlsx-workbook'

/** What the dialog of the browser offers, and nothing else is read: an old workbook needs an office program, which a run has. */
export const EXAMPLE_KINDS = ['.xlsx', '.xlsm', '.csv', '.tsv', '.txt'] as const
/** A browser takes about a second for one million of them. */
export const MOST_EXAMPLE_BYTES = 20 * 1024 * 1024
/** So many rows come back to the page, for the results that are made of them. */
export const MOST_EXAMPLE_ROWS = 5_000

export type ExampleQuestion =
  | { do: 'look'; name: string; sheet: string | number; header?: number }
  | { do: 'rows'; name: string; table: FileTable; timeZone: string; only?: OnlyRows }

export type WhyNot = 'sheet' | 'password' | 'too_much' | 'damaged'
export interface Look {
  /** The names of those that are shown. A table that is written as text has one without a name. */
  sheets: string[]
  /** Not there when the file has no such sheet. */
  proposed?: ProposedTable
}
export type ExampleAnswer = { do: 'look'; look: Look } | { do: 'rows'; read: RowsRead; count: number } | { do: 'failed'; why: WhyNot }

/** The only file that the worker has. */
export const EXAMPLE = 'example'

const isWorkbook = (name: string): boolean => /\.xls[xm]$/i.test(name)
/** With a password, a workbook stands in a file of another kind. */
const isLocked = (bytes: Uint8Array): boolean => bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0

export function answerExample(files: PackageFiles, question: ExampleQuestion): ExampleAnswer {
  const bytes = files.get(EXAMPLE)!
  const isText = !isWorkbook(question.name)
  const each = (sheet: string | number): EachRow => (take) => {
    if (!isText) return eachRowOfWorkbook(bytes, sheet, take)
    if (typeof sheet === 'number' && sheet > 1) throw new NoSuchSheet(1)
    eachRowOfText(bytes, take)
  }
  try {
    if (question.do === 'look') {
      const sheets = isText ? [''] : openWorkbook(bytes).sheets.filter(({ hidden }) => !hidden).map(({ name }) => name)
      try {
        return { do: 'look', look: { sheets, proposed: proposeTable(each(question.sheet), { isText, header: question.header }) } }
      } catch (error) {
        if (error instanceof NoSuchSheet) return { do: 'look', look: { sheets } }
        throw error
      }
    }
    const { table, timeZone, only } = question
    try {
      const read = rowsOfFile(table, timeZone, each(table.sheet ?? 1), only)
      return read.ok ? { do: 'rows', read: { ok: true, rows: read.rows.slice(0, MOST_EXAMPLE_ROWS) }, count: read.rows.length } : { do: 'rows', read, count: 0 }
    } catch (error) {
      if (error instanceof NoSuchSheet) return { do: 'rows', read: noSheet(table.sheet ?? 1, error.sheets), count: 0 }
      throw error
    }
  } catch (error) {
    return { do: 'failed', why: isLocked(bytes) ? 'password' : error instanceof TooManyTexts ? 'too_much' : 'damaged' }
  }
}
