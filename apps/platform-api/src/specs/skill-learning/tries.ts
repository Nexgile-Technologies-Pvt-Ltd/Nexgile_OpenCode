/**
 * LRN-5: **Try it**: what a skill would answer with a proposed change, beside what it answers now, on questions that people asked before
 * (docs/specs/skills.md#trying-a-proposal).
 *
 * - The questions: the first one of each of up to five chats that somebody shared, those behind the proposal first, then chats that used the
 *   skill, then the newest others. Nobody's private chat, and nothing of what the chat answered then.
 * - Each question is asked twice, in two agent jobs (`skill_try`, SAG-01's pipeline) that differ only in the skill's text: one that fails
 *   leaves the others. The jobs read with a `specs:read` token of the person who asked, and no file that is restricted (TRC-9), since everybody who
 *   decides reads the answers. **Nothing is written into the project**: a question and its answer stand in the report of the job, which
 *   is cleared with it after 90 days, and no route of the jobs shows them.
 * - What it costs at most is told before: `SKILL_TRY_LIMITS.answerCostUsd` for each answer. The person's rate, the day's limit and the
 *   plan's quota of agent jobs hold, for all of the answers or for none.
 */
import type { OrgTx } from '@nexgile/db'
import { isFinalAgentJobStatus, SKILL_TRY_LIMITS, type SkillTry, type SkillTryAnswer, type SkillTryView } from '@nexgile/platform-client'
import { buildSkillTryPrompt } from '@nexgile/spec-model/skill-try'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { projectSkill } from '../agent-chat/skills.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { agentReadiness, refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { createAgentJobWith, invalid, registerAgentJobKind, type AgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { authorizeSpecs } from '../authz.ts'
import { alreadyDecided, auditProposal, type Asked } from './deciding.ts'
import { questionOf, type CopiedMessage } from './places.ts'
import { readProposal, withEdits, type ProposalRow } from './proposals.ts'
import { within } from './rules.ts'

export const SKILL_TRY_KIND = 'skill_try'
const T = SKILL_TRY_LIMITS

/** `now`: the skill as it is; `changed`: as the proposal would make it. */
type Side = 'now' | 'changed'

/** What a job's report holds: which answer of which try it is, and the answer. */
interface TryReport {
  kind: typeof SKILL_TRY_KIND
  proposalId: string
  tryId: string
  no: number
  side: Side
  shareId: string
  question: string
  /** The skill's revision that both answers rest on; null without a skill. */
  revision: number | null
  text?: string
  counts: Record<string, number>
  cleared?: true
}
export type SkillTryInput = Omit<TryReport, 'kind' | 'text' | 'counts' | 'cleared'>

// ── what is asked ─────────────────────────────────────────────────────────────

interface Texts {
  name: string
  title: string
  /** The skill's text on each side; null: without the skill. */
  now: string | null
  changed: string | null
  revision: number | null
}

/** The two texts of the skill; a word when there is nothing to try. */
async function textsOf(tx: OrgTx, p: ProposalRow): Promise<Texts | 'no_skill' | 'no_longer_fits'> {
  if ('markdown' in p.change) return { name: p.change.name, title: p.change.title, now: null, changed: p.change.markdown, revision: null }
  if (p.kind !== 'change_skill' && p.kind !== 'remove_skill') return 'no_skill'
  const skill = p.skillId ? await projectSkill(tx, p.projectId, { id: p.skillId }) : null
  if (!skill) return 'no_longer_fits'
  const both = { name: skill.name, title: skill.title, now: skill.markdown, revision: skill.revision }
  if (!('edits' in p.change)) return { ...both, changed: null }
  const applied = withEdits(skill.markdown, p.change.edits)
  return applied.ok ? { ...both, changed: applied.text } : 'no_longer_fits'
}

interface OldQuestion {
  shareId: string
  title: string
  itemKey: string
  itemTitle: string
  question: string
}

