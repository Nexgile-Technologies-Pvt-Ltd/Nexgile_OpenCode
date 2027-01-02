/**
 * RUL-5: the agent job `expert_questions`: from what nobody has written down (gaps.ts) and from the code, an agent writes
 * the questions for one person (docs/specs/expert-interviews.md). Only `startInterview` (service.ts) creates it.
 *
 * Beside each gap the prompt has what a search of the project's files finds for it, as the person who asked may read
 * them, so that nothing is asked that a file answers. What cannot be found out is left out: without the folders nobody
 * described or the passages, the questions are asked all the same.
 */
import type { OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { knowledgeStateLine } from '@nexgile/spec-model'
import { buildExpertQuestionsPrompt, EXPERT_INTERVIEW, parseExpertQuestions } from '@nexgile/spec-model/expert-interview'
import { languageToWrite } from '../agent-language.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import type { AgentJobRow } from '../agent-jobs/store.ts'
import { authorizeSpecs } from '../authz.ts'
import { syncProjectRules } from '../feature-rules.ts'
import { projectWritingStandard } from '../templates.ts'
import type { ExpertInterviewsEnv } from './env.ts'
import { areasOf, gapsOf, plainGap, readGapRows, type FoundGap } from './gaps.ts'
import { changeInterview, EXPERT_QUESTIONS_KIND, insertQuestions, lastQuestion, LAST_POSITION, lockInterview, readInterview, STEP, uuids, type InterviewRow } from './store.ts'
import { nameOrder } from '../../text-search/name-order.ts'

/** Gaps that the project's files are searched for, the first ones. */
const SEARCHED = 40
/** Questions of earlier interviews that are not asked again. */
const ASKED = 200

/** What `onResult` needs from the time the prompt was made. */
interface AskContext {
  gaps: FoundGap[]
  asked: string[]
}

export const interviewIdOf = (job: Pick<AgentJobRow, 'result'>): string => (job.result as { interviewId?: string } | null)?.interviewId ?? ''

/** What a project's earlier interviews asked. */
const askedBefore = async (tx: OrgTx, projectId: string, interviewId: string): Promise<string[]> =>
  (
    await tx.named('specs.expert_interviews.asked')<{ question: string }>`
      select q.question from expert_questions q join expert_interviews i on i.org_id = q.org_id and i.id = q.interview_id
      where q.org_id = ${tx.orgId} and q.project_id = ${projectId} and i.id <> ${interviewId} and i.sent_at is not null and q.kind <> 'last' order by q.created_at desc, q.id limit ${ASKED}`
  ).map((r) => r.question)

/** What the project's files say on each of the gaps, as the person who asked may read them. */
async function passagesOf(env: ExpertInterviewsEnv, job: AgentJobRow, gaps: readonly FoundGap[]): Promise<Array<FoundGap['passages']>> {
  const search = env.jobs().searchKnowledge
  if (!search || !job.requestedBy) return []
  const viewerId = job.requestedBy
  const run = { userId: viewerId, name: 'specs.expert_interviews.passages' }
  const used = new Map<string, unknown>()
  const out: Array<FoundGap['passages']> = []
  for (const gap of gaps) {
    const found = await env.db.withOrg(job.orgId, (tx) => search(tx, { projectId: job.projectId, viewerId, specName: '', title: gap.text, intro: gap.about ?? '' }), run)
    for (const u of found.used) used.set(`${u.fileId} ${u.version}`, u)
    out.push(found.snippets.slice(0, EXPERT_INTERVIEW.passages).map((s) => ({ file: s.section ? `${s.source}, ${s.section}` : s.source, text: [knowledgeStateLine(s.state), s.text].filter(Boolean).join(' ') })))
  }
  if (used.size > 0) await env.db.withOrg(job.orgId, (tx) => tx.named('specs.agent_jobs.knowledge_used')`update agent_jobs set knowledge_used = ${{ used: [...used.values()] }}::jsonb -> 'used' where id = ${job.id} and org_id = ${tx.orgId}`, run)
  return out
}

/** What is left out when it fails: the questions do not wait for it. */
async function orNone<T>(env: ExpertInterviewsEnv, what: string, read: () => Promise<T[]>): Promise<T[]> {
  try {
    return await read()
  } catch (err) {
    env.logger.warn('Questions to an expert go without what could not be read', { event: 'specs.expert_interviews.left_out', what, error: err instanceof Error ? err.name : 'error' })
    return []
  }
}

/** Every gap of the interview, each with the passages of files that may answer it. */
export async function collectGaps(env: ExpertInterviewsEnv, job: AgentJobRow, interview: Pick<InterviewRow, 'featureIds'>): Promise<FoundGap[]> {
  const { orgId, projectId, requestedBy } = job
  const only = interview.featureIds.length > 0 ? interview.featureIds : null
  const rows = await env.db.withOrg(
    orgId,
    async (tx) => {
      await syncProjectRules(tx, projectId, new Date(env.now()))
      return readGapRows(tx, projectId, only)
    },
    { name: 'specs.expert_interviews.gaps' },
  )
  // a folder that no document is about belongs to no feature either
  const areas = only || !requestedBy ? [] : await orNone(env, 'coverage', async () => areasOf(await env.coverage({ orgId, projectId, userId: requestedBy })))
  const gaps = [...gapsOf(rows), ...areas]
  const passages = await orNone(env, 'passages', () => passagesOf(env, job, gaps.slice(0, SEARCHED)))
  return gaps.map((g, i) => plainGap({ ...g, passages: passages[i] ?? [] }))
}

export function expertQuestionsKind(envOf: () => ExpertInterviewsEnv): AgentJobKind {
  return {
    kind: EXPERT_QUESTIONS_KIND,
    automatable: false,
    // TRC-9: its questions go to an expert, and to everybody of the project
    openFilesOnly: true,

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (!input.expertInterviewId) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.edit', { projectId: input.projectId })
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: EXPERT_QUESTIONS_KIND, interviewId: input.expertInterviewId, counts: {} } }
    },

    async buildRequest(tx, job, ctx) {
      const env = envOf()
      const interview = await readInterview(tx, job.projectId, interviewIdOf(job))
      if (interview?.state !== 'preparing' || interview.jobId !== job.id) throw new AgentJobTargetGone('interview_ended')
      if (!env.flagEnabled({ orgId: job.orgId, ...(job.requestedBy ? { userId: job.requestedBy } : {}) })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const [project] = await tx.named('specs.expert_interviews.project')<{ name: string }>`select name from spec_projects where org_id = ${tx.orgId} and id = ${job.projectId}`
      const features = interview.featureIds.length === 0 ? [] : await tx.named('specs.expert_interviews.titles')<{ title: string }>`select title from spec_documents where org_id = ${tx.orgId} and id = any(${uuids(tx, interview.featureIds)}) and deleted_at is null order by ${nameOrder(tx, tx.fragment`title`)}`
      const { language } = await projectWritingStandard(tx, job.projectId)
      const asked = await askedBefore(tx, job.projectId, interview.id)
      const context: AskContext = { gaps: [], asked }
      return {
        prompt: '',
        context,
        ...(ctx.specsTools ? { specsTools: true } : {}),
        async collect() {
          context.gaps = await collectGaps(env, job, interview)
          return buildExpertQuestionsPrompt({
            project: project?.name ?? '',
            gaps: context.gaps,
            features: features.map((f) => f.title),
            asked,
            code: ctx.repositoryAvailable,
            tools: ctx.specsTools ?? null,
            language: languageToWrite(context.gaps.map((g) => g.text).join('\n'), language),
          })
        },
      }
    },

    async onResult(_jobs, job, result, raw) {
      const env = envOf()
      const { gaps, asked } = raw as AskContext
      const answer = parseExpertQuestions(result.reply, { gaps, asked })
      if (!answer) return { error: 'no_verdict', detail: 'no_questions_block' }
      const now = new Date(env.now())
      await env.db.withOrg(
        job.orgId,
        async (tx) => {
          const interview = await lockInterview(tx, job.projectId, interviewIdOf(job))
          // stopped meanwhile
          if (interview?.state !== 'preparing' || interview.jobId !== job.id) return
          const plain = redactSecretsInText
          await insertQuestions(
            tx,
            interview,
            [
              ...answer.questions.map((q, i) => {
                const about = q.gaps.length > 0 ? gaps[q.gaps[0]!]! : null
                return {
                  position: (i + 1) * STEP,
                  kind: about?.kind ?? ('code' as const),
                  question: plain(q.question),
                  context: plain(q.context),
                  example: plain(q.example),
                  options: q.options.map(plain),
                  documentId: about?.documentId ?? null,
                  ruleId: about?.ruleId ?? null,
                  openPointId: about?.openPointId ?? null,
                }
              }),
              lastQuestion(LAST_POSITION),
            ],
            now,
          )
          await changeInterview(tx, interview, { state: 'draft', gaps: gaps.length, gapsAnswered: answer.answered.length }, now)
        },
        { name: 'specs.expert_interviews.questions' },
      )
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}
