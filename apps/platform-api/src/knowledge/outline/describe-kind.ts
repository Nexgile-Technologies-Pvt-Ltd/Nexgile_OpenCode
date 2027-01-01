/**
 * TRC-8: the `describe_chapters` agent job, on SAG-01's pipeline (`registerAgentJobKind`): one sentence for each chapter of a
 * file above 100,000 characters.
 *
 * - Nobody asks for it by a button. The first time one of our own agents looks at the outline of such a file, the job is made for
 *   the person it works for (`startDescribingChapters`): as they, with the organisation's AI connection and within its limits.
 *   A refusal is no error for the agent: the headings alone are used.
 * - Once for a version of a file: not again while a job for it runs, once one succeeded, or within a day of one that failed. Only when
 *   the text of a version is written anew (values were hidden, a scan was recognised) are its chapters described again.
 * - The prompt (packages/shared `describe-chapters.ts`) holds the headings and the beginning of each chapter as data; the
 *   job gets no tools and no files.
 * - What looks like a credential, or personal data that the policy refuses, is left out. An answer without a JSON block ends the
 *   job `no_verdict`. A file of the organisation runs in its knowledge project (KB-3).
 */
import { type OrgTx, wholeText } from '@nexgile/db'
import { isFinalAgentJobStatus } from '@nexgile/platform-client'
import { buildDescribeChaptersPrompt, DESCRIBE_CHAPTERS_MAX, DESCRIBE_CHAPTERS_START_CHARS, parseDescribeChaptersReply } from '@nexgile/shared/specs/describe-chapters'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { OutlineEntry } from '@nexgile/spec-model'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { AgentJobTargetGone, invalidTarget } from '../../specs/agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../../specs/agent-jobs/kinds/report.ts'
import { configuredAgentJobsEnv, createAgentJobWith, registerAgentJobKind, type AgentJobKind } from '../../specs/agent-jobs/service.ts'
import { readerOfJob } from '../../specs/agent-jobs/store.ts'
import { mayOnKnowledgeFile } from '../authz.ts'
import { unbreakTags } from '../chunker.ts'
import { ensureOrgKnowledgeProject } from '../../specs/org-knowledge-project.ts'
import { checkedDescription } from '../pictures/store.ts'
import { keepChapterWords } from './chapters.ts'
import { DESCRIBED_FROM_CHARS, fileOutline, titlesOf, type FileOutline } from './outline.ts'
import { KNOWLEDGE_CHAPTERS_FLAG } from './switch.ts'

export const DESCRIBE_CHAPTERS_KIND = 'describe_chapters'

/** The parts of each chapter the prompt named, in the order of their numbers (from 1). */
interface ChaptersContext {
  fileId: string
  reading: string
  chapters: Array<{ from: number; to: number }>
}

/** The outline of a file whose chapters may be described: long enough, and with more than one chapter; null for any other. */
async function describable(tx: OrgTx, fileId: string): Promise<FileOutline | null> {
  const outline = await fileOutline(tx, fileId)
  return outline && outline.chars > DESCRIBED_FROM_CHARS && outline.chapters.length > 1 ? outline : null
}

/** Whether a job for this reading runs, did its work, or failed within the last day; or its sentences are there. */
async function wasAsked(tx: OrgTx, fileId: string, reading: string, now: number): Promise<boolean> {
  const rows = await tx.named('knowledge.chapters.asked')<{ one: number }>`
    select 1 as one from knowledge_chapters where org_id = ${tx.orgId} and file_id = ${fileId} and reading = ${reading}::bigint
    union all
    select 1 from agent_jobs
    where org_id = ${tx.orgId} and kind = ${DESCRIBE_CHAPTERS_KIND} and result ->> 'fileId' = ${fileId} and result ->> 'reading' = ${reading}
      and (status in ('queued', 'dispatched', 'running', 'succeeded') or created_at > ${new Date(now - 24 * 3600_000)})
    limit 1`
  return rows.length > 0
}