/** The chats whose first question is asked again: see the top. A chat that was shared on several items counts once. */
async function questionsFor(tx: OrgTx, p: ProposalRow, skillTitle: string): Promise<OldQuestion[]> {
  const behind = `{${p.evidence.flatMap((e) => (e.k === 'chat' ? [e.id] : [])).join(',')}}`
  const rows = await tx.named('specs.skill_try.chats')<{ id: string; title: string; key: string; itemTitle: string; messages: CopiedMessage[] }>`
    with shared as (
      select distinct on (s.chat_id) s.id, s.title, s.item_id, s.messages, s.shared_at, s.id = any(${behind}::uuid[]) as behind,
        exists (select 1 from jsonb_array_elements(s.messages) m where m -> 'skills' @> to_jsonb(array[${skillTitle}::text])) as used
      from spec_work_item_shared_chats s where s.org_id = ${tx.orgId} and s.project_id = ${p.projectId}
      order by s.chat_id, s.id = any(${behind}::uuid[]) desc, s.shared_at desc, s.id desc)
    select s.id, s.title, pr.key || '-' || w.number as key, w.title as "itemTitle", jsonb_path_query_array(s.messages, '$[*] ? (@.role == "person")') as messages
    from shared s join work_items w on w.org_id = ${tx.orgId} and w.id = s.item_id join spec_projects pr on pr.org_id = ${tx.orgId} and pr.id = ${p.projectId}
    order by s.behind desc, s.used desc, s.shared_at desc, s.id desc limit ${T.questions * 4}`
  return rows
    .flatMap((r) => {
      const question = questionOf(r.messages, T.questionChars)
      return question === null ? [] : [{ shareId: r.id, title: r.title, itemKey: r.key, itemTitle: r.itemTitle, question }]
    })
    .slice(0, T.questions)
}

const costOfAnswer = (jobs: AgentJobsEnv): number => Math.min(T.answerCostUsd, jobs.config.jobMaxCostUsd)
const cents = (usd: number): number => Math.round(usd * 100) / 100

// ── the newest try ────────────────────────────────────────────────────────────

interface JobRow {
  id: string
  status: string
  errorCode: string | null
  costUsd: number | null
  createdAt: Date
  by: string | null
  report: TryReport
}

/** The jobs of the newest try, while their reports are there. */
async function newestJobs(tx: OrgTx, proposalId: string): Promise<JobRow[]> {
  const rows = await tx.named('specs.skill_try.jobs')<JobRow>`
    select j.id, j.status, j.error_code as "errorCode", j.cost_usd::float as "costUsd", j.created_at as "createdAt", j.result as report,
      (select u.display_name from users u where u.id = j.requested_by) as by
    from agent_jobs j where j.org_id = ${tx.orgId} and j.kind = 'skill_try' and j.result ->> 'proposalId' = ${proposalId}
    order by j.created_at desc, j.id desc limit ${2 * T.questions}`
  return rows.filter((r) => r.report.tryId === rows[0]!.report.tryId)
}

const isRunning = (jobs: readonly JobRow[]): boolean => jobs.some((j) => !isFinalAgentJobStatus(j.status as never))

function answerOf(job: JobRow | undefined): SkillTryAnswer {
  if (!job) return { state: 'failed', text: null, errorCode: null }
  if (!isFinalAgentJobStatus(job.status as never)) return { state: job.status === 'queued' ? 'waits' : 'works', text: null, errorCode: null }
  if (job.status === 'succeeded' && job.report.text !== undefined) return { state: 'done', text: job.report.text, errorCode: null }
  return { state: 'failed', text: null, errorCode: job.errorCode }
}

