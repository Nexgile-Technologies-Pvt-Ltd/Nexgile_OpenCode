/**
 * What the pages of AI test sets say and link to (DSI-7, docs/specs/ai-features.md), without React: shares of 100, the words of
 * a verdict and of a row that cannot be read, the runs that a page shows, and the example files.
 */
import { AI_TEST_LIMITS, type AiRowProblem, type AiRowProblemKind, type AiTestCounts, type AiTestFileFault, type AiTestResult, type AiTestResultImport, type AiTestTarget } from '@nexgile/platform-client'
import { compareAiRuns, shareOf100, type AiGroupChange, type AiVerdict } from '@nexgile/spec-model/ai-behavior'
import { formatNumber } from '../../../format'
import { codeOf, detailNumber, detailsOf, detailString } from '../../../shell/errors'
import { testsProblem, type TestsProblem } from '../errors'
import { FileGone, TABLE_FILE_KEYS } from '../../table-file'

const L = AI_TEST_LIMITS

export interface Words {
  key: string
  values?: Record<string, string | number>
}

/** What the page says after an import. A run that is older than the last one changes no requirement, whatever it misses. */
export function importedWords(answer: Pick<AiTestResultImport, 'isLatest' | 'targets'>): Words {
  if (!answer.isLatest) return { key: 'specs.ai.sets.importedOlder' }
  const missed = answer.targets.filter((target) => target.verdict === 'missed').length
  return missed > 0 ? { key: 'specs.ai.sets.importedMissed', values: { count: missed } } : { key: 'specs.ai.sets.imported' }
}

/** `93.3 of 100`: never rounded in favour of the AI. */
export const rightShare = (counts: Pick<AiTestCounts, 'cases' | 'right'>): string => formatNumber(shareOf100(counts.right, counts.cases))
export const shareUp = (n: number, cases: number): string => formatNumber(shareOf100(n, cases, true))

export const VERDICT_KEYS: Readonly<Record<AiVerdict, string>> = {
  reached: 'specs.ai.sets.verdict.reached',
  missed: 'specs.ai.sets.verdict.missed',
  too_few: 'specs.ai.sets.verdict.tooFew',
  unknown: 'specs.ai.sets.verdict.unknown',
}
export const CHANGE_KEYS: Readonly<Record<AiGroupChange, string>> = {
  better: 'specs.ai.sets.change.better',
  worse: 'specs.ai.sets.change.worse',
  same: 'specs.ai.sets.change.same',
  new: 'specs.ai.sets.change.new',
  gone: 'specs.ai.sets.change.gone',
}
export const OUTCOME_KEYS = { right: 'specs.ai.sets.outcome.right', wrong: 'specs.ai.sets.outcome.wrong', dangerous: 'specs.ai.sets.outcome.dangerous' } as const

/** The targets that no test case has the last run of: somebody can count it again. */
export const uncounted = (targets: readonly Pick<AiTestTarget, 'isCounted'>[]): number => targets.filter((t) => !t.isCounted).length

// ---- what a page shows ----

export type CasesFilter = 'all' | 'not_right' | 'worse'
export interface SetView {
  run: AiTestResult | null
  against: AiTestResult | null
  /** Null: every group. */
  group: string | null
  only: CasesFilter
  search: string
  page: number
}
type Runs = readonly AiTestResult[]
const runBefore = (run: AiTestResult | null, results: Runs): AiTestResult | null => (run ? (results[results.indexOf(run) + 1] ?? null) : null)

/** Only runs of one version, each with its cases, say which cases got worse. */
export const canCompareCases = (run: AiTestResult | null, against: AiTestResult | null): boolean => run !== null && against !== null && run.version === against.version && run.hasCases && against.hasCases

/**
 * What `?run=…&against=…&group=…&only=…&q=…&page=…` asks for: the last run against the one before when it says nothing, and the
 * newest version without a run after `run=none`.
 */
