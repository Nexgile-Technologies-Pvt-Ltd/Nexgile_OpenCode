/**
 * Every change request of a project as CSV (SCP-3), with the urgent fixes beside them (IMP-5), which changed something
 * without a request: the quarter, what was asked and by whom, effort, cost, date, risk, the decision, who gave it and
 * why, and how much it touched. The oldest first; days and times are UTC. The file is written as the work items' export
 * writes its own (`work-items/export-csv.ts`): UTF-8 with a byte order mark, a header row, CRLF, and `csvCell` for each
 * value. A file holds `CHANGE_REQUEST_LIMITS.exportRows`: all requests are in it, as a project cannot have more, and the newest
 * fixes. Where older ones are missing its first row says how many, and where they are.
 */
import type { OrgTx } from '@nexgile/db'
import { CHANGE_REQUEST_LIMITS, changeRequestKey, type ChangeEffect, type ChangeRequestUrgentFix } from '@nexgile/platform-client'
import { csvFile, csvName, csvNumber, type CsvSeparator } from '@nexgile/shared/audit/csv'
import { quarterOf } from '@nexgile/spec-model/urgent-fix'
import { englishWords, type Words } from '../work-items/export-csv.ts'
import { countUrgentFixes, requestsWhere, urgentFixesBeside, verdictsOf, type ChangeRequestRow, type VerdictRow } from './store.ts'

const STATE_KEYS = {
  draft: 'specs.changes.state.draft',
  in_review: 'specs.changes.state.in_review',
  accepted: 'specs.changes.state.accepted',
  refused: 'specs.changes.state.refused',
  postponed: 'specs.changes.state.postponed',
  done: 'specs.changes.state.done',
} as const
const FIX_STATE_KEYS = { open: 'specs.urgentFixes.state.open', done: 'specs.urgentFixes.state.done', withdrawn: 'specs.urgentFixes.state.withdrawn' } as const

const moment = (d: Date | string | null): string => (d ? new Date(d).toISOString().slice(0, 16).replace('T', ' ') : '')
/** `4.5`, without the zeros a number has in the database. */
const amount = (n: string | null, separator?: CsvSeparator): string => (n === null ? '' : csvNumber(Number(n), separator))

type Entry = { at: string; request: ChangeRequestRow; verdicts: VerdictRow[]; fix?: undefined } | { at: string; fix: ChangeRequestUrgentFix; request?: undefined; verdicts?: undefined }

/** Who decided: an outside person with their mail domain, a deputy with whom they stood in for. */
function deciderOf(v: VerdictRow, words: Words): string {
  const name = v.signedName ?? v.displayName ?? ''
  if (v.asDeputy) {
    const someone = words('specs.approvals.someone')
    return words('specs.deputies.nameFor').replace(/\{\{(name|person)\}\}/g, (_, who) => (who === 'name' ? name || someone : (v.forName ?? someone)))
  }
  return v.guestDomain ? `${name} (${v.guestDomain})` : name
}

const total = (pick: (t: ChangeEffect['totals']) => number) => (e: Entry) => (e.request?.totals ? String(pick(e.request.totals)) : '')

