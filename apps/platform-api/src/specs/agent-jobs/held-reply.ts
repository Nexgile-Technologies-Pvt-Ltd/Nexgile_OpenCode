/**
 * TRC-9: what a job wrote waits for the person who started it when it rests on a restricted file, before any of it is a suggestion that
 * the project sees (specs/restricted/held.ts).
 *
 * - `holdReply` (dispatcher.ts) keeps the answer with what its kind needs to place it. The job is `succeeded`, with no suggestion yet.
 * - `placeHeldReply`: Send anyway. The kind places the answer as it would have done, and the document gets the mark.
 * - `startAgain`: Leave out. A new job with the same instruction, passage and sources, which does not get the files.
 *
 * What a job had: the files that its prompt quoted (`knowledge_used`), those the person picked, without those that a label kept from it, and
 * those its tools read (`given_files`).
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecAgentJobResult } from '@nexgile/spec-model'
import { ApiError } from '../../http/errors.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { withRestricted } from '../restricted/carry.ts'
import { peopleOf, restrictedAmong, type RestrictedFile } from '../restricted/files.ts'
import { keepText, type HeldResult, type HeldRow } from '../restricted/held.ts'
import { RESTRICTED_FLAG } from '../restricted/switch.ts'
import type { StoredReference } from '../agent-chat/references.ts'
import { agentJobKind, createAgentJobWith, type AgentJobKind, type AgentJobOutcome, type AgentJobsEnv, type CreateAgentJobInput } from './service.ts'
import { storedJobSourcesOf } from './sources.ts'
import { readJob, type AgentJobRow } from './store.ts'

const TEXTS_SHOWN = 50
const TEXT_CHARS = 20_000

/** What is kept of a job besides the texts that the person sees: enough to place its answer, and to start it again. */
interface KeptJob extends Record<string, unknown> {
  reply: string
  context: unknown
  texts: string[]
  /** The result that the runner sent, without its `reply`. */
  result: Omit<SpecAgentJobResult, 'reply'>
  again: { instruction: string | null; selection: AgentJobRow['selection']; sources: StoredReference[] }
}

/** The files that a job had, without those it was told to leave out. */
async function filesOfJob(tx: OrgTx, job: AgentJobRow): Promise<string[]> {
  const picked = storedJobSourcesOf(job.sources).flatMap((s) => (s.kind === 'knowledgeFile' ? [s.id] : []))
  const rows = await tx.named('specs.agent_jobs.files')<{ id: string }>`
    select distinct f.id from agent_jobs j cross join lateral (
      select unnest(j.given_files) as id
      union select (u.used ->> 'fileId')::uuid from jsonb_array_elements(coalesce(j.knowledge_used, '[]'::jsonb)) u (used)
      union select p.id from unnest(${textArray(picked)}::uuid[]) p (id) where p.id <> all (j.kept_files)
    ) f where j.org_id = ${tx.orgId} and j.id = ${job.id} and f.id <> all (j.left_out_files)`
  return rows.map((r) => r.id)
}

/** Keeps the answer for its person; false: nothing it rests on is restricted, and it is placed as it is. */
export async function holdReply(env: AgentJobsEnv, job: AgentJobRow, kind: AgentJobKind, result: SpecAgentJobResult & { reply: string }, context: unknown): Promise<boolean> {
  const userId = job.requestedBy
  if (!kind.textsOf || !userId || !env.flagEnabled(RESTRICTED_FLAG, { orgId: job.orgId, userId })) return false
  const texts = kind.textsOf(result.reply, context)
  // one that only takes text away says nothing of a file
  if (!texts.some((t) => t.trim() !== '')) return false
  return env.db.withOrg(
    job.orgId,
    async (tx) => {
      const files = await restrictedAmong(tx, job.projectId, await peopleOf(tx, job.projectId), await filesOfJob(tx, job))
      if (files.length === 0) return false
      const { reply, ...rest } = result
      const content: KeptJob = {
        reply,
        context,
        texts: texts.slice(0, TEXTS_SHOWN).map((t) => t.slice(0, TEXT_CHARS)),
        result: rest,
        again: { instruction: job.instruction, selection: job.selection, sources: storedJobSourcesOf(job.sources) },
      }
      await keepText(tx, { projectId: job.projectId, personId: userId, origin: 'job', jobId: job.id, documentId: job.documentId, content, files }, new Date(env.now()))
      env.logger.info('Agent job: its answer waits for the person who asked', { event: 'specs.agent_job.held', job_id: job.id, org_id: job.orgId, sources: files.length })
      return true
    },
    { userId, name: 'specs.agent_jobs.hold' },
  )
}

