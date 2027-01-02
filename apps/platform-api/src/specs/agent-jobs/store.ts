/**
 * The `agent_jobs` rows of SAG-01 (migration 0044): reading, listing and the answer of every agent job route. Every
 * query runs in a transaction of the job's organisation (`withOrg`; the table has row-level security).
 */
import type { FileReader, OrgTx } from '@nexgile/db'
import type { AgentJobStatus, AgentJobTarget, ModelWord } from '@nexgile/platform-client'
import { isMoment, momentOf } from '../../http/moments.ts'
import { answerModelJson } from './answer-model.ts'
import { jobSourceViews } from './sources.ts'

/** `{ documentId, revision }` of each document the prompt was built from. */
export interface AgentJobBaseVersion {
  documentId: string
  revision: number
}

export interface AgentJobRow {
  id: string
  orgId: string
  projectId: string
  specId: string | null
  documentId: string | null
  kind: string
  target: AgentJobTarget | null
  source: 'person' | 'automation'
  requestedBy: string | null
  requestedByName: string | null
  automationId: string | null
  status: AgentJobStatus
  instruction: string | null
  selection: { exact: string; prefix?: string; suffix?: string } | null
  baseVersions: AgentJobBaseVersion[]
  workspaceId: string | null
  runnerSessionId: string | null
  model: string | null
  /** CWK-7: how hard an automation, or the person who asked (TIM-2), says it is; null: nobody was asked. */
  modelWord?: ModelWord | null
  /** TIM-2: what that word stood for (agent-chat/models.ts `StoredAnswerModel`). */
  answerModel?: unknown
  inputTokens: number | null
  outputTokens: number | null
  costUsd: number | null
  maxCostUsd: number
  suggestionCount: number
  skippedCount: number
  /** GRN-6.2: the comment threads a draft or refine left where it had to guess. */
  guessCount: number
  errorCode: string | null
  errorDetail: string | null
  createdAt: Date
  startedAt: Date | null
  finishedAt: Date | null
  /** SAG-08: the commit a check read. */
  baseCommit: string | null
  /** SAG-08: a check's report (`AgentJobReport`). */
  result: Record<string, unknown> | null
  /** GRN-6.1: the sources the person picked as stored (sources.ts), or null. */
  sources: unknown
  /** TRC-9: its answer waits for the person who reads this (`spec_held_texts`: nobody else sees that). */
  textWaits?: boolean
}

export const ACTIVE_STATUSES = ['queued', 'dispatched', 'running'] as const satisfies readonly AgentJobStatus[]

