/**
 * JSY-5: the `read_past_versions` agent job ("Read the approvals in a file"), on SAG-01's pipeline
 * (`registerAgentJobKind`).
 *
 * - The request (`POST …/documents/:documentId/past-versions/read`, `version.restore` on the document, and a knowledge
 *   file the person can read): 403 `feature_disabled` while `specs.past_versions` or `specs.knowledge` is off; 409
 *   `job_running` while the document has such a job. SAG-01's limits, costs and readiness apply.
 * - The prompt (packages/shared `past-approvals.ts`) holds the file's text as data: the parts with tables, dates and the
 *   words of a sign-off when the file is longer than a prompt. The agent has no tools and no files.
 * - Of the answer only what stands in the file's whole text is kept (`checkedPastVersions`), as proposed entries of the
 *   document with the file's version as their proof. Nothing is taken over before a person confirms it.
 */
import type { OrgTx } from '@nexgile/db'
import { isFinalAgentJobStatus, PAST_VERSION_LIMITS } from '@nexgile/platform-client'
import { buildPastApprovalsPrompt, checkedPastVersions, tellingParts } from '@nexgile/shared/specs/past-approvals'
import { ApiError } from '../../http/errors.ts'
import { unbreakTags } from '../../text-search/breaks.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { registerAgentJobKind, type AgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { authorizeSpecs } from '../authz.ts'
import { readerOfJob } from '../agent-jobs/store.ts'
import { lockPastDocument, PAST_VERSIONS_FLAG, proofFile, proposeEntries, type EntryProof } from './store.ts'

export const READ_PAST_VERSIONS_KIND = 'read_past_versions'

/** The kill switches the job needs besides SAG-01's own. */
const SWITCHES = [PAST_VERSIONS_FLAG, 'specs.knowledge'] as const

/** What `onResult` needs from the time the prompt was built. */
interface ReadContext {
  proof: NonNullable<EntryProof>
  text: string
}

/** The first kill switch that keeps the job from working, or null. */
export const readingSwitchedOff = (env: Pick<AgentJobsEnv, 'flagEnabled'>, who: { orgId: string; userId: string }): string | null => SWITCHES.find((flag) => !env.flagEnabled(flag, who)) ?? null

/** The last reading job of the document, whatever became of it. */
export async function lastReadingJob(tx: OrgTx, documentId: string): Promise<string | null> {
  const [row] = await tx.named('specs.past_versions.last_job')<{ id: string }>`
    select id from agent_jobs where org_id = ${tx.orgId} and document_id = ${documentId} and kind = ${READ_PAST_VERSIONS_KIND} order by created_at desc limit 1`
  return row?.id ?? null
}

/** The file's text as search has it: its passages in their order, each under the heading it stands in. */
async function fileText(tx: OrgTx, fileId: string): Promise<string[]> {
  const rows = await tx.named('specs.past_versions.file_text')<{ heading: string; text: string }>`
    select heading_text as heading, text from knowledge_chunks where file_id = ${fileId} and org_id = ${tx.orgId} order by ordinal`
  let last = ''
  return rows.map(({ heading: storedHeading, text: storedText }) => {
    const heading = unbreakTags(storedHeading)
    const text = unbreakTags(storedText)
    const part = heading && heading !== last ? `${heading}\n\n${text}` : text
    last = heading
    return part
  })
}

