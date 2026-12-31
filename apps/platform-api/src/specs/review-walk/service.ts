/**
 * RVW-5: the open findings of a document, gone through one question at a time (docs/specs/comments.md#go-through-them-one-question-at-a-time).
 *
 * - **One walk for a document**, which everybody shares. It holds which findings, in which order; what became of each is read from its
 *   comment and its suggestions (`stepsOf`), so whatever happens elsewhere counts: an offer that was taken in the list, a resolved comment.
 *   What a person skipped is theirs alone; whom somebody asked is for everybody.
 * - **Starting** goes on with the walk, takes findings in that came since, and has an agent write the questions that are missing, all of
 *   them in one job (kind.ts). Without the agent the walk goes on: why there is none stays with the walk.
 * - **An answer** goes the way of an offered change (`takeChanges`): a suggestion that answers the finding, only where the words still
 *   stand that it was written for. A finding without a passage is answered with a comment.
 * - Text is read from the live documents outside of a transaction; one walk of a document is changed at a time (`lockWalk`).
 */
import type { OrgTx } from '@nexgile/db'
import { commentMention, COMMENT_LIMITS, isFinalAgentJobStatus, REVIEW_WALK_LIMITS, type AnsweredReviewWalk, type AnswerReviewWalkBody, type ReviewWalk, type ReviewWalkQuestion, type ReviewWalkStep, type StartReviewWalkBody, type TakenOffer } from '@nexgile/platform-client'
import type { SpecAnchor } from '@nexgile/spec-editor'
import { REVIEW_QUESTIONS_MAX } from '@nexgile/spec-model/review-questions'
import { ApiError } from '../../http/errors.ts'
import { createAgentJobWith } from '../agent-jobs/service.ts'
import { placesOf } from '../comment-kinds.ts'
import { checkBody, checkCommentRate, insertReply } from '../comments.ts'
import { takeChanges, type PickChange } from '../finding-offers.ts'
import { keepText } from '../flags/keep.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { ReviewWalkEnv } from './env.ts'
import { orderedWalk } from './order.ts'
import { oldQuestions, otherOf, passagesNow, positionsOf } from './passages.ts'
import {
  answersTo, deleteQuestions, forgetSkips, insertPass, insertWalk, lockWalk, newestWalk, openFindings, passesOf, questionsOf, REVIEW_QUESTIONS_KIND, stepsOf, threadsOf, updateWalk, writingJob,
  type StepState, type StoredQuestion, type WalkedThread, type WalkRow,
} from './store.ts'

/** Who asks, where. */
export interface WalkAsked {
  actor: SpecsChangeActor
  orgId: string
  documentId: string
}

export interface Seen {
  projectId: string
  walk: ReviewWalk
}

const about = ({ actor }: WalkAsked, name: string) => ({ userId: actor.userId, name: `specs.review_walk.${name}` })

async function projectOf(tx: OrgTx, documentId: string): Promise<string> {
  const [doc] = await tx.named('specs.review_walk.project')<{ projectId: string }>`select project_id as "projectId" from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null`
  if (!doc) throw new ApiError('not_found')
  return doc.projectId
}

/** A walk with what became of its findings, for one person. */
interface Walked {
  walk: WalkRow
  threads: Map<string, WalkedThread>
  steps: StepState[]
}

async function walked(tx: OrgTx, walk: WalkRow, userId: string): Promise<Walked> {
  const threads = await threadsOf(tx, walk.documentId, walk.threadIds)
  return { walk, threads, steps: stepsOf(walk.threadIds, threads, await answersTo(tx, walk.threadIds), await passesOf(tx, walk.id, userId)) }
}

/** What waits for an answer of somebody; without any, the walk is over. */
const GOES_ON: ReadonlySet<string> = new Set(['open', 'asked', 'skipped'])
const isFree = (step: StepState) => step.state === 'open' || step.state === 'skipped'

/** The questions of these findings that the person may read: what another place says is for those who may open it. */
export async function questionsFor(tx: OrgTx, userId: string, projectId: string, documentId: string, threads: readonly WalkedThread[]): Promise<Map<string, StoredQuestion>> {
  const questions = await questionsOf(tx, threads.map((t) => t.id))
  const elsewhere = threads.filter((t) => t.other !== null && questions.has(t.id))
  const places = await placesOf(tx, userId, elsewhere.map((t) => ({ id: t.id, projectId, documentId, other: t.other })))
  for (const { id } of elsewhere) if (places.get(id)?.readable !== true) questions.delete(id)
  return questions
}

