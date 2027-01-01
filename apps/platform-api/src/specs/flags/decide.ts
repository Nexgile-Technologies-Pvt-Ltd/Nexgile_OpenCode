/**
 * SOU-2: deciding a flag (`specs.flags.decide`, docs/specs/comments.md#flags): one of its answers, taken by a person.
 *
 * - An answer that changes the text goes the way of every offered change (`takeAnswer`, `takeChanges`): a suggestion that settles the flag, accepted at
 *   once where the person may. The reason they give stands under the flag, and with the suggestion.
 * - An answer that keeps the text resolves the flag (keep.ts).
 * - The same difference on other pages (`also`) is decided the same way: each of those flags has answers of its own, written for its own
 *   words, and the one that says the same is taken (`sameAnswer`). A flag without such an answer stays open.
 * - Only what the person may open is decided: a flag whose other place is not theirs to open has no answers for them.
 */
import type { DecideFlagBody, DecidedFlag, ReviewWalkAnswer, TakenOffer } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { wordOverlap, wordsOf } from '@nexgile/spec-model'
import { ApiError } from '../../http/errors.ts'
import { documentActions } from '../authz.ts'
import type { ReviewWalkEnv } from '../review-walk/env.ts'
import { questionsFor, takeAnswer, type WalkAsked } from '../review-walk/service.ts'
import { threadsOf, type StoredQuestion, type WalkedThread } from '../review-walk/store.ts'
import { say } from './keep.ts'

interface Flag {
  documentId: string
  thread: WalkedThread
  question: StoredQuestion | null
}

/** The flag with the answers that the person may read; null for a comment that is not there, or not a flag. */
async function readFlag(tx: OrgTx, userId: string, documentId: string, threadId: string): Promise<Flag | null> {
  const [doc] = await tx.named('specs.flags.of')<{ projectId: string }>`
    select t.project_id as "projectId" from spec_comment_threads t where t.org_id = ${tx.orgId} and t.id = ${threadId} and t.document_id = ${documentId} and t.flag is not null`
  const thread = doc ? (await threadsOf(tx, documentId, [threadId])).get(threadId) : undefined
  if (!doc || !thread) return null
  return { documentId, thread, question: (await questionsFor(tx, userId, doc.projectId, documentId, [thread])).get(threadId) ?? null }
}

type Comparable = Pick<ReviewWalkAnswer, 'side' | 'change' | 'title' | 'text'>

/** The answer among `answers` that says the same as `taken`: the same change of the same side, with the same words or nearly. */
export function sameAnswer(taken: Comparable, answers: readonly Comparable[]): number {
  const words = wordsOf(taken.title)
  const alike = answers.map((a, n) => ({ n, a, is: a.side === taken.side && (a.change === 'keep') === (taken.change === 'keep') }))
    .filter((x) => x.is)
    .map(({ n, a }) => ({ n, score: a.title === taken.title ? 2 : wordOverlap(wordsOf(a.title), words) + (taken.text !== '' && a.text.trim() === taken.text.trim() ? 1 : 0) }))
    .toSorted((a, b) => b.score - a.score)
  const [best, second] = alike
  return best && best.score >= SAME_ANSWER && best.score > (second?.score ?? 0) ? best.n : -1
}
/** How alike the titles of two answers are that say the same. */
const SAME_ANSWER = 0.6

const refused = (threadId: string, reason: DecidedFlag['reason']): DecidedFlag => ({ threadId, state: 'refused', reason, suggestionId: null, documentId: null })
const decided = (item: TakenOffer | { threadId: string; state: 'kept' }): DecidedFlag => (item.state === 'kept' ? { threadId: item.threadId, state: 'kept', reason: null, suggestionId: null, documentId: null } : item)

export async function decideFlag(env: ReviewWalkEnv, asked: WalkAsked, threadId: string, body: DecideFlagBody): Promise<DecidedFlag[]> {
  const { actor, orgId } = asked
  const { madeAt, n, accept = false, reason } = body
  const about = { userId: actor.userId, name: 'specs.flags.decide' }
  const flag = await env.db.withOrg(orgId, (tx) => readFlag(tx, actor.userId, asked.documentId, threadId), about)
  if (!flag) throw new ApiError('not_found')
  const taken = flag.question?.madeAt.toISOString() === madeAt ? flag.question.answers[n] : undefined
  const items = [await take(env, asked, flag, { madeAt, n }, accept, reason)]
  // what was not decided here is not decided on another page either
  if (!taken || items[0]!.state === 'refused') return items
  for (const id of [...new Set(body.also ?? [])]) {
    if (id === threadId) continue
    const other = await env.db.withOrg(orgId, (tx) => alsoFlag(tx, asked, threadId, id), about)
    const at = other?.question ? sameAnswer(taken, other.question.answers) : -1
    if (!other) items.push(refused(id, 'gone'))
    else if (at < 0) items.push(refused(id, 'no_such_answer'))
    else items.push(await take(env, { ...asked, documentId: other.documentId }, other, { madeAt: other.question!.madeAt.toISOString(), n: at }, accept, reason))
  }
  return items
}

/** A flag of `also`: one of the same project that rests on the same words, in a document where the person may suggest. */
async function alsoFlag(tx: OrgTx, { actor }: WalkAsked, threadId: string, id: string): Promise<Flag | null> {
  const [row] = await tx.named('specs.flags.also')<{ documentId: string }>`
    select o.document_id as "documentId" from spec_comment_threads t join spec_comment_threads o on o.org_id = t.org_id and o.project_id = t.project_id and o.flag_place = t.flag_place
    join spec_documents d on d.org_id = o.org_id and d.id = o.document_id and d.deleted_at is null
    where t.org_id = ${tx.orgId} and t.id = ${threadId} and o.id = ${id} and o.flag is not null`
  if (!row || !(await documentActions(tx, actor, row.documentId)).includes('document.suggest')) return null
  return readFlag(tx, actor.userId, row.documentId, id)
}

async function take(env: ReviewWalkEnv, asked: WalkAsked, flag: Flag, answer: { madeAt: string; n: number }, accept: boolean, reason: string | undefined): Promise<DecidedFlag> {
  const item = decided(await takeAnswer(env, asked, flag, answer, accept, reason))
  // a kept text has its reason with it
  if (reason && (item.state === 'accepted' || item.state === 'waits')) await say(env, asked.actor, asked.orgId, flag.thread.id, reason)
  return item
}
