/**
 * RVW-5: the rows of a walk through the findings of a document (migration 0462): the questions that an agent wrote, the walks, and what
 * people passed over. What became of each finding is read from its comment and its suggestions, and is stored nowhere else.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentJobErrorCode, AgentJobStatus, CommentAnchor, CommentOffer, FindingKind, ReviewStepState, ReviewWalkAnswer } from '@nexgile/platform-client'
import type { SpecAnchor } from '@nexgile/spec-editor'
import type { FindingChanges, StoredPlace } from '../comment-kinds.ts'

export const REVIEW_QUESTIONS_KIND = 'review_questions'

export interface StoredQuestion {
  threadId: string
  question: string
  why: string
  answers: ReviewWalkAnswer[]
  recommended: number | null
  /** The findings that come before this one. */
  afterIds: string[]
  /** The passage, and that of the other place, as they stood when the answers were written. */
  anchor: SpecAnchor | null
  otherAnchor: SpecAnchor | null
  jobId: string | null
  model: string | null
  madeAt: Date
}

export interface WalkRow {
  id: string
  projectId: string
  documentId: string
  threadIds: string[]
  triedIds: string[]
  startedBy: string | null
  startedByName: string | null
  startedAt: Date
  jobId: string | null
  refusal: { code: string; reason: string | null } | null
}

/** A finding of the walk, whatever became of it. */
export interface WalkedThread extends FindingChanges {
  id: string
  status: 'open' | 'resolved'
  kind: FindingKind | null
  anchor: CommentAnchor
  offer: CommentOffer | null
  other: StoredPlace | null
  resolvedBy: string | null
  resolvedByName: string | null
  settledBy: string | null
}