export function viewOf(search: string, results: Runs): SetView {
  const params = new URLSearchParams(search)
  const byId = (id: string | null) => results.find((r) => r.id === id) ?? null
  const run = params.get('run') === 'none' ? null : (byId(params.get('run')) ?? results[0] ?? null)
  const asked = params.get('against')
  const other = byId(asked)
  const against = asked === 'none' || run === null ? null : other && other !== run ? other : runBefore(run, results)
  const only = params.get('only')
  const page = Number(params.get('page') ?? '1')
  return {
    run,
    against,
    group: params.get('group'),
    only: only === 'not_right' && run?.hasCases ? only : only === 'worse' && canCompareCases(run, against) ? only : 'all',
    search: (params.get('q') ?? '').slice(0, L.searchChars),
    page: Number.isSafeInteger(page) && page >= 1 && page <= L.cases / L.casesPage ? page : 1,
  }
}

/** The address of the page with something else; what it shows by itself is left out. Another run begins beside the one before it. */
export function searchOf(view: SetView, change: Partial<SetView>, results: Runs): string {
  const next = { ...view, ...(change.run === undefined ? {} : { against: runBefore(change.run, results), group: null, only: 'all' as const }), ...change }
  const params = new URLSearchParams()
  if (next.run !== (results[0] ?? null)) params.set('run', next.run?.id ?? 'none')
  const before = runBefore(next.run, results)
  if (next.run && next.against !== before && next.against !== next.run) params.set('against', next.against?.id ?? 'none')
  if (next.group !== null) params.set('group', next.group)
  if (next.only !== 'all') params.set('only', next.only)
  if (next.search !== '') params.set('q', next.search)
  // another choice begins at its first page
  if (change.page !== undefined && next.page > 1) params.set('page', String(next.page))
  const text = params.toString()
  return text ? `?${text}` : ''
}

export function comparisonOf(run: AiTestResult, against: AiTestResult) {
  const { total, groups } = compareAiRuns(against.groups, run.groups)
  return { total, groups, worse: groups.filter((g) => g.change === 'worse').map((g) => g.group) }
}

// ---- a file ----

const FAULTS: Readonly<Record<AiTestFileFault, string>> = {
  unreadable: 'specs.tests.import.refused.unreadable',
  empty: 'specs.tableFile.empty',
  one_column: 'specs.tests.import.refused.oneColumn',
  old_excel: 'specs.tests.import.refused.oldExcel',
  locked: TABLE_FILE_KEYS.locked,
  too_large: 'specs.tests.import.refused.tooLarge',
  too_many_rows: 'specs.ai.sets.refused.tooManyRows',
  too_many_columns: 'specs.ai.sets.refused.tooManyColumns',
  too_many_groups: 'specs.ai.sets.refused.tooManyGroups',
  no_rows: 'specs.ai.sets.refused.noRows',
  no_cases: 'specs.ai.sets.refused.noCases',
  sheet_unknown: 'specs.ai.sets.refused.sheetUnknown',
  column_missing: 'specs.ai.sets.refused.columnMissing',
  rows_unreadable: 'specs.ai.sets.refused.rowsUnreadable',
}
const REASONS: Readonly<Record<string, string>> = {
  name_missing: 'specs.ai.sets.nameMissing',
  name_taken: 'specs.ai.sets.refused.nameTaken',
  version_unknown: 'specs.ai.sets.refused.versionUnknown',
  day_in_future: 'specs.ai.sets.refused.dayInFuture',
  not_latest: 'specs.ai.sets.refused.notLatest',
}
const LIMITS: Readonly<Record<string, string>> = {
  ai_test_sets_per_project: 'specs.ai.sets.refused.setsPerProject',
  ai_test_set_versions: 'specs.ai.sets.refused.versions',
  ai_test_results_per_set: 'specs.ai.sets.refused.results',
}
const megabytes = (): string => formatNumber(L.fileBytes / 1024 / 1024)

/** A file that is too large for a request: no need to send it. */
export const tooLarge = (): TestsProblem => ({ key: FAULTS.too_large, values: { megabytes: megabytes() } })

export interface FileProblem extends TestsProblem {
  /** The rows that the refusal names. */
  rows?: readonly AiRowProblem[]
}

const isRow = (value: unknown): value is AiRowProblem => {
  const row = value as Partial<AiRowProblem> | null
  return typeof row?.row === 'number' && typeof row.problem === 'string' && Object.hasOwn(ROWS, row.problem)
}

