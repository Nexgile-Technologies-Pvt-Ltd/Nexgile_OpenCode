/**
 * RVW-5: the agent job `review_questions`: an agent writes a question with two or three answers for each open finding of a document, all
 * at once, so that each next card is there when it is needed (docs/specs/comments.md#go-through-them-one-question-at-a-time).
 *
 * - Only `startWalk` (service.ts) creates it; SAG-01's create route does not list the kind. The agent reads the document, the findings and,
 *   with the Specs tools, what it needs of the project, as the person who started.
 * - It changes nothing and decides nothing: what it writes are rows of `spec_review_questions`. A change of it becomes a suggestion only
 *   when a person takes that answer.
 * - A finding whose words were changed since the review is asked about as the text is now. One without a passage (a comment on the whole
 *   document, or words that are gone) is left to the person's own words.
 * - A question that cannot be used is left out and the others stay. A change that holds what looks like a credential is no answer.
 */
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { OrgTx } from '@nexgile/db'
import { COMMENT_LIMITS, REVIEW_WALK_LIMITS, type FindingKind, type ReviewWalkAnswer } from '@nexgile/platform-client'
import type { SpecAnchor } from '@nexgile/spec-editor'
import { buildReviewQuestionsPrompt, parseReviewQuestionsReply, REVIEW_ANSWERS, REVIEW_QUESTIONS_MAX, type QuestionedFinding, type ReviewQuestion } from '@nexgile/spec-model/review-questions'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { languageToWrite } from '../agent-language.ts'
import { AgentJobTargetGone, invalidTarget } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import { authorizeSpecs } from '../authz.ts'
import { placesOf } from '../comment-kinds.ts'
import { projectWritingStandard } from '../templates.ts'
import type { ReviewWalkEnv } from './env.ts'
import { orderedWalk } from './order.ts'
import { otherOf, passagesNow, positionsOf } from './passages.ts'
import { lockWalk, newestWalk, REVIEW_QUESTIONS_KIND, threadsOf, updateWalk, writeQuestion, type StoredQuestion, type WalkedThread } from './store.ts'

/** Comments under a finding that the prompt shows. */
const REPLIES = 5

/** What `onResult` needs from the time the prompt was made: the findings by their number, with their passages of then. */
interface QuestionsContext {
  asked: { threadId: string; finding: QuestionedFinding; anchor: SpecAnchor; otherAnchor: SpecAnchor | null }[]
}

const threadsOfJob = (result: Record<string, unknown> | null): string[] => (Array.isArray(result?.threads) ? result.threads.filter((id): id is string => typeof id === 'string') : [])

interface Said {
  threadId: string
  by: string | null
  body: string
}

/** What was written on each finding, the finding itself first. */
async function wordsOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, Said[]>> {
  const rows = await tx.named('specs.review_walk.comments')<Said>`
    select c.thread_id as "threadId", left(u.display_name, 200) as by, c.body
    from spec_comments c left join users u on u.id = c.author_user_id
    where c.org_id = ${tx.orgId} and c.thread_id = any(${`{${ids.join(',')}}`}::uuid[]) and c.deleted_at is null order by c.seq`
  const out = new Map<string, Said[]>()
  for (const row of rows) out.set(row.threadId, [...(out.get(row.threadId) ?? []), row])
  return out
}

const isClean = (text: string) => redactSecretsInText(text) === text

function refusedText(err: unknown): null {
  if (err instanceof ApiError && err.code === 'personal_data_refused') return null
  throw err
}

/**
 * The question as it is kept: without the answers that hold what looks like a credential, and with personal data as the organisation lets a
 * comment hold it (DSI-6); a change with a mask in it is no answer. Null when fewer answers are left than one chooses from.
 */
async function keptQuestion(tx: OrgTx, q: ReviewQuestion, idOf: (n: number) => string | undefined): Promise<Pick<StoredQuestion, 'question' | 'why' | 'answers' | 'recommended'> | null> {
  if (!isClean(q.question)) return null
  const L = REVIEW_WALK_LIMITS
  const answers: ReviewWalkAnswer[] = []
  let recommended: number | null = null
  try {
    for (const [i, { title, pro, con, change, settles }] of q.answers.entries()) {
      if (![title, pro, con, change.text].every(isClean) || (await enforceText(tx, change.text, COMMENT_LIMITS.offerChars).catch(refusedText)) !== change.text) continue
      if (i === q.recommended) recommended = answers.length
      const said = { title: await enforceText(tx, title, L.titleChars), pro: await enforceText(tx, pro, L.sideChars), con: await enforceText(tx, con, L.sideChars) }
      answers.push({ ...said, side: change.side, change: change.change, text: change.text, settles: settles.flatMap((n) => idOf(n) ?? []) })
    }
    if (answers.length < REVIEW_ANSWERS.min) return null
    return { question: await enforceText(tx, q.question, L.questionChars), why: isClean(q.why) ? await enforceText(tx, q.why, L.whyChars) : '', answers, recommended }
  } catch (err) {
    return refusedText(err)
  }
}

