/**
 * Every urgent fix a project recorded in one quarter, as CSV for an audit (IMP-5,
 * `GET …/spec-projects/:projectId/urgent-fixes/export.csv?quarter=2027-Q1`): what was fixed, by whom and when, its pull
 * request, who owed the spec until when, and how the debt was paid. Withdrawn and open ones are in it too; days and
 * times are UTC. The file is written as the work items' export writes its own (`work-items/export-csv.ts`): UTF-8 with
 * a byte order mark, a header row, CRLF, and `csvCell` for each value. A quarter with more than
 * `URGENT_FIX_LIMITS.exportRows` answers 422 `limit_reached` (`rows_per_export`): the file never holds part of one.
 */
import type { OrgTx } from '@nexgile/db'
import { URGENT_FIX_LIMITS } from '@nexgile/platform-client'
import { csvFile, csvName, type CsvSeparator } from '@nexgile/shared/audit/csv'
import { quarterRange } from '@nexgile/spec-model/urgent-fix'
import { ApiError } from '../../http/errors.ts'
import { englishWords, type Words } from '../work-items/export-csv.ts'
import { fixesOf, summaryJson, type UrgentFixRow } from './store.ts'

const STATE_KEYS = {
  open: 'specs.urgentFixes.state.open',
  done: 'specs.urgentFixes.state.done',
  withdrawn: 'specs.urgentFixes.state.withdrawn',
} as const

const ORIGIN_KEYS = { person: 'specs.urgentFixes.export.byPerson', label: 'specs.urgentFixes.export.byLabel' } as const

const moment = (iso: string | null): string => (iso ? iso.slice(0, 16).replace('T', ' ') : '')

type Row = ReturnType<typeof summaryJson> & { row: UrgentFixRow }

const COLUMNS: ReadonlyArray<{ header: string; value: (f: Row, words: Words) => string }> = [
  { header: 'specs.urgentFixes.export.recordedAt', value: (f) => moment(f.recordedAt) },
  { header: 'specs.urgentFixes.export.text', value: (f) => f.text },
  { header: 'specs.urgentFixes.export.origin', value: (f, words) => words(ORIGIN_KEYS[f.origin]) },
  { header: 'specs.urgentFixes.export.recordedBy', value: (f) => f.recordedBy?.displayName ?? f.pullRequest?.author ?? '' },
  { header: 'specs.urgentFixes.export.workItem', value: (f) => csvName(f.workItem?.key ?? '') },
  { header: 'specs.urgentFixes.export.pullRequest', value: (f) => f.pullRequest?.url ?? '' },
  { header: 'specs.urgentFixes.export.mergedAt', value: (f) => moment(f.pullRequest?.mergedAt ?? null) },
  { header: 'specs.urgentFixes.export.owner', value: (f) => f.owner?.displayName ?? '' },
  { header: 'specs.urgentFixes.export.dueOn', value: (f) => f.dueOn },
  { header: 'specs.urgentFixes.export.state', value: (f, words) => words(f.overdue ? 'specs.urgentFixes.state.overdue' : STATE_KEYS[f.state]) },
  { header: 'specs.urgentFixes.export.closedAt', value: (f) => moment(f.closedAt) },
  { header: 'specs.urgentFixes.export.closedBy', value: (f) => f.row.closedByName ?? '' },
  { header: 'specs.urgentFixes.export.accepted', value: (f) => (f.draft?.state === 'ready' ? String(f.draft.accepted) : '') },
  { header: 'specs.urgentFixes.export.rejected', value: (f) => (f.draft?.state === 'ready' ? String(f.draft.rejected) : '') },
  { header: 'specs.urgentFixes.export.test', value: (f) => f.row.testCaseTitle ?? f.row.testPath ?? '' },
  { header: 'specs.urgentFixes.export.noTestReason', value: (f) => f.row.noTestReason ?? '' },
  { header: 'specs.urgentFixes.export.note', value: (f) => f.row.note ?? '' },
]

export const exportFileName = (projectKey: string, quarter: string): string => `${projectKey}-urgent-fixes-${quarter}.csv`

/** The file of one quarter, oldest first. */
export async function exportQuarter(tx: OrgTx, projectId: string, quarter: string, today: string, opts: { words?: Words; maxRows?: number; separator?: CsvSeparator | undefined } = {}): Promise<{ csv: string; rows: number }> {
  const range = quarterRange(quarter)
  if (!range) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.quarter', message: 'is not a quarter' }] })
  const words = opts.words ?? englishWords
  const max = opts.maxRows ?? URGENT_FIX_LIMITS.exportRows
  const rows = await fixesOf(tx, tx.fragment`f.project_id = ${projectId} and f.recorded_at >= ${`${range.from}T00:00:00Z`}::timestamptz and f.recorded_at < ${`${range.before}T00:00:00Z`}::timestamptz`, {
    tail: tx.fragment`order by f.recorded_at desc, f.id desc limit ${max + 1}`,
    reports: false,
  })
  if (rows.length > max) throw new ApiError('limit_reached', `A file holds ${max} urgent fixes at most.`, { details: { limit: 'rows_per_export', max } })
  const fixes = rows.reverse().map((row): Row => ({ ...summaryJson(row, today), row }))
  return { csv: csvFile([COLUMNS.map((c) => words(c.header)), ...fixes.map((fix) => COLUMNS.map((c) => c.value(fix, words)))], opts.separator), rows: rows.length }
}