/** The words for a file, a run or a change that was refused, and for everything else that can stand in the way. */
export function setsProblem(error: unknown): FileProblem {
  if (error instanceof FileGone) return { key: 'specs.project.errors.fileGone' }
  const code = codeOf(error)
  const reason = detailString(error, 'reason') ?? ''
  if (code === 'validation_failed' && Object.hasOwn(FAULTS, reason)) {
    const { problems, columns } = detailsOf(error)
    const rows = Array.isArray(problems) ? problems.filter(isRow) : []
    const count = detailNumber(error, 'count') ?? rows.length
    return {
      key: FAULTS[reason as AiTestFileFault],
      values: { megabytes: megabytes(), count, found: formatNumber(count), max: formatNumber(detailNumber(error, 'max') ?? 0), columns: Array.isArray(columns) ? columns.filter((c) => typeof c === 'string').join(', ') : '' },
      ...(rows.length > 0 ? { rows } : {}),
    }
  }
  if ((code === 'validation_failed' || code === 'conflict') && Object.hasOwn(REASONS, reason)) return { key: REASONS[reason]! }
  if (code === 'payload_too_large') return tooLarge()
  if (code === 'feature_disabled' && detailString(error, 'flag') === 'specs.ai_features') return { key: 'specs.ai.sets.off' }
  const limit = detailString(error, 'limit') ?? ''
  if (code === 'limit_reached' && Object.hasOwn(LIMITS, limit)) return { key: LIMITS[limit]!, values: { max: formatNumber(detailNumber(error, 'max') ?? 0) } }
  return testsProblem(error)
}

const ROWS: Readonly<Record<AiRowProblemKind, string>> = {
  input_missing: 'specs.ai.sets.row.inputMissing',
  answer_missing: 'specs.ai.sets.row.answerMissing',
  too_long: 'specs.ai.sets.row.tooLong',
  group_too_long: 'specs.ai.sets.row.groupTooLong',
  personal_data: 'specs.ai.sets.row.personalData',
  case_unknown: 'specs.ai.sets.row.caseUnknown',
  case_twice: 'specs.ai.sets.row.caseTwice',
  result_unknown: 'specs.ai.sets.row.resultUnknown',
  yes_no_unknown: 'specs.ai.sets.row.yesNoUnknown',
  group_unknown: 'specs.ai.sets.row.groupUnknown',
  group_twice: 'specs.ai.sets.row.groupTwice',
  number_unreadable: 'specs.ai.sets.row.numberUnreadable',
  more_than_cases: 'specs.ai.sets.row.moreThanCases',
}
export const rowWords = ({ problem, column, max }: AiRowProblem): Words => ({ key: ROWS[problem], values: { column: column ?? '', max: formatNumber(max ?? 0) } })

/** The name that a new test set gets from its file: `customer_questions v2.csv` is `customer questions v2`. */
export const nameOfFile = (fileName: string): string => Array.from(fileName.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_\s]+/g, ' ').trim()).slice(0, L.nameChars).join('')

/** The name once another file is chosen: it follows the file until somebody wrote a name of their own. */
export const nameForFile = (name: string, before: string | null, chosen: string): string =>
  name.trim() === '' || (before !== null && name === nameOfFile(before)) ? nameOfFile(chosen) : name

/**
 * The name once another file is chosen, with the file it follows from then on. The dialog keeps that file by itself: one that is
 * refused for its size names the test set too, and never becomes the dialog's file.
 */
export const nameAfterFile = (was: { name: string; file: string | null }, chosen: string): { name: string; file: string } => ({ name: nameForFile(was.name, was.file, chosen), file: chosen })

export const EXAMPLES = {
  cases: {
    fileName: 'test-set.csv',
    text: 'group,input,expected,rules\nOrders,Where is my order 1234?,Says that it was sent on Monday,\nOrders,Can you cancel my order?,,Asks for the number of the order and promises nothing\nRefunds,I want my money back,,Hands the customer over to a person\n',
  },
  run: { fileName: 'run-by-case.csv', text: 'case,result,dangerous,handed over\n1,right,no,no\n2,wrong,no,no\n3,right,no,yes\n' },
} as const