const keptOf = (row: HeldRow): KeptJob | null => (row.content && 'reply' in row.content ? (row.content as KeptJob) : null)

/** Places the answer as its kind does, once its person let it through. */
export async function placeHeldReply(env: AgentJobsEnv, orgId: string, row: HeldRow, files: readonly RestrictedFile[]): Promise<HeldResult> {
  const kept = keptOf(row)
  const gone: HeldResult = { code: 'target_gone', text: '' }
  if (!kept || !row.jobId) return gone
  const job = await env.db.withOrg(orgId, (tx) => readJob(tx, row.jobId!), { name: 'specs.agent_jobs.held' })
  const kind = job && agentJobKind(job.kind)
  if (!job || !kind) return gone
  let outcome: AgentJobOutcome
  try {
    outcome = await withRestricted(files, () => kind.onResult(env, job, { ...kept.result, reply: kept.reply }, kept.context))
  } catch (err) {
    env.logger.error('Agent job: a text that a person let through could not be placed', { event: 'specs.agent_job.held_failed', job_id: job.id, org_id: orgId, error: err instanceof Error ? err.name : 'error' })
    return { code: err instanceof ApiError ? err.code : 'internal', text: '' }
  }
  const placed = outcome.suggestionCount ?? 0
  await env.db.withOrg(
    orgId,
    (tx) => tx.named('specs.agent_jobs.held_placed')`update agent_jobs set suggestion_count = ${placed}, skipped_count = ${outcome.skippedCount ?? 0}, guess_count = ${outcome.guessCount ?? 0} where org_id = ${tx.orgId} and id = ${job.id}`,
    { name: 'specs.agent_jobs.held_placed' },
  )
  return 'error' in outcome ? { code: outcome.error, text: '' } : { code: 'ok', text: String(placed) }
}

/** A new job as the first one, without the files that the person left out. Its refusals (another job runs, the day's limit) are the caller's to say. */
export async function startAgain(env: AgentJobsEnv, orgId: string, row: HeldRow, meta: CreateAgentJobInput['meta']): Promise<string> {
  const kept = keptOf(row)
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const job = row.jobId ? await readJob(tx, row.jobId) : null
      if (!kept || !job) throw new ApiError('not_found')
      const { instruction, selection, sources } = kept.again
      const [before] = await tx.named('specs.agent_jobs.left_out')<{ files: string[] }>`select left_out_files as files from agent_jobs where org_id = ${tx.orgId} and id = ${job.id}`
      const again = await createAgentJobWith(env, tx, {
        projectId: job.projectId,
        kind: job.kind,
        ...(job.target ? { target: job.target } : {}),
        ...(job.specId ? { specId: job.specId } : {}),
        ...(job.documentId ? { documentId: job.documentId } : {}),
        ...(instruction !== null ? { instruction } : {}),
        ...(selection ? { selection } : {}),
        requestedBy: row.personId,
        source: 'person',
        again: { sources, leftOutFiles: [...new Set([...(before?.files ?? []), ...row.fileIds])] },
        ...(meta ? { meta } : {}),
      })
      return again.id
    },
    { userId: row.personId, name: 'specs.agent_jobs.start_again' },
  )
}
