/**
 * RUL-8: the results of a test run in a file that a script or a testing tool wrote. The columns `case` (`TC-12` or `12`), `result` (as we
 * write it, or `passed`, `failed`) and, if there is one, `comment`; other columns are ignored, so a tool's own file will do. What is wrong
 * with the table refuses the file (`ResultsFault`); what is wrong with a row refuses that row, with its number and the case it names.
 * `untested` says that the case was not run.
 */
import {
  RULE_TEST_LIMITS,
  TEST_RESULT_COLUMNS,
  TEST_RESULTS,
  TEST_RUN_LIMITS,
  checkResultComment,
  type RefusedTestResult,
  type TestResult,
  type TestResultColumn,
  type TestResultRowFault,
  type TestResultsFileFault,
} from '@nexgile/platform-client'
import { csvRows } from '@nexgile/file-readers/csv'
import { tableAsText } from '@nexgile/file-readers/table-as-text'
import { TableFileFault } from '@nexgile/file-readers/table-file'

/** Why nothing of a file was read: names a column, never what a cell has. */
export class ResultsFault extends Error {
  constructor(
    readonly fault: TestResultsFileFault,
    readonly column?: TestResultColumn,
  ) {
    super(fault)
  }
}

export interface ResultRow {
  row: number
  number: number
  result: TestResult
  /** Null when the row says none: the file has no such column, or its cell is empty. */
  comment: string | null
}

const WRITTEN: Readonly<Record<string, TestResult>> = { passed: 'pass', failed: 'fail', ok: 'pass' }
const CASE = /^(?:tc-)?0*([1-9]\d{0,8})$/i
/** Not a single line break or tab is wrong in a comment; other control characters are. */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/

const resultOf = (cell: string): TestResult | null => {
  const word = cell.toLowerCase()
  return WRITTEN[word] ?? TEST_RESULTS.find((r) => r === word) ?? null
}

/** The markup of a workbook's sheet, unpacked: a file of 1,000 results with long comments has less. */
const PART_BYTES = 32 * 1024 * 1024

export interface ResultsFile {
  rows: ResultRow[]
  refused: RefusedTestResult[]
}

/** The rows of a file of results that can be read, and why the others cannot. */
export function readResults(bytes: Uint8Array): ResultsFile {
  let text: string
  try {
    text = tableAsText(bytes, { columns: [['case', 'result']], rows: RULE_TEST_LIMITS.importRows, partBytes: PART_BYTES })
  } catch (err) {
    if (!(err instanceof TableFileFault)) throw err
    throw new ResultsFault(err.fault === 'empty' || err.fault === 'one_column' ? 'not_a_table' : err.fault)
  }
  const lines = csvRows(text)
  if (!lines) throw new ResultsFault('not_a_table')
  const rows: ResultRow[] = []
  const refused: RefusedTestResult[] = []
  let at: Map<TestResultColumn, number> | null = null
  let width = 0
  let row = 0
  let read = 0
  for (const cells of lines) {
    row += 1
    if (cells.every((c) => c.trim() === '')) continue
    if (!at) {
      at = new Map()
      width = cells.length
      for (const [index, title] of cells.entries()) {
        const known = TEST_RESULT_COLUMNS.find((c) => c === title.replace(/^\ufeff/, '').trim().toLowerCase())
        if (!known) continue
        if (at.has(known)) throw new ResultsFault('column_twice', known)
        at.set(known, index)
      }
      const missing = TEST_RESULT_COLUMNS.find((c) => c !== 'comment' && !at!.has(c))
      if (missing) throw new ResultsFault('column_missing', missing)
      continue
    }
    if (++read > RULE_TEST_LIMITS.importRows) throw new ResultsFault('too_many_rows')
    const cell = (column: TestResultColumn): string => (at!.has(column) ? (cells[at!.get(column)!] ?? '').trim() : '')
    const named = cell('case')
    const refuse = (reason: TestResultRowFault) => refused.push({ row, case: Array.from(named).filter((c) => !CONTROL.test(c)).slice(0, 40).join(''), reason })
    // a comma in a text without quotes moves every cell behind it: nothing of such a row can be trusted
    if (cells.length !== width) {
      refuse('cells')
      continue
    }
    const number = Number(CASE.exec(named)?.[1] ?? 0)
    const result = resultOf(cell('result'))
    const comment = cell('comment')
    if (named === '') refuse('case_missing')
    else if (!number) refuse('case_unknown')
    else if (!result) refuse('result_unknown')
    else if (CONTROL.test(comment)) refuse('characters')
    else if (checkResultComment(comment)) refuse(Array.from(comment).length > TEST_RUN_LIMITS.commentChars ? 'comment_too_long' : 'characters')
    else rows.push({ row, number, result, comment: comment === '' ? null : comment })
  }
  if (!at) throw new ResultsFault('not_a_table')
  return { rows, refused }
}