const questionJson = (q: StoredQuestion): ReviewWalkQuestion => ({
  madeAt: q.madeAt.toISOString(),
  question: q.question,
  why: q.why,
  answers: q.answers,
  recommended: q.recommended,
  // as the anchor of a comment
  anchor: q.anchor && ({ ...q.anchor, type: 'range' } as unknown as ReviewWalkQuestion['anchor']),
})

/** Findings of the walk that the agent can be asked about and was not yet. */
const notTried = ({ walk, threads, steps }: Walked, questions: ReadonlyMap<string, unknown>) =>
  steps.filter((s) => isFree(s) && !questions.has(s.threadId) && !walk.triedIds.includes(s.threadId) && threads.get(s.threadId)!.anchor.type === 'range').map((s) => s.threadId)

async function writingOf(tx: OrgTx, { walk }: Walked, left: number): Promise<ReviewWalk['writing']> {
  const job = walk.jobId ? await writingJob(tx, walk.jobId) : null
  const none = { state: 'none' as const, jobId: walk.jobId, startedAt: job?.createdAt.toISOString() ?? null, left, problem: null }
  if (job && !isFinalAgentJobStatus(job.status)) return { ...none, state: 'writing' }
  if (walk.refusal) return { ...none, state: 'failed', problem: walk.refusal }
  if (job && job.status !== 'succeeded') return { ...none, state: 'failed', problem: { code: job.errorCode ?? 'turn_failed', reason: null } }
  // a job is deleted after 90 days
  return walk.jobId ? { ...none, state: 'done' } : none
}

/** The newest walk of the document as the person sees it. */
async function see(tx: OrgTx, { actor, documentId }: WalkAsked): Promise<Seen> {
  const projectId = await projectOf(tx, documentId)
  const open = await openFindings(tx, documentId, COMMENT_LIMITS.countedDocuments)
  const newest = await newestWalk(tx, documentId)
  if (!newest) return { projectId, walk: { id: null, startedAt: null, startedBy: null, steps: [], others: open.length, writing: { state: 'none', jobId: null, startedAt: null, left: 0, problem: null } } }
  const now = await walked(tx, newest, actor.userId)
  const free = now.steps.filter((s) => GOES_ON.has(s.state)).map((s) => now.threads.get(s.threadId)!)
  const written = await questionsOf(tx, free.map((t) => t.id))
  const questions = await questionsFor(tx, actor.userId, projectId, documentId, free)
  const there = new Set(free.map((t) => t.id))
  const steps = now.steps.map((s): ReviewWalkStep => {
    const question = questions.get(s.threadId)
    return {
      threadId: s.threadId,
      state: s.state,
      by: s.by,
      suggestionId: s.answer?.id ?? null,
      because: s.because,
      asked: s.asked,
      // an answer names only findings that still wait for one
      question: question ? questionJson({ ...question, answers: question.answers.map((a) => ({ ...a, settles: a.settles.filter((id) => there.has(id)) })) }) : null,
    }
  })
  return {
    projectId,
    walk: {
      id: newest.id,
      startedAt: newest.startedAt.toISOString(),
      startedBy: newest.startedBy || newest.startedByName ? { id: newest.startedBy, name: newest.startedByName } : null,
      steps,
      others: open.filter((t) => !newest.threadIds.includes(t.id)).length,
      writing: await writingOf(tx, now, notTried(now, written).length),
    },
  }
}

export const readWalk = (env: ReviewWalkEnv, asked: WalkAsked): Promise<Seen> => env.db.withOrg(asked.orgId, (tx) => see(tx, asked), about(asked, 'read'))

// ── starting ────────────────────────────────────────────────────────────────