async function tryJson(tx: OrgTx, jobs: readonly JobRow[], texts: Texts | string): Promise<SkillTry | null> {
  const first = jobs[0]
  if (!first) return null
  const shares = [...new Set(jobs.map((j) => j.report.shareId))]
  const chats = new Map(
    (
      await tx.named('specs.skill_try.shared')<{ id: string; title: string; key: string }>`
        select s.id, s.title, p.key || '-' || w.number as key from spec_work_item_shared_chats s
        join work_items w on w.org_id = s.org_id and w.id = s.item_id join spec_projects p on p.org_id = s.org_id and p.id = s.project_id
        where s.org_id = ${tx.orgId} and s.id = any(${`{${shares.join(',')}}`}::uuid[])`
    ).map((c) => [c.id, { title: within(c.title, 400), itemKey: c.key, shareId: c.id }]),
  )
  const revision = typeof texts === 'string' ? undefined : texts.revision
  const nos = [...new Set(jobs.map((j) => j.report.no))].sort((a, b) => a - b)
  return {
    id: first.report.tryId,
    startedAt: new Date(Math.min(...jobs.map((j) => j.createdAt.getTime()))).toISOString(),
    startedBy: first.by,
    running: isRunning(jobs),
    outdated: first.report.revision !== revision,
    costUsd: cents(jobs.reduce((n, j) => n + (j.costUsd ?? 0), 0)),
    questions: nos.map((no) => {
      const of = (side: Side) => jobs.find((j) => j.report.no === no && j.report.side === side)
      const { shareId, question } = (of('now') ?? of('changed'))!.report
      const chat = chats.get(shareId) ?? null
      const answer = (side: Side): SkillTryAnswer => {
        const a = answerOf(of(side))
        return chat || a.text === null ? a : { ...a, text: null }
      }
      // whoever stopped sharing the chat took its words back, and what was answered to them
      return { no, chat, question: chat ? question : null, now: answer('now'), changed: answer('changed') }
    }),
  }
}

/** Whether the project's agent has a model to work with and is not switched off: else ten jobs would fail one after the other. */
const isReady = async (tx: OrgTx, jobs: AgentJobsEnv, projectId: string, userId: string): Promise<boolean> =>
  (await agentReadiness(tx, projectId, { flagOn: jobs.flagEnabled('specs.agent_drafting', { orgId: tx.orgId, userId }), canFix: false, hosted: jobs.hostedModel ?? null })).ready

/** What a try would ask and cost, and the newest one that there was. */
export async function tryView(tx: OrgTx, jobs: AgentJobsEnv, projectId: string, id: string, userId: string): Promise<SkillTryView> {
  const p = await readProposal(tx, projectId, id)
  const texts = await textsOf(tx, p)
  const last = await tryJson(tx, await newestJobs(tx, p.id), texts)
  const questions = typeof texts === 'string' ? [] : await questionsFor(tx, p, texts.title)
  const hinder = p.state !== 'waits' ? 'decided' : typeof texts === 'string' ? texts : questions.length === 0 ? 'no_questions' : (await isReady(tx, jobs, projectId, userId)) ? null : 'agent_not_ready'
  return {
    questions: questions.map((q, i) => ({ no: i + 1, chat: { title: within(q.title, 400), itemKey: q.itemKey, shareId: q.shareId }, question: q.question })),
    maxCostUsd: cents(2 * questions.length * costOfAnswer(jobs)),
    hinder,
    last,
  }
}