export const readPastVersionsKind: AgentJobKind = {
  kind: READ_PAST_VERSIONS_KIND,
  knowledgeProject: true,

  async authorize(tx, actor, input, env) {
    refuseOtherFields(input, ['target', 'specId', 'instruction', 'selection', 'workItemIds'])
    if (!input.documentId || !input.knowledgeFileId) throw new ApiError('not_found')
    await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'version.restore', { projectId: input.projectId, documentId: input.documentId })
    const document = await lockPastDocument(tx, input.documentId)
    if (document.projectId !== input.projectId) throw new ApiError('not_found')
    const flag = readingSwitchedOff(env, { orgId: tx.orgId, userId: actor.userId })
    if (flag) throw new ApiError('feature_disabled', undefined, { details: { flag } })
    const file = await proofFile(tx, { userId: actor.userId, projectId: document.projectId }, input.knowledgeFileId)
    const [running] = await tx.named('specs.past_versions.running_job')<{ id: string }>`
      select id from agent_jobs where org_id = ${tx.orgId} and document_id = ${document.id} and kind = ${READ_PAST_VERSIONS_KIND} and status in ('queued', 'dispatched', 'running') limit 1`
    if (running) throw new ApiError('job_running', 'The agent is reading a file for this document already.', { details: { jobId: running.id } })
    return { specId: document.specId, documentId: document.id, target: null, baseVersions: [], result: { kind: READ_PAST_VERSIONS_KIND, fileId: file.fileId, counts: {} } }
  },

  async buildRequest(tx, job, { pastVersions }) {
    if (!pastVersions) throw new AgentJobTargetGone('switched_off', 'feature_disabled')
    const fileId = String((job.result as { fileId?: unknown } | null)?.fileId ?? '')
    const document = await lockPastDocument(tx, job.documentId ?? '').catch(() => null)
    const file = document && (await proofFile(tx, { userId: job.requestedBy ?? '', projectId: document.projectId }, fileId).catch(() => null))
    const parts = file ? await fileText(tx, fileId) : []
    if (!file || parts.length === 0) throw new AgentJobTargetGone('nothing_to_read')
    const { parts: chosen, leftOut } = tellingParts(parts)
    const context: ReadContext = { proof: { fileId: file.fileId, fileVersion: file.fileVersion, fileName: file.fileName, sha256: file.sha256 }, text: parts.join('\n\n') }
    return { prompt: buildPastApprovalsPrompt({ fileName: file.fileName, parts: chosen, leftOut }), context, noFiles: true }
  },

  async onResult(env, job, result, raw) {
    const { proof, text } = raw as ReadContext
    const reply = checkedPastVersions(result.reply, text, PAST_VERSION_LIMITS)
    if (!reply) return { error: 'no_verdict', detail: 'no_entries_block' }
    const made = await env.db.withOrg(
      job.orgId,
      async (tx) => {
        const document = await lockPastDocument(tx, job.documentId ?? '').catch(() => null)
        const [current] = await tx.named('specs.past_versions.job_lock')<{ status: string }>`select status from agent_jobs where id = ${job.id} and org_id = ${tx.orgId} for update`
        if (!document || !current || isFinalAgentJobStatus(current.status)) return null
        const [before] = await tx.named('specs.past_versions.job_entries')<{ n: number }>`select count(*)::int as n from spec_past_versions where org_id = ${tx.orgId} and job_id = ${job.id}`
        // an answer handled twice proposes once
        if (before && before.n > 0) return null
        // the file may be gone, or have a newer version: what was read is still what the entries rest on
        const [there] = await tx.named('specs.past_versions.job_file')<{ id: string }>`select id from knowledge_files where id = ${proof.fileId} and org_id = ${tx.orgId} and status <> 'deleted' for share`
        if (!there) return null
        return proposeEntries(tx, document, { origin: 'file', proof, jobId: job.id, askedBy: job.requestedBy, now: new Date(env.now()) }, reply.rows)
      },
      { files: readerOfJob(job), name: 'specs.past_versions.proposals' },
    )
    if (!made) return { suggestionCount: 0, skippedCount: 0 }
    const skipped = reply.skipped + reply.rows.length - made.proposed
    await saveReport(env, job, (report) => ({ ...report, counts: { proposals: made.proposed, already: made.already, too_new: made.tooNew, skipped: skipped - made.already - made.tooNew } }))
    return { suggestionCount: made.proposed, skippedCount: skipped }
  },
}

let registered = false
/** Registers `read_past_versions` (once per process: the API creates jobs, the worker builds their requests). */
export function registerReadPastVersionsKind(): void {
  if (registered) return
  registered = true
  registerAgentJobKind(readPastVersionsKind)
}
