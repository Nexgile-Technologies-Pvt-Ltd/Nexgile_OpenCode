/**
 * WHL-5: the report of a long run for whoever may not read the whole project: somebody with a role on a part of it (SGN-7, docs/specs/areas.md),
 * and a guest of the project (SGN-10). Of the pages that the run wrote it has those that they may open, with what is in them and the lines about them. The run and its rows belong to the whole project, so they
 * are read as the platform does (`wholeProject`), and only what is about such a page goes on from here:
 *
 * - no line without such a page, and none that rests on a file which they may not open;
 * - not what the code says and where: the code is for people with a role on the whole project, and neither is what the agent read there;
 * - no number, name, cost or reason of the rest of the run. A run without such a page is not there at all.
 */
import { wholeProject, type OrgTx } from '@nexgile/db'
import type { RecoveryReport, RecoveryReportRun } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { peopleOf } from '../parity/reads.ts'
import { uuidArray } from '../work-items/rules.ts'
import { countLines, hasReport, lineJson, namesOf, productOf, reportLines, writtenOf, type ReportLine } from './report.ts'
import { pagesOfReport } from './report-pages.ts'
import { reportRuns } from './report-store.ts'
import { readRun } from './store.ts'

/** Of these documents, those that the person of the transaction may open. */
async function visibleOf(tx: OrgTx, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await tx.named('specs.recovery.report_visible')<{ id: string }>`select id from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray([...new Set(ids)])}::uuid[]) and deleted_at is null`
  return new Set(rows.map((r) => r.id))
}

const withoutCode = (line: ReportLine): ReportLine => ({ ...line, about: null, point: null, sides: line.sides.filter((s) => s.who !== 'code' && s.who !== 'agent') })

export async function partOfReport(tx: OrgTx, projectId: string, runId: string, userId: string): Promise<RecoveryReport> {
  const run = await wholeProject(tx, () => readRun(tx, runId, { projectId }))
  if (!run || !hasReport(run)) throw new ApiError('not_found')
  const all = await wholeProject(tx, () => pagesOfReport(tx, run))
  const seen = await visibleOf(tx, all.flatMap((p) => p.documentId ?? []))
  const pages = all.filter((p) => p.documentId !== null && seen.has(p.documentId))
  if (pages.length === 0) throw new ApiError('not_found')
  const { lines, closed } = await reportLines(tx, run, userId, { only: seen })
  const own = lines.map(withoutCode)
  const people = await peopleOf(tx, namesOf(own))
  const empty = pages.filter((p) => p.counts.unwritten > 0).map((p) => p.title)
  return {
    runId: run.id,
    projectId: run.projectId,
    product: await productOf(tx, run),
    isPart: true,
    ...(run.isNew && { newProduct: true as const }),
    state: run.state as RecoveryReport['state'],
    early: null,
    endedAt: run.endedAt?.toISOString() ?? null,
    minutes: null,
    costUsd: null,
    written: { ...writtenOf(pages), parts: null },
    checked: null,
    missing: empty.length > 0 ? [{ what: 'sections', count: empty.length, names: empty.slice(0, 5) }] : [],
    leftOut: [],
    counts: countLines(own),
    lines: own.map((l) => ({ ...lineJson(l, people), isNew: false })),
    more: 0,
    closed,
    before: null,
    order: { state: 'weighed', error: null },
    testsUsd: null,
    allowed: [],
  }
}

/** The runs with a report, the newest first; `isPart`: those that wrote a page which the person may open. */
export async function runsWithReport(tx: OrgTx, projectId: string, isPart: boolean): Promise<RecoveryReportRun[]> {
  const runs = await (isPart ? wholeProject(tx, () => reportRuns(tx, projectId)) : reportRuns(tx, projectId))
  if (!isPart) return runs.map(({ documents: _, ...run }) => run)
  const seen = await visibleOf(tx, runs.flatMap((r) => r.documents))
  return runs.flatMap(({ documents, ...run }) => (documents.some((id) => seen.has(id)) ? [run] : []))
}
