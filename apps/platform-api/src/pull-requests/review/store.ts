/** The reviews that people write here, in the database (PRQ-5; the migration `pull_request_own_reviews` says what the rows mean). */
import type { OrgTx } from '@nexgile/db'
import type { PullRequestDecision, PullRequestPlace, PullRequestSendProblem } from '@nexgile/platform-client'
import { textArray } from '../../modules/directory/store.ts'
import { kept } from '../store.ts'

export interface ReviewRow {
  id: string
  pullRequestId: string
  userId: string
  body: string
  version: number
  state: 'writing' | 'waiting' | 'sending' | 'sent' | 'stopped'
  decision: PullRequestDecision | null
  asPerson: boolean | null
  headSha: string | null
  problem: PullRequestSendProblem | null
  part: 'comment' | 'body' | 'decision' | null
  words: string | null
  total: number
  there: number
  bodyTriedAt: Date | null
  decisionTriedAt: Date | null
  tries: number
  heldUntil: Date | null
  askedAt: Date | null
  doneAt: Date | null
}

export interface DraftRow {
  id: string
  /** Null: an answer. */
  place: PullRequestPlace | null
  print: string | null
  replyTo: string | null
  headSha: string
  body: string
  version: number
  words: string | null
  triedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

/** Whose, and of which pull request. */
export interface Mine {
  pullRequestId: string
  userId: string
}

const reviewColumns = (tx: OrgTx) => tx.fragment`
  id, pull_request_id as "pullRequestId", user_id as "userId", body, version, state, decision, as_person as "asPerson", head_sha as "headSha", problem, part, words, total, there,
  body_tried_at as "bodyTriedAt", decision_tried_at as "decisionTriedAt", tries, held_until as "heldUntil", asked_at as "askedAt", done_at as "doneAt"`
const draftColumns = (tx: OrgTx) => tx.fragment`
  id, case when path is null then null else json_build_object('path', path, 'side', side, 'from', line_from, 'to', line_to) end as place, print, reply_to as "replyTo", head_sha as "headSha", body, version, words,
  tried_at as "triedAt", created_at as "createdAt", updated_at as "updatedAt"`

const isMine = (tx: OrgTx, { pullRequestId, userId }: Mine) => tx.fragment`org_id = ${tx.orgId} and pull_request_id = ${pullRequestId} and user_id = ${userId}`

export async function reviewOf(tx: OrgTx, mine: Mine, isLocked = false): Promise<ReviewRow | null> {
  const [row] = await tx.named('pull_requests.review')<ReviewRow>`select ${reviewColumns(tx)} from pull_request_own_reviews where ${isMine(tx, mine)} ${isLocked ? tx.fragment`for update` : tx.fragment``}`
  return row ? { ...row } : null
}

/** In the order in which they were written. */
export async function draftsOf(tx: OrgTx, mine: Mine): Promise<DraftRow[]> {
  const rows = await tx.named('pull_requests.drafts')<DraftRow>`select ${draftColumns(tx)} from pull_request_drafts where ${isMine(tx, mine)} order by created_at, id`
  return rows.map((r) => ({ ...r }))
}

/** The row that everything of a review hangs on, locked until the transaction ends: two tabs of one person come one after the other. */
export async function lockReview(tx: OrgTx, mine: Mine, at: Date): Promise<ReviewRow> {
  await tx.named('pull_requests.review_begin')`
    insert into pull_request_own_reviews (id, org_id, pull_request_id, user_id, updated_at) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${mine.pullRequestId}, ${mine.userId}, ${at}) on conflict do nothing`
  return (await reviewOf(tx, mine, true))!
}

export async function saveBody(tx: OrgTx, id: string, body: string, at: Date): Promise<number> {
  const [row] = await tx.named('pull_requests.review_body')<{ version: number }>`
    update pull_request_own_reviews set body = ${kept(body, 20_000)}, version = version + 1, body_tried_at = null, updated_at = ${at} where org_id = ${tx.orgId} and id = ${id} returning version`
  return row!.version
}

/** Null: this id is somebody else's, or of another pull request. */
export async function addDraft(tx: OrgTx, mine: Mine, draft: Pick<DraftRow, 'id' | 'place' | 'print' | 'replyTo' | 'headSha' | 'body'>, at: Date): Promise<DraftRow | null> {
  const { id, place, print, replyTo, headSha, body } = draft
  await tx.named('pull_requests.draft_add')`
    insert into pull_request_drafts (id, org_id, pull_request_id, user_id, path, side, line_from, line_to, print, reply_to, head_sha, body, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${mine.pullRequestId}, ${mine.userId}, ${place?.path ?? null}, ${place?.side ?? null}, ${place?.from ?? null}, ${place?.to ?? null}, ${print}, ${replyTo}, ${headSha}, ${kept(body, 20_000)}, ${at}, ${at})
    on conflict (id) do nothing`
  return draftOf(tx, mine, id)
}
export async function draftOf(tx: OrgTx, mine: Mine, id: string): Promise<DraftRow | null> {
  const [row] = await tx.named('pull_requests.draft')<DraftRow>`select ${draftColumns(tx)} from pull_request_drafts where ${isMine(tx, mine)} and id = ${id}`
  return row ? { ...row } : null
}

export async function changeDraft(tx: OrgTx, mine: Mine, id: string, body: string, at: Date): Promise<number> {
  const [row] = await tx.named('pull_requests.draft_change')<{ version: number }>`
    update pull_request_drafts set body = ${kept(body, 20_000)}, version = version + 1, words = null, tried_at = null, updated_at = ${at} where ${isMine(tx, mine)} and id = ${id} returning version`
  return row!.version
}
export async function deleteDraft(tx: OrgTx, mine: Mine, id: string): Promise<boolean> {
  const { count = 0 } = await tx.named('pull_requests.draft_delete')`delete from pull_request_drafts where ${isMine(tx, mine)} and id = ${id}`
  return count > 0
}

// ── sending ──────────────────────────────────────────────────────────────────

/** It waits for the job. What was tried before stays noted, so that nothing is written twice. */
export async function orderReview(tx: OrgTx, id: string, o: { decision: PullRequestDecision; asPerson: boolean; head: string; total: number }, at: Date): Promise<ReviewRow> {
  const [row] = await tx.named('pull_requests.review_order')<ReviewRow>`
    update pull_request_own_reviews set state = 'waiting', decision = ${o.decision}, as_person = ${o.asPerson}, head_sha = ${o.head}, total = ${o.total}, there = 0, problem = null, part = null, words = null, tries = 0,
      held_until = null, asked_at = ${at}, done_at = null, updated_at = ${at}, decision_tried_at = case when decision = ${o.decision} and as_person = ${o.asPerson} then decision_tried_at else null end
    where org_id = ${tx.orgId} and id = ${id} returning ${reviewColumns(tx)}`
  return { ...row! }
}

export interface HeldReview extends ReviewRow {
  decision: PullRequestDecision
  asPerson: boolean
  headSha: string
  repositoryId: string
  number: number
}

/** Takes it for this program; null: it is over, or another one has it. */
export async function holdReview(tx: OrgTx, id: string, at: Date, until: Date): Promise<HeldReview | null> {
  const [row] = await tx.named('pull_requests.review_hold')<HeldReview>`
    with held as (
      update pull_request_own_reviews set state = 'sending', held_until = ${until}, tries = tries + 1
      where org_id = ${tx.orgId} and id = ${id} and (state = 'waiting' or (state = 'sending' and held_until < ${at})) returning ${reviewColumns(tx)}
    ) select h.*, p.repository_id as "repositoryId", p.number from held h join pull_requests p on p.org_id = ${tx.orgId} and p.id = h."pullRequestId"`
  return row ? { ...row } : null
}

/** Whoever holds it: the try tells programs apart. */
export type Hold = Pick<HeldReview, 'id' | 'tries' | 'pullRequestId' | 'userId'>
const isHeld = (tx: OrgTx, { id, tries }: Hold) => tx.fragment`org_id = ${tx.orgId} and id = ${id} and state = 'sending' and tries = ${tries}`

/** Another program has it by now. */
export class NotHeld extends Error {
  override readonly name = 'NotHeld'
}

interface Parts {
  comments: readonly string[]
  body: boolean
  decision: boolean
}

/** These go to the host in this moment. */
export async function noteTries(tx: OrgTx, held: Hold, { comments, body, decision }: Parts, at: Date, until: Date): Promise<void> {
  const noted = await tx.named('pull_requests.review_tries')`
    update pull_request_own_reviews set held_until = ${until}, body_tried_at = case when ${body} then ${at}::timestamptz else body_tried_at end, decision_tried_at = case when ${decision} then ${at}::timestamptz else decision_tried_at end
    where ${isHeld(tx, held)}`
  if (noted.count === 0) throw new NotHeld()
  if (comments.length > 0) await tx.named('pull_requests.review_tries')`update pull_request_drafts set tried_at = ${at}, words = null where ${isMine(tx, held)} and id = any(${textArray([...comments])}::uuid[])`
}

/** These are taken away from the host again: they are here as before, and so whoever goes on looks whether they still stand there. */
export async function noteGone(tx: OrgTx, held: Hold, drafts: readonly DraftRow[], at: Date, until: Date): Promise<void> {
  let back = 0
  for (const d of drafts) {
    const { count = 0 } = await tx.named('pull_requests.draft_back')`
      insert into pull_request_drafts (id, org_id, pull_request_id, user_id, path, side, line_from, line_to, print, reply_to, head_sha, body, version, tried_at, created_at, updated_at)
      values (${d.id}, ${tx.orgId}, ${held.pullRequestId}, ${held.userId}, ${d.place?.path ?? null}, ${d.place?.side ?? null}, ${d.place?.from ?? null}, ${d.place?.to ?? null}, ${d.print}, ${d.replyTo}, ${d.headSha}, ${d.body}, ${d.version}, ${at},
        ${d.createdAt}, ${d.updatedAt}) on conflict (id) do nothing`
    back += count
  }
  const noted = await tx.named('pull_requests.review_back')`update pull_request_own_reviews set held_until = ${until}, there = greatest(there - ${back}, 0) where ${isHeld(tx, held)}`
  if (noted.count === 0) throw new NotHeld()
}

/** These stand at the host: they are not here any more. */
export async function noteStands(tx: OrgTx, held: Hold, { comments, body }: Pick<Parts, 'comments' | 'body'>, until: Date): Promise<void> {
  const noted = await tx.named('pull_requests.review_stands')`
    update pull_request_own_reviews set held_until = ${until}, there = there + ${comments.length}, body = case when ${body} then '' else body end, version = version + ${body ? 1 : 0}, body_tried_at = case when ${body} then null else body_tried_at end
    where ${isHeld(tx, held)}`
  if (noted.count === 0) throw new NotHeld()
  if (comments.length > 0) await tx.named('pull_requests.review_stands')`delete from pull_request_drafts where ${isMine(tx, held)} and id = any(${textArray([...comments])}::uuid[])`
}

export interface Stopped {
  problem: PullRequestSendProblem
  part: ReviewRow['part']
  words: string | null
  /** The comment that the host refused. */
  draftId: string | null
}

/** The whole of it is there. Answers how many comments it had; null: another program has it. */
export async function endReview(tx: OrgTx, held: Hold, at: Date): Promise<number | null> {
  const [done] = await tx.named('pull_requests.review_end')<{ there: number }>`
    update pull_request_own_reviews set state = 'sent', held_until = null, body = '', version = version + 1, body_tried_at = null, decision_tried_at = null, done_at = ${at}, updated_at = ${at} where ${isHeld(tx, held)} returning there`
  return done?.there ?? null
}

/** What stands at the host is there, and the rest stays here. */
export async function stopReview(tx: OrgTx, held: Hold, { problem, part, words, draftId }: Stopped, at: Date): Promise<number | null> {
  const said = words === null ? null : kept(words, 1_000) || null
  const [done] = await tx.named('pull_requests.review_stop')<{ there: number }>`
    update pull_request_own_reviews set state = 'stopped', held_until = null, problem = ${problem}, part = ${part}, words = ${said}, done_at = ${at}, updated_at = ${at} where ${isHeld(tx, held)} returning there`
  if (done && draftId && said) await tx.named('pull_requests.review_stop')`update pull_request_drafts set words = ${said} where ${isMine(tx, held)} and id = ${draftId}`
  return done?.there ?? null
}

/** When somebody last wrote at the host from here. */
export async function lastSentAt(tx: OrgTx, pullRequestId: string): Promise<Date | null> {
  const [row] = await tx.named('pull_requests.last_sent')<{ at: Date | null }>`select max(done_at) as at from pull_request_own_reviews where org_id = ${tx.orgId} and pull_request_id = ${pullRequestId}`
  return row?.at ?? null
}

/** It waits for its next try. */
export async function letReviewGo(tx: OrgTx, held: Hold): Promise<void> {
  await tx.named('pull_requests.review_let_go')`update pull_request_own_reviews set state = 'waiting', held_until = null where ${isHeld(tx, held)}`
}

// ── repairs ──────────────────────────────────────────────────────────────────

/** The thread that repairs each of these, by what it is about; a thread that was deleted leaves none. */
export async function repairsOf(tx: OrgTx, pullRequestId: string): Promise<Map<string, string>> {
  const rows = await tx.named('pull_requests.repairs')<{ about: string; threadId: string }>`
    select about, thread_id as "threadId" from pull_request_repairs where org_id = ${tx.orgId} and pull_request_id = ${pullRequestId} order by asked_at desc limit 1000`
  return new Map(rows.map((r) => [r.about, r.threadId]))
}
export async function noteRepair(tx: OrgTx, pullRequestId: string, about: string, threadId: string, userId: string, at: Date): Promise<void> {
  await tx.named('pull_requests.repair_note')`
    insert into pull_request_repairs (org_id, pull_request_id, about, thread_id, asked_by, asked_at) values (${tx.orgId}, ${pullRequestId}, ${about}, ${threadId}, ${userId}, ${at})
    on conflict (org_id, pull_request_id, about) do update set thread_id = excluded.thread_id, asked_by = excluded.asked_by, asked_at = excluded.asked_at`
}
