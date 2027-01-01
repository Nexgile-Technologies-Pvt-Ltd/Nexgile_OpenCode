/**
 * DRD-8: the `describe_drawings` agent job ("Describe the drawings"), on SAG-01's pipeline (`registerAgentJobKind`).
 *
 * - The request (`POST …/knowledge/:fileId/pictures/describe`, `knowledge.manage` on the file): 403 `feature_disabled`
 *   while the organisation has not allowed it (`specs.describePictures`), or while a kill switch it needs is off
 *   (`specs.knowledge_drawings`, `specs.knowledge`, and `specs.agent_job_tools` and `specs.mcp`, through which the agent
 *   looks at a picture); 422 `invalid_target` (`nothing_to_describe`) when each picture is described or cannot be shown;
 *   409 `job_running` while the file has such a job. SAG-01's limits, costs and readiness apply.
 * - A file of the organisation runs in the organisation's knowledge project (KB-3), whose agent workspace has no
 *   repository.
 * - The prompt (packages/shared `describe-drawings.ts`) names up to 20 pictures and what the file says around each, as
 *   data. The agent looks at them with `view_knowledge_image`, as the person who asked.
 * - The answer becomes proposals of pictures that nobody described meanwhile and that are in the file's current version.
 *   A proposal that looks like it holds a credential, or personal data the policy refuses, is left out and counted. An
 *   answer without a JSON block ends the job `no_verdict`.
 */
import { type OrgTx, wholeText } from '@nexgile/db'
import { isFinalAgentJobStatus } from '@nexgile/platform-client'
import { buildDescribeDrawingsPrompt, DESCRIBE_DRAWINGS_AROUND_CHARS, DESCRIBE_DRAWINGS_MAX_PICTURES, parseDescribeDrawingsReply } from '@nexgile/shared/specs/describe-drawings'
import { ApiError } from '../../http/errors.ts'
import { AgentJobTargetGone, invalidTarget } from '../../specs/agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../../specs/agent-jobs/kinds/report.ts'
import { registerAgentJobKind, type AgentJobKind, type AgentJobsEnv } from '../../specs/agent-jobs/service.ts'
import { unbreakTags } from '../../text-search/breaks.ts'
import { mayOnKnowledgeFile } from '../authz.ts'
import { pictureWords } from '@nexgile/file-readers/pictures'
import { checkedDescription, describePicturesAllowed, pictureFile, type PictureFile, type StoredPicture } from './store.ts'

export const DESCRIBE_DRAWINGS_KIND = 'describe_drawings'

/** The kill switches the job needs besides SAG-01's own. */
const SWITCHES = ['specs.knowledge', 'specs.knowledge_drawings', 'specs.agent_job_tools', 'specs.mcp'] as const

/** What `onResult` needs from the time the prompt was built. */
interface DescribeContext {
  fileId: string
  /** The key of each picture the prompt named, by its number. */
  keys: Record<number, string>
}

/** The pictures that the agent can look at and that have no description yet, not even a proposed one. */
async function openPictures(tx: OrgTx, file: PictureFile): Promise<StoredPicture[]> {
  const rows = await tx.named('knowledge.describe.described')<{ key: string }>`
    select picture_key as key from knowledge_picture_descriptions where file_id = ${file.id} and org_id = ${tx.orgId}`
  const described = new Set(rows.map((r) => r.key))
  return file.pictures.filter((p) => p.viewable && !described.has(p.key))
}

/** What the file says around its unread pictures, by the picture's number. */
async function textAround(tx: OrgTx, fileId: string): Promise<(number: number) => string> {
  const chunks = await tx.named('knowledge.describe.around')<{ text: string }>`
    select text from knowledge_chunks where file_id = ${fileId} and org_id = ${tx.orgId} and position('[Picture ' in text) > 0 order by ordinal`
  return (number) => {
    const mark = pictureWords(number)
    const text = unbreakTags(chunks.find((c) => c.text.includes(mark))?.text ?? '')
    const at = text.indexOf(mark)
    return wholeText(text.slice(Math.max(0, at - DESCRIBE_DRAWINGS_AROUND_CHARS), at + mark.length + DESCRIBE_DRAWINGS_AROUND_CHARS))
  }
}

/** The describing job of the file that has not ended, if there is one. */
async function runningDescribeJob(tx: OrgTx, fileId: string): Promise<string | null> {
  const rows = await tx.named('knowledge.describe.running')<{ id: string }>`
    select id from agent_jobs where org_id = ${tx.orgId} and status in ('queued', 'dispatched', 'running') and kind = ${DESCRIBE_DRAWINGS_KIND} and result ->> 'fileId' = ${fileId} limit 1`
  return rows[0]?.id ?? null
}

/** The last describing job of the file, whatever became of it. */
export async function lastDescribeJob(tx: OrgTx, fileId: string): Promise<string | null> {
  const rows = await tx.named('knowledge.describe.last')<{ id: string }>`
    select id from agent_jobs where org_id = ${tx.orgId} and kind = ${DESCRIBE_DRAWINGS_KIND} and result ->> 'fileId' = ${fileId} order by created_at desc limit 1`
  return rows[0]?.id ?? null
}

/** The first kill switch that keeps the job from working (`specs.mcp` also without an address the agent could look at pictures through), or null. */
export function switchedOff(env: Pick<AgentJobsEnv, 'flagEnabled' | 'mcpUrl'>, who: { orgId: string; userId: string }): string | null {
  return SWITCHES.find((flag) => !env.flagEnabled(flag, who)) ?? (env.mcpUrl ? null : 'specs.mcp')
}

