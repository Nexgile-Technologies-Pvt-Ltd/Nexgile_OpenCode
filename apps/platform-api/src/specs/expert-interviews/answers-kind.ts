/**
 * RUL-5: the agent job `expert_answers`: what a person answered, as sentences for the product's documents (new rules, other
 * words for one, a yes to one, the reason of one) that they read before anything becomes of them, and at most one further
 * question for each answer. It reads every answer that no agent has read, and no file.
 *
 * What the agent says is kept only where it rests on words of the answer (`parseExpertAnswers`); an answer that somebody
 * changed while it was read is read again.
 */
import type { OrgTx } from '@nexgile/db'
import { EXPERT_INTERVIEW_LIMITS } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { buildExpertAnswersPrompt, EXPERT_INTERVIEW, parseExpertAnswers, type AnswerOfExpert, type FeatureOfExpert } from '@nexgile/spec-model/expert-interview'
import { MAX_FEATURES_PER_PROJECT } from '@nexgile/spec-model/features'
import { languageToWrite } from '../agent-language.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import { authorizeSpecs, findLiveProject, projectPeople } from '../authz.ts'
import { syncProjectRules } from '../feature-rules.ts'
import { checkableRules } from '../rule-certainty.ts'
import { projectWritingStandard } from '../templates.ts'
import { wordsOf } from './carry.ts'
import type { ExpertInterviewsEnv } from './env.ts'
import { interviewIdOf } from './questions-kind.ts'
import { changeInterview, EXPERT_ANSWERS_KIND, insertQuestions, insertStatements, lockInterview, personNamed, questionsOf, readInterview, statementsOf, uuids, writeRead, type InterviewRow, type NewStatement, type StatementRow, type QuestionRow } from './store.ts'
import { nameOrder } from '../../text-search/name-order.ts'

/** Features a prompt names; the rules of the first ones, up to `EXPERT_INTERVIEW.rules`. */
const FEATURES = MAX_FEATURES_PER_PROJECT
/** Places between the sentences of two questions. */
const STATEMENTS = EXPERT_INTERVIEW.statements

interface ReadContext {
  /** The answers of the prompt, with the time they were given. */
  answers: Array<{ id: string; at: number }>
  prompt: AnswerOfExpert[]
  features: Array<FeatureOfExpert & { id: string; ruleIds: string[] }>
}

export const isUnread = (q: Pick<QuestionRow, 'state' | 'readAt'>): boolean => q.state === 'answered' && q.readAt === null
const mayAsk = (q: QuestionRow, all: readonly QuestionRow[]) => q.followsId === null && !all.some((o) => o.followsId === q.id)

/**
 * The project's features, those that were asked about first, with their rules. A rule that the person said something else
 * about in an earlier answer has their words: a later answer is not a yes to the old ones.
 */
async function featuresFor(tx: OrgTx, interview: InterviewRow, asked: readonly QuestionRow[]): Promise<{ features: ReadContext['features']; markdown: string }> {
  const about = [...new Set([...asked.flatMap((q) => q.documentId ?? []), ...interview.featureIds])]
  const rows = await tx.named('specs.expert_interviews.all_features')<{ id: string; title: string; markdown: string }>`
    select id, title, case when row_number() over (order by id = any(${uuids(tx, about)}) desc, ${nameOrder(tx, tx.fragment`title`)}, id) = 1 then markdown else '' end as markdown from spec_documents
    where org_id = ${tx.orgId} and project_id = ${interview.projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null order by id = any(${uuids(tx, about)}) desc, ${nameOrder(tx, tx.fragment`title`)}, id limit ${FEATURES}`
  const place = new Map(about.map((id, i) => [id, i]))
  const ordered = [...rows].sort((a, b) => (place.get(a.id) ?? about.length) - (place.get(b.id) ?? about.length))
  const rulesOf = Map.groupBy(await checkableRules(tx, interview.projectId, ordered.map((f) => f.id)), (r) => r.documentId)
  // what became a suggestion that somebody decided is in the document, or is not to be
  const open = (s: StatementRow) => (s.what === 'change' || s.what === 'same') && s.state !== 'refused' && s.suggestionStatus !== 'accepted' && s.suggestionStatus !== 'rejected'
  const said = new Map((await statementsOf(tx, [interview.id])).filter(open).map((s) => [s.ruleId, s.text]))
  let room: number = EXPERT_INTERVIEW.rules
  const features = ordered.map((f) => {
    const own = (rulesOf.get(f.id) ?? []).slice(0, room)
    room -= own.length
    return { id: f.id, title: f.title, rules: own.map((r) => ({ ref: r.ref, text: said.get(r.id) ?? r.text, said: (said.get(r.id) ?? r.text) !== r.text })), ruleIds: own.map((r) => r.id) }
  })
  return { features, markdown: rows[0]?.markdown ?? '' }
}

