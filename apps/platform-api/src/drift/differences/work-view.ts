/** DFT-4: what came of the answers of differences, as one reader may see it: the test that was drafted, and what the agent suggests for the documents. */
import type { OrgTx } from '@nexgile/db'
import { DIFFERENCE_LIMITS, testCaseKey, type Difference, type DifferenceChanges, type SuggestionStatus } from '@nexgile/platform-client'
import { writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import type { z } from 'zod'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { madeFor, reportOf, sayingOf, type DifferenceChangesReport } from './changes.ts'
import { otherPlacesOf, rightPlaceOf } from './sides.ts'
import type { DifferenceRow, PlaceRow } from './store.ts'
import { hasNoBug } from './work.ts'

const L = DIFFERENCE_LIMITS

type Draft = NonNullable<z.input<typeof Difference>['test']>
interface DraftRow {
  itemId: string
  id: string
  number: number
  title: string
  status: string
  /** `<spec>:<criterion>` of each it is about. */
  criteria: string[]
  /** Several differences are about this bug (same-lines.ts). */
  shared: boolean
}

/** The test of the bug of a difference: the one of the criterion that is right, else the first of a bug that is about this difference alone. */
export async function draftsOf(tx: OrgTx, itemIds: readonly string[]): Promise<(row: Pick<DifferenceRow, 'state' | 'rightPosition' | 'workItemId'>, places: readonly PlaceRow[]) => Draft | null> {
  if (itemIds.length === 0) return () => null
  const rows = await tx.named('drift.differences.drafts')<DraftRow>`
    select x.work_item_id as "itemId", c.id, c.number, c.title, c.status,
           coalesce((select json_agg(k.spec_id || ':' || k.criterion_id) from test_case_criteria k where k.org_id = c.org_id and k.case_id = c.id), '[]') as criteria,
           (select count(*) from drift_differences d where d.org_id = x.org_id and d.work_item_id = x.work_item_id and d.state = 'code_wrong') > 1 as shared
    from test_case_work_items x join test_cases c on c.org_id = x.org_id and c.id = x.case_id
    where x.org_id = ${tx.orgId} and x.work_item_id = any(${uuidArray([...new Set(itemIds)])}::uuid[]) and c.deleted_at is null order by x.work_item_id, c.number`
  const of = Map.groupBy(rows, (r) => r.itemId)
  return (row, places) => {
    const all = of.get(row.workItemId ?? '') ?? []
    const right = rightPlaceOf(row, places)
    const criterion = right?.specId && right.anchor ? `${right.specId}:${writtenAnchorId(right.anchor).id}` : null
    const test = all.find((t) => criterion !== null && t.criteria.includes(criterion)) ?? all.find((t) => !t.shared)
    return test ? { id: test.id, key: testCaseKey(test.number), title: test.title, status: test.status } : null
  }
}

interface JobOf {
  id: string
  status: string
  errorCode: string | null
  isFinished: boolean
  result: Record<string, unknown> | null
}

export interface WorkOf {
  jobs: ReadonlyMap<string, JobOf>
  suggestions: ReadonlyMap<string, { documentId: string; status: SuggestionStatus }>
  /** The version that each test of a proposal has now; none when it is gone. */
  versions: ReadonlyMap<string, number>
}

/** The agent jobs of these differences with what became of their suggestions. `isWhole`: with the texts for tests, and what was left as it is. */
export async function workOf(tx: OrgTx, rows: readonly DifferenceRow[], isWhole: boolean): Promise<WorkOf> {
  const ids = [...new Set(rows.flatMap((r) => r.changesJobId ?? []))]
  if (ids.length === 0) return { jobs: new Map(), suggestions: new Map(), versions: new Map() }
  const jobs = await tx.named('drift.differences.jobs')<JobOf>`
    select id, status, error_code as "errorCode", finished_at is not null as "isFinished", ${isWhole ? tx.fragment`result` : tx.fragment`result - 'tests' - 'left'`} as result from agent_jobs where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  const reports = jobs.map((j) => reportOf(j.result))
  const made = rows.flatMap((r) => (r.changesJobId ? madeFor(reportOf(jobs.find((j) => j.id === r.changesJobId)?.result ?? null), r) : []))
  const suggestions = made.length === 0 ? [] : await tx.named('drift.differences.statuses')<{ id: string; documentId: string; status: SuggestionStatus }>`select id, document_id as "documentId", status from spec_suggestions where org_id = ${tx.orgId} and id = any(${uuidArray(made)}::uuid[])`
  const tests = reports.flatMap((r) => (r.tests ?? []).map((t) => t.caseId))
  const versions = tests.length === 0 ? [] : await tx.named('drift.differences.test_versions')<{ id: string; version: number }>`select id, version from test_cases where org_id = ${tx.orgId} and id = any(${uuidArray(tests)}::uuid[]) and deleted_at is null`
  return { jobs: new Map(jobs.map((j) => [j.id, j])), suggestions: new Map(suggestions.map((s) => [s.id, s])), versions: new Map(versions.map((t) => [t.id, t.version])) }
}

/** Which side the answer was about: the row of one that ended says only that it is gone. */
const answerOf = (row: DifferenceRow, followed: 'code_wrong' | undefined): 'code_wrong' | 'text_wrong' => followed ?? (row.state === 'code_wrong' || (row.state === 'gone' && row.workItemId !== null) ? 'code_wrong' : 'text_wrong')

/** The documents of the sides that have to change: a person looks at them where the agent suggests nothing. */
const namedDocuments = (right: PlaceRow | null, places: readonly PlaceRow[]): string[] => {
  const texts = right ? otherPlacesOf(right, places, 'text') : places.filter((p) => p.kind !== 'code' && p.goneAt === null)
  return [...new Set(texts.flatMap((p) => p.documentId ?? []))]
}

/** What the agent suggests, or why it does not. `documentOf`: a document as the reader sees it; null when they do not. */
export function changesOf(row: DifferenceRow, places: readonly PlaceRow[], work: WorkOf, documentOf: (id: string) => z.input<typeof DifferenceChanges>['documents'][number]['document'] | null): z.input<typeof DifferenceChanges> | null {
  const job = row.changesJobId ? work.jobs.get(row.changesJobId) : undefined
  if (!job && !(row.changesProblem && (row.state === 'text_wrong' || (row.state === 'code_wrong' && !hasNoBug(row))))) return null
  const report: Partial<DifferenceChangesReport> = reportOf(job?.result ?? null)
  const mine = <T extends { differences: string[] }>(all: readonly T[] | undefined): T[] => (all ?? []).filter((x) => x.differences.includes(row.id))
  const made = madeFor(report, row).flatMap((id) => (work.suggestions.has(id) ? [{ id, ...work.suggestions.get(id)! }] : []))
  const seen = <T extends { documentId: string }, R>(all: readonly T[], use: (x: T, document: NonNullable<ReturnType<typeof documentOf>>) => R): R[] =>
    all.flatMap((x) => {
      const document = documentOf(x.documentId)
      return document ? [use(x, document)] : []
    })
  const tests = mine(report.tests)
  const count = (of: SuggestionStatus) => made.filter((m) => m.status === of).length
  const isWriting = job !== undefined && !job.isFinished
  const was = report.differences?.find((d) => d.id === row.id)
  // of several that one job works on, this one may have got nothing; a report that was cleared has only its counts
  const isNothing = report.cleared ? !report.counts?.suggestions && !report.counts?.tests : madeFor(report, row).length === 0 && (report.tests ? tests.length === 0 : !report.counts?.tests)
  const problem = !job ? row.changesProblem : isWriting ? null : job.status !== 'succeeded' ? (job.errorCode ?? 'failed') : isNothing ? 'nothing_written' : null
  const right = rightPlaceOf({ state: answerOf(row, was?.answer), rightPosition: row.rightPosition }, places)
  const documentIds = [...new Set([...mine(report.documents).map((d) => d.documentId), ...namedDocuments(right, places)])]
  return {
    status: isWriting ? 'writing' : problem ? 'failed' : 'written',
    problem,
    outdated: (row.state === 'text_wrong' || row.state === 'code_wrong') && right !== null && was !== undefined && sayingOf(right) !== was.right,
    waiting: count('pending'),
    accepted: count('accepted'),
    rejected: count('rejected'),
    documents: seen(documentIds.map((documentId) => ({ documentId })), ({ documentId }, document) => {
      const own = made.filter((m) => m.documentId === documentId)
      const pending = own.filter((m) => m.status === 'pending')
      return { document, suggestions: own.length, waiting: pending.length, first: pending[0]?.id ?? null }
    }).slice(0, L.changedDocuments),
    left: seen(mine(report.left), ({ why, isRequirement }, document) => ({ document, why: why.slice(0, L.whyChars), isRequirement: isRequirement === true })).slice(0, L.left),
    tests: tests
      .filter((t) => work.versions.has(t.caseId))
      .slice(0, L.changedTests)
      .map((t) => ({ id: t.caseId, key: t.key, title: t.title, state: t.taken ? ('taken' as const) : work.versions.get(t.caseId) === t.version ? ('waiting' as const) : ('changed' as const), changes: t.changes })),
  }
}
