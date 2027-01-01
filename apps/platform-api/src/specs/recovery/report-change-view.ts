/**
 * WHL-5: on which pages a decision of the report can be written, and how far the agent is with it (report-change.ts writes it). A page that
 * nobody took over yet is one of them (WHL-4).
 */
import type { OrgTx } from '@nexgile/db'
import { isFinalAgentJobStatus, type AgentJobStatus, type RecoveryReportLine } from '@nexgile/platform-client'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import type { ReportPage } from './report-pages.ts'
import type { ReportLine } from './report.ts'

export const REPORT_CHANGE_KIND = 'report_change'

interface ChangeJob {
  id: string
  status: AgentJobStatus
  error: string | null
  suggested: number
  waiting: number
  by: string | null
  documentId: string | null
  /** Changes that it wrote into the draft of a page that waits; null: it suggests, on a page that somebody took over. */
  wrote: number | null
}

/** How far the jobs of these lines are; a job whose row is gone says nothing any more. */
export async function changeJobs(tx: OrgTx, ids: readonly string[]): Promise<Map<string, ChangeJob>> {
  const wanted = [...new Set(ids)]
  if (wanted.length === 0) return new Map()
  const rows = await tx.named('specs.recovery.report_change_jobs')<ChangeJob>`
    select j.id, j.status, coalesce(j.error_code, case when j.status = 'canceled' then 'canceled' end) as error, j.suggestion_count as suggested, j.requested_by as by, j.document_id as "documentId",
      case when j.result ? 'pageId' then coalesce(jsonb_array_length(j.result -> 'wrote'), 0) end as wrote,
      (select count(*)::int from spec_suggestions s where s.org_id = j.org_id and s.document_id = j.document_id and s.status = 'pending' and s.source = 'agent' and s.source_ref ->> 'agentRunId' = j.id::text) as waiting
    from agent_jobs j where j.org_id = ${tx.orgId} and j.id = any(${uuidArray(wanted)}::uuid[]) and j.kind = ${REPORT_CHANGE_KIND}`
  return new Map(rows.map((r) => [r.id, r]))
}

/** The pages that a line may be about and that are there, taken over or not: its own, or those that were written where it was found. */
export function pagesOfLine(line: Pick<ReportLine, 'page' | 'areaId' | 'documents' | 'does' | 'waits'>, pages: readonly ReportPage[]): RecoveryReportLine['pages'] {
  // deciding a flag changes its page
  if (line.does === 'flag') return []
  // the page that waits says it already
  const as = line.waits?.as ?? null
  if (as !== null && as !== 'words') return []
  const flagged = new Set(line.waits?.at.map((a) => a.pageId))
  const there = pages.filter((p) => !p.isGone)
  const isOwn = (p: ReportPage): boolean =>
    p.documentId !== null ? p.documentId === line.page?.documentId || line.documents.includes(p.documentId) : flagged.has(p.id) || line.page?.proposal?.messageId === p.messageId && line.page.proposal.proposalId === p.proposalId
  const own = there.filter(isOwn)
  const found = own.length > 0 || line.page ? own : there.filter((p) => p.areaId === line.areaId)
  const all = found.map((p) => ({ title: p.title, documentId: p.documentId, pageId: p.documentId === null ? p.id : null, isFeature: p.kind === 'feature' }))
  // a page of the tree that an earlier run wrote is none of this run's
  if (line.page?.documentId && !line.page.isGone && !all.some((p) => p.documentId === line.page!.documentId)) all.unshift({ title: line.page.title, documentId: line.page.documentId, pageId: null, isFeature: true })
  return all.sort((a, b) => Number(b.isFeature) - Number(a.isFeature)).slice(0, 10).map(({ isFeature: _isFeature, ...page }) => page)
}

/** What the agent did with the decisions of these lines, by line. */
export async function changesOf(tx: OrgTx, lines: readonly ReportLine[]): Promise<Map<string, NonNullable<RecoveryReportLine['change']>>> {
  const jobs = await changeJobs(tx, lines.flatMap((l) => (l.decided ? (l.row?.changeJobId ?? []) : [])))
  return new Map(
    lines.flatMap((l) => {
      const job = l.decided && l.row?.changeJobId ? jobs.get(l.row.changeJobId) : undefined
      // an answer whose words were there already went into the page with the decision
      if (!job && l.decided && l.waits?.as === 'written') return [[l.id, { state: 'done', isWritten: true, suggested: l.waits.at.length, waiting: 0, error: null }] as const]
      if (!job) return []
      const state = !isFinalAgentJobStatus(job.status) ? 'working' : job.status === 'succeeded' || job.suggested > 0 ? 'done' : 'failed'
      return [[l.id, { state, isWritten: job.wrote !== null, suggested: job.wrote ?? job.suggested, waiting: job.waiting, error: state === 'failed' ? (job.error ?? 'turn_failed') : null }] as const]
    }),
  )
}