export function expertAnswersKind(envOf: () => ExpertInterviewsEnv): AgentJobKind {
  return {
    kind: EXPERT_ANSWERS_KIND,
    automatable: false,

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (!input.expertInterviewId) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.suggest', { projectId: input.projectId })
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: EXPERT_ANSWERS_KIND, interviewId: input.expertInterviewId, counts: {} } }
    },

    async buildRequest(tx, job) {
      const env = envOf()
      const interview = await readInterview(tx, job.projectId, interviewIdOf(job))
      if (interview?.state !== 'sent' || interview.jobId !== job.id) throw new AgentJobTargetGone('interview_ended')
      if (!env.flagEnabled({ orgId: job.orgId, ...(job.requestedBy ? { userId: job.requestedBy } : {}) })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const all = await questionsOf(tx, [interview.id])
      const unread = all.filter(isUnread)
      if (unread.length === 0) throw new AgentJobTargetGone('no_answers')
      await syncProjectRules(tx, job.projectId, new Date(env.now()))
      const { features, markdown } = await featuresFor(tx, interview, unread)
      const prompt = unread.map((q): AnswerOfExpert => {
        const feature = features.findIndex((f) => f.id === q.documentId)
        const rule = feature === -1 || !q.ruleId ? -1 : features[feature]!.ruleIds.indexOf(q.ruleId)
        const before = q.followsId === null ? undefined : all.find((o) => o.id === q.followsId)
        return {
          question: q.question,
          context: q.context,
          example: q.example,
          options: q.options,
          answer: redactSecretsInText(wordsOf(q)),
          feature: feature === -1 ? null : feature,
          rule: rule === -1 ? null : rule,
          after: before ? { question: before.question, answer: redactSecretsInText(wordsOf(before)) } : null,
          mayAsk: mayAsk(q, all),
        }
      })
      const context: ReadContext = { answers: unread.map((q) => ({ id: q.id, at: q.answeredAt!.getTime() })), prompt, features }
      const { language } = await projectWritingStandard(tx, job.projectId)
      return {
        prompt: buildExpertAnswersPrompt({ answers: prompt, features, language: languageToWrite(markdown, language) }),
        context,
        noFiles: true,
      }
    },

    async onResult(_jobs, job, result, raw) {
      const env = envOf()
      const { answers, prompt, features } = raw as ReadContext
      const read = parseExpertAnswers(result.reply, { answers: prompt, features })
      if (!read) return { error: 'no_verdict', detail: 'no_answers_block' }
      const now = new Date(env.now())
      await env.db.withOrg(
        job.orgId,
        async (tx) => {
          const interview = await lockInterview(tx, job.projectId, interviewIdOf(job))
          if (!interview || interview.state === 'done') return
          const project = await findLiveProject(tx, job.projectId)
          const people = project ? [...(await projectPeople(tx, project)).values()] : []
          const all = await questionsOf(tx, [interview.id])
          let room = EXPERT_INTERVIEW_LIMITS.statements - (await statementsOf(tx, [interview.id])).length
          let places = EXPERT_INTERVIEW_LIMITS.questionsInAll - all.length
          let refused = 0
          for (const [i, { id, at }] of answers.entries()) {
            const q = all.find((o) => o.id === id)
            // somebody changed it meanwhile
            if (!q || !isUnread(q) || q.answeredAt!.getTime() !== at) continue
            const { statements, knows, who, further, ...r } = read[i]!
            refused += r.refused + Math.max(0, statements.length - room)
            const kept = statements.slice(0, room).map((s, n): NewStatement => {
              const feature = s.feature === null ? null : features[s.feature]!
              return { questionId: q.id, position: q.position * STATEMENTS + n, what: s.what, documentId: feature?.id ?? null, ruleId: feature && s.rule !== null ? feature.ruleIds[s.rule]! : null, section: s.section, text: redactSecretsInText(s.text), added: s.added }
            })
            room -= kept.length
            await insertStatements(tx, interview, kept, now)
            await writeRead(tx, q.id, { knows, who, whoId: personNamed(who, people, interview.expertId) }, now)
            if (further && knows && places > 0 && mayAsk(q, all)) {
              places--
              const { question, context, example, options } = further
              await insertQuestions(tx, interview, [{ position: q.position + 1, kind: 'further', question: redactSecretsInText(question), context, example, options, documentId: q.documentId, ruleId: q.ruleId, openPointId: q.openPointId, followsId: q.id }], now)
            }
          }
          await changeInterview(tx, interview, { leftOut: refused, errorCode: null }, now)
        },
        { name: 'specs.expert_interviews.answers' },
      )
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}
