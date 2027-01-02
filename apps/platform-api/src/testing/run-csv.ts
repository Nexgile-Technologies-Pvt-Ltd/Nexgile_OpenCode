/**
 * A test run as CSV (TST-3, `GET …/test-runs/:runId/export.csv`): every execution of the run by case number, whatever
 * the run page's filters, with the columns case, title, steps (as text, one line each: `1. action → expected`), result
 * (its English name), tester, comment, started, finished (by the clock of whoever saves it, for a program ISO 8601 in UTC), the
 * duration in seconds between them and who recorded the result, which is the only name of a result whose case had no tester ("The agent, for …" for the agent's).
 *
 * The file is UTF-8 with a byte order mark, a header row and CRLF line ends, as WI-6's work item export
 * (`specs/work-items/export-csv.ts`). Each cell goes through `csvCell` (`@nexgile/shared/audit/csv`): a value starting
 * with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`, so a spreadsheet shows it as text and never
 * runs it as a formula, and a cell with a quote, a comma or a line break is quoted. A run holds at most 500 executions,
 * so the file is made whole before it is sent.
 */
import type { TestResult } from '@nexgile/platform-client'
import { csvFile, type CsvSeparator, csvTimeHead, csvTimes } from '@nexgile/shared/audit/csv'
import { englishWords, type Words } from '../specs/work-items/export-csv.ts'
import type { ExecutionRow } from './run-store.ts'

export const RUN_EXPORT_COLUMNS = ['case', 'title', 'steps', 'result', 'tester', 'comment', 'started', 'finished', 'duration', 'recordedBy'] as const
export type RunExportColumn = (typeof RUN_EXPORT_COLUMNS)[number]

const HEADER_KEYS: Readonly<Record<RunExportColumn, string>> = {
  case: 'specs.tests.runs.export.columns.case',
  title: 'specs.tests.runs.export.columns.title',
  steps: 'specs.tests.runs.export.columns.steps',
  result: 'specs.tests.runs.export.columns.result',
  tester: 'specs.tests.runs.export.columns.tester',
  comment: 'specs.tests.runs.export.columns.comment',
  started: 'specs.tests.runs.export.columns.started',
  finished: 'specs.tests.runs.export.columns.finished',
  duration: 'specs.tests.runs.export.columns.duration',
  recordedBy: 'specs.tests.runs.export.columns.recordedBy',
}

export const RESULT_KEYS: Readonly<Record<TestResult, string>> = {
  untested: 'specs.tests.runs.results.untested',
  pass: 'specs.tests.runs.results.pass',
  fail: 'specs.tests.runs.results.fail',
  blocked: 'specs.tests.runs.results.blocked',
  skipped: 'specs.tests.runs.results.skipped',
  invalid: 'specs.tests.runs.results.invalid',
}

export type ExportedExecution = Pick<
  ExecutionRow,
  'caseNumber' | 'caseTitle' | 'caseSteps' | 'result' | 'testerName' | 'testerId' | 'comment' | 'startedAt' | 'finishedAt' | 'recordedBy' | 'recordedByName' | 'recordedSource'
>

const iso = (d: Date | string | null): string | null => (d ? new Date(d).toISOString() : null)

/** One cell's value (null for an empty cell). */
export function runExportValue(column: RunExportColumn, e: ExportedExecution, words: Words = englishWords, timeZone?: string): string | null {
  switch (column) {
    case 'case':
      return `TC-${e.caseNumber}`
    case 'title':
      return e.caseTitle
    case 'steps':
      return e.caseSteps.map((s, i) => `${i + 1}. ${s.action} → ${s.expected}`).join('\n')
    case 'result':
      return words(RESULT_KEYS[e.result])
    case 'tester':
      return e.testerId ? (e.testerName ?? words('specs.workItems.formerMember')) : null
    case 'comment':
      return e.comment || null
    case 'started':
      return csvTimes(timeZone)(iso(e.startedAt)) || null
    case 'finished':
      return csvTimes(timeZone)(iso(e.finishedAt)) || null
    case 'duration': {
      if (!e.startedAt || !e.finishedAt) return null
      return String(Math.max(0, Math.round((new Date(e.finishedAt).getTime() - new Date(e.startedAt).getTime()) / 1000)))
    }
    case 'recordedBy': {
      if (e.result === 'untested' || !e.recordedBy) return null
      const name = e.recordedByName ?? words('specs.workItems.formerMember')
      return e.recordedSource === 'agent' ? words('specs.tests.runs.export.agentFor').replace('{{name}}', () => name) : name
    }
  }
}

/** The whole file: the header row and one row per execution. */
export function testRunCsv(executions: readonly ExportedExecution[], words: Words = englishWords, { separator, timeZone }: { separator?: CsvSeparator; timeZone?: string } = {}): string {
  const head = (c: RunExportColumn) => csvTimeHead(words(HEADER_KEYS[c]), c === 'started' || c === 'finished' ? timeZone : undefined)
  return csvFile([RUN_EXPORT_COLUMNS.map(head), ...executions.map((e) => RUN_EXPORT_COLUMNS.map((c) => runExportValue(c, e, words, timeZone)))], separator)
}

/** Direction characters: they stand inside a word. */
const UNSEEN = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
/** Control characters, and what a file system refuses: they part two words. */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f<>:"/\\|?*\u2028\u2029]/g

/**
 * The file's name from the run's name made safe: a space for control characters, path separators and characters a file
 * system refuses (`<>:"/\|?*`), no leading dots, spaces as `-`, no second `.csv`, at most 100 characters; `test-run` when
 * nothing is left.
 */
export function runExportFileName(name: string): string {
  const safe = name
    .normalize('NFC')
    .replace(UNSEEN, '')
    .replace(UNSAFE, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/^[.-]+/, '')
    .replace(/(?<![.-])[.-]+$/, '')
  const cut = [...safe.replace(/\.csv$/i, '')].slice(0, 100).join('').replace(/(?<![.-])[.-]+$/, '')
  return `${cut || 'test-run'}.csv`
}

/** What the name of a file says behind what it is when it does not have all lines: nobody takes a part for the whole. */
export const partOfAll = (lines: number, all: number): string => (all > lines ? ` first ${lines} of ${all}` : '')