/** The beginning of each chapter's text. */
async function startsOf(tx: OrgTx, fileId: string, chapters: readonly OutlineEntry[]): Promise<string[]> {
  const rows = await tx.named('knowledge.chapters.starts')<{ n: number; text: string }>`
    select r.n::int as n, string_agg(c.text, E'\n\n' order by c.ordinal) as text
    from unnest(${`{${chapters.map((c) => c.from).join()}}`}::int[], ${`{${chapters.map((c) => c.to).join()}}`}::int[]) with ordinality as r(a, b, n)
    join knowledge_chunks c on c.org_id = ${tx.orgId} and c.file_id = ${fileId} and c.ordinal >= r.a and c.ordinal < least(r.b, r.a + 3)
    group by r.n`
  const texts = new Map(rows.map((r) => [r.n, r.text]))
  return chapters.map((_, i) => wholeText(redactSecretsInText(unbreakTags(texts.get(i + 1) ?? '')).slice(0, 2 * DESCRIBE_CHAPTERS_START_CHARS)))
}

export const describeChaptersKind: AgentJobKind = {
  kind: DESCRIBE_CHAPTERS_KIND,
  knowledgeProject: true,

  async authorize(tx, actor, input, env) {
    refuseOtherFields(input, ['target', 'specId', 'documentId', 'instruction', 'selection', 'workItemIds'])
    const fileId = input.knowledgeFileId ?? ''
    if (!(await mayOnKnowledgeFile(tx, actor.userId, fileId, 'knowledge.read'))) throw new ApiError('not_found')
    const flag = (['specs.knowledge', KNOWLEDGE_CHAPTERS_FLAG] as const).find((f) => !env.flagEnabled(f, { orgId: tx.orgId, userId: actor.userId }))
    if (flag) throw new ApiError('feature_disabled', undefined, { details: { flag } })
    // two agents that look at the same file at once ask one after the other
    const [file] = await tx.named('knowledge.chapters.lock')<{ status: string }>`select status from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} and status <> 'deleted' for no key update`
    const outline = file?.status === 'ready' ? await describable(tx, fileId) : null
    if (!outline) throw invalidTarget('nothing_to_describe', 'This file has no chapters to describe.')
    if (await wasAsked(tx, fileId, outline.reading, env.now())) throw new ApiError('job_running', 'The chapters of this version were described already.')
    const chapters = Math.min(outline.chapters.length, DESCRIBE_CHAPTERS_MAX)
    return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: DESCRIBE_CHAPTERS_KIND, fileId, reading: outline.reading, counts: { chapters, more: outline.chapters.length - chapters } } }
  },

  async buildRequest(tx, job) {
    const { fileId, reading } = (job.result ?? {}) as { fileId?: string; reading?: string }
    const outline = fileId ? await describable(tx, fileId) : null
    const [file] = await tx.named('knowledge.chapters.file')<{ name: string }>`select name from knowledge_files where id = ${fileId ?? null}::uuid and org_id = ${tx.orgId} and status = 'ready'`
    if (!fileId || !file || !outline || outline.reading !== reading) throw new AgentJobTargetGone('nothing_to_describe')
    const chapters = outline.chapters.slice(0, DESCRIBE_CHAPTERS_MAX)
    const [titles, starts] = [await titlesOf(tx, fileId, chapters), await startsOf(tx, fileId, chapters)]
    const prompt = buildDescribeChaptersPrompt({
      fileName: file.name,
      chapters: chapters.map((c, i) => ({
        number: i + 1,
        title: titles[i]!,
        headings: outline.entries.filter((e) => e.kind === 'heading' && e.depth === c.depth + 1 && e.from >= c.from && e.to <= c.to).map((e) => redactSecretsInText(e.title)),
        start: starts[i]!,
      })),
    })
    const context: ChaptersContext = { fileId, reading: outline.reading, chapters: chapters.map(({ from, to }) => ({ from, to })) }
    return { prompt, context, noFiles: true }
  },

  async onResult(env, job, result, raw) {
    const { fileId, reading, chapters } = raw as ChaptersContext
    const reply = parseDescribeChaptersReply(result.reply, chapters.length)
    if (!reply) return { error: 'no_verdict', detail: 'no_chapters_block' }
    const kept = await env.db.withOrg(
      job.orgId,
      async (tx): Promise<number | null> => {
        const [file] = await tx.named('knowledge.chapters.result_file')<{ reading: string | null }>`
          select (select c.id::text from knowledge_chunks c where c.org_id = f.org_id and c.file_id = f.id and c.ordinal = 0) as reading
          from knowledge_files f where f.id = ${fileId} and f.org_id = ${tx.orgId} and f.status = 'ready' for no key update`
        const [current] = await tx.named('knowledge.chapters.job_lock')<{ status: string }>`select status from agent_jobs where id = ${job.id} and org_id = ${tx.orgId} for no key update`
        if (!current || isFinalAgentJobStatus(current.status)) return null
        // the file was read anew, refused or deleted meanwhile
        if (file?.reading !== reading) return 0
        const written: Array<{ from: number; to: number; about: string }> = []
        for (const { chapter, about } of reply.chapters) {
          const words = await checkedDescription(tx, about).catch((err: unknown) => {
            if (err instanceof ApiError) return null
            throw err
          })
          if (words) written.push({ ...chapters[chapter - 1]!, about: wholeText(words.slice(0, 300)) })
        }
        return keepChapterWords(tx, { fileId, reading, jobId: job.id, now: new Date(env.now()) }, written)
      },
      { files: readerOfJob(job), name: 'knowledge.chapters.result' },
    )
    if (kept !== null) await saveReport(env, job, (report) => ({ ...report, counts: { ...(report.counts as Record<string, number> | undefined), described: kept, skipped: chapters.length - kept } }))
    return { suggestionCount: 0, skippedCount: 0 }
  },
}