const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`

/** One walk of a document is changed at a time. */
export async function lockWalk(tx: OrgTx, documentId: string): Promise<void> {
  await tx.named('specs.review_walk.lock')`select pg_advisory_xact_lock(hashtextextended(${`spec_review_walks:${documentId}`}, 0))`
}

export async function newestWalk(tx: OrgTx, documentId: string): Promise<WalkRow | null> {
  const [row] = await tx.named('specs.review_walk.newest')<WalkRow>`
    select w.id, w.project_id as "projectId", w.document_id as "documentId", w.thread_ids::text[] as "threadIds", w.tried_ids::text[] as "triedIds",
      w.started_by as "startedBy", left(u.display_name, 200) as "startedByName", w.started_at as "startedAt", w.job_id as "jobId", w.refusal
    from spec_review_walks w left join users u on u.id = w.started_by
    where w.org_id = ${tx.orgId} and w.document_id = ${documentId} order by w.started_at desc, w.id desc limit 1`
  return row ?? null
}

export async function insertWalk(tx: OrgTx, walk: Pick<WalkRow, 'id' | 'projectId' | 'documentId' | 'threadIds' | 'triedIds' | 'startedAt'> & { startedBy: string }): Promise<void> {
  await tx.named('specs.review_walk.insert')`
    insert into spec_review_walks (id, org_id, project_id, document_id, thread_ids, tried_ids, started_by, started_at)
    values (${walk.id}, ${tx.orgId}, ${walk.projectId}, ${walk.documentId}, ${uuids(walk.threadIds)}::uuid[], ${uuids(walk.triedIds)}::uuid[], ${walk.startedBy}, ${walk.startedAt})`
}

export async function updateWalk(tx: OrgTx, walk: Pick<WalkRow, 'id' | 'threadIds' | 'triedIds' | 'jobId' | 'refusal'>): Promise<void> {
  await tx.named('specs.review_walk.update')`
    update spec_review_walks set thread_ids = ${uuids(walk.threadIds)}::uuid[], tried_ids = ${uuids(walk.triedIds)}::uuid[], job_id = ${walk.jobId}::uuid, refusal = ${walk.refusal as Record<string, unknown> | null}::jsonb
    where org_id = ${tx.orgId} and id = ${walk.id}`
}

const THREAD = (tx: OrgTx) => tx.fragment`
  t.id, t.document_id as "documentId", t.status, t.kind, t.anchor, t.offer, t.other, t.resolved_by as "resolvedBy", left(u.display_name, 200) as "resolvedByName",
  case when t.status = 'resolved' then t.settled_by end as "settledBy"`

/** The findings with these ids, in no order; one that was deleted is not among them. */
export async function threadsOf(tx: OrgTx, documentId: string, ids: readonly string[]): Promise<Map<string, WalkedThread>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.review_walk.threads')<WalkedThread>`
    select ${THREAD(tx)} from spec_comment_threads t left join users u on u.id = t.resolved_by
    where t.org_id = ${tx.orgId} and t.document_id = ${documentId} and t.id = any(${uuids(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}

/**
 * Whether the thread `t` is an open finding that can be gone through: not the mark of a difference between code and documents (DFT-2),
 * whose question is answered where it stands, and not one whose change waits already or that a waiting answer settles.
 */
export const canBeWalked = (tx: OrgTx) => tx.fragment`(t.status = 'open' and t.kind is not null
      and not exists (select 1 from drift_difference_places p where p.org_id = t.org_id and p.thread_id = t.id)
      and not exists (select 1 from spec_suggestions s where s.org_id = t.org_id and s.answers_thread_id = t.id and s.status = 'pending')
      and not exists (
        select 1 from spec_suggestions s join spec_comment_threads a on a.org_id = s.org_id and a.id = s.answers_thread_id
        where s.org_id = t.org_id and a.document_id = t.document_id and s.status = 'pending' and t.id = any(s.settles_thread_ids)))`

export async function openFindings(tx: OrgTx, documentId: string, limit: number): Promise<WalkedThread[]> {
  return tx.named('specs.review_walk.open')<WalkedThread>`
    select ${THREAD(tx)} from spec_comment_threads t left join users u on u.id = t.resolved_by
    where t.org_id = ${tx.orgId} and t.document_id = ${documentId} and ${canBeWalked(tx)}
    order by t.created_at, t.id limit ${limit}`
}

/** An answer to one of the findings, which waits or was accepted. */
export interface AnswerRow {
  id: string
  threadId: string
  settles: string[]
  status: 'pending' | 'accepted'
  documentId: string
  authorUserId: string | null
  authorName: string | null
}

export async function answersTo(tx: OrgTx, ids: readonly string[]): Promise<AnswerRow[]> {
  if (ids.length === 0) return []
  return tx.named('specs.review_walk.answers')<AnswerRow>`
    select s.id, s.answers_thread_id as "threadId", coalesce(s.settles_thread_ids, '{}')::text[] as settles, s.status, s.document_id as "documentId",
      s.author_user_id as "authorUserId", left(u.display_name, 200) as "authorName"
    from spec_suggestions s left join users u on u.id = s.author_user_id
    where s.org_id = ${tx.orgId} and s.answers_thread_id = any(${uuids(ids)}::uuid[]) and s.status in ('pending', 'accepted')
    order by s.created_at, s.id`
}

export type PassKind = 'skipped' | 'asked' | 'answered'

export interface PassRow {
  threadId: string
  userId: string
  userName: string | null
  kind: PassKind
  askedUserId: string | null
  askedName: string | null
  /** The person who was asked wrote in the thread since. */
  hasAnswered: boolean
}

/** What people passed over in this walk: the person's own skips, and what anybody asked somebody or answered with a comment. */
export async function passesOf(tx: OrgTx, walkId: string, userId: string): Promise<PassRow[]> {
  return tx.named('specs.review_walk.passes')<PassRow>`
    select p.thread_id as "threadId", p.user_id as "userId", left(u.display_name, 200) as "userName", p.kind, p.asked_user_id as "askedUserId", left(a.display_name, 200) as "askedName",
      exists (
        select 1 from spec_comments c
        where c.org_id = p.org_id and c.thread_id = p.thread_id and c.author_user_id = p.asked_user_id and c.source = 'person' and c.deleted_at is null and c.created_at >= p.created_at
      ) as "hasAnswered"
    from spec_review_passes p left join users u on u.id = p.user_id left join users a on a.id = p.asked_user_id
    where p.org_id = ${tx.orgId} and p.walk_id = ${walkId} and (p.kind <> 'skipped' or p.user_id = ${userId})
    order by p.created_at, p.user_id`
}

export async function insertPass(tx: OrgTx, walk: Pick<WalkRow, 'id' | 'projectId' | 'documentId'>, pass: { threadId: string; userId: string; kind: PassKind; askedUserId?: string; at: Date }): Promise<void> {
  await tx.named('specs.review_walk.pass')`
    insert into spec_review_passes (org_id, walk_id, thread_id, user_id, project_id, document_id, kind, asked_user_id, created_at)
    values (${tx.orgId}, ${walk.id}, ${pass.threadId}, ${pass.userId}, ${walk.projectId}, ${walk.documentId}, ${pass.kind}, ${pass.askedUserId ?? null}::uuid, ${pass.at})
    on conflict (org_id, walk_id, thread_id, user_id, kind) do update set asked_user_id = excluded.asked_user_id, created_at = excluded.created_at`
}

/** What the person skipped comes again. */
export async function forgetSkips(tx: OrgTx, walkId: string, userId: string): Promise<void> {
  await tx.named('specs.review_walk.again')`delete from spec_review_passes where org_id = ${tx.orgId} and walk_id = ${walkId} and user_id = ${userId} and kind = 'skipped'`
}

export async function questionsOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, StoredQuestion>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.review_walk.questions')<StoredQuestion>`
    select thread_id as "threadId", question, why, answers, recommended::int as recommended, after_ids::text[] as "afterIds", anchor, other_anchor as "otherAnchor", job_id as "jobId", model, made_at as "madeAt"
    from spec_review_questions where org_id = ${tx.orgId} and thread_id = any(${uuids(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.threadId, r]))
}

export async function deleteQuestions(tx: OrgTx, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  await tx.named('specs.review_walk.delete_questions')`delete from spec_review_questions where org_id = ${tx.orgId} and thread_id = any(${uuids(ids)}::uuid[])`
}

/** Keeps the question of a finding in place of the one there was. Nothing for a finding that was deleted or resolved meanwhile. */
export async function writeQuestion(tx: OrgTx, documentId: string, q: StoredQuestion): Promise<void> {
  await tx.named('specs.review_walk.write_question')`
    insert into spec_review_questions (org_id, thread_id, project_id, document_id, job_id, model, question, why, answers, recommended, after_ids, anchor, other_anchor, made_at)
    select t.org_id, t.id, t.project_id, t.document_id, ${q.jobId}::uuid, ${q.model}, ${q.question}, ${q.why}, (${{ v: q.answers }}::jsonb) -> 'v', ${q.recommended}::smallint, ${uuids(q.afterIds)}::uuid[],
      ${q.anchor as unknown as Record<string, unknown> | null}::jsonb, ${q.otherAnchor as unknown as Record<string, unknown> | null}::jsonb, ${q.madeAt}
    from spec_comment_threads t where t.org_id = ${tx.orgId} and t.id = ${q.threadId} and t.document_id = ${documentId} and t.status = 'open'
    on conflict (org_id, thread_id) do update set job_id = excluded.job_id, model = excluded.model, question = excluded.question, why = excluded.why, answers = excluded.answers,
      recommended = excluded.recommended, after_ids = excluded.after_ids, anchor = excluded.anchor, other_anchor = excluded.other_anchor, made_at = excluded.made_at`
}

export interface WritingJob {
  id: string
  status: AgentJobStatus
  errorCode: AgentJobErrorCode | null
  createdAt: Date
}

export async function writingJob(tx: OrgTx, jobId: string): Promise<WritingJob | null> {
  const [row] = await tx.named('specs.review_walk.job')<WritingJob>`
    select id, status, error_code as "errorCode", created_at as "createdAt" from agent_jobs where org_id = ${tx.orgId} and id = ${jobId}`
  return row ?? null
}

// ── what became of each finding ─────────────────────────────────────────────

export interface StepState {
  threadId: string
  state: ReviewStepState
  by: { id: string | null; name: string | null } | null
  answer: AnswerRow | null
  because: string | null
  asked: { id: string | null; name: string | null; hasAnswered: boolean } | null
}

/** The state of each finding of a walk that is still there, in its order, for the person whose skips are among `passes`. */
export function stepsOf(ids: readonly string[], threads: ReadonlyMap<string, WalkedThread>, answers: readonly AnswerRow[], passes: readonly PassRow[]): StepState[] {
  const own = new Map<string, AnswerRow[]>()
  const settledBy = new Map<string, AnswerRow[]>()
  const add = (to: Map<string, AnswerRow[]>, id: string, row: AnswerRow) => to.set(id, [...(to.get(id) ?? []), row])
  for (const row of answers) {
    add(own, row.threadId, row)
    for (const id of row.settles) add(settledBy, id, row)
  }
  const passed = new Map<string, PassRow[]>()
  for (const pass of passes) passed.set(pass.threadId, [...(passed.get(pass.threadId) ?? []), pass])
  return ids.flatMap((threadId): StepState[] => {
    const thread = threads.get(threadId)
    if (!thread) return []
    const none = { threadId, by: null, answer: null, because: null, asked: null }
    const by = (row: AnswerRow) => ({ id: row.authorUserId, name: row.authorName })
    // an open one is answered by what waits; a resolved one by what settled it
    const counts = (row: AnswerRow) => (thread.status === 'open' ? row.status === 'pending' : row.id === thread.settledBy)
    const answer = own.get(threadId)?.find(counts)
    if (answer) return [{ ...none, state: 'answered', by: by(answer), answer }]
    const other = settledBy.get(threadId)?.find(counts)
    if (other) return [{ ...none, state: 'dropped', by: by(other), because: other.threadId }]
    if (thread.status === 'resolved') return [{ ...none, state: 'settled', by: thread.resolvedBy || thread.resolvedByName ? { id: thread.resolvedBy, name: thread.resolvedByName } : null }]
    // a comment that is no finding any more
    if (thread.kind === null) return [{ ...none, state: 'settled' }]
    const theirs = passed.get(threadId) ?? []
    const said = theirs.find((pass) => pass.kind === 'answered')
    if (said) return [{ ...none, state: 'answered', by: { id: said.userId, name: said.userName } }]
    const asked = theirs.findLast((pass) => pass.kind === 'asked')
    const who = asked ? { id: asked.askedUserId, name: asked.askedName, hasAnswered: asked.hasAnswered } : null
    // an account that is gone answers nobody
    if (who && who.id !== null && !who.hasAnswered) return [{ ...none, state: 'asked', by: { id: asked!.userId, name: asked!.userName }, asked: who }]
    return [{ ...none, state: theirs.some((pass) => pass.kind === 'skipped') ? 'skipped' : 'open', asked: who }]
  })
}
