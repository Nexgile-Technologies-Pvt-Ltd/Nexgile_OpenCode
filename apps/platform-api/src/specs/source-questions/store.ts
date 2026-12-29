/**
 * TRC-5: the questions about sources (`source_questions`). A question is a comment thread; whether it waits is read from the
 * thread each time: it is open, its first comment is still there, and nobody answered. An answer is a comment of a person
 * who is the one that was asked, or anybody but the one who asks; what an agent writes answers nothing.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { SourceQuestionReason, ThreadQuestion } from '@nexgile/platform-client'
import { hasAccount } from '../../modules/identity/has-account.ts'
import { effectiveRole, findLiveDocumentProject } from '../authz.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { ownersOn } from '../../knowledge/owners/switch.ts'
import { uuidArray } from '../work-items/rules.ts'

/** The first comment of the question `q`: what was asked. */
export const FIRST = (tx: OrgTx): SqlFragment => tx.fragment`(select c.id, c.seq, c.body, c.deleted_at from spec_comments c where c.org_id = q.org_id and c.thread_id = q.thread_id order by c.seq limit 1)`

/** `c` is a reply of a person to the question `q`. */
export const ANSWERS = (tx: OrgTx): SqlFragment => tx.fragment`(c.deleted_at is null and c.source not in ('agent', 'automation') and (c.author_user_id = q.to_user_id or c.author_user_id is distinct from q.asked_by))`

/** The questions `q` with their thread `t` and the document `d`, of the spec `s` when it is of one. */
export const QUESTIONS = (tx: OrgTx): SqlFragment => tx.fragment`source_questions q
  join spec_comment_threads t on t.org_id = q.org_id and t.id = q.thread_id
  join spec_documents d on d.org_id = q.org_id and d.id = q.document_id
  left join specs s on s.org_id = d.org_id and s.id = d.spec_id`

/** Of `QUESTIONS`: it waits for its answer, and its document is there. */
export const WAITS = (tx: OrgTx): SqlFragment => tx.fragment`(t.status = 'open' and d.deleted_at is null and s.deleted_at is null and exists (
  select 1 from ${FIRST(tx)} first where first.deleted_at is null
    and not exists (select 1 from spec_comments c where c.org_id = q.org_id and c.thread_id = q.thread_id and c.seq > first.seq and ${ANSWERS(tx)})))`

export interface NewQuestion {
  projectId: string
  documentId: string
  sourceId: string
  threadId: string
  askedBy: string
  toUserId: string | null
  reason: SourceQuestionReason
  ownerName: string | null
  at: Date
}

export async function insertQuestion(tx: OrgTx, q: NewQuestion): Promise<void> {
  await tx.named('specs.source_questions.insert')`
    insert into source_questions (id, org_id, project_id, document_id, source_id, thread_id, asked_by, to_user_id, reason, owner_label, asked_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${q.projectId}, ${q.documentId}, ${q.sourceId}, ${q.threadId}, ${q.askedBy}, ${q.toUserId}::uuid, ${q.reason}, ${q.ownerName || null}::text, ${q.at})`
}

/** The question about a source that waits, asked of somebody who is still here. */
export async function openQuestionOf(tx: OrgTx, sourceId: string): Promise<{ threadId: string; askedAt: Date; askedByName: string | null } | null> {
  const [row] = await tx.named('specs.source_questions.open')<{ threadId: string; askedAt: Date; askedByName: string | null }>`
    select q.thread_id as "threadId", q.asked_at as "askedAt", (select u.display_name from users u where u.id = q.asked_by) as "askedByName"
    from ${QUESTIONS(tx)}
    where q.org_id = ${tx.orgId} and q.source_id = ${sourceId} and ${WAITS(tx)}
      and (q.to_user_id is null or exists (select 1 from memberships m where m.org_id = q.org_id and m.user_id = q.to_user_id and ${hasAccount(tx, tx.fragment`m.user_id`)}))
    order by q.asked_at, q.id limit 1`
  return row ?? null
}

/** Until the transaction ends, nobody else asks about the source. */
export async function lockQuestionsOf(tx: OrgTx, sourceId: string): Promise<void> {
  await tx.named('specs.source_questions.lock')`select pg_advisory_xact_lock(hashtextextended(${`source_questions:${sourceId}`}, 0))`
}

/**
 * What these threads ask about, for a reader with a role on the project: people a document was only shared with, and guests,
 * see an ordinary thread, without who keeps a file. The name of an owner who was not asked is for who may open the file here.
 */
export async function questionsOfThreads(tx: OrgTx, userId: string, threadIds: readonly string[]): Promise<Map<string, ThreadQuestion>> {
  if (threadIds.length === 0 || !ownersOn(tx.orgId)) return new Map()
  const rows = await tx.named('specs.source_questions.of_threads')<{
    threadId: string; projectId: string; sourceId: string; fileId: string | null; anchor: string; askedAt: Date; toUserId: string | null; toName: string | null; reason: SourceQuestionReason; ownerName: string | null; taken: string[]
  }>`
    select q.thread_id as "threadId", q.project_id as "projectId", q.source_id as "sourceId", r.file_id as "fileId", r.anchor, q.asked_at as "askedAt", q.to_user_id as "toUserId",
      (select u.display_name from users u where u.id = q.to_user_id) as "toName", q.reason, q.owner_label as "ownerName",
      array(select s.ref_id::text from requirement_sources s join spec_comments c on c.org_id = s.org_id and c.id = s.ref_id
        where s.org_id = q.org_id and s.document_id = q.document_id and s.kind = 'statement' and s.removed_at is null and c.thread_id = q.thread_id order by c.seq) as taken
    from source_questions q join requirement_sources r on r.id = q.source_id and r.org_id = q.org_id
    where q.org_id = ${tx.orgId} and q.thread_id = any(${uuidArray(threadIds)}::uuid[])`
  if (rows.length === 0) return new Map()
  // the threads are of one document
  const project = await findLiveDocumentProject(tx, rows[0]!.projectId)
  if (!project || !(await effectiveRole(tx, { userId }, project))) return new Map()
  const files = await readableKnowledgeFiles(tx, userId, rows.flatMap((r) => (r.fileId && r.ownerName ? [r.fileId] : [])), { countingIn: rows[0]!.projectId })
  return new Map(
    rows.map((r) => [
      r.threadId,
      { sourceId: r.sourceId, anchor: r.anchor, askedAt: r.askedAt.toISOString(), to: r.toUserId ? { userId: r.toUserId, name: r.toName } : null, reason: r.reason, ownerName: r.fileId && files.has(r.fileId) ? r.ownerName : null, taken: r.taken.slice(0, 200) },
    ]),
  )
}

/** The question a comment is a reply to, when it is an answer that a person wrote. */
export async function answerOf(tx: OrgTx, commentId: string): Promise<{ documentId: string; anchor: string; body: string; saidBy: string | null; saidAt: Date } | null> {
  const [row] = await tx.named('specs.source_questions.answer')<{ documentId: string; anchor: string; body: string; saidBy: string | null; saidAt: Date }>`
    select q.document_id as "documentId", r.anchor, c.body, c.author_user_id as "saidBy", coalesce(c.edited_at, c.created_at) as "saidAt"
    from spec_comments c join source_questions q on q.org_id = c.org_id and q.thread_id = c.thread_id join requirement_sources r on r.id = q.source_id and r.org_id = q.org_id
    where c.org_id = ${tx.orgId} and c.id = ${commentId} and ${ANSWERS(tx)} and c.seq > (select first.seq from ${FIRST(tx)} first)`
  return row ?? null
}