/** Makes the job for the person an agent works for. What keeps it from being made is logged and nothing else: the agent has the headings. */
export async function startDescribingChapters(deps: Pick<AppDeps, 'db' | 'flags'>, at: { orgId: string; userId: string; fileId: string; log: Logger }): Promise<void> {
  const env = configuredAgentJobsEnv()
  if (!env || !deps.flags.isEnabled(KNOWLEDGE_CHAPTERS_FLAG, { orgId: at.orgId, userId: at.userId })) return
  registerDescribeChaptersKind()
  try {
    await deps.db.withOrg(
      at.orgId,
      async (tx) => {
        const [file] = await tx.named('knowledge.chapters.place')<{ projectId: string | null }>`select project_id as "projectId" from knowledge_files where id = ${at.fileId} and org_id = ${tx.orgId} and status = 'ready'`
        if (!file) return
        const projectId = file.projectId ?? (await ensureOrgKnowledgeProject(tx, { now: new Date(env.now()) })).id
        await createAgentJobWith(env, tx, { projectId, kind: DESCRIBE_CHAPTERS_KIND, knowledgeFileId: at.fileId, requestedBy: at.userId, source: 'person' })
      },
      { userId: at.userId, name: 'knowledge.chapters.start' },
    )
  } catch (err) {
    const reason = err instanceof ApiError ? err.code : 'error'
    // asked before: the usual answer from the second look on
    if (reason !== 'job_running') at.log.info('The chapters of a knowledge file are not described', { event: 'knowledge_chapters_not_described', org_id: at.orgId, file_id: at.fileId, reason, ...(err instanceof ApiError ? {} : { err }) })
  }
}

let registered = false
/** Registers `describe_chapters` (once per process: the API creates jobs, the worker builds their requests). */
export function registerDescribeChaptersKind(): void {
  if (registered) return
  registered = true
  registerAgentJobKind(describeChaptersKind)
}
