/**
 * RUL-8: the results of a test run in a file that a script or a testing tool wrote. The columns `case` (`TC-12` or `12`), `result` (as we
 * write it, or `passed`, `failed`) and, if there is one, `comment`; other columns are ignored, so a tool's own file will do. What is wrong
 * with the table refuses the file (`ResultsFault`); what is wrong with a row refuses that row, with its number and the case it names.
 * `untested` says that the case was not run.
 *
 * Somebody who fills in the table of the run's cases (`runCasesCsv`) has a row for each step of a case: with the column `step`, the
 * results of its steps are one result (`ofSteps`), or the first step that passes would speak for a case that fails in its third.
 */
import {
  RULE_TEST_LIMITS,
  TEST_RESULT_COLUMNS,
  TEST_RESULTS,
  TEST_RUN_LIMITS,
  checkResultComment,
  testCaseKey,
  type RefusedTestResult,
  type TestResult,
  type TestResultColumn,
  type TestResultRowFault,
  type TestResultsFileFault,
} from '@nexgile/platform-client'
import { csvRows, rowOfWidth } from '@nexgile/file-readers/csv'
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

/** One step of a case, in a table that has a row for each. No result: its cell is empty. */
interface StepRow extends Omit<ResultRow, 'result'> {
  result: TestResult | null
  /** Its row was refused. */
  isRefused: boolean
}

/** What a case came to, by its steps: the first of these that one of them has. */
const WORST = ['fail', 'blocked', 'invalid', 'skipped', 'untested', 'pass'] as const satisfies readonly TestResult[]

/**
 * The rows of one case's steps as its one row, with what was written beside any of them. A case passes when each step does; a result in
 * the first row alone is that of the case. Answers the rows that say nothing where the others pass, and a case without any result was not run.
 */
function ofSteps(steps: readonly StepRow[]): ResultRow | { missing: StepRow[] } | { tooLong: StepRow } {
  const said = steps.filter((step): step is StepRow & { result: TestResult } => step.result !== null)
  const first = steps[0]!
  const refused = steps.some((step) => step.isRefused)
  if (said.length === 0) return refused ? { missing: [] } : { row: first.row, number: first.number, result: 'untested', comment: null }
  const { row, number, result } = said.toSorted((a, b) => WORST.indexOf(a.result) - WORST.indexOf(b.result) || a.row - b.row)[0]!
  const empty = steps.filter((step) => step.result === null && !step.isRefused)
  if (result === 'pass' && (refused || (empty.length > 0 && !(said.length === 1 && said[0] === first)))) return { missing: empty }
  const comment = [...new Set(said.flatMap((step) => step.comment ?? []))].join('\n')
  return checkResultComment(comment) ? { tooLong: first } : { row, number, result, comment: comment || null }
}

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
  /** The steps of each case, in a table that has a row for each of them. */
  const steps = new Map<number, Map<string, StepRow>>()
  let stepAt = -1
  let at: Map<TestResultColumn, number> | null = null
  let width = 0
  let needed: number[] = []
  let row = 0
  let read = 0
  for (const fields of lines) {
    row += 1
    if (fields.every((c) => c.trim() === '')) continue
    if (!at) {
      at = new Map()
      width = fields.length
      for (const [index, title] of fields.entries()) {
        const known = TEST_RESULT_COLUMNS.find((c) => c === title.replace(/^\ufeff/, '').trim().toLowerCase())
        if (!known) continue
        if (at.has(known)) throw new ResultsFault('column_twice', known)
        at.set(known, index)
      }
      const missing = TEST_RESULT_COLUMNS.find((c) => c !== 'comment' && !at!.has(c))
      if (missing) throw new ResultsFault('column_missing', missing)
      needed = [at.get('case')!, at.get('result')!]
      stepAt = fields.findIndex((title) => title.trim().toLowerCase() === 'step')
      continue
    }
    if (++read > RULE_TEST_LIMITS.importRows) throw new ResultsFault('too_many_rows')
    const cells = rowOfWidth(fields, width, needed)
    const cell = (column: TestResultColumn): string => (at!.has(column) ? ((cells ?? fields)[at!.get(column)!] ?? '').trim() : '')
    const named = cell('case')
    const number = Number(CASE.exec(named)?.[1] ?? 0)
    const step = (stepAt < 0 ? undefined : fields[stepAt])?.trim() ?? ''
    const take = (one: ResultRow | StepRow) => {
      const of = steps.get(number) ?? new Map<string, StepRow>()
      if (of.has(step)) return false
      steps.set(number, of.set(step, { isRefused: false, ...one }))
      return true
    }
    const refuse = (reason: TestResultRowFault) => {
      refused.push({ row, case: Array.from(named).filter((c) => !CONTROL.test(c)).slice(0, 40).join(''), reason })
      if (stepAt >= 0 && number) take({ row, number, result: null, comment: null, isRefused: true })
    }
    // a comma in a text without quotes moves every cell behind it: nothing of such a row can be trusted
    if (!cells) {
      refuse('cells')
      continue
    }
    const result = resultOf(cell('result'))
    const comment = cell('comment')
    if (named === '') refuse('case_missing')
    else if (!number) refuse('case_unknown')
    else if (stepAt >= 0 && cell('result') === '' && comment === '') take({ row, number, result: null, comment: null, isRefused: false })
    else if (!result) refuse('result_unknown')
    else if (CONTROL.test(comment)) refuse('characters')
    else if (checkResultComment(comment)) refuse(Array.from(comment).length > TEST_RUN_LIMITS.commentChars ? 'comment_too_long' : 'characters')
    else {
      const read: ResultRow = { row, number, result, comment: comment === '' ? null : comment }
      if (stepAt < 0) rows.push(read)
      else if (!take(read)) refuse('case_twice')
    }
  }
  if (!at) throw new ResultsFault('not_a_table')
  for (const of of steps.values()) {
    const read = ofSteps([...of.values()])
    if ('result' in read) rows.push(read)
    else for (const { row, number } of 'missing' in read ? read.missing : [read.tooLong]) refused.push({ row, case: testCaseKey(number), reason: 'missing' in read ? 'result_unknown' : 'comment_too_long' })
  }
  return { rows: rows.sort((a, b) => a.row - b.row), refused: refused.sort((a, b) => a.row - b.row) }
}

