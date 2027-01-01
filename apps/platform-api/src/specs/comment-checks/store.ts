/**
 * RVW-6: what a thread keeps of a question to the agent, and what a comment that answers one keeps (migration `comment_checks`), as whoever
 * reads the thread may see it. comments.ts puts both into its threads.
 */
import type { OrgTx } from '@nexgile/db'
import { isFinalAgentJobStatus, type AgentJobStatus, type CommentAnchor, type CommentCheck, type CommentCheckProblem, type CommentOffer, type CommentThreadStatus, type CommentVerdict, type ThreadAsked } from '@nexgile/platform-client'
import { placesOf, type FindingChanges, type StoredPlace } from '../comment-kinds.ts'

const uuids = (ids: readonly string[]): string => `{${ids.join(',')}}`

/** What the agent found out about the comment of a thread, as it is stored with its answer. */
export interface StoredCheck {
  verdict: CommentVerdict
  read: StoredPlace[]
  mightKnow: string | null
  /** The change that the thread offers from now on, with the passage that it is for. */
  offered: { offer: CommentOffer; anchor: CommentAnchor } | null
}

interface AskedRow {
  threadId: string
  by: string | null
  byName: string | null
  at: Date
  problem: CommentCheckProblem | null
  jobStatus: AgentJobStatus | null
  errorCode: string | null
  errorDetail: string | null
  /** Why there is no answer is said for a day, or until the agent is asked again. */
  isOld: boolean
}

/** Null: its job is gone, or it failed longer ago than anybody needs to know. */
function askedJson({ by, byName, at, problem, jobStatus, errorCode, errorDetail, isOld }: AskedRow): ThreadAsked | null {
  const asked = { by, byName, at: at.toISOString() }
  if (problem === null && jobStatus !== null && !isFinalAgentJobStatus(jobStatus)) return { ...asked, state: 'asking', problem: null }
  if (isOld || (problem === null && jobStatus === null)) return null
  const failed = problem ?? (jobStatus === 'succeeded' ? 'no_answer' : (errorCode ?? 'turn_failed'))
  return { ...asked, state: 'failed', problem: { code: failed.slice(0, 60), reason: problem === null ? (errorDetail?.slice(0, 200) ?? null) : null } }
}

/** Of the threads that the agent was asked about, and that have no answer of it: who asked, and whether it looks at them now. */
export async function askedOf(tx: OrgTx, threadIds: readonly string[]): Promise<Map<string, ThreadAsked>> {
  if (threadIds.length === 0) return new Map()
  const rows = await tx.named('specs.comment_checks.asked')<AskedRow>`
    select t.id as "threadId", t.asked_by as by, left(u.display_name, 200) as "byName", t.asked_at as at, t.asked_problem as problem,
      j.status as "jobStatus", j.error_code as "errorCode", j.error_detail as "errorDetail",
      t.asked_at < now() - interval '1 day' as "isOld"
    from spec_comment_threads t left join agent_jobs j on j.org_id = t.org_id and j.id = t.asked_job left join users u on u.id = t.asked_by
    where t.org_id = ${tx.orgId} and t.id = any(${uuids(threadIds)}::uuid[]) and t.asked_at is not null and t.status = 'open'`
  return new Map(rows.flatMap((row) => { const asked = askedJson(row); return asked ? [[row.threadId, asked] as const] : [] }))
}