export const describeDrawingsKind: AgentJobKind = {
  kind: DESCRIBE_DRAWINGS_KIND,
  knowledgeProject: true,

  async authorize(tx, actor, input, env) {
    refuseOtherFields(input, ['target', 'specId', 'documentId', 'instruction', 'selection', 'workItemIds'])
    const fileId = input.knowledgeFileId ?? ''
    if (!(await mayOnKnowledgeFile(tx, actor.userId, fileId, 'knowledge.manage'))) throw new ApiError('not_found')
    const flag = switchedOff(env, { orgId: tx.orgId, userId: actor.userId })
    if (flag) throw new ApiError('feature_disabled', undefined, { details: { flag } })
    if (!(await describePicturesAllowed(tx))) throw new ApiError('feature_disabled', 'An owner or admin of the organisation has to allow the agent to look at pictures first.', { details: { setting: 'describePictures' } })
    const file = await pictureFile(tx, fileId, { lock: true })
    if (!file) throw new ApiError('not_found')
    const running = await runningDescribeJob(tx, fileId)
    if (running) throw new ApiError('job_running', 'The agent is describing the pictures of this file already.', { details: { jobId: running } })
    const open = file.status === 'ready' ? await openPictures(tx, file) : []
    if (open.length === 0) throw invalidTarget('nothing_to_describe', 'This file has no picture that the agent could describe.')
    const pictures = Math.min(open.length, DESCRIBE_DRAWINGS_MAX_PICTURES)
    return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: DESCRIBE_DRAWINGS_KIND, fileId, counts: { pictures, more: open.length - pictures } } }
  },

  async buildRequest(tx, job, { specsTools, drawings }) {
    const fileId = String((job.result as { fileId?: unknown } | null)?.fileId ?? '')
    if (!specsTools?.knowledge || !drawings) throw new AgentJobTargetGone('no_tools', 'feature_disabled')
    if (!(await describePicturesAllowed(tx))) throw new AgentJobTargetGone('not_allowed', 'feature_disabled')
    const file = await pictureFile(tx, fileId)
    const pictures = file?.status === 'ready' ? (await openPictures(tx, file)).slice(0, DESCRIBE_DRAWINGS_MAX_PICTURES) : []
    if (!file || pictures.length === 0) throw new AgentJobTargetGone('nothing_to_describe')
    const around = await textAround(tx, fileId)
    const prompt = buildDescribeDrawingsPrompt({
      organisation: specsTools.organisation,
      fileId,
      fileName: file.name,
      pictures: pictures.map(({ number, place }) => ({ number, place, around: around(number) })),
    })
    const context: DescribeContext = { fileId, keys: Object.fromEntries(pictures.map((p) => [p.number, p.key])) }
    return { prompt, context, noFiles: true, specsTools: true, needsTools: true }
  },

  async onResult(env, job, result, raw) {
    const { fileId, keys } = raw as DescribeContext
    const reply = parseDescribeDrawingsReply(result.reply, new Set(Object.keys(keys).map(Number)))
    if (!reply) return { error: 'no_verdict', detail: 'no_descriptions_block' }
    const made = await env.db.withOrg(
      job.orgId,
      async (tx): Promise<{ proposed: number; again: boolean }> => {
        // the file first, as every change of its descriptions does, then the job's row: an answer handled twice proposes once
        const file = await pictureFile(tx, fileId, { lock: true })
        const [current] = await tx.named('knowledge.describe.job_lock')<{ status: string }>`select status from agent_jobs where id = ${job.id} and org_id = ${tx.orgId} for no key update`
        if (!current || isFinalAgentJobStatus(current.status)) return { proposed: 0, again: true }
        const [before] = await tx.named('knowledge.describe.proposed')<{ n: number }>`
          select count(*)::int as n from knowledge_picture_descriptions where org_id = ${tx.orgId} and job_id = ${job.id}`
        if (before && before.n > 0) return { proposed: before.n, again: true }
        const present = new Set(file?.pictures.map((p) => p.key))
        let proposed = 0
        for (const { picture, text } of reply.descriptions) {
          const key = keys[picture]!
          if (!present.has(key)) continue
          const written = await checkedDescription(tx, text).catch((err: unknown) => {
            if (err instanceof ApiError) return null
            throw err
          })
          if (written === null) continue
          const rows = await tx.named('knowledge.describe.propose')<{ key: string }>`
            insert into knowledge_picture_descriptions (org_id, file_id, picture_key, state, by_agent, description, job_id, created_at)
            values (${tx.orgId}, ${fileId}, ${key}, 'proposed', true, ${written}, ${job.id}, ${new Date(env.now())})
            on conflict do nothing returning picture_key as key`
          proposed += rows.length
        }
        return { proposed, again: false }
      },
      { name: 'knowledge.describe.proposals', files: 'platform' },
    )
    const asked = Object.keys(keys).length
    const answer = { suggestionCount: made.proposed, skippedCount: asked - made.proposed }
    if (!made.again) await saveReport(env, job, (report) => ({ ...report, counts: { ...(report.counts as Record<string, number> | undefined), proposals: made.proposed, skipped: asked - made.proposed } }))
    return answer
  },
}

let registered = false
/** Registers `describe_drawings` (once per process: the API creates jobs, the worker builds their requests). */
export function registerDescribeDrawingsKind(): void {
  if (registered) return
  registered = true
  registerAgentJobKind(describeDrawingsKind)
}