/** Goes on with the walk of the document, or starts one, and has the agent write what is missing. */
export async function startWalk(env: ReviewWalkEnv, asked: WalkAsked, input: StartReviewWalkBody): Promise<Seen> {
  const { orgId, documentId, actor } = asked
  const { again = false, write = 'missing' } = input
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const walk = await newestWalk(tx, documentId)
      const threads = new Map([...(await threadsOf(tx, documentId, walk?.threadIds ?? [])).values(), ...(await openFindings(tx, documentId, REVIEW_WALK_LIMITS.steps))].filter((t) => t.status === 'open').map((t) => [t.id, t]))
      return { threads: [...threads.values()], questions: [...(await questionsOf(tx, [...threads.keys()])).values()] }
    },
    about(asked, 'found'),
  )
  const places = await positionsOf(env.readLive, orgId, documentId, found.threads)
  const placed = found.threads.filter((t) => t.anchor.type === 'range')
  const passages = await passagesNow(env.readLive, orgId, documentId, placed.map((t) => t.anchor as unknown as SpecAnchor))
  /** Their words are not in the text any more: there is nothing to ask the agent about. */
  const gone = new Set(placed.filter((_, i) => passages[i] === null).map((t) => t.id))
  const old = await oldQuestions(env.readLive, orgId, documentId, found.questions)
  const madeAt = new Map(found.questions.map((q) => [q.threadId, q.madeAt.getTime()]))

  await env.db.withOrg(
    orgId,
    async (tx) => {
      const projectId = await projectOf(tx, documentId)
      await lockWalk(tx, documentId)
      // answers to words that are not there any more: gone, unless they were written anew in this moment
      const stale = [...(await questionsOf(tx, [...old])).values()].filter((q) => q.madeAt.getTime() === madeAt.get(q.threadId)).map((q) => q.threadId)
      await deleteQuestions(tx, stale)
      const newest = await newestWalk(tx, documentId)
      const going = newest && (await walked(tx, newest, actor.userId)).steps.some((s) => GOES_ON.has(s.state)) ? newest : null
      const open = (await openFindings(tx, documentId, REVIEW_WALK_LIMITS.steps)).map((t) => t.id)
      if (!going) {
        if (open.length === 0) return
        const id = Bun.randomUUIDv7()
        await insertWalk(tx, { id, projectId, documentId, threadIds: await orderedWalk(tx, documentId, open, null, places), triedIds: open.filter((id) => gone.has(id)), startedBy: actor.userId, startedAt: new Date(env.now()) })
        return
      }
      if (again) await forgetSkips(tx, going.id, actor.userId)
      const all = [...new Set([...going.threadIds, ...open])].slice(0, REVIEW_WALK_LIMITS.steps)
      // a passage that is still there, in other words, is asked about again
      const triedIds = new Set([...going.triedIds.filter((id) => !stale.includes(id)), ...all.filter((id) => gone.has(id))])
      await updateWalk(tx, { ...going, threadIds: await orderedWalk(tx, documentId, all, going.id, places), triedIds: [...triedIds] })
    },
    about(asked, 'start'),
  )
  if (write !== 'none') await haveWritten(env, asked, write, gone)
  return readWalk(env, asked)
}

/** The agent job for the questions that are missing. What refuses it is kept in the walk, which goes on without them. */
async function haveWritten(env: ReviewWalkEnv, asked: WalkAsked, write: 'missing' | 'again', gone: ReadonlySet<string>): Promise<void> {
  const { orgId, documentId, actor } = asked
  try {
    await env.db.withOrg(
      orgId,
      async (tx) => {
        await lockWalk(tx, documentId)
        const newest = await newestWalk(tx, documentId)
        if (!newest) return
        const job = newest.jobId ? await writingJob(tx, newest.jobId) : null
        if (job && !isFinalAgentJobStatus(job.status)) return
        const now = await walked(tx, write === 'again' ? { ...newest, triedIds: newest.triedIds.filter((id) => gone.has(id)) } : newest, actor.userId)
        const threadIds = notTried(now, await questionsOf(tx, now.steps.map((s) => s.threadId))).slice(0, REVIEW_QUESTIONS_MAX)
        if (threadIds.length === 0) return newest.refusal ? updateWalk(tx, { ...newest, refusal: null }) : undefined
        const { id } = await createAgentJobWith(env.jobs(), tx, {
          projectId: newest.projectId,
          kind: REVIEW_QUESTIONS_KIND,
          documentId,
          reviewFindings: threadIds,
          requestedBy: actor.userId,
          source: 'person',
          ...(actor.meta ? { meta: actor.meta } : {}),
        })
        await updateWalk(tx, { ...now.walk, jobId: id, refusal: null })
      },
      about(asked, 'write'),
    )
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    const { reason, limitKey } = (err.details ?? {}) as { reason?: unknown; limitKey?: unknown }
    // which of the two limits of a day it is
    const why = reason ?? limitKey
    const refusal = { code: err.code, reason: typeof why === 'string' ? why.slice(0, 60) : null }
    await env.db.withOrg(
      orgId,
      async (tx) => {
        await lockWalk(tx, documentId)
        const newest = await newestWalk(tx, documentId)
        if (newest) await updateWalk(tx, { ...newest, refusal })
      },
      about(asked, 'refused'),
    )
  }
}