/** The answers of the agent among the comments of these threads (of one project), by comment, with the places they rest on as the person may see them now. */
export async function checksOf(tx: OrgTx, userId: string, threads: ReadonlyArray<{ id: string; projectId: string; documentId: string }>): Promise<Map<string, CommentCheck>> {
  if (threads.length === 0) return new Map()
  const byId = new Map(threads.map((t) => [t.id, t]))
  const rows = await tx.named('specs.comment_checks.answers')<{ id: string; threadId: string; verdict: CommentVerdict; places: StoredPlace[]; mightKnow: string | null; mightKnowName: string | null }>`
    select c.id, c.thread_id as "threadId", c.verdict, c.read_places as places, c.might_know as "mightKnow", left(u.display_name, 200) as "mightKnowName"
    from spec_comments c left join users u on u.id = c.might_know
    where c.org_id = ${tx.orgId} and c.thread_id = any(${uuids([...byId.keys()])}::uuid[]) and c.verdict is not null and c.deleted_at is null`
  const named = rows.flatMap((row) => row.places.map((other, i) => ({ ...byId.get(row.threadId)!, id: `${row.id}.${i}`, other })))
  const places = await placesOf(tx, userId, named)
  return new Map(rows.map((row) => [row.id, {
    verdict: row.verdict,
    read: row.places.map((place, i) => places.get(`${row.id}.${i}`) ?? { readable: false as const, type: place.type }),
    mightKnow: row.mightKnow ? { userId: row.mightKnow, name: row.mightKnowName } : null,
  }]))
}

// ── asking ──────────────────────────────────────────────────────────────────

export interface AskableThread extends FindingChanges {
  id: string
  status: CommentThreadStatus
  /** The agent looks at it now. */
  isAsked: boolean
  /** The newest comment is the agent's answer: nobody said anything since. */
  isAnswered: boolean
  /** With the deleted ones, as the limit counts them. */
  comments: number
}

/** The threads of the document with these ids, or its open ones, oldest first. `isHeld`: nobody else changes them until the transaction ends. */
export async function askableThreads(tx: OrgTx, documentId: string, { ids = null, isHeld = false }: { ids?: readonly string[] | null; isHeld?: boolean }): Promise<AskableThread[]> {
  const chosen = ids ? tx.fragment`t.id = any(${uuids(ids)}::uuid[])` : tx.fragment`t.status = 'open'`
  if (isHeld)
    await tx.named('specs.comment_checks.hold')`
      select t.id from spec_comment_threads t where t.org_id = ${tx.orgId} and t.document_id = ${documentId} and ${chosen} order by t.id for no key update`
  return tx.named('specs.comment_checks.askable')<AskableThread>`
    select t.id, t.document_id as "documentId", t.anchor, t.offer, t.other, t.status,
      (t.asked_problem is null and j.status is not null and j.finished_at is null) as "isAsked",
      coalesce((select x.verdict is not null from spec_comments x where x.org_id = t.org_id and x.thread_id = t.id and x.deleted_at is null order by x.seq desc limit 1), false) as "isAnswered",
      (select count(*)::int from spec_comments x where x.org_id = t.org_id and x.thread_id = t.id) as comments
    from spec_comment_threads t left join agent_jobs j on j.org_id = t.org_id and j.id = t.asked_job
    where t.org_id = ${tx.orgId} and t.document_id = ${documentId} and ${chosen}
    order by t.created_at, t.id`
}

export async function writeAsked(tx: OrgTx, threadIds: readonly string[], asked: { by: string; at: Date; jobId: string }): Promise<void> {
  await tx.named('specs.comment_checks.ask')`
    update spec_comment_threads set asked_by = ${asked.by}, asked_at = ${asked.at}, asked_job = ${asked.jobId}, asked_problem = null, updated_at = ${asked.at}
    where org_id = ${tx.orgId} and id = any(${uuids(threadIds)}::uuid[])`
}

/** The job has nothing to say in these threads: why, or (null) that nobody waits for it any more. Only where no other job was asked since. */
export async function writeProblem(tx: OrgTx, threadIds: readonly string[], jobId: string, problem: CommentCheckProblem | null): Promise<void> {
  if (threadIds.length === 0) return
  if (problem)
    await tx.named('specs.comment_checks.problem')`
      update spec_comment_threads set asked_problem = ${problem} where org_id = ${tx.orgId} and id = any(${uuids(threadIds)}::uuid[]) and asked_job = ${jobId}`
  else
    await tx.named('specs.comment_checks.forget')`
      update spec_comment_threads set asked_by = null, asked_at = null, asked_job = null, asked_problem = null where org_id = ${tx.orgId} and id = any(${uuids(threadIds)}::uuid[]) and asked_job = ${jobId}`
}