export function reviewQuestionsKind(envOf: () => ReviewWalkEnv): AgentJobKind {
  return {
    kind: REVIEW_QUESTIONS_KIND,
    automatable: false,
    // TRC-9: everybody of the project reads the cards
    openFilesOnly: true,

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'workItemIds', 'sources'])
      if (!input.reviewFindings || !input.documentId) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.suggest', { projectId: input.projectId })
      const [doc] = await tx.named('specs.review_walk.document')<{ id: string; specId: string | null; revision: number }>`
        select id, spec_id as "specId", revision::float8 as revision from spec_documents where org_id = ${tx.orgId} and id = ${input.documentId} and project_id = ${input.projectId} and deleted_at is null`
      if (!doc) throw invalidTarget('document_not_in_project', 'documentId is not a document of this project.')
      const threads = input.reviewFindings.slice(0, REVIEW_QUESTIONS_MAX)
      return { specId: doc.specId, documentId: doc.id, target: null, baseVersions: [{ documentId: doc.id, revision: doc.revision }], result: { kind: REVIEW_QUESTIONS_KIND, threads, counts: { findings: threads.length } } }
    },

    async buildRequest(tx, job, ctx) {
      const env = envOf()
      const { documentId, requestedBy, projectId } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      const [doc] = documentId
        ? await tx.named('specs.review_walk.text')<{ title: string; markdown: string }>`
            select left(case when s.id is null then d.title else s.title || ': ' || d.title end, 400) as title, d.markdown from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
            where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null and s.deleted_at is null`
        : []
      if (!documentId || !doc) throw new AgentJobTargetGone('document_deleted')
      const ids = threadsOfJob(job.result)
      const threads = await threadsOf(tx, documentId, ids)
      const open = ids.flatMap((id) => { const t = threads.get(id); return t?.status === 'open' && t.kind !== null ? [t as WalkedThread & { kind: FindingKind }] : [] })
      const words = await wordsOf(tx, open.map((t) => t.id))
      const places = await placesOf(tx, requestedBy, open.map((t) => ({ id: t.id, projectId, documentId, other: t.other })))
      const { language } = await projectWritingStandard(tx, projectId)
      const context: QuestionsContext = { asked: [] }
      return {
        prompt: '',
        context,
        noFiles: true,
        ...(ctx.specsTools ? { specsTools: true } : {}),
        // the text as people see it now, which is read outside of the transaction
        async prepare() {
          const placed = open.flatMap((t) => (t.anchor.type === 'range' ? [t] : []))
          const here = await passagesNow(env.readLive, job.orgId, documentId, placed.map((t) => t.anchor as unknown as SpecAnchor))
          const asked: QuestionsContext['asked'] = []
          for (const [i, t] of placed.entries()) {
            const anchor = here[i]
            if (!anchor) continue
            const place = places.get(t.id)
            const there = place?.readable === true && place.type === 'document' ? otherOf(t) : null
            const [otherAnchor = null] = there ? await passagesNow(env.readLive, job.orgId, there.documentId, [there.anchor]) : []
            const [first, ...replies] = words.get(t.id) ?? []
            asked.push({
              threadId: t.id,
              anchor,
              otherAnchor,
              finding: {
                kind: t.kind,
                passage: anchor.quote.exact,
                text: first?.body ?? '',
                replies: replies.slice(-REPLIES).map((r) => ({ by: r.by ?? 'somebody', text: r.body })),
                // an offer that was made for other words fits no more
                offer: anchor === (t.anchor as unknown as SpecAnchor) ? t.offer : null,
                other: place?.readable ? { name: place.name, words: otherAnchor?.quote.exact ?? place.quote, canChange: otherAnchor !== null } : null,
              },
            })
          }
          if (asked.length === 0) throw new AgentJobTargetGone('no_open_finding')
          context.asked = asked
          return buildReviewQuestionsPrompt({ title: doc.title, markdown: doc.markdown, findings: asked.map((a) => a.finding), language: languageToWrite(doc.markdown, language), tools: ctx.specsTools ?? undefined })
        },
      }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const { asked } = raw as QuestionsContext
      const { orgId, projectId, documentId, requestedBy, specId } = job
      if (!documentId || !requestedBy) return { error: 'target_gone', detail: documentId ? 'requester_deleted' : 'document_deleted' }
      const answer = parseReviewQuestionsReply(result.reply, asked.map((a) => a.finding))
      if (!answer) return { error: 'no_verdict', detail: 'no_questions_block' }
      const idOf = (n: number) => asked[n - 1]?.threadId
      const madeAt = new Date(env.now())
      const about = { userId: requestedBy, name: 'specs.review_walk.questions' }
      const { questions, walked } = await env.db.withOrg(
        orgId,
        async (tx) => {
          const questions: StoredQuestion[] = []
          for (const [i, a] of asked.entries()) {
            const q = answer.get(i + 1)
            const kept = q && (await keptQuestion(tx, q, idOf))
            if (kept) questions.push({ ...kept, threadId: a.threadId, afterIds: q.after.flatMap((n) => idOf(n) ?? []), anchor: a.anchor, otherAnchor: a.otherAnchor, jobId: job.id, model: result.usage.model?.slice(0, 200) ?? null, madeAt })
          }
          return { questions, walked: await threadsOf(tx, documentId, (await newestWalk(tx, documentId))?.threadIds ?? []) }
        },
        about,
      )
      await saveReport(jobs, job, (r) => ({ ...r, counts: { findings: asked.length, questions: questions.length } }))
      // one that wrote no question at all is a failure that the person can repeat
      if (questions.length === 0) return { error: 'no_verdict', detail: 'no_usable_question' }
      const places = await positionsOf(env.readLive, orgId, documentId, [...walked.values()])
      await env.db.withOrg(
        orgId,
        async (tx) => {
          await lockWalk(tx, documentId)
          for (const q of questions) await writeQuestion(tx, documentId, q)
          const walk = await newestWalk(tx, documentId)
          if (!walk) return
          const tried = threadsOfJob(job.result).filter((id) => walk.threadIds.includes(id))
          await updateWalk(tx, { ...walk, threadIds: await orderedWalk(tx, documentId, walk.threadIds, walk.id, places), triedIds: [...new Set([...walk.triedIds, ...tried])] })
        },
        about,
      )
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}
