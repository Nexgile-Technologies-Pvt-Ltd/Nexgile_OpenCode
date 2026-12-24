/** DBR-4 test data: an answer as the platform gives it, of a small payroll system. */
import type { CodeUse, CodeUsesAnswered, CodeUsesThing } from '@nexgile/platform-client'

export const SHA = 'c0ffee1234567890c0ffee1234567890c0ffee12'
export const REPOSITORY = '00000000-0000-4000-8000-000000000e01'
const urlOf = (file: string, line: number | null) => `https://github.com/octo-org/payroll/blob/${SHA}/${file}#L${line}`

export const thing = (over: Partial<CodeUsesThing> = {}): CodeUsesThing => {
  const made = { match: 'db/tables.sql:1', name: 'employees', what: 'table', file: 'db/tables.sql', line: 1, in: null, places: 1, uses: null, ...over }
  return { url: made.file ? urlOf(made.file, made.line) : null, ...made }
}

export const oneUse = (over: Partial<CodeUse> = {}): CodeUse => {
  const made = { name: 'RAISE_SALARY', what: 'procedure', file: 'db/payroll_api.pkb', line: 5, how: 'writes' as const, steps: 1, through: null, in: 'PAYROLL_API', test: false, ...over }
  return { url: urlOf(made.file, made.line), ...made }
}

/** The uses of the table: a writer, two readers, what calls one of them, and the job step that runs a program. */
export const USES: CodeUse[] = [
  oneUse(),
  oneUse({ name: 'PAY_OF', what: 'function', line: 10, how: 'reads' }),
  oneUse({ name: 'READ-EMP', what: 'paragraph', file: 'cobol/TAXCALC.cbl', line: 13, how: 'reads', in: 'TAXCALC' }),
  oneUse({ name: 'well_paid', what: 'view', file: 'db/tables.sql', line: 3, how: 'uses', in: null }),
  oneUse({ name: 'checks_pay', what: 'procedure', file: 'db/tests/check_pay.sql', line: 2, how: 'reads', in: null, test: true }),
  oneUse({ name: 'YEARLY', file: 'reports/report_api.pkb', line: 4, how: 'calls', steps: 2, through: 'PAY_OF', in: 'REPORT_API' }),
  oneUse({ name: 'STEP020', what: 'step', file: 'jobs/PAYJOB.jcl', line: 3, how: 'runs', steps: 2, through: 'TAXCALC', in: 'PAYJOB' }),
]

export const answered = (over: Partial<CodeUsesAnswered> = {}): CodeUsesAnswered => ({
  state: 'answered',
  graph: { commit: SHA, builtAt: '2026-12-22T10:00:00.000Z', files: 12, newer: false },
  name: 'employees',
  target: thing(),
  column: null,
  matches: [],
  matchesTotal: 1,
  similar: [],
  uses: USES,
  total: USES.length,
  counts: { writes: 1, reads: 3, calls: 1, runs: 1, uses: 1 },
  inTests: 1,
  more: false,
  maybe: { uses: [], total: 0 },
  ...over,
})