const COLUMNS = (tx: OrgTx) => tx.fragment`
  j.id, j.org_id as "orgId", j.project_id as "projectId", j.spec_id as "specId", j.document_id as "documentId", j.kind, j.target, j.source,
  j.requested_by as "requestedBy", u.display_name as "requestedByName", j.automation_id as "automationId", j.status, j.instruction, j.selection,
  j.base_versions as "baseVersions", j.workspace_id as "workspaceId", j.runner_session_id as "runnerSessionId", j.model, j.model_word as "modelWord", j.answer_model as "answerModel",
  j.input_tokens as "inputTokens", j.output_tokens as "outputTokens", j.cost_usd::float8 as "costUsd", j.max_cost_usd::float8 as "maxCostUsd",
  j.suggestion_count as "suggestionCount", j.skipped_count as "skippedCount", j.guess_count as "guessCount", j.error_code as "errorCode", j.error_detail as "errorDetail",
  j.created_at as "createdAt", j.started_at as "startedAt", j.finished_at as "finishedAt", j.base_commit as "baseCommit", j.result, j.sources,
  exists (select 1 from spec_held_texts h where h.org_id = j.org_id and h.job_id = j.id and h.state in ('waiting', 'sending') and h.expires_at > now()) as "textWaits"`

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The job, or null; `lock` takes its row (`for no key update of j`) until the transaction ends. */
export async function readJob(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<AgentJobRow | null> {
  if (!UUID.test(id)) return null
  const rows = opts.lock
    ? await tx.named('specs.agent_jobs.lock')<AgentJobRow>`
        select ${COLUMNS(tx)} from agent_jobs j left join users u on u.id = j.requested_by
        where j.id = ${id} and j.org_id = ${tx.orgId} for no key update of j`
    : await tx.named('specs.agent_jobs.get')<AgentJobRow>`
        select ${COLUMNS(tx)} from agent_jobs j left join users u on u.id = j.requested_by
        where j.id = ${id} and j.org_id = ${tx.orgId}`
  return rows[0] ?? null
}

/** The not-final job of a document, or null (the unique index allows one). */
export async function activeJobOfDocument(tx: OrgTx, documentId: string): Promise<AgentJobRow | null> {
  const rows = await tx.named('specs.agent_jobs.active_of_document')<AgentJobRow>`
    select ${COLUMNS(tx)} from agent_jobs j left join users u on u.id = j.requested_by
    where j.org_id = ${tx.orgId} and j.document_id = ${documentId} and j.status in ('queued', 'dispatched', 'running')`
  return rows[0] ?? null
}

export interface ListJobsQuery {
  specId?: string | undefined
  documentId?: string | undefined
  status?: AgentJobStatus | 'active' | 'final' | undefined
  kind?: string | undefined
  limit: number
  cursor?: string | undefined
}

export function encodeJobCursor(r: { moment: string; id: string }): string {
  return Buffer.from(JSON.stringify([r.moment, r.id])).toString('base64url')
}

/** The cursor's position, or null when it is not one of ours. */
export function decodeJobCursor(cursor: string): { at: string; id: string } | null {
  try {
    const v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown
    return Array.isArray(v) && v.length === 2 && isMoment(v[0]) && typeof v[1] === 'string' && UUID.test(v[1]) ? { at: v[0], id: v[1] } : null
  } catch {
    return null
  }
}

/** A project's jobs, newest first. Throws a `RangeError` for a cursor that is not ours. */
export async function listJobs(tx: OrgTx, projectId: string, q: ListJobsQuery): Promise<{ jobs: AgentJobRow[]; next: string | null }> {
  const after = q.cursor ? decodeJobCursor(q.cursor) : null
  if (q.cursor && !after) throw new RangeError('not a cursor of this list')
  const statuses: readonly string[] | null =
    q.status === 'active' ? ACTIVE_STATUSES : q.status === 'final' ? ['succeeded', 'failed', 'canceled', 'refused'] : q.status ? [q.status] : null
  const rows = await tx.named('specs.agent_jobs.list')<AgentJobRow & { moment: string }>`
    select ${COLUMNS(tx)}, ${momentOf(tx, tx.fragment`j.created_at`)} as moment from agent_jobs j left join users u on u.id = j.requested_by
    where j.org_id = ${tx.orgId} and j.project_id = ${projectId}
      ${q.specId ? tx.fragment`and j.spec_id = ${q.specId}` : tx.fragment``}
      ${q.documentId ? tx.fragment`and j.document_id = ${q.documentId}` : tx.fragment``}
      ${q.kind ? tx.fragment`and j.kind = any(string_to_array(${q.kind}, ','))` : tx.fragment``}
      ${statuses ? tx.fragment`and j.status = any(${`{${statuses.join(',')}}`}::text[])` : tx.fragment``}
      ${after ? tx.fragment`and (j.created_at, j.id) < (${after.at}::timestamptz, ${after.id}::uuid)` : tx.fragment``}
    order by j.created_at desc, j.id desc
    limit ${q.limit + 1}`
  const jobs = rows.slice(0, q.limit)
  const last = jobs[jobs.length - 1]
  return { jobs, next: rows.length > q.limit && last ? encodeJobCursor(last) : null }
}

/** SRC-6: whose files a job sees: those of the person who asked for it. */
export const readerOfJob = (job: Pick<AgentJobRow, 'requestedBy'>): FileReader => (job.requestedBy ? { userId: job.requestedBy } : 'nobody')

const iso = (d: Date | null) => (d ? d.toISOString() : null)

const READ_ELSEWHERE: ReadonlySet<unknown> = new Set(['explain_rule', 'feature_second_look', 'skill_try', 'review_questions', 'difference_changes', 'comment_checks', 'meeting_points', 'meeting_cases', 'design_update', 'outside_actions', 'change_feature_tree', 'weigh_report', 'report_change'])

/**
 * A report as the job routes answer it. What an `explain_rule` (DBR-3.2) or a `feature_second_look` job (RUL-6) read stays
 * out: its own route checks first that the person may read the repository it is from. So does what a `skill_try` (LRN-5) asked and answered: only
 * those who decide about the proposal read it, while the chat with the question is shared. Which comments a `review_questions`
 * job (RVW-5) read is said by its walk, and which ones a `comment_checks` job (RVW-6) looks at by their threads. And what a
 * `difference_changes` job (DFT-4) would change is about documents and tests, which the page of its difference shows to
 * whoever may read those. What a `report_change` job (WHL-4) wrote in place of what stands on the page. The specs that a `design_update` job (MAP-4) read are named by the notes of its suggestions. What a
 * `meeting_points` job (KNW-4) or a `meeting_cases` job (SOU-4) found is on the cards beside its meeting, for who may open that.
 * What an `outside_actions` job (NXT-1) found is in its list, which can rest on such a file too.
 */
function reportJson(result: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!result || !READ_ELSEWHERE.has(result.kind)) return result
  return { kind: result.kind, counts: result.counts, ...(result.cleared ? { cleared: true } : {}) }
}

/** The answer of every agent job route (`AgentJob`); `withResult` adds a check's report (`specs.agentJobs.get`). */
export function jobJson(r: AgentJobRow, opts: { withResult?: boolean } = {}) {
  const answerModel = answerModelJson(r.answerModel)
  return {
    id: r.id,
    projectId: r.projectId,
    specId: r.specId,
    documentId: r.documentId,
    kind: r.kind,
    target: r.target,
    source: r.source,
    requestedBy: r.requestedBy,
    requestedByName: r.requestedByName,
    automationId: r.automationId,
    status: r.status,
    instruction: r.instruction,
    hasSelection: r.selection !== null,
    model: r.model,
    ...(r.modelWord ? { modelWord: r.modelWord } : {}),
    ...(answerModel ? { answerModel } : {}),
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    costUsd: r.costUsd,
    maxCostUsd: r.maxCostUsd,
    suggestionCount: r.suggestionCount,
    skippedCount: r.skippedCount,
    guessCount: r.guessCount,
    errorCode: r.errorCode,
    errorDetail: r.errorDetail,
    createdAt: r.createdAt.toISOString(),
    startedAt: iso(r.startedAt),
    finishedAt: iso(r.finishedAt),
    baseCommit: r.baseCommit,
    // what a draft left to people is a few words, and the page's own panel shows it with its newest job (DPH-4)
    ...(opts.withResult || r.result?.kind === 'draft_depth' ? { result: reportJson(r.result) as never } : {}),
    sources: jobSourceViews(r.sources),
    ...(r.textWaits ? { textWaits: true as const } : {}),
  }
}
