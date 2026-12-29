/**
 * RUL-8: a test run on the system that runs today, by a script or a testing tool that is not ours (docs/specs/tests.md,
 * "Run the cases with a script"): the run's cases as a table, and its results read from one.
 *
 * - `runCasesCsv`: a row for each step of each case, `case, step, title, preconditions, input, expected, rules`. The step's
 *   action is the input, and `rules` are the names of the rules that the case tests.
 * - `readResults`: the columns `case` (`TC-12` or `12`), `result` (as we write it, or `passed`, `failed`) and, if there is one,
 *   `comment`; other columns are ignored, so a tool's own file will do. What is wrong with the table refuses the file
 *   (`ResultsFault`); what is wrong with a row refuses that row, with its number and the case it names. `untested` says that the case was not run.
 * - `importResults`: each row is recorded as a person records it (runs.ts `updateTestExecution`: who may, history,
 *   activity). A row that says what the run has already changes nothing, so the same file may be sent again.
 */
import type { OrgTx } from '@nexgile/db'
import {
  RULE_TEST_LIMITS,
  TEST_RESULT_COLUMNS,
  TEST_RESULTS,
  TEST_RUN_LIMITS,
  checkResultComment,
  resultNeedsComment,
  testCaseKey,
  type ImportedTestResults,
  type RefusedTestResult,
  type TestResult,
  type TestResultColumn,
  type TestResultRowFault,
  type TestResultsFileFault,
} from '@nexgile/platform-client'
import { csvCell } from '@nexgile/shared/audit/csv'
import { ApiError } from '../http/errors.ts'
import { csvRows } from '@nexgile/file-readers/csv'
import { tableAsText } from '@nexgile/file-readers/table-as-text'
import { TableFileFault } from '@nexgile/file-readers/table-file'
import { allExecutions, readRun, type ExecutionRow } from './run-store.ts'
import { mayManageRun, updateTestExecution, type RunRights } from './runs.ts'
import { ACCEPTED_LINKS } from './rule-rows.ts'
import { sightRules } from './rule-sightings.ts'
import type { TestsActor, TestsEnv } from './service.ts'

// ── the cases as a table ────────────────────────────────────────────────────

export const CASE_COLUMNS = ['case', 'step', 'title', 'preconditions', 'input', 'expected', 'rules'] as const

/** The names of the rules that the cases of a run test, by the case's id. */
export async function ruleNamesOf(tx: OrgTx, runId: string): Promise<Map<string, string[]>> {
  const rows = await tx.named('tests.run_rules')<{ caseId: string; ref: string | null; limit: string | null; side: string | null }>`
    select l.case_id as "caseId", f.ref, l.limit_value as "limit", l.side from ${ACCEPTED_LINKS(tx)}
    join test_executions e on e.org_id = l.org_id and e.case_id = l.case_id
    where l.org_id = ${tx.orgId} and e.run_id = ${runId} and f.ref is not null order by lower(f.ref), l.rule_id`
  const out = new Map<string, string[]>()
  for (const { caseId, ref, limit, side } of rows) out.set(caseId, [...(out.get(caseId) ?? []), side ? `${ref} (${side} ${limit})` : ref!])
  return out
}

export function runCasesCsv(executions: ReadonlyArray<Pick<ExecutionRow, 'caseId' | 'caseNumber' | 'caseTitle' | 'casePreconditions' | 'caseSteps'>>, rules: ReadonlyMap<string, readonly string[]>): string {
  const lines: string[] = [CASE_COLUMNS.join(',')]
  for (const e of executions) {
    for (const [i, step] of e.caseSteps.entries()) {
      const cells = [testCaseKey(e.caseNumber), String(i + 1), e.caseTitle, e.casePreconditions, step.action, step.expected, (rules.get(e.caseId) ?? []).join('; ')]
      lines.push(cells.map((c) => csvCell(c === '' ? null : c)).join(','))
    }
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`
}

// ── results from a table ────────────────────────────────────────────────────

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

/** The rows of a file of results that can be read, and why the others cannot. */
export function readResults(bytes: Uint8Array): { rows: ResultRow[]; refused: RefusedTestResult[] } {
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

/** Why the words of a comment are not stored (runs.ts), as a row's reason. */
const REFUSED_WORDS: Readonly<Partial<Record<string, TestResultRowFault>>> = { secret_in_comment: 'comment_secret', personal_data_refused: 'comment_personal_data' }

/** Records what a file says about the cases of a run. 409 `run_completed` once the run has ended. */
export async function importResults(tx: OrgTx, env: TestsEnv, actor: TestsActor, runId: string, file: ReturnType<typeof readResults>, rights: RunRights): Promise<ImportedTestResults> {
  // with the run locked, nobody records a result of it meanwhile
  const run = await readRun(tx, runId, { forUpdate: true })
  if (!run) throw new ApiError('not_found')
  if (run.status === 'completed') throw new ApiError('run_completed')
  const executions = new Map((await allExecutions(tx, run.id)).map((e) => [e.caseNumber, e]))
  const manage = mayManageRun(run, actor, rights)
  const refused = [...file.refused]
  // a row that was refused does not speak for its case: a later one may
  const taken = new Set<number>()
  let recorded = 0
  let unchanged = 0
  for (const r of file.rows) {
    const refuse = (reason: TestResultRowFault) => refused.push({ row: r.row, case: testCaseKey(r.number), reason })
    const e = executions.get(r.number)
    if (!e || taken.has(r.number)) {
      refuse(e ? 'case_twice' : 'case_unknown')
      continue
    }
    // a row without a comment leaves the one that is there, as long as it says the same result
    const comment = r.comment ?? (r.result === e.result ? e.comment : '')
    // `untested`: the script did not run the case, which takes back nobody's result
    if (r.result === 'untested' || (r.result === e.result && comment === e.comment)) unchanged++
    else if (!manage && e.testerId !== null && e.testerId !== actor.userId) {
      refuse('not_yours')
      continue
    } else if (resultNeedsComment(r.result) && comment === '') {
      refuse('comment_missing')
      continue
    } else {
      try {
        await updateTestExecution(tx, env, actor, e.id, { version: e.version, result: r.result, comment }, rights, { sight: false })
      } catch (err) {
        // the comment is looked at before anything of the row is written, so the transaction goes on with the next one
        const reason = err instanceof ApiError ? REFUSED_WORDS[err.code] : undefined
        if (!reason) throw err
        refuse(reason)
        continue
      }
      recorded++
    }
    taken.add(r.number)
  }
  if (recorded > 0 && run.system === 'old') await sightRules(tx, env, actor, { runId: run.id })
  refused.sort((a, b) => a.row - b.row)
  return { recorded, unchanged, refusedRows: refused.length, refused: refused.slice(0, RULE_TEST_LIMITS.refusedListed) }
}