/** Asks the questions. While a try of the same proposal is at work, nothing more is asked. */
export async function startTry(tx: OrgTx, env: { audit: AuditSink; jobs: AgentJobsEnv }, a: Asked): Promise<void> {
  const p = await readProposal(tx, a.projectId, a.id, true)
  if (p.state !== 'waits') throw alreadyDecided(p)
  if (isRunning(await newestJobs(tx, p.id))) return
  const texts = await textsOf(tx, p)
  if (texts === 'no_skill') throw new ApiError('conflict', 'Only a proposal for a skill can be tried.', { details: { reason: texts } })
  if (texts === 'no_longer_fits') throw new ApiError('conflict', 'The skill was changed since, and this change does not fit it any more.', { details: { reason: texts } })
  const questions = await questionsFor(tx, p, texts.title)
  if (questions.length === 0) throw new ApiError('conflict', 'Nobody shared a chat on a work item of this project, so there is no question to try it on.', { details: { reason: 'no_questions' } })
  await refuseWhenNotReady(tx, a.projectId, env.jobs.hostedModel ?? null)
  const tryId = Bun.randomUUIDv7()
  const maxCostUsd = costOfAnswer(env.jobs)
  for (const [i, q] of questions.entries()) {
    for (const side of ['now', 'changed'] as const) {
      await createAgentJobWith(env.jobs, tx, {
        projectId: a.projectId,
        kind: SKILL_TRY_KIND,
        skillTry: { proposalId: p.id, tryId, no: i + 1, side, shareId: q.shareId, question: q.question, revision: texts.revision },
        requestedBy: a.actor.userId,
        source: 'person',
        maxCostUsd,
        ...(a.actor.meta ? { meta: a.actor.meta } : {}),
      })
    }
  }
  await auditProposal(tx, env.audit, a.actor, 'specs.skill_proposal.tried', p, { questions: questions.length, max_cost_usd: cents(2 * questions.length * maxCostUsd) })
}

// ── the job ───────────────────────────────────────────────────────────────────

const reportOf = (result: Record<string, unknown> | null): TryReport => result as unknown as TryReport

export const skillTryKind: AgentJobKind = {
  kind: SKILL_TRY_KIND,
  automatable: false,
  // TRC-9: everybody who decides about the proposal reads the answers
  openFilesOnly: true,

  async authorize(tx, actor, input, env) {
    refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
    if (!input.skillTry) throw invalid('body.kind', 'is not a kind of agent job')
    await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.edit', { projectId: input.projectId })
    return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: SKILL_TRY_KIND, ...input.skillTry, counts: {} } satisfies TryReport as unknown as Record<string, unknown> }
  },

  async buildRequest(tx, job, ctx) {
    const { proposalId, side, revision, shareId, question } = reportOf(job.result)
    const p = await readProposal(tx, job.projectId, proposalId).catch(() => null)
    const texts = p?.state === 'waits' ? await textsOf(tx, p) : null
    // the two answers of a question rest on the same text of the skill, or there is none
    if (!texts || typeof texts === 'string' || texts.revision !== revision) throw new AgentJobTargetGone('proposal_changed')
    const [about] = await tx.named('specs.skill_try.about')<{ project: string; key: string; title: string }>`
      select p.name as project, p.key || '-' || w.number as key, w.title from spec_work_item_shared_chats s
      join work_items w on w.org_id = s.org_id and w.id = s.item_id join spec_projects p on p.org_id = s.org_id and p.id = s.project_id
      where s.org_id = ${tx.orgId} and s.id = ${shareId}`
    if (!about) throw new AgentJobTargetGone('chat_not_shared')
    const markdown = texts[side]
    const prompt = buildSkillTryPrompt({
      project: about.project,
      item: { key: about.key, title: about.title },
      skill: markdown === null ? null : { name: texts.name, title: texts.title, markdown },
      question,
      tools: ctx.specsTools ?? null,
    })
    return { prompt, context: null, noFiles: true, ...(ctx.specsTools ? { specsTools: true } : {}) }
  },

  async onResult(env, job, result) {
    const text = result.reply.trim()
    if (text === '') return { error: 'no_verdict', detail: 'no_answer' }
    await saveReport(env, job, (report) => ({ ...report, text: within(text, T.answerChars), counts: { chars: text.length } }))
    return { suggestionCount: 0, skippedCount: 0 }
  },
}

let registered = false
/** Registers `skill_try` (once per process: the API creates jobs, the worker builds their requests). */
export function registerSkillTryKind(): void {
  if (registered) return
  registered = true
  registerAgentJobKind(skillTryKind)
}