// ── one finding ─────────────────────────────────────────────────────────────

interface Step {
  projectId: string
  walk: WalkRow
  thread: WalkedThread
  question: StoredQuestion | null
  /** What the finding says, for an answer to one that has no question. */
  words: string
}

/** The finding of the walk that an answer, a skip or a question to somebody is about. */
async function stepOf(tx: OrgTx, { actor, documentId }: WalkAsked, threadId: string): Promise<Step> {
  const projectId = await projectOf(tx, documentId)
  const walk = await newestWalk(tx, documentId)
  const thread = walk?.threadIds.includes(threadId) ? (await threadsOf(tx, documentId, [threadId])).get(threadId) : undefined
  if (!walk || !thread) throw new ApiError('not_found')
  const [first] = await tx.named('specs.review_walk.words')<{ body: string }>`
    select left(body, 1000) as body from spec_comments where org_id = ${tx.orgId} and thread_id = ${threadId} and deleted_at is null order by seq limit 1`
  return { projectId, walk, thread, question: (await questionsFor(tx, actor.userId, projectId, documentId, [thread])).get(threadId) ?? null, words: first?.body ?? '' }
}

const oneLine = (text: string, max: number) => {
  const chars = [...text.replace(/\s+/g, ' ').trim()]
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('')}…`
}
const refused = (threadId: string, reason: NonNullable<TakenOffer['reason']>): TakenOffer => ({ threadId, state: 'refused', reason, suggestionId: null, documentId: null })

/** Takes one of the agent's answers, or the person's own words. */
export async function answerStep(env: ReviewWalkEnv, asked: WalkAsked, input: AnswerReviewWalkBody): Promise<Seen & { item: AnsweredReviewWalk['item'] }> {
  const step = await env.db.withOrg(asked.orgId, (tx) => stepOf(tx, asked, input.threadId), about(asked, 'step'))
  const taken = input.answer ? await takeAnswer(env, asked, step, input.answer, input.accept ?? false) : null
  // the comment says that the text stays, as it says what a person answered in words of their own
  const item = taken ? (taken.state === 'kept' ? null : taken) : await sayInOwnWords(env, asked, step, input.own!, input.accept ?? false)
  return { ...(await readWalk(env, asked)), item }
}

/**
 * Puts one of the answers of a question into the text, or keeps the text (SOU-2, flags/keep.ts). `kept` when it stays; refused when the answers
 * are others by now than the person saw. `reason`: why, in the words of the person.
 */
export async function takeAnswer(
  env: ReviewWalkEnv,
  { actor, orgId, documentId }: WalkAsked,
  { thread, question }: Pick<Step, 'thread' | 'question'>,
  { madeAt, n }: { madeAt: string; n: number },
  accept: boolean,
  reason?: string,
): Promise<TakenOffer | { threadId: string; state: 'kept' }> {
  const answer = question?.answers[n]
  // the answers are others than the person saw
  if (!question || !answer || question.madeAt.toISOString() !== madeAt) return refused(thread.id, thread.status === 'open' ? 'rewritten' : 'settled')
  const { side, change } = answer
  if (change === 'keep') {
    const kept = await keepText(env, actor, orgId, { documentId, threadId: thread.id }, { answer: answer.title, reason })
    return kept.state === 'kept' ? { threadId: thread.id, state: 'kept' } : refused(thread.id, kept.reason)
  }
  const place = side === 'here' ? { documentId, anchor: question.anchor } : { documentId: otherOf(thread)?.documentId, anchor: question.otherAnchor }
  const pick: PickChange = () => {
    if (!place.documentId || !place.anchor) return 'no_offer'
    const details = { agentRunId: question.jobId ?? undefined, model: question.model?.slice(0, 100), answerTo: question.question, answer: answer.title, because: reason ?? (answer.pro || undefined) }
    return { offer: { change, text: answer.text }, documentId: place.documentId, anchor: place.anchor, by: { source: 'agent', sourceDetails: details }, isRewritten: false, settles: answer.settles }
  }
  const isThis = (there: { answerTo: string | null; answer: string | null }) => there.answerTo === question.question && there.answer === answer.title
  const [item] = await takeChanges(env.suggestions, actor, orgId, documentId, new Map([[thread.id, pick]]), { side, accept, isThis })
  return item!
}

async function sayInOwnWords(env: ReviewWalkEnv, asked: WalkAsked, step: Step, own: { text: string; change: 'insert' | 'replace' }, accept: boolean): Promise<TakenOffer | null> {
  const { actor, orgId, documentId } = asked
  const { thread, question } = step
  const text = own.text.trim()
  const [anchor = null] = thread.anchor.type === 'range' ? await passagesNow(env.readLive, orgId, documentId, [thread.anchor as unknown as SpecAnchor]) : []
  if (!anchor) return sayInAComment(env, asked, step, text)
  const answerTo = question?.question ?? (oneLine(step.words, REVIEW_WALK_LIMITS.questionChars) || '…')
  const pick: PickChange = () => ({
    offer: { change: own.change, text: own.change === 'insert' && /^[\p{L}\p{N}("'„“«]/u.test(text) ? ` ${text}` : text },
    documentId,
    anchor,
    by: { source: actor.source, sourceDetails: { answerTo } },
    isRewritten: false,
  })
  const [item] = await takeChanges(env.suggestions, actor, orgId, documentId, new Map([[thread.id, pick]]), { side: 'here', accept, isThis: () => false })
  return item!
}

/** The answer to a finding on the whole document, or on words that are gone: there is no place where it could go in. */
async function sayInAComment(env: ReviewWalkEnv, asked: WalkAsked, { walk, thread }: Step, text: string): Promise<TakenOffer | null> {
  if (thread.status === 'resolved') return refused(thread.id, 'settled')
  await writeInThread(env, asked, walk, thread.id, text, { kind: 'answered' })
  return null
}

/** A comment under the finding and what it is for the walk, both or none. */
async function writeInThread(env: ReviewWalkEnv, asked: WalkAsked, walk: WalkRow, threadId: string, body: string, pass: { kind: 'answered' } | { kind: 'asked'; askedUserId: string }): Promise<void> {
  const { actor, orgId } = asked
  const mentions = checkBody(env.comments, body, { thread_id: threadId })
  await checkCommentRate(env.comments, actor)
  await env.db.withOrg(
    orgId,
    async (tx) => {
      await insertReply(env.comments, tx, actor, threadId, { body, mentions, reopen: undefined })
      await insertPass(tx, walk, { threadId, userId: actor.userId, at: new Date(env.now()), ...pass })
    },
    about(asked, pass.kind),
  )
  env.comments.metrics.created.inc({ source: actor.source })
}

/** The person has no answer now: it comes back when they go through the skipped ones. */
export async function skipStep(env: ReviewWalkEnv, asked: WalkAsked, threadId: string): Promise<Seen> {
  const { orgId, actor } = asked
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const { walk } = await stepOf(tx, asked, threadId)
      await insertPass(tx, walk, { threadId, userId: actor.userId, kind: 'skipped', at: new Date(env.now()) })
      return see(tx, asked)
    },
    about(asked, 'skip'),
  )
}

/** Somebody else is asked where the finding stands, with the question and its answers, and is told as by any mention. */
export async function askAboutStep(env: ReviewWalkEnv, asked: WalkAsked, input: { threadId: string; userId: string; note?: string | undefined }): Promise<Seen> {
  const { orgId } = asked
  const { step, name } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const [person] = await tx.named('specs.review_walk.asked_person')<{ name: string }>`
        select left(u.display_name, 200) as name from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and m.user_id = ${input.userId}`
      return { step: await stepOf(tx, asked, input.threadId), name: person?.name ?? null }
    },
    about(asked, 'step'),
  )
  // the same answer as for somebody who may not read the document
  if (name === null) throw new ApiError('mention_not_member', undefined, { details: { userIds: [input.userId] } })
  if (step.thread.status === 'resolved') return readWalk(env, asked)
  const { question, walk, thread } = step
  const said = [`${commentMention(input.userId, name)} ${question?.question ?? ''}`.trim(), ...(question ? [question.answers.map((a) => `- ${a.title}`).join('\n')] : []), ...(input.note?.trim() ? [input.note.trim()] : [])]
  await writeInThread(env, asked, walk, thread.id, said.join('\n\n'), { kind: 'asked', askedUserId: input.userId })
  return readWalk(env, asked)
}