const COLUMNS: ReadonlyArray<{ header: string; value: (e: Entry, words: Words, separator?: CsvSeparator) => string }> = [
  { header: 'specs.changes.export.key', value: (e, words) => (e.request ? changeRequestKey(e.request.number) : words('specs.changes.export.urgentFix')) },
  { header: 'specs.changes.export.quarter', value: (e) => (e.request ? (e.request.sentAt ? quarterOf(moment(e.request.sentAt).slice(0, 10)) : '') : quarterOf(e.fix.recordedAt.slice(0, 10))) },
  { header: 'specs.changes.export.title', value: (e) => e.request?.title ?? e.fix!.text },
  { header: 'specs.changes.export.state', value: (e, words) => words(e.request ? STATE_KEYS[e.request.state === 'decided' ? e.request.decision! : e.request.state] : FIX_STATE_KEYS[e.fix.state]) },
  { header: 'specs.changes.export.askedBy', value: (e) => e.request?.askedBy ?? '' },
  { header: 'specs.changes.export.why', value: (e) => e.request?.why ?? '' },
  { header: 'specs.changes.export.what', value: (e) => e.request?.what ?? '' },
  { header: 'specs.changes.export.release', value: (e) => csvName(e.request?.releaseName ?? '') },
  { header: 'specs.changes.export.effort', value: (e, _, separator) => amount(e.request?.effortDays ?? null, separator) },
  { header: 'specs.changes.export.cost', value: (e, _, separator) => amount(e.request?.cost ?? null, separator) },
  { header: 'specs.changes.export.currency', value: (e) => e.request?.currency ?? '' },
  { header: 'specs.changes.export.newDate', value: (e, words) => (e.request ? (e.request.newDate ?? (e.request.dateStays ? words('specs.changes.export.dateStays') : '')) : '') },
  { header: 'specs.changes.export.risk', value: (e) => e.request?.risk ?? '' },
  { header: 'specs.changes.export.requirements', value: total((t) => t.changed + t.added + t.removed) },
  { header: 'specs.changes.export.specs', value: total((t) => t.specs) },
  { header: 'specs.changes.export.workItems', value: total((t) => t.workItems) },
  { header: 'specs.changes.export.tests', value: total((t) => t.tests) },
  { header: 'specs.changes.export.demands', value: total((t) => t.demands) },
  { header: 'specs.changes.export.sentAt', value: (e) => (e.request ? moment(e.request.sentAt) : moment(e.fix.recordedAt)) },
  { header: 'specs.changes.export.decidedAt', value: (e) => moment(e.request?.decidedAt ?? null) },
  { header: 'specs.changes.export.decidedBy', value: (e, words) => (e.verdicts ?? []).map((v) => deciderOf(v, words)).filter(Boolean).join('; ') },
  { header: 'specs.changes.export.reason', value: (e) => (e.verdicts ?? []).map((v) => v.reason).join('\n') },
  { header: 'specs.changes.export.doneAt', value: (e) => moment(e.request?.doneAt ?? null) },
]

export const exportFileName = (projectKey: string): string => `${projectKey}-change-requests.csv`

/** The row about fixes that are not in the file, at the place of the oldest. */
const olderFixes = (count: number, words: Words): string[] =>
  COLUMNS.map(({ header }) =>
    header === 'specs.changes.export.key' ? words('specs.changes.export.urgentFix') : header === 'specs.changes.export.title' ? words('specs.changes.export.olderFixes').replace('{{count}}', String(count)) : '')

export async function exportRequests(
  tx: OrgTx,
  projectId: string,
  { separator, words = englishWords, maxRows: max = CHANGE_REQUEST_LIMITS.exportRows }: { separator?: CsvSeparator | undefined; words?: Words; maxRows?: number } = {},
): Promise<{ csv: string; rows: number }> {
  const requests = await requestsWhere(tx, tx.fragment`r.project_id = ${projectId} order by r.number limit ${max}`, { effect: false })
  const verdicts = await verdictsOf(tx, requests.map((r) => r.id))
  const fixes = await urgentFixesBeside(tx, projectId, max - requests.length)
  const older = requests.length + fixes.length < max ? 0 : (await countUrgentFixes(tx, projectId)) - fixes.length
  const entries: Entry[] = [
    ...requests.map((request) => ({ at: new Date(request.sentAt ?? request.createdAt).toISOString(), request, verdicts: verdicts.get(request.id) ?? [] })),
    ...fixes.map((fix) => ({ at: fix.recordedAt, fix })),
  ]
  entries.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  return { csv: csvFile([COLUMNS.map((c) => words(c.header)), ...(older > 0 ? [olderFixes(older, words)] : []), ...entries.map((e) => COLUMNS.map((c) => c.value(e, words, separator)))], separator), rows: entries.length }
}
