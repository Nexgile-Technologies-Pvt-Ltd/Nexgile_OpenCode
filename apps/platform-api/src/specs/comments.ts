/**
 * Threaded comments on spec documents (SPC-05). Comments are stored outside the document (`spec_comment_threads`,
 * `spec_comments`, `spec_comment_reads`): commenting needs no write access and adds no CRDT change.
 *
 * - A thread points at a range (CRDT relative positions and the quoted text, SPC-15's `anchorAt`, so it follows
 *   concurrent edits) or at the whole document. The editor sends the range it took from the selection; an agent or MCP
 *   client sends a quote alone, found in the live document (`findQuote`: 409 `anchor_ambiguous` with `details.count`,
 *   409 `anchor_not_found`) and turned into a range there.
 * - Orphans: after each stored change (SPC-02's `onDocumentMaterialized('comments.orphaned')`, a change of suggestion
 *   marks alone included since GRN-6.2), the open threads of the
 *   document are placed with `commentPlaces`; a thread whose text is gone gets `orphaned_at` (and loses it again when
 *   the text comes back). It stays listed and can still be resolved.
 * - Rights: reading needs `specs.document.read`; a new thread or a reply `specs.document.comment`; editing is the
 *   author's, within 7 days (403 `edit_window_closed`); deleting is the author's or `specs.comment.moderate`'s; resolving
 *   and reopening the thread author's or `specs.comment.moderate`'s. A reply reopens a resolved thread only with
 *   `reopen: true` (the same right as reopening).
 * - Guests (SGN-2): on a document given to them, a guest reads the threads, and as a Commenter or Approver writes and
 *   answers them, by the same rules (`guests: true` on each route). They resolve and reopen their own threads only.
 * - For members only (`members_only`): no guest reads the thread, whichever way they came in; the database's policies leave
 *   it out for them (migration 0417_members_only_comments.sql). A member chooses it for a new thread, its author or a
 *   moderator later too (`setThreadAudience`), unless a guest wrote in it (409 `conflict`, `guest_in_thread`). Nobody mentions a
 *   guest there and no guest hears of it. What a program writes on a document that a guest may open begins for members
 *   only, unless it mentions one.
 * - Bodies: Markdown of at most 4,000 characters; mentions `@[Name](user:<uuid>)` of people who can read the document
 *   (422 `mention_not_member`), at most 10 (422 `too_many_mentions`). A body that `findSecretsInContent` flags is refused
 *   with 422 `secret_in_comment` naming the rule, never the value, and nothing is stored.
 * - Limits: 200 comments a thread and 2,000 threads a document (422 `limit_reached`), 30 comments (threads and replies)
 *   a minute per person (429 `rate_limited` with `Retry-After`, counted in the routes' rate-limit store).
 * - Deleting a comment overwrites its body and mentions in the database; the row keeps its author and time, so the
 *   thread still reads "Comment deleted". Nothing of the text is kept.
 * - Notifications (PLT-12 through `SpecsNotifier`, in the comment's transaction, ids only): `specs.comment.mentioned`
 *   to the people a comment mentions (an edit: only those it newly mentions), `specs.comment.replied` to the others who
 *   wrote in the thread, `specs.comment.resolved` to the thread's author. One notification per person per thread per
 *   5 minutes (`dedupeKey` `comment:<threadId>:<userId>:<window>`), never about one's own comment.
 *
 * - RVW-1 (comment-kinds.ts): a thread may have a kind (what is wrong with its passage), the change that would settle it
 *   (`offer`) and the place it contradicts (`other`). A second finding of a kind on a passage with an open one is not
 *   written: 409 `conflict` with `details.reason` `finding_exists` and `details.threadId`. The thread's author and
 *   `specs.comment.moderate` set or change the kind (`setThreadKind`).
 *
 * - GRN-4.1: `createThread` with `unlessSame` (MCP's `comment_on_document`) writes no review finding an open thread
 *   already makes, by its kind or the label of its text (`saysTheSame` of `@nexgile/spec-model/skills/review`): it answers
 *   that thread with `existing: true`, under the document's lock so two calls at once make one thread. SYNC-2.2: nor a
 *   disagreement of Requirements and design in step (its kind and the requirement's number) an open thread on the passage
 *   raises.
 *
 * - Attachments (SPC-17, attachments.ts): each comment lists its ready attachments; a deleted comment lists none, and the
 *   daily attachments sweep deletes them.
 *
 * - EDT-8: a thread an agent started (`writtenByAgent` on its first comment) takes a rating when it is resolved:
 *   `up` (useful) or `down` (not useful), by whoever may resolve it, stored on the thread with who gave it and when
 *   (one per thread: resolving it again with a rating replaces it; without one, or reopened, it keeps it). A rating on
 *   any other thread answers 400 `validation_failed` (`details.reason` `not_agent_thread`). With the rating the thread
 *   keeps the skills of the chat answer that wrote its first comment (AGT-3's `skill_ids`), for the Skills page's
 *   counts per skill and month (`skillRatings`).
 *
 * Activity and audit: `specs.comment.thread_created|replied|edited|deleted|resolved|reopened|audience_changed|kind_changed|orphaned`,
 * with ids, source, kind and counts (a resolve: its rating), never the text. The project event stream carries them as `comment.changed`.
 */
import { wholeProject, type Db, type OrgTx } from '@nexgile/db'
import {
  COMMENT_LIMITS,
  commentMentions,
  OFFER_SIDES,
  type CommentAgentRating,
  type CommentAnchor,
  type CommentAnchorInput,
  type CommentCheck,
  type CommentOffer,
  type CommentPlace,
  type CommentPlaceInput,
  type CommentSource,
  type CommentSuggestion,
  type CommentThreadStatus,
  type FindingKind,
  type OfferSide,
  type SPECS_COMMENTS_ROUTES,
  type SuggestionSourceRef,
  type ThreadAsked,
  type ThreadDifference,
  type ThreadFlag,
  type ThreadQuestion,
  type AttachmentSummary,
} from '@nexgile/platform-client'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { isFindingBody, kindOfLabel } from '@nexgile/spec-model/skills/review'
import type { SpecAnchor, SpecDocumentKind } from '@nexgile/spec-editor'
import { defaultResourceGrants, orgScope, type ResourceGrantRegistry, type ResourceRef } from '../authz/authorize.ts'
import { guestDocument, guestsAmong, guestsReach } from '../authz/guest.ts'
import { differencesOfThreads } from '../drift/differences/of-threads.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { isMoment, momentOf } from '../http/moments.ts'
import { enforceText } from '../knowledge/personal-data/texts.ts'
import type { RateLimitStore } from '../http/middleware/rate-limit.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../notifications/producers.ts'
import type { Logger } from '../observability/logger.ts'
import type { Counter } from '../observability/metrics.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from './activity.ts'
import { attachmentsOfComments } from './attachments.ts'
import { allowedSpecsActions, documentAccess, findLiveDocumentProject, refuseReadOnly, specsResolver } from './authz.ts'
import { readLiveDocument } from './collab/index.ts'
import { offDocumentMaterialized, onDocumentMaterialized, type DocumentMaterialized } from './collab/materialize.ts'
import { askedOf, checksOf, type StoredCheck } from './comment-checks/store.ts'
import { changeOf, changesOf, checkedPlace, checkOfferPlace, dismissedFindings, dismissedThatSays, openFindingCounts, openThreadsOn, placeOfInput, placesOf, stillFits, textsOfOffer, threadThatSays, wordsAround, type OnlyOnce, type OpenThread, type StoredPlace } from './comment-kinds.ts'
import { lookAtDesignLater } from './flags/settled.ts'
import { flagsOf, markOf, placeMarkOf, writeAnswers, type NewFlag, type StoredFlag } from './flags/threads.ts'
import { fullDepthOf } from './full-depth.ts'
import { documentLink } from './document-link.ts'
import { belowHeading, headingOf } from './heading-changes.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, sharedDocumentResource, traceProject, WRITES } from './http.ts'
import { questionsOfThreads } from './source-questions/store.ts'
import { sourceRefOf, type WordWritten } from './source-ref.ts'
import type { SpecsChangeActor } from './store.ts'

/** The caller of a comment change: a person, or a program acting for one, with what to show on its badge. */
export interface CommentActor extends SpecsChangeActor {
  /** The agent run, MCP client or API token behind a non-person source (shown on the badge). */
  sourceDetails?: SuggestionSourceRef
  /** SGN-3.3: who wrote it in the Word file the caller brings it back from. */
  word?: WordWritten
}

/** A comment can be edited by its author this long after it was written. */
export const EDIT_WINDOW_MS = COMMENT_LIMITS.editDays * 86_400_000
/** One notification per person per thread in each window of this length. */
export const NOTIFY_WINDOW_MS = 5 * 60_000
/** Comments (threads and replies) per person a minute, counted across both routes. */
export const COMMENT_WRITES = { limit: COMMENT_LIMITS.perMinute, windowSeconds: 60 } as const

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** A Postgres uuid[] literal (Bun binds a JS array as comma text). */
function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('spec_comments: not an id')
  return `{${ids.join(',')}}`
}

// ── resolvers ───────────────────────────────────────────────────────────────

/**
 * `spec_comment_thread` and `spec_comment`: their document's project, null once the document or its spec is deleted. A
 * share of the document counts (EDT-7): a person it is shared with as Commenter comments there.
 */
export function registerCommentResolvers(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (!registry.get('spec_comment_thread')) {
    registry.register(
      specsResolver('spec_comment_thread', async (tx, id) => {
        const rows = await tx.named('specs.authz.comment_thread')<{ projectId: string; documentId: string; deleted: boolean }>`
          select t.project_id as "projectId", t.document_id as "documentId", (d.deleted_at is not null or sp.deleted_at is not null) as deleted
          from spec_comment_threads t join spec_documents d on d.id = t.document_id and d.org_id = t.org_id
          left join specs sp on sp.id = d.spec_id
          where t.id = ${id} and t.org_id = ${tx.orgId}`
        const row = rows[0]
        return row && !row.deleted ? { projectId: row.projectId, sharedDocumentId: row.documentId } : null
      }),
    )
  }
  if (!registry.get('spec_comment')) {
    registry.register(
      specsResolver('spec_comment', async (tx, id) => {
        const rows = await tx.named('specs.authz.comment')<{ projectId: string; documentId: string; deleted: boolean }>`
          select t.project_id as "projectId", t.document_id as "documentId", (d.deleted_at is not null or sp.deleted_at is not null) as deleted
          from spec_comments c join spec_comment_threads t on t.id = c.thread_id and t.org_id = c.org_id
          join spec_documents d on d.id = t.document_id and d.org_id = t.org_id
          left join specs sp on sp.id = d.spec_id
          where c.id = ${id} and c.org_id = ${tx.orgId}`
        const row = rows[0]
        return row && !row.deleted ? { projectId: row.projectId, sharedDocumentId: row.documentId } : null
      }),
    )
  }
}

export const threadResource = (i: { params: { orgId: string; threadId: string } }): ResourceRef => ({ type: 'spec_comment_thread', id: i.params.threadId, orgId: i.params.orgId })
export const commentResource = (i: { params: { orgId: string; commentId: string } }): ResourceRef => ({ type: 'spec_comment', id: i.params.commentId, orgId: i.params.orgId })

// ── records ─────────────────────────────────────────────────────────────────

export interface ThreadRow {
  id: string
  projectId: string
  documentId: string
  anchor: CommentAnchor
  status: CommentThreadStatus
  orphanedAt: Date | null
  resolvedBy: string | null
  resolvedByName: string | null
  resolvedAt: Date | null
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  updatedAt: Date
  /** EDT-8: the rating given when it was resolved, by whom and when. */
  agentRating: CommentAgentRating | null
  ratedBy: string | null
  ratedByName: string | null
  ratedAt: Date | null
  /** No guest reads it. */
  membersOnly: boolean
  /** RVW-1: what is wrong with its passage, the change that would settle it, and the place it contradicts. */
  kind: FindingKind | null
  offer: CommentOffer | null
  other: StoredPlace | null
  /** RVW-2: the comment that says why it is not a problem, on a thread that was resolved with it. */
  notAProblem: string | null
  /** RVW-4: of a resolved thread the suggestion that settled it. */
  settledBy: string | null
  /** SOU-2: what an agent said of the difference it raised with the page (`flags/threads.ts`), what it rests on, and whether a person kept the text. */
  flag: StoredFlag | null
  flagPlace: string | null
  kept: boolean
}

export interface CommentRow {
  id: string
  threadId: string
  authorUserId: string | null
  authorName: string | null
  source: CommentSource
  sourceRef: SuggestionSourceRef | null
  body: string
  mentions: string[]
  editedAt: Date | null
  deletedAt: Date | null
  createdAt: Date
  /** RVW-6: it is what the agent answered to "is this comment right?". */
  isCheck: boolean
  /** Its ready attachments, oldest first (SPC-17); read with the comment. */
  attachments?: AttachmentSummary[]
}

const THREAD_COLUMNS = (tx: OrgTx) => tx.fragment`
  t.id, t.project_id as "projectId", t.document_id as "documentId", t.anchor, t.status, t.orphaned_at as "orphanedAt",
  t.resolved_by as "resolvedBy", ur.display_name as "resolvedByName", t.resolved_at as "resolvedAt",
  t.created_by as "createdBy", uc.display_name as "createdByName", t.created_at as "createdAt", t.updated_at as "updatedAt",
  t.agent_rating as "agentRating", t.rated_by as "ratedBy", urt.display_name as "ratedByName", t.rated_at as "ratedAt",
  t.members_only as "membersOnly",
  t.kind, t.offer, t.other, case when t.status = 'resolved' then t.not_a_problem end as "notAProblem",
  case when t.status = 'resolved' then t.settled_by end as "settledBy", t.flag, t.flag_place as "flagPlace", t.kept`

const COMMENT_COLUMNS = (tx: OrgTx) => tx.fragment`
  c.id, c.thread_id as "threadId", c.author_user_id as "authorUserId", u.display_name as "authorName", c.source,
  c.source_ref as "sourceRef", c.body, c.mentions::text[] as mentions, c.edited_at as "editedAt", c.deleted_at as "deletedAt",
  c.created_at as "createdAt", c.verdict is not null as "isCheck"`

async function readThread(tx: OrgTx, id: string): Promise<ThreadRow | null> {
  const rows = await tx.named('specs.comments.thread')<ThreadRow>`
    select ${THREAD_COLUMNS(tx)}
    from spec_comment_threads t left join users ur on ur.id = t.resolved_by left join users uc on uc.id = t.created_by left join users urt on urt.id = t.rated_by
    where t.id = ${id} and t.org_id = ${tx.orgId}`
  return rows[0] ?? null
}

async function readComment(tx: OrgTx, id: string): Promise<CommentRow | null> {
  const rows = await tx.named('specs.comments.comment')<CommentRow>`
    select ${COMMENT_COLUMNS(tx)} from spec_comments c left join users u on u.id = c.author_user_id
    where c.id = ${id} and c.org_id = ${tx.orgId}`
  const row = rows[0]
  if (!row) return null
  return { ...row, attachments: (await attachmentsOfComments(tx, [row.id])).get(row.id) ?? [] }
}

/** The comments of these threads, in the order they arrived. */
async function commentsOf(tx: OrgTx, threadIds: readonly string[]): Promise<Map<string, CommentRow[]>> {
  const out = new Map<string, CommentRow[]>()
  if (threadIds.length === 0) return out
  const rows = await tx.named('specs.comments.of_threads')<CommentRow>`
    select ${COMMENT_COLUMNS(tx)} from spec_comments c left join users u on u.id = c.author_user_id
    where c.org_id = ${tx.orgId} and c.thread_id = any(${uuidArray(threadIds)}::uuid[])
    order by c.thread_id, c.seq`
  const attachments = await attachmentsOfComments(
    tx,
    rows.filter((r) => !r.deletedAt).map((r) => r.id),
  )
  for (const r of rows) out.set(r.threadId, [...(out.get(r.threadId) ?? []), { ...r, attachments: attachments.get(r.id) ?? [] }])
  return out
}

/**
 * The threads among these that someone else wrote in since `userId` last opened them, each with the first of those comments; the agent's answer to
 * the person's own question is news to them too.
 */
async function unreadOf(tx: OrgTx, userId: string, threadIds: readonly string[]): Promise<Map<string, string>> {
  if (threadIds.length === 0) return new Map()
  const rows = await tx.named('specs.comments.unread')<{ threadId: string; from: string }>`
    select c.thread_id as "threadId", (array_agg(c.id order by c.seq))[1] as "from"
    from spec_comments c
    left join spec_comment_reads r on r.org_id = c.org_id and r.thread_id = c.thread_id and r.user_id = ${userId}
    where c.org_id = ${tx.orgId} and c.thread_id = any(${uuidArray(threadIds)}::uuid[]) and c.deleted_at is null
      and (c.author_user_id is distinct from ${userId}::uuid or c.verdict is not null) and c.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz)
    group by c.thread_id`
  return new Map(rows.map((r) => [r.threadId, r.from]))
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)

/** RVW-2: the comment that says why it is no problem, and the mark of the words it was said of. SOU-2: `kept`: it was one, and a person decided that the text stays. */
interface Why {
  commentId: string
  of: string | null
  kept?: boolean
}

/** `check`: what the agent found out, of a comment that is its answer (`checksOf`). */
export function commentJson(c: CommentRow, check?: CommentCheck) {
  return {
    id: c.id,
    threadId: c.threadId,
    authorUserId: c.authorUserId,
    authorName: c.authorName,
    source: c.source,
    sourceRef: c.sourceRef ?? {},
    body: c.body,
    mentions: c.mentions ?? [],
    editedAt: iso(c.editedAt),
    deletedAt: iso(c.deletedAt),
    createdAt: c.createdAt.toISOString(),
    attachments: c.deletedAt ? [] : [...(c.attachments ?? [])],
    ...(check ? { check } : {}),
  }
}

/** EDT-8: an agent wrote it: source `agent`, or `automation` for an agent run or a chat turn an automation started. */
export function writtenByAgent(c: Pick<CommentRow, 'source' | 'sourceRef'> | undefined): boolean {
  if (!c) return false
  if (c.source === 'agent') return true
  return c.source === 'automation' && !!(c.sourceRef?.agentRunId || c.sourceRef?.agentChatMessageId)
}

/** What a thread shows besides its own row and its comments, as the reader may see it. */
interface ThreadDetails {
  /** The first comment that is new to the reader (`unreadOf`). */
  newFrom?: string | undefined
  question?: ThreadQuestion | undefined
  /** Its other place (`placesOf`). */
  place?: CommentPlace | undefined
  difference?: ThreadDifference | undefined
  /** The one that waits for it, or settled it (`changesOf`). */
  suggestion?: CommentSuggestion | undefined
  /** RVW-6: who asked the agent about it (`askedOf`), and the agent's answers by comment (`checksOf`). */
  asked?: ThreadAsked | undefined
  checks?: ReadonlyMap<string, CommentCheck>
  /** SOU-2: for who may open the other place (`flagsOf`). */
  flag?: ThreadFlag | undefined
}

export function threadJson(t: ThreadRow, comments: readonly CommentRow[], { newFrom, question, place, difference, suggestion, asked, checks, flag }: ThreadDetails) {
  return {
    id: t.id,
    projectId: t.projectId,
    documentId: t.documentId,
    anchor: t.anchor,
    status: t.status,
    orphanedAt: iso(t.orphanedAt),
    resolvedBy: t.resolvedBy,
    resolvedByName: t.resolvedByName,
    resolvedAt: iso(t.resolvedAt),
    createdBy: t.createdBy,
    createdByName: t.createdByName,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    byAgent: writtenByAgent(comments[0]),
    agentRating: t.agentRating,
    ratedBy: t.ratedBy,
    ratedByName: t.ratedByName,
    ratedAt: iso(t.ratedAt),
    unread: newFrom !== undefined,
    ...(newFrom === undefined ? {} : { newFrom }),
    ...(t.membersOnly ? { membersOnly: true as const } : {}),
    ...(question ? { question } : {}),
    ...(difference ? { difference } : {}),
    kind: t.kind,
    offer: t.offer,
    other: t.other ? (place ?? { readable: false as const, type: t.other.type }) : null,
    ...(flag ? { flag } : {}),
    notAProblem: t.notAProblem,
    suggestion: suggestion ?? null,
    ...(asked ? { asked } : {}),
    comments: comments.map((c) => commentJson(c, checks?.get(c.id))),
  }
}

export type ThreadView = ReturnType<typeof threadJson>

/** These threads (of one project) as the person sees them, in the same order. */
async function viewsOf(tx: OrgTx, userId: string, rows: readonly ThreadRow[]): Promise<ThreadView[]> {
  const ids = rows.map((t) => t.id)
  const comments = await commentsOf(tx, ids)
  const unread = await unreadOf(tx, userId, ids)
  const questions = await questionsOfThreads(tx, userId, ids)
  const differences = await differencesOfThreads(tx, userId, ids)
  const places = await placesOf(tx, userId, rows)
  const changes = await changesOf(tx, userId, rows)
  const asked = await askedOf(tx, ids)
  const checks = await checksOf(tx, userId, rows)
  const flags = await flagsOf(tx, userId, rows, places)
  return rows.map((t) =>
    threadJson(t, comments.get(t.id) ?? [], { newFrom: unread.get(t.id), question: questions.get(t.id), place: places.get(t.id), difference: differences.get(t.id), suggestion: changes.get(t.id), asked: asked.get(t.id), checks, flag: flags.get(t.id) }),
  )
}

async function threadView(tx: OrgTx, userId: string, id: string): Promise<ThreadView> {
  const t = await readThread(tx, id)
  const [view] = t ? await viewsOf(tx, userId, [t]) : []
  if (!view) throw new ApiError('not_found')
  return view
}

// ── the service ─────────────────────────────────────────────────────────────

export interface CommentsMetrics {
  created: Pick<Counter, 'inc'>
  orphaned: Pick<Counter, 'inc'>
  refused: Pick<Counter, 'inc'>
}

/** What the comment functions need: the database, the audit sink, the clock, metrics, logs and the live documents. */
export interface CommentsEnv {
  db: Db
  events: SpecsEventContext
  now: () => number
  metrics: CommentsMetrics
  logger: Logger
  /** SPC-02's `readLiveDocument` (tests may pass another). */
  readLiveDocument?: typeof readLiveDocument
  /** The routes' rate-limit store, for `COMMENT_WRITES`; without one nobody is limited by it. */
  rateLimits?: Pick<RateLimitStore, 'hit'>
  /** PLT-12's notifier for `specs.*` types; without one nobody is notified. */
  notifier?: SpecsNotifier
}

export function commentsEnv(deps: AppDeps): CommentsEnv {
  const m = deps.metrics
  return {
    db: deps.db,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => m.specsActivityJobsEnqueued.inc({ subscriber }) },
    now: deps.now,
    metrics: { created: m.specsCommentsCreated, orphaned: m.specsCommentThreadsOrphaned, refused: m.specsCommentsRefused },
    logger: deps.logger,
    rateLimits: deps.rateLimitStore,
    notifier: createSpecsNotifier(deps.notifier),
  }
}

type RefusalReason = 'secret' | 'mention_not_member' | 'too_many_mentions' | 'limit'

function refuse(env: CommentsEnv, reason: RefusalReason, ids: Record<string, string>, err: ApiError): ApiError {
  env.metrics.refused.inc({ reason })
  env.logger.info('Comment refused', { event: 'specs.comment.refused', reason, ...ids })
  return err
}

/** 422 `secret_in_comment`, naming the rule, for a text that looks like it holds a credential. */
function checkSecrets(env: CommentsEnv, text: string, ids: Record<string, string>): void {
  const first = findSecretsInContent(text)[0]
  if (first) throw refuse(env, 'secret', ids, new ApiError('secret_in_comment', `The comment looks like it holds a credential (${first.label}); it was not posted.`, { details: { rule: first.rule } }))
}

/**
 * A body's mentions, after the checks that need no database: what looks like a credential (422 `secret_in_comment`
 * naming the rule) and more than 10 mentions (422 `too_many_mentions`).
 */
export function checkBody(env: CommentsEnv, body: string, ids: Record<string, string>): string[] {
  checkSecrets(env, body, ids)
  const mentions = commentMentions(body)
  if (mentions.length > COMMENT_LIMITS.mentionsPerComment) {
    throw refuse(env, 'too_many_mentions', ids, new ApiError('too_many_mentions', undefined, { details: { max: COMMENT_LIMITS.mentionsPerComment, count: mentions.length } }))
  }
  return mentions
}

/** 422 `mention_not_member` when a mentioned person cannot read the thread: by their project role (a share, EDT-7, does not count) or as a guest (SGN-2), who reads none for members only. */
async function checkMentions(env: CommentsEnv, tx: OrgTx, thread: Pick<ThreadRow, 'documentId' | 'membersOnly'>, mentions: readonly string[], ids: Record<string, string>): Promise<void> {
  const { documentId } = thread
  const guests = thread.membersOnly ? await guestsAmong(tx, mentions) : null
  const outside: string[] = []
  for (const userId of mentions) if (guests?.has(userId) || ((await documentAccess(tx, { userId }, documentId)) === 'none' && !(await guestDocument(tx, userId, documentId)))) outside.push(userId)
  if (outside.length > 0) throw refuse(env, 'mention_not_member', ids, new ApiError('mention_not_member', undefined, { details: { userIds: outside } }))
}

/** 429 `rate_limited` past `COMMENT_WRITES` for the person. */
export async function checkCommentRate(env: CommentsEnv, actor: CommentActor): Promise<void> {
  if (!env.rateLimits) return
  const hit = await env.rateLimits.hit(`specs.comments.write:user:${actor.userId}`, COMMENT_WRITES.limit, COMMENT_WRITES.windowSeconds)
  if (hit.allowed) return
  const seconds = Math.max(1, Math.ceil((hit.resetAt - env.now()) / 1000))
  throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(seconds) }, details: { retryAfterSeconds: seconds } })
}

interface DocumentInfo {
  id: string
  projectId: string
  specId: string | null
  kind: SpecDocumentKind
}

async function readDocument(tx: OrgTx, documentId: string): Promise<DocumentInfo | null> {
  const rows = await tx.named('specs.comments.document')<DocumentInfo & { deleted: boolean }>`
    select d.id, d.project_id as "projectId", d.spec_id as "specId", d.kind, (d.deleted_at is not null or s.deleted_at is not null) as deleted
    from spec_documents d left join specs s on s.id = d.spec_id
    where d.id = ${documentId} and d.org_id = ${tx.orgId}`
  const row = rows[0]
  return row && !row.deleted ? row : null
}

const toQuote = (q: { exact: string; prefix?: string | undefined; suffix?: string | undefined }) => ({ exact: q.exact, prefix: q.prefix ?? '', suffix: q.suffix ?? '' })

/** The anchor of a thread on the words of `at`. */
export const rangeAnchor = ({ start, end, quote, alike }: SpecAnchor): CommentAnchor => ({ type: 'range', start, end, quote, ...(alike && { alike }) }) as CommentAnchor

/**
 * The stored anchor of a new thread. A quote is found in the live document (409 `anchor_ambiguous` or
 * `anchor_not_found`) and turned into a range there.
 */
export async function anchorOf(env: CommentsEnv, orgId: string, documentId: string, input: CommentAnchorInput): Promise<{ anchor: CommentAnchor; block: string | null; heading: string | null }> {
  if (input.type === 'document') return { anchor: { type: 'document' }, block: null, heading: null }
  if (input.type === 'range') return { anchor: rangeAnchor({ ...input, quote: toQuote(input.quote) }), block: null, heading: null }
  const read = env.readLiveDocument ?? readLiveDocument
  const made = await read(orgId, documentId, ({ doc, adapter, kind }): { anchor: SpecAnchor; block: string | null; heading: string | null } => {
    const found = adapter.findQuote(doc, kind, toQuote(input.quote))
    if (found.count > 1) throw new ApiError('anchor_ambiguous', 'The quoted text occurs more than once in the document; add text before or after it.', { details: { count: found.count } })
    if (found.count !== 1 || found.from === undefined || found.to === undefined) throw new ApiError('anchor_not_found', 'The quoted text is not in the document.', { details: { reason: 'not_found' } })
    // GRN-4.1: the text of the block (a paragraph, a list item, a heading) the passage starts in, for the no-duplicate rule
    let block: string | null = null
    let heading: string | null = null
    try {
      const text = adapter.read(doc, kind)
      block = text.resolve(found.from).parent.textContent || null
      heading = headingOf(text, { from: found.from, to: found.to })
    } catch {
      block = null
    }
    const anchor = adapter.anchorAt(doc, kind, found.from, found.to)
    // where a suggestion waits inside the passage, the document has both its words and the ones they replace
    return { anchor: { ...anchor, quote: { ...anchor.quote, exact: input.quote.exact } }, block, heading }
  })
  if (!made) throw new ApiError('not_found')
  return { ...made, anchor: rangeAnchor(made.anchor) }
}

type CommentNoticeType = 'specs.comment.mentioned' | 'specs.comment.replied' | 'specs.comment.resolved'

/**
 * Tells each recipient once per thread per 5-minute window (the dedupe key holds the person), mentions first; again within
 * it when they had read the message before, for they think that they know it all, or when they are mentioned now. Never
 * the actor, nor a guest of a thread for members only; PLT-12 leaves out anyone who cannot read the document.
 */
async function notify(env: Pick<CommentsEnv, 'notifier' | 'now'>, tx: OrgTx, actor: CommentActor, thread: Pick<ThreadRow, 'id' | 'documentId' | 'membersOnly'>, notices: ReadonlyArray<{ type: CommentNoticeType; to: readonly string[] }>): Promise<void> {
  if (!env.notifier) return
  const told = new Set<string>([actor.userId, ...(thread.membersOnly ? await guestsAmong(tx, notices.flatMap((n) => n.to)) : [])])
  const sends: Array<{ type: CommentNoticeType; userId: string }> = []
  for (const n of notices) {
    for (const userId of n.to) {
      if (told.has(userId)) continue
      told.add(userId)
      sends.push({ type: n.type, userId })
    }
  }
  if (sends.length === 0) return
  const link = await documentLink(tx, thread.documentId)
  if (!link) return
  const names = await tx.named('specs.comments.actor_name')<{ name: string | null }>`select display_name as name from users where id = ${actor.userId}`
  const actorName = names[0]?.name ? names[0].name.slice(0, 200) : null
  const window = Math.floor(env.now() / NOTIFY_WINDOW_MS)
  for (const s of sends) {
    await env.notifier.notify(tx, {
      type: s.type,
      orgId: tx.orgId,
      recipients: [s.userId],
      payload: { ...link, threadId: thread.id, actorName },
      actorId: actor.userId,
      dedupeKey: `comment:${thread.id}:${s.userId}:${window}`,
      renews: (before) => before.isRead || (s.type === 'specs.comment.mentioned' && before.type !== s.type),
      // a long discussion is one line in the inbox, not one for each 5 minutes; that somebody waits for the person's answer stays
      outdates: { types: ['specs.comment.replied', 'specs.comment.resolved'], field: 'threadId', value: thread.id },
    })
  }
}

/** The people who wrote in a thread (not deleted comments). */
async function participants(tx: OrgTx, threadId: string): Promise<string[]> {
  const rows = await tx.named('specs.comments.participants')<{ userId: string }>`
    select distinct author_user_id as "userId" from spec_comments
    where org_id = ${tx.orgId} and thread_id = ${threadId} and deleted_at is null and author_user_id is not null`
  return rows.map((r) => r.userId).sort()
}

type CommentVerb = 'specs.comment.thread_created' | 'specs.comment.replied' | 'specs.comment.edited' | 'specs.comment.deleted' | 'specs.comment.resolved' | 'specs.comment.reopened' | 'specs.comment.audience_changed' | 'specs.comment.kind_changed' | 'specs.comment.orphaned'

interface EventData {
  thread: Pick<ThreadRow, 'id' | 'projectId' | 'documentId' | 'anchor'>
  specId: string | null
  /** The comment the event is about (absent for resolve, reopen and orphaned). */
  comment?: { id: string; source: CommentSource; body: string; mentions: readonly string[] }
  /** EDT-8: the rating a resolve gave. */
  rating?: CommentAgentRating
  /** Who reads the thread: said when it begins for members only, and when it changes. */
  membersOnly?: boolean
  /** RVW-1: the kind of a new thread that has one; of a changed one its kind now and before (`none`: a normal comment). */
  kind?: FindingKind | 'none'
  was?: FindingKind | 'none'
}

function commentEvent(verb: CommentVerb, e: EventData) {
  const onComment = e.comment !== undefined && verb !== 'specs.comment.thread_created'
  return {
    projectId: e.thread.projectId,
    verb,
    objectType: onComment ? 'spec_comment' : 'spec_comment_thread',
    objectId: onComment ? e.comment!.id : e.thread.id,
    documentId: e.thread.documentId,
    ...(e.specId ? { specId: e.specId } : {}),
    data: {
      project_id: e.thread.projectId,
      document_id: e.thread.documentId,
      thread_id: e.thread.id,
      anchor: e.thread.anchor.type,
      ...(e.comment ? { comment_id: e.comment.id, source: e.comment.source, body_chars: e.comment.body.length, mentions: e.comment.mentions.length } : {}),
      ...(e.rating ? { rating: e.rating } : {}),
      ...(e.membersOnly === undefined ? {} : { members_only: e.membersOnly }),
      ...(e.kind ? { kind: e.kind } : {}),
      ...(e.was ? { was: e.was } : {}),
    },
  } as const
}

async function specIdOf(tx: OrgTx, documentId: string): Promise<string | null> {
  const rows = await tx.named('specs.comments.spec_of')<{ specId: string | null }>`select spec_id as "specId" from spec_documents where id = ${documentId} and org_id = ${tx.orgId}`
  return rows[0]?.specId ?? null
}

/** The open threads of the document, oldest first: of a new finding they are what it may say again. */
async function openThreads(tx: OrgTx, documentId: string): Promise<OpenThread[]> {
  return tx.named('specs.comments.open_anchors')<OpenThread>`
    select id, anchor, kind from spec_comment_threads
    where org_id = ${tx.orgId} and document_id = ${documentId} and status = 'open'
    order by created_at, id`
}

/** Until the transaction ends, nobody else begins a thread in the document. */
export async function lockThreadsOf(tx: OrgTx, documentId: string): Promise<void> {
  await tx.named('specs.comments.document_lock')`select pg_advisory_xact_lock(hashtextextended(${`spec_comment_threads:${documentId}`}, 0))`
}

/** RVW-1: what a thread is given besides its text. */
export interface FindingInput {
  kind?: FindingKind | null | undefined
  offer?: CommentOffer | null | undefined
  other?: StoredPlace | null | undefined
}

/** The offer with the organisation's rules for personal data applied to what it writes. */
async function enforceOffer(tx: OrgTx, offer: CommentOffer): Promise<CommentOffer> {
  return { change: offer.change, text: await enforceText(tx, offer.text, COMMENT_LIMITS.offerChars), label: await enforceText(tx, offer.label, COMMENT_LIMITS.offerLabelChars) }
}

/**
 * Whether a new thread is for members only: what a member says, never what a guest does (403). Left open, a person's words in the
 * app are for everybody who reads the document, and a program's (an agent's findings, a tool's or a page's comments) for
 * members only while a guest may open it, unless they mention one: nobody has looked at them who knows that a customer reads along.
 */
async function audienceOf(tx: OrgTx, actor: CommentActor, doc: { projectId: string; documentId: string }, asked: boolean | undefined, mentions: readonly string[]): Promise<boolean> {
  if (asked === false || (asked === undefined && actor.source === 'person')) return false
  const guests = await guestsAmong(tx, [actor.userId, ...mentions])
  if (guests.has(actor.userId)) {
    if (asked) throw new ApiError('forbidden')
    return false
  }
  return asked === true || (guests.size === 0 && (await guestsReach(tx, doc.projectId, doc.documentId)))
}

/**
 * `createThread`'s writes in the caller's transaction, on a resolved anchor and a checked body (`checkBody`,
 * `checkCommentRate`): the organisation's rules for personal data (DSI-6), the limit of the document, the mentions, the
 * thread with its first comment, its event and its notifications. `once`: nothing is written when an open thread says it
 * already, and that thread is the answer.
 */
export async function insertThread(
  env: CommentsEnv,
  tx: OrgTx,
  actor: CommentActor,
  documentId: string,
  input: { anchor: CommentAnchor; body: string; mentions: readonly string[]; membersOnly?: boolean | undefined; once?: OnlyOnce | null; flag?: NewFlag | undefined } & FindingInput,
): Promise<ThreadView & { existing?: true }> {
  const ids = { document_id: documentId }
  const { anchor, mentions } = input
  const doc = await readDocument(tx, documentId)
  if (!doc) throw new ApiError('not_found')
  // RPL-9: an answer with many findings may still be at it when the system is switched off
  await refuseReadOnly(tx, doc.projectId)
  const body = await enforceText(tx, input.body, COMMENT_LIMITS.bodyChars)
  const kind = input.kind ?? null
  const offer = input.offer ? await enforceOffer(tx, input.offer) : null
  // a flag's was checked when the page was proposed, and what became of it since is for its card to say
  const place = !input.other ? null : input.flag?.raisedFrom ? input.other : await checkedPlace(tx, actor.userId, doc.projectId, input.other)
  const other = place?.type === 'document' && place.offer ? { ...place, offer: await enforceOffer(tx, place.offer) } : place
  // one creation at a time per document, so the limit holds (and two calls at once cannot both make the same thread)
  await lockThreadsOf(tx, documentId)
  if (input.once) {
    const same =
      (await threadThatSays(tx, await openThreads(tx, documentId), anchor, body, input.once)) ??
      (input.once.mark ? dismissedThatSays(await dismissedFindings(tx, documentId), input.once.kind, place, input.once.mark) : null)
    if (same) return { ...(await threadView(tx, actor.userId, same)), existing: true as const }
  }
  const count = await tx.named('specs.comments.thread_count')<{ n: number }>`
    select count(*)::int as n from spec_comment_threads where org_id = ${tx.orgId} and document_id = ${documentId}`
  if ((count[0]?.n ?? 0) >= COMMENT_LIMITS.threadsPerDocument) {
    throw refuse(env, 'limit', ids, new ApiError('limit_reached', 'This document has as many comment threads as it may.', { details: { limit: 'threads_per_document', max: COMMENT_LIMITS.threadsPerDocument } }))
  }
  const membersOnly = await audienceOf(tx, actor, { projectId: doc.projectId, documentId }, input.membersOnly, mentions)
  await checkMentions(env, tx, { documentId, membersOnly }, mentions, ids)
  const now = new Date(env.now())
  const threadId = Bun.randomUUIDv7()
  const commentId = Bun.randomUUIDv7()
  await tx.named('specs.comments.insert_thread')`
    insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, status, members_only, created_by, created_at, updated_at, kind, offer, other, flag, raised_from, flag_mark, flag_place)
    values (${threadId}, ${tx.orgId}, ${doc.projectId}, ${documentId}, ${anchor as unknown as Record<string, unknown>}::jsonb, 'open', ${membersOnly}, ${actor.userId}, ${now}, ${now},
      ${kind}::text, ${offer as unknown as Record<string, unknown> | null}::jsonb, ${other as unknown as Record<string, unknown> | null}::jsonb,
      ${(input.flag?.said ?? null) as unknown as Record<string, unknown> | null}::jsonb, ${input.flag?.raisedFrom ?? null}, ${input.flag ? markOf(kind!, input.flag.line, other) : null}, ${input.flag ? placeMarkOf(other) : null})`
  await tx.named('specs.comments.insert')`
    insert into spec_comments (id, org_id, thread_id, author_user_id, source, source_ref, body, mentions, created_at)
    values (${commentId}, ${tx.orgId}, ${threadId}, ${actor.userId}, ${actor.source}, ${sourceRefOf(actor)}::jsonb, ${body}, ${uuidArray(mentions)}::uuid[], ${now})`
  const thread = { id: threadId, projectId: doc.projectId, documentId, anchor, membersOnly }
  if (input.flag?.ask) await writeAnswers(tx, documentId, threadId, input.flag.ask, anchor.type === 'range' ? (anchor as unknown as SpecAnchor) : null, other, now)
  await recordSpecsEvent(tx, env.events, {
    ...commentEvent('specs.comment.thread_created', { thread, specId: doc.specId, comment: { id: commentId, source: actor.source, body, mentions }, ...(membersOnly ? { membersOnly } : {}), ...(kind ? { kind } : {}) }),
    ...eventActor(actor),
    meta: actor.meta,
  })
  await notify(env, tx, actor, thread, [{ type: 'specs.comment.mentioned', to: mentions }])
  return threadView(tx, actor.userId, threadId)
}

/**
 * A new thread with its first comment. RVW-1: one with a `kind` is not made when an open thread of that kind stands on the
 * passage: 409 `conflict` with that thread's id. With `unlessSame` (GRN-4.1, `comment_on_document`) the open thread is the
 * answer instead, with `existing: true`; the label of the text says the kind when none is given, and another phrase of the
 * same paragraph is the same passage. RVW-3: so is one that a person called not a problem while its words are the same (`notAProblem`).
 * Nothing is written then: no thread, no event, no notification; but a change that fits no more is written again (RVW-4, `rewritten`).
 */
export async function createThread(
  env: CommentsEnv,
  actor: CommentActor,
  orgId: string,
  documentId: string,
  input: { anchor: CommentAnchorInput; body: string; membersOnly?: boolean | undefined; unlessSame?: boolean; ask?: NonNullable<NewFlag['ask']> | undefined } & Omit<FindingInput, 'other'> & { other?: CommentPlaceInput | null | undefined },
): Promise<ThreadView & { existing?: true; rewritten?: true }> {
  const ids = { document_id: documentId }
  const body = input.body.trim()
  const mentions = checkBody(env, body, ids)
  for (const text of [input.offer, input.other?.type === 'document' ? input.other.offer : null].flatMap((o) => (o ? textsOfOffer(o) : []))) checkSecrets(env, text, ids)
  // SOU-2: a finding with answers to choose from is a flag, and what the comment says is what the other side says
  for (const text of input.ask ? [input.ask.question, ...input.ask.answers.flatMap((a) => [a.title, a.text, a.pro, a.con])] : []) checkSecrets(env, text, ids)
  if (input.offer) checkOfferPlace(input.anchor.type === 'document' ? 'document' : 'range', input.offer)
  await checkCommentRate(env, actor)
  const read = env.readLiveDocument ?? readLiveDocument
  const { anchor, block, heading } = await anchorOf(env, orgId, documentId, input.anchor)
  const offer = input.offer && belowHeading(input.offer, heading)
  const ask = input.ask && { ...input.ask, answers: input.ask.answers.map((a) => (a.side === 'there' ? a : belowHeading(a, heading))) }
  const kind = input.kind ?? (input.unlessSame ? kindOfLabel(body) : null)
  const other = input.other ? await placeOfInput({ db: env.db, read }, actor.userId, orgId, input.other) : null
  let once: OnlyOnce | null = null
  if (kind !== null || (input.unlessSame && isFindingBody(body))) {
    const near = input.unlessSame === true
    // where the open threads stand now, before the document is locked: one that is made meanwhile is compared by its words
    const { open, dismissed } = await env.db.withOrg(orgId, async (tx) => ({ open: await openThreads(tx, documentId), dismissed: near && kind !== null ? await dismissedFindings(tx, documentId) : [] }), {
      userId: actor.userId,
      name: 'specs.comments.open_threads',
    })
    // an open one too: a person may call it not a problem before the document is locked
    const mark = near && kind !== null && [...open, ...dismissed].some((t) => t.kind === kind) ? ((await wordsAround(read, orgId, documentId, [anchor]))[0] ?? null) : null
    once = { kind, near, block: near ? block : null, on: await openThreadsOn(read, orgId, documentId, anchor, open, { near }), mark }
  }
  const view = await env.db.withOrg(orgId, (tx) => insertThread(env, tx, actor, documentId, { anchor, body, mentions, membersOnly: input.membersOnly, kind, offer, other, once, ...(ask && kind ? { flag: { said: { says: '', wrote: '' }, raisedFrom: null, line: block ?? '', ask } } : {}) }), {
    userId: actor.userId,
    name: 'specs.comments.create_thread',
  })
  if (!('existing' in view)) env.metrics.created.inc({ source: actor.source })
  else if (input.unlessSame) return (await writeOfferAgain(env, actor, orgId, documentId, view, { anchor, offer: offer ?? null, other })) ?? view
  else throw new ApiError('conflict', 'An open comment on this passage already says that.', { details: { reason: 'finding_exists', threadId: view.id } })
  return view
}

/**
 * RVW-4: an agent finds again what an open finding of an agent says, and the change which that one offers does not fit any more (or it
 * offers none): the finding gets the new change, for the words as they stand now, and says so. Null, with nothing written, while its
 * change fits, waits as a suggestion, or is a person's.
 */
async function writeOfferAgain(
  env: CommentsEnv,
  actor: CommentActor,
  orgId: string,
  documentId: string,
  finding: ThreadView,
  now: { anchor: CommentAnchor; offer: CommentOffer | null; other: StoredPlace | null },
): Promise<(ThreadView & { rewritten: true }) | null> {
  const offered = { documentId, ...now }
  const sides = OFFER_SIDES.filter((side) => changeOf(offered, side) !== null)
  if (sides.length === 0 || actor.source === 'person' || !finding.byAgent || finding.status !== 'open' || finding.suggestion) return null
  const read = env.readLiveDocument ?? readLiveDocument
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const thread = await lockThread(tx, finding.id)
      // also one in a document that the person of the agent may not open
      const waits = await wholeProject(tx, () => tx.named('specs.comments.change_waits')<{ n: number }>`select 1 as n from spec_suggestions where org_id = ${tx.orgId} and answers_thread_id = ${thread.id} and status = 'pending' limit 1`)
      if (thread.status !== 'open' || waits.length > 0) return null
      const old = new Set<OfferSide>()
      for (const side of sides) {
        const change = changeOf(thread, side)
        if (!change || !(await stillFits(read, orgId, change))) old.add(side)
      }
      if (old.size === 0) return null
      const { anchor, offer } = old.has('here') ? { anchor: now.anchor, offer: await enforceOffer(tx, now.offer!) } : thread
      const place = old.has('there') && now.other?.type === 'document' ? { ...now.other, offer: await enforceOffer(tx, now.other.offer!) } : thread.other
      await tx.named('specs.comments.offer_again')`
        update spec_comment_threads
        set anchor = ${anchor as unknown as Record<string, unknown>}::jsonb, offer = ${offer as unknown as Record<string, unknown> | null}::jsonb, offer_by = null, other = ${place as unknown as Record<string, unknown> | null}::jsonb,
          orphaned_at = null, updated_at = ${new Date(env.now())}
        where id = ${thread.id} and org_id = ${tx.orgId}`
      await addNote(env, tx, actor, thread, 'The change that is offered was written again, for the words that stand here now.')
      return { ...(await threadView(tx, actor.userId, thread.id)), rewritten: true as const }
    },
    { userId: actor.userId, name: 'specs.comments.offer_again' },
  )
}

/** Locks a thread for a change (404 when it or its document is gone). */
async function lockThread(tx: OrgTx, id: string): Promise<ThreadRow & { specId: string | null }> {
  const rows = await tx.named('specs.comments.lock_thread')<{ id: string }>`select id from spec_comment_threads where id = ${id} and org_id = ${tx.orgId} for no key update`
  if (!rows[0]) throw new ApiError('not_found')
  const t = await readThread(tx, id)
  if (!t || !(await readDocument(tx, t.documentId))) throw new ApiError('not_found')
  return { ...t, specId: await specIdOf(tx, t.documentId) }
}

/** The author, or someone with `specs.comment.moderate` on the project (403 otherwise). */
async function checkAuthorOrModerator(tx: OrgTx, actor: CommentActor, authorId: string | null, projectId: string): Promise<void> {
  if (authorId !== null && authorId === actor.userId) return
  // KB-3: the project of a document, the organisation's knowledge project too
  const project = await findLiveDocumentProject(tx, projectId)
  const allowed = project ? (await allowedSpecsActions(tx, actor, project)).allowed : []
  if (!allowed.includes('comment.moderate')) throw new ApiError('forbidden')
}

async function setStatus(
  env: Pick<CommentsEnv, 'events' | 'now'>,
  tx: OrgTx,
  actor: CommentActor,
  t: ThreadRow & { specId: string | null },
  to: CommentThreadStatus,
  { rating, why = null, settledBy = null }: { rating?: CommentAgentRating | undefined; why?: Why | null; settledBy?: string | null } = {},
): Promise<boolean> {
  const rated = rating !== undefined && to === 'resolved' && (await rate(env, tx, actor, t, rating))
  if (t.status === to) {
    // resolved already (another tab, a double click): a reason and a rating given now are still the thread's
    if (why)
      await tx.named('specs.comments.not_a_problem')`
        update spec_comment_threads set not_a_problem = ${why.commentId}::uuid, not_a_problem_of = ${why.of}, kept = ${why.kept === true} where id = ${t.id} and org_id = ${tx.orgId}`
    if (rated) await recordSpecsEvent(tx, env.events, { ...commentEvent('specs.comment.resolved', { thread: t, specId: t.specId, rating }), ...eventActor(actor), meta: actor.meta })
    return rated
  }
  const now = new Date(env.now())
  if (to === 'resolved') {
    await tx.named('specs.comments.resolve')`
      update spec_comment_threads set status = 'resolved', resolved_by = ${actor.userId}, resolved_at = ${now}, updated_at = ${now},
        not_a_problem = ${why?.commentId ?? null}::uuid, not_a_problem_of = ${why?.of ?? null}, settled_by = ${settledBy}::uuid, kept = ${why?.kept === true}
      where id = ${t.id} and org_id = ${tx.orgId}`
  } else {
    await tx.named('specs.comments.reopen')`
      update spec_comment_threads set status = 'open', resolved_by = null, resolved_at = null, updated_at = ${now}, not_a_problem = null, not_a_problem_of = null, settled_by = null, kept = false, flag = flag - 'decided' where id = ${t.id} and org_id = ${tx.orgId}`
  }
  // DGN-3: the design of a feature that begins with this point as not settled hears of it
  if (t.kind !== null && fullDepthOf(tx.orgId)) await lookAtDesignLater(tx, t.documentId, `${t.id}:${now.getTime()}`)
  await recordSpecsEvent(tx, env.events, {
    ...commentEvent(to === 'resolved' ? 'specs.comment.resolved' : 'specs.comment.reopened', { thread: t, specId: t.specId, ...(rated ? { rating } : {}) }),
    ...eventActor(actor),
    meta: actor.meta,
  })
  return true
}

/**
 * WHL-4: what a person decided of a flag before its page was there, as their words under it. `closes`: the page says it, so the flag is closed as they
 * closed it, and nobody is told: whoever made the page took it over as it is.
 */
export async function writeDecision(env: CommentsEnv, tx: OrgTx, actor: CommentActor, threadId: string, { body, closes, kept }: { body: string; closes: boolean; kept: boolean }): Promise<void> {
  const t = await lockThread(tx, threadId)
  const commentId = body.trim() === '' ? null : await writeReply(env, tx, actor, t, { body, mentions: [] })
  if (closes) await setStatus(env, tx, actor, t, 'resolved', { why: kept && commentId ? { commentId, of: null, kept: true } : null })
}

async function firstComment(tx: OrgTx, threadId: string): Promise<Pick<CommentRow, 'source' | 'sourceRef'> | undefined> {
  const rows = await tx.named('specs.comments.first_comment')<Pick<CommentRow, 'source' | 'sourceRef'>>`
    select source, source_ref as "sourceRef" from spec_comments where org_id = ${tx.orgId} and thread_id = ${threadId} order by seq limit 1`
  return rows[0]
}

/**
 * EDT-8: stores a rating on a thread an agent started (400 on any other), with the skills of the chat answer that
 * wrote its first comment. False when the thread already holds this rating from this person.
 */
async function rate(env: Pick<CommentsEnv, 'now'>, tx: OrgTx, actor: CommentActor, t: ThreadRow, rating: CommentAgentRating): Promise<boolean> {
  const first = await firstComment(tx, t.id)
  if (!writtenByAgent(first)) {
    throw new ApiError('validation_failed', 'Only a thread an agent started takes a rating.', { details: { field: 'rating', reason: 'not_agent_thread' } })
  }
  if (t.agentRating === rating && t.ratedBy === actor.userId) return false
  const messageId = first?.sourceRef?.agentChatMessageId
  const skills = UUID.test(messageId ?? '')
    ? await tx.named('specs.comments.rated_skills')<{ ids: string[] }>`
        select skill_ids::text[] as ids from spec_agent_chat_messages where org_id = ${tx.orgId} and id = ${messageId!}::uuid`
    : []
  const skillIds = (skills[0]?.ids ?? []).slice(0, 20)
  await tx.named('specs.comments.rate')`
    update spec_comment_threads set agent_rating = ${rating}, rated_by = ${actor.userId}, rated_at = ${new Date(env.now())},
      rated_skill_ids = ${uuidArray(skillIds)}::uuid[]
    where id = ${t.id} and org_id = ${tx.orgId}`
  return true
}

/**
 * `replyToThread`'s writes in the caller's transaction, on a checked body (`checkBody`, `checkCommentRate`): the
 * organisation's rules for personal data (DSI-6), the limit of the thread, the mentions, the comment, its event and its
 * notifications.
 */
export async function insertReply(env: CommentsEnv, tx: OrgTx, actor: CommentActor, threadId: string, input: { body: string; mentions: readonly string[]; reopen?: boolean | undefined; check?: StoredCheck }): Promise<ThreadView> {
  const t = await lockThread(tx, threadId)
  if (input.reopen && t.status === 'resolved') await checkAuthorOrModerator(tx, actor, t.createdBy, t.projectId)
  const before = await participants(tx, threadId)
  await writeReply(env, tx, actor, t, input)
  if (input.reopen) await setStatus(env, tx, actor, t, 'open')
  await notify(env, tx, actor, t, [
    { type: 'specs.comment.mentioned', to: input.mentions },
    { type: 'specs.comment.replied', to: before },
  ])
  return threadView(tx, actor.userId, threadId)
}

/** The comment of a reply on a locked thread, with its checks and its event; nobody is told. */
async function writeReply(env: CommentsEnv, tx: OrgTx, actor: CommentActor, t: ThreadRow & { specId: string | null }, input: { body: string; mentions: readonly string[]; check?: StoredCheck }): Promise<string> {
  const ids = { thread_id: t.id }
  const { mentions, check } = input
  const body = await enforceText(tx, input.body, COMMENT_LIMITS.bodyChars)
  const count = await tx.named('specs.comments.comment_count')<{ n: number }>`select count(*)::int as n from spec_comments where org_id = ${tx.orgId} and thread_id = ${t.id}`
  if ((count[0]?.n ?? 0) >= COMMENT_LIMITS.commentsPerThread) {
    throw refuse(env, 'limit', ids, new ApiError('limit_reached', 'This thread has as many comments as it may.', { details: { limit: 'comments_per_thread', max: COMMENT_LIMITS.commentsPerThread } }))
  }
  await checkMentions(env, tx, t, mentions, ids)
  const now = new Date(env.now())
  const commentId = Bun.randomUUIDv7()
  await tx.named('specs.comments.insert')`
    insert into spec_comments (id, org_id, thread_id, author_user_id, source, source_ref, body, mentions, created_at, verdict, read_places, might_know)
    values (${commentId}, ${tx.orgId}, ${t.id}, ${actor.userId}, ${actor.source}, ${sourceRefOf(actor)}::jsonb, ${body}, ${uuidArray(mentions)}::uuid[], ${now},
      ${check?.verdict ?? null}, ${(check?.read ?? null) as unknown as Record<string, unknown>[] | null}::jsonb, ${check?.mightKnow ?? null}::uuid)`
  await tx.named('specs.comments.touch')`update spec_comment_threads set updated_at = ${now} where id = ${t.id} and org_id = ${tx.orgId}`
  if (check?.offered) await offerFrom(tx, t.id, commentId, check.offered)
  // the change of its answer of before was for a comment that it took to be right
  else if (check && check.verdict !== 'right') await dropCheckedOffer(tx, t.id, null)
  await recordSpecsEvent(tx, env.events, {
    ...commentEvent('specs.comment.replied', { thread: t, specId: t.specId, comment: { id: commentId, source: actor.source, body, mentions } }),
    ...eventActor(actor),
    meta: actor.meta,
  })
  return commentId
}

/** RVW-6: the thread offers the change of this comment from now on, for the passage as it stands. */
async function offerFrom(tx: OrgTx, threadId: string, commentId: string, { offer, anchor }: NonNullable<StoredCheck['offered']>): Promise<void> {
  await tx.named('specs.comments.offer_from')`
    update spec_comment_threads set offer = ${offer as unknown as Record<string, unknown>}::jsonb, offer_by = ${commentId}, anchor = ${anchor as unknown as Record<string, unknown>}::jsonb, orphaned_at = null
    where id = ${threadId} and org_id = ${tx.orgId}`
}

/** RVW-6: takes back the change that an answer of the agent offered: that of the comment `by`, or (null) of any, unless it waits as a suggestion. */
async function dropCheckedOffer(tx: OrgTx, threadId: string, by: string | null): Promise<void> {
  await tx.named('specs.comments.offer_gone')`
    update spec_comment_threads t set offer = null, offer_by = null
    where t.id = ${threadId} and t.org_id = ${tx.orgId} and t.offer_by is not null
      and (t.offer_by = ${by}::uuid or (${by}::uuid is null and not exists (select 1 from spec_suggestions s where s.org_id = t.org_id and s.answers_thread_id = t.id and s.status = 'pending')))`
}

/** A reply, in the order it arrived; it reopens a resolved thread only with `reopen: true`. */
export async function replyToThread(env: CommentsEnv, actor: CommentActor, orgId: string, threadId: string, input: { body: string; reopen?: boolean | undefined }): Promise<ThreadView> {
  const body = input.body.trim()
  const mentions = checkBody(env, body, { thread_id: threadId })
  await checkCommentRate(env, actor)
  const view = await env.db.withOrg(orgId, (tx) => insertReply(env, tx, actor, threadId, { body, mentions, reopen: input.reopen }), { userId: actor.userId, name: 'specs.comments.reply' })
  env.metrics.created.inc({ source: actor.source })
  return view
}

/** Locks a comment for a change (404 when it, its thread or its document is gone). */
async function lockComment(tx: OrgTx, id: string): Promise<{ comment: CommentRow; thread: ThreadRow & { specId: string | null } }> {
  const rows = await tx.named('specs.comments.lock_comment')<{ threadId: string }>`
    select thread_id as "threadId" from spec_comments where id = ${id} and org_id = ${tx.orgId}`
  if (!rows[0]) throw new ApiError('not_found')
  // the thread first, as every change of a thread takes it, then the comment
  const thread = await lockThread(tx, rows[0].threadId)
  await tx.named('specs.comments.lock_comment_row')`select id from spec_comments where id = ${id} and org_id = ${tx.orgId} for update`
  const comment = await readComment(tx, id)
  if (!comment) throw new ApiError('not_found')
  return { comment, thread }
}

/** The author changes their comment within 7 days; only the people it newly mentions are told. */
export async function editComment(env: CommentsEnv, actor: CommentActor, orgId: string, commentId: string, input: { body: string }): Promise<CommentRow> {
  const ids = { comment_id: commentId }
  const written = input.body.trim()
  const mentions = checkBody(env, written, ids)
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const { comment, thread } = await lockComment(tx, commentId)
      const body = await enforceText(tx, written, COMMENT_LIMITS.bodyChars)
      if (comment.deletedAt) throw new ApiError('not_found')
      // what the agent found is not rewritten by the person who asked: it stays under the agent's name
      if (comment.authorUserId !== actor.userId || comment.isCheck) throw new ApiError('forbidden')
      if (env.now() - comment.createdAt.getTime() > EDIT_WINDOW_MS) throw new ApiError('edit_window_closed')
      // whom it mentioned before may have left since: that keeps nobody from correcting a word
      const added = mentions.filter((id) => !comment.mentions.includes(id))
      await checkMentions(env, tx, thread, added, ids)
      const now = new Date(env.now())
      await tx.named('specs.comments.edit')`
        update spec_comments set body = ${body}, mentions = ${uuidArray(mentions)}::uuid[], edited_at = ${now} where id = ${commentId} and org_id = ${tx.orgId}`
      await recordSpecsEvent(tx, env.events, {
        ...commentEvent('specs.comment.edited', { thread, specId: thread.specId, comment: { id: commentId, source: comment.source, body, mentions } }),
        ...eventActor(actor),
        meta: actor.meta,
      })
      await notify(env, tx, actor, thread, [{ type: 'specs.comment.mentioned', to: added }])
      return (await readComment(tx, commentId)) as CommentRow
    },
    { userId: actor.userId, name: 'specs.comments.edit' },
  )
}

/** Overwrites the body and mentions (the row keeps author and time: "Comment deleted"). The author, or a moderator. */
export async function deleteComment(env: CommentsEnv, actor: CommentActor, orgId: string, commentId: string): Promise<CommentRow> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const { comment, thread } = await lockComment(tx, commentId)
      await checkAuthorOrModerator(tx, actor, comment.authorUserId, thread.projectId)
      if (comment.deletedAt) return comment
      const now = new Date(env.now())
      await tx.named('specs.comments.delete')`
        update spec_comments set body = '', mentions = '{}', verdict = null, read_places = null, might_know = null, deleted_at = ${now} where id = ${commentId} and org_id = ${tx.orgId}`
      // the change that the agent offered with its answer goes with it
      if (comment.isCheck) await dropCheckedOffer(tx, thread.id, commentId)
      await recordSpecsEvent(tx, env.events, {
        ...commentEvent('specs.comment.deleted', { thread, specId: thread.specId, comment: { id: commentId, source: comment.source, body: '', mentions: [] } }),
        ...eventActor(actor),
        meta: actor.meta,
      })
      return (await readComment(tx, commentId)) as CommentRow
    },
    { userId: actor.userId, name: 'specs.comments.delete' },
  )
}

/** RVW-2: whether a resolved thread was said to be no problem. */
const isNoProblem = (t: Pick<ThreadRow, 'status' | 'notAProblem'>) => t.status === 'resolved' && t.notAProblem !== null

/**
 * Resolves or reopens a thread: its author, or a moderator. The same status again changes nothing (but a rating given
 * with a resolve of a resolved thread is stored: EDT-8).
 *
 * RVW-2: `notAProblem` says why the finding is none. It becomes a comment of the thread, checked as every comment is, and the
 * thread keeps which one it is and a mark of the paragraph's words. An agent's finding is rated not useful with it, unless a
 * rating says otherwise. A thread that has such a reason keeps it: the second of two people, and a second press, write nothing.
 */
export async function setThreadStatus(
  env: CommentsEnv,
  actor: CommentActor,
  orgId: string,
  threadId: string,
  to: CommentThreadStatus,
  given: { rating?: CommentAgentRating | undefined; notAProblem?: string | undefined; kept?: boolean } = {},
): Promise<ThreadView> {
  const why = to === 'resolved' && given.notAProblem !== undefined ? { body: given.notAProblem, mentions: checkBody(env, given.notAProblem, { thread_id: threadId }) } : null
  if (why) await checkCommentRate(env, actor)
  const of = why ? await wordsNow(env, actor, orgId, threadId) : null
  let written = false
  const view = await env.db.withOrg(
    orgId,
    async (tx) => {
      const t = await lockThread(tx, threadId)
      // to keep the text is a decision about the document, which `keepText` (flags/decide.ts) checks
      if (!given.kept) await checkAuthorOrModerator(tx, actor, t.createdBy, t.projectId)
      if (!why) return resolveOrReopen(env, tx, actor, t, to, given.rating)
      // SOU-2: nor is a flag kept that somebody settled in this moment in another way
      if (isNoProblem(t) || (given.kept && t.status === 'resolved')) return threadView(tx, actor.userId, threadId)
      const first = await firstComment(tx, threadId)
      const commentId = await writeReply(env, tx, actor, t, why)
      written = true
      const rating = given.rating ?? (!given.kept && writtenByAgent(first) && t.agentRating === null ? 'down' : undefined)
      return resolveOrReopen(env, tx, actor, t, to, rating, { commentId, of, ...(given.kept ? { kept: true } : {}) })
    },
    { userId: actor.userId, name: to === 'resolved' ? 'specs.comments.resolve' : 'specs.comments.reopen' },
  )
  if (written) env.metrics.created.inc({ source: actor.source })
  return view
}

async function resolveOrReopen(env: CommentsEnv, tx: OrgTx, actor: CommentActor, t: ThreadRow & { specId: string | null }, to: CommentThreadStatus, rating?: CommentAgentRating, why?: Why): Promise<ThreadView> {
  const wasOpen = t.status === 'open'
  const changed = (await setStatus(env, tx, actor, t, to, { rating, why })) && wasOpen === (to === 'resolved')
  if (changed && to === 'resolved' && t.createdBy) await notify(env, tx, actor, t, [{ type: 'specs.comment.resolved', to: [t.createdBy] }])
  return threadView(tx, actor.userId, t.id)
}

/** The mark of the words that a thread's passage stands in now (`markOfWords`), read before the thread is locked. Null for one whose text is gone. */
async function wordsNow(env: CommentsEnv, actor: CommentActor, orgId: string, threadId: string): Promise<string | null> {
  const thread = await env.db.withOrg(orgId, (tx) => readThread(tx, threadId), { userId: actor.userId, name: 'specs.comments.thread_place' })
  if (!thread) return null
  return (await wordsAround(env.readLiveDocument ?? readLiveDocument, orgId, thread.documentId, [thread.anchor]))[0] ?? null
}

/**
 * Who reads a thread from now on: everybody who reads the document, or members only. For its author or a moderator, as
 * resolving is, and no guest's to say. What a guest wrote stays theirs to read, with the answers to it: 409 `conflict` with
 * `details.reason` `guest_in_thread`. Whoever has the document open reads its threads again (`audience_changed`).
 */
export async function setThreadAudience(env: CommentsEnv, actor: CommentActor, orgId: string, threadId: string, membersOnly: boolean): Promise<ThreadView> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const t = await lockThread(tx, threadId)
      if ((await guestsAmong(tx, [actor.userId])).size > 0) throw new ApiError('forbidden')
      await checkAuthorOrModerator(tx, actor, t.createdBy, t.projectId)
      if (t.membersOnly !== membersOnly) {
        if (membersOnly && (await guestsAmong(tx, await participants(tx, threadId))).size > 0) {
          throw new ApiError('conflict', 'A guest wrote in this thread, so guests go on reading it. Start another thread for members only.', { details: { reason: 'guest_in_thread' } })
        }
        await tx.named('specs.comments.audience')`
          update spec_comment_threads set members_only = ${membersOnly}, updated_at = ${new Date(env.now())} where id = ${threadId} and org_id = ${tx.orgId}`
        await recordSpecsEvent(tx, env.events, { ...commentEvent('specs.comment.audience_changed', { thread: t, specId: t.specId, membersOnly }), ...eventActor(actor), meta: actor.meta })
      }
      return threadView(tx, actor.userId, threadId)
    },
    { userId: actor.userId, name: 'specs.comments.audience' },
  )
}

/** RVW-1: sets the kind of a thread, or takes it away (null): its author, or a moderator. The kind it has changes nothing. */
export async function setThreadKind(env: CommentsEnv, actor: CommentActor, orgId: string, threadId: string, kind: FindingKind | null): Promise<ThreadView> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const t = await lockThread(tx, threadId)
      await checkAuthorOrModerator(tx, actor, t.createdBy, t.projectId)
      if (t.kind !== kind) {
        const now = new Date(env.now())
        await tx.named('specs.comments.set_kind')`
          update spec_comment_threads set kind = ${kind}::text, kind_set_at = ${now}, updated_at = ${now} where id = ${threadId} and org_id = ${tx.orgId}`
        await recordSpecsEvent(tx, env.events, {
          ...commentEvent('specs.comment.kind_changed', { thread: t, specId: t.specId, kind: kind ?? 'none', was: t.kind ?? 'none' }),
          ...eventActor(actor),
          meta: actor.meta,
        })
      }
      return threadView(tx, actor.userId, threadId)
    },
    { userId: actor.userId, name: 'specs.comments.set_kind' },
  )
}

/** One more comment on a locked thread that says why the platform changes it; left out when the thread is full. */
async function addNote(env: Pick<CommentsEnv, 'events' | 'now'>, tx: OrgTx, actor: CommentActor, thread: ThreadRow & { specId: string | null }, note: string): Promise<void> {
  const count = await tx.named('specs.comments.comment_count')<{ n: number }>`select count(*)::int as n from spec_comments where org_id = ${tx.orgId} and thread_id = ${thread.id}`
  if ((count[0]?.n ?? 0) >= COMMENT_LIMITS.commentsPerThread) return
  const body = note.slice(0, COMMENT_LIMITS.bodyChars)
  const commentId = Bun.randomUUIDv7()
  await tx.named('specs.comments.insert')`
    insert into spec_comments (id, org_id, thread_id, author_user_id, source, source_ref, body, mentions, created_at)
    values (${commentId}, ${tx.orgId}, ${thread.id}, ${actor.userId}, ${actor.source}, ${sourceRefOf(actor)}::jsonb, ${body}, ${uuidArray([])}::uuid[], ${new Date(env.now())})`
  await recordSpecsEvent(tx, env.events, {
    ...commentEvent('specs.comment.replied', { thread, specId: thread.specId, comment: { id: commentId, source: actor.source, body, mentions: [] } }),
    ...eventActor(actor),
    meta: actor.meta,
  })
}

/**
 * SYNC-4: a suggestion that answers this thread was accepted (suggestions.ts, in the transaction that accepted it): the
 * thread gets `note` as a comment of the person who accepted it, naming the suggestion, and is resolved by them; its
 * starter is told it was resolved, as with a resolve by hand. The person needs no right on comments for it: accepting
 * the suggestion is the decision, and the suggestion was made for this thread. False, and
 * nothing written, when the thread is gone, on another document or no longer open (resolved meanwhile, by hand or by
 * another suggestion). The note is left out when the thread holds as many comments as it may; it is still resolved.
 * `settledBy`: the suggestion (RVW-4), which the thread keeps while it is resolved.
 */
export async function resolveAnsweredThread(
  env: Pick<CommentsEnv, 'events' | 'now' | 'notifier'>,
  tx: OrgTx,
  actor: CommentActor,
  input: { threadId: string; documentId: string; note: string; settledBy?: string },
): Promise<boolean> {
  const locked = await tx.named('specs.comments.lock_answered')<{ id: string }>`
    select id from spec_comment_threads where id = ${input.threadId} and org_id = ${tx.orgId} and document_id = ${input.documentId} and status = 'open' for no key update`
  if (!locked[0]) return false
  const t = await readThread(tx, input.threadId)
  if (!t) return false
  const thread = { ...t, specId: await specIdOf(tx, t.documentId) }
  await addNote(env, tx, actor, thread, input.note)
  await setStatus(env, tx, actor, thread, 'resolved', { settledBy: input.settledBy ?? null })
  if (t.createdBy) await notify(env, tx, actor, thread, [{ type: 'specs.comment.resolved', to: [t.createdBy] }])
  return true
}

/**
 * DSI-2: the opposite of `resolveAnsweredThread`: what a thread was resolved for no longer holds (the exception that
 * covered a broken rule ended), so it is open again, with `note` as a comment that says so. False, and nothing written,
 * when the thread is gone, on another document or open already. With `settledBy`, only a thread that this suggestion settled
 * (RVW-4): one that somebody opened and resolved again since stays as they left it.
 */
export async function reopenAnsweredThread(
  env: Pick<CommentsEnv, 'events' | 'now'>,
  tx: OrgTx,
  actor: CommentActor,
  input: { threadId: string; documentId: string; note: string; settledBy?: string },
): Promise<boolean> {
  const locked = await tx.named('specs.comments.lock_reopened')<{ id: string }>`
    select id from spec_comment_threads
    where id = ${input.threadId} and org_id = ${tx.orgId} and document_id = ${input.documentId} and status = 'resolved'
      and (${input.settledBy ?? null}::uuid is null or settled_by = ${input.settledBy ?? null}::uuid)
    for no key update`
  if (!locked[0]) return false
  const t = await readThread(tx, input.threadId)
  if (!t) return false
  const thread = { ...t, specId: await specIdOf(tx, t.documentId) }
  await setStatus(env, tx, actor, thread, 'open')
  await addNote(env, tx, actor, thread, input.note)
  return true
}

/**
 * DFT-2: a thread that the platform started itself (a mark of a difference) says something else now: the words of its first comment and its
 * other place are replaced. Nobody is told, and it is not shown as edited: no person wrote either. False, and nothing written, when the
 * thread is not open, or when a person changed or deleted the comment.
 */
export async function renewFirstComment(env: Pick<CommentsEnv, 'events' | 'now'>, tx: OrgTx, actor: CommentActor, input: { threadId: string; documentId: string; body: string; other: StoredPlace | null }): Promise<boolean> {
  const locked = await tx.named('specs.comments.lock_renewed')<{ id: string }>`
    select id from spec_comment_threads where id = ${input.threadId} and org_id = ${tx.orgId} and document_id = ${input.documentId} and status = 'open' for no key update`
  if (!locked[0]) return false
  const body = await enforceText(tx, input.body, COMMENT_LIMITS.bodyChars)
  const [comment] = await tx.named('specs.comments.renew')<{ id: string }>`
    update spec_comments set body = ${body} where org_id = ${tx.orgId} and edited_at is null and deleted_at is null and mentions = '{}'
      and id = (select c.id from spec_comments c where c.org_id = ${tx.orgId} and c.thread_id = ${input.threadId} order by c.seq limit 1) returning id`
  if (!comment) return false
  await tx.named('specs.comments.renew_other')`
    update spec_comment_threads set other = ${input.other as unknown as Record<string, unknown> | null}::jsonb, updated_at = ${new Date(env.now())} where id = ${input.threadId} and org_id = ${tx.orgId}`
  const thread = await readThread(tx, input.threadId)
  if (!thread) return false
  await recordSpecsEvent(tx, env.events, {
    ...commentEvent('specs.comment.edited', { thread, specId: await specIdOf(tx, thread.documentId), comment: { id: comment.id, source: actor.source, body, mentions: [] } }),
    ...eventActor(actor),
    meta: actor.meta,
  })
  return true
}

/** RVW-4: a suggestion that answers this thread was rejected: the thread says so, and by whom, and stays open. */
export async function noteInAnsweredThread(env: Pick<CommentsEnv, 'events' | 'now'>, tx: OrgTx, actor: CommentActor, input: { threadId: string; documentId: string; note: string }): Promise<boolean> {
  const locked = await tx.named('specs.comments.lock_answered')<{ id: string }>`
    select id from spec_comment_threads where id = ${input.threadId} and org_id = ${tx.orgId} and document_id = ${input.documentId} and status = 'open' for no key update`
  const t = locked[0] ? await readThread(tx, input.threadId) : null
  if (!t) return false
  await addNote(env, tx, actor, { ...t, specId: await specIdOf(tx, t.documentId) }, input.note)
  await tx.named('specs.comments.touch')`update spec_comment_threads set updated_at = ${new Date(env.now())} where id = ${t.id} and org_id = ${tx.orgId}`
  return true
}

/** The caller opened the thread: its unread dot clears. */
export async function markThreadRead(env: Pick<CommentsEnv, 'now'>, tx: OrgTx, userId: string, threadId: string): Promise<void> {
  const found = await tx.named('specs.comments.thread_exists')<{ id: string }>`select id from spec_comment_threads where id = ${threadId} and org_id = ${tx.orgId}`
  if (!found[0]) throw new ApiError('not_found')
  const now = new Date(env.now())
  await tx.named('specs.comments.mark_read')`
    insert into spec_comment_reads (org_id, thread_id, user_id, last_read_at) values (${tx.orgId}, ${threadId}, ${userId}, ${now})
    on conflict (org_id, thread_id, user_id) do update set last_read_at = greatest(spec_comment_reads.last_read_at, excluded.last_read_at)`
}

export interface ListThreadsQuery {
  status: 'open' | 'resolved' | 'all'
  /** RVW-1: threads of one kind only; `none`: normal comments. */
  kind?: FindingKind | 'none' | undefined
  limit: number
  cursor?: string | undefined
}

const badCursor = () => new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })

export function encodeThreadCursor(t: { moment: string; id: string }): string {
  return Buffer.from(`t.${t.moment}.${t.id}`, 'utf8').toString('base64url')
}

export function decodeThreadCursor(cursor: string | undefined): { at: string; id: string } | null {
  if (cursor === undefined) return null
  const text = /^[A-Za-z0-9_-]{1,200}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : ''
  const m = /^t\.(.+Z)\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(text)
  if (!m || !isMoment(m[1])) throw badCursor()
  return { at: m[1], id: m[2] as string }
}

/** These threads of the document, oldest first. */
export async function threadViews(tx: OrgTx, userId: string, documentId: string, ids: readonly string[]): Promise<ThreadView[]> {
  const rows = await tx.named('specs.comments.threads')<ThreadRow>`
    select ${THREAD_COLUMNS(tx)}
    from spec_comment_threads t left join users ur on ur.id = t.resolved_by left join users uc on uc.id = t.created_by left join users urt on urt.id = t.rated_by
    where t.org_id = ${tx.orgId} and t.document_id = ${documentId} and t.id = any(${uuidArray(ids)}::uuid[])
    order by t.created_at, t.id`
  return viewsOf(tx, userId, rows)
}

/** A document's threads of a status with their comments, oldest first (the panel sorts them by where they point). */
export async function listThreads(tx: OrgTx, userId: string, documentId: string, query: ListThreadsQuery): Promise<{ items: ThreadView[]; nextCursor: string | null; reviewedAt: string | null }> {
  const after = decodeThreadCursor(query.cursor)
  const statuses = query.status === 'all' ? '{open,resolved}' : `{${query.status}}`
  const rows = await tx.named('specs.comments.list')<ThreadRow & { moment: string }>`
    select ${THREAD_COLUMNS(tx)}, ${momentOf(tx, tx.fragment`t.created_at`)} as moment
    from spec_comment_threads t left join users ur on ur.id = t.resolved_by left join users uc on uc.id = t.created_by left join users urt on urt.id = t.rated_by
    where t.org_id = ${tx.orgId} and t.document_id = ${documentId} and t.status = any(${statuses}::text[])
      and (${query.kind ?? null}::text is null or coalesce(t.kind, 'none') = ${query.kind ?? null}::text)
      and (${after?.at ?? null}::timestamptz is null or (t.created_at, t.id) > (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    order by t.created_at, t.id
    limit ${query.limit + 1}`
  const more = rows.length > query.limit
  const page = rows.slice(0, query.limit)
  const last = page[page.length - 1]
  const reviewed = await tx.named('specs.comments.reviewed_at')<{ at: Date | null }>`select reviewed_at as at from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
  return { items: await viewsOf(tx, userId, page), nextCursor: more && last ? encodeThreadCursor(last) : null, reviewedAt: iso(reviewed[0]?.at ?? null) }
}

// ── orphans ─────────────────────────────────────────────────────────────────

/**
 * The `comments.orphaned` handler: places the document's open range threads in the live document; a thread whose
 * text is gone gets `orphaned_at` (recorded as `specs.comment.orphaned`), one whose text is back loses it. A thread
 * whose words were found at another place is anchored there from now on: with their place kept, they may change there too.
 */
export async function reconcileOrphans(env: CommentsEnv, e: Pick<DocumentMaterialized, 'orgId' | 'documentId' | 'specId'>): Promise<{ orphaned: number; restored: number }> {
  const open = await env.db.withOrg(
    e.orgId,
    (tx) =>
      tx.named('specs.comments.open_ranges')<{ id: string; projectId: string; anchor: CommentAnchor; orphanedAt: Date | null }>`
        select id, project_id as "projectId", anchor, orphaned_at as "orphanedAt" from spec_comment_threads
        where org_id = ${tx.orgId} and document_id = ${e.documentId} and status = 'open' and anchor->>'type' = 'range'`,
    { name: 'specs.comments.open_ranges' },
  )
  if (open.length === 0) return { orphaned: 0, restored: 0 }
  const read = env.readLiveDocument ?? readLiveDocument
  const found = await read(e.orgId, e.documentId, ({ doc, adapter, kind }) => {
    const places = adapter.commentPlaces(doc, kind, open.map((t) => t.anchor as Extract<CommentAnchor, { type: 'range' }>))
    const moved = open.flatMap(({ id }, i) => (places[i]?.isMoved ? [{ id, at: places[i] }] : []))
    const anchors = adapter.placesAt(doc, kind, moved.map((m) => m.at))
    return { placed: places, moved: moved.map(({ id }, i) => ({ id, ...anchors[i]! })) }
  })
  if (!found) return { orphaned: 0, restored: 0 }
  const { placed, moved } = found
  const gone = open.filter((t, i) => placed[i] === null && t.orphanedAt === null)
  const back = open.filter((t, i) => placed[i] !== null && t.orphanedAt !== null)
  if (gone.length === 0 && back.length === 0 && moved.length === 0) return { orphaned: 0, restored: 0 }
  const out = await env.db.withOrg(
    e.orgId,
    async (tx) => {
      const now = new Date(env.now())
      const orphaned = gone.length
        ? await tx.named('specs.comments.orphan')<{ id: string }>`
            update spec_comment_threads set orphaned_at = ${now}, updated_at = ${now}
            where org_id = ${tx.orgId} and id = any(${uuidArray(gone.map((t) => t.id))}::uuid[]) and orphaned_at is null and status = 'open'
            returning id`
        : []
      if (back.length) {
        await tx.named('specs.comments.unorphan')`
          update spec_comment_threads set orphaned_at = null, updated_at = ${now}
          where org_id = ${tx.orgId} and id = any(${uuidArray(back.map((t) => t.id))}::uuid[])`
      }
      if (moved.length) {
        await tx.named('specs.comments.follow_moved')`
          update spec_comment_threads t set anchor = t.anchor || jsonb_build_object('start', m.start, 'end', m."end")
          from jsonb_to_recordset((${{ v: moved }}::jsonb) -> 'v') as m(id uuid, start jsonb, "end" jsonb)
          where t.org_id = ${tx.orgId} and t.id = m.id and t.status = 'open'`
      }
      const byId = new Map(gone.map((t) => [t.id, t]))
      for (const { id } of orphaned) {
        const t = byId.get(id)!
        await recordSpecsEvent(tx, env.events, {
          ...commentEvent('specs.comment.orphaned', { thread: { id, projectId: t.projectId, documentId: e.documentId, anchor: t.anchor }, specId: e.specId }),
          source: 'system',
          actorUserId: null,
        })
      }
      return { orphaned: orphaned.length, restored: back.length }
    },
    { name: 'specs.comments.reconcile' },
  )
  if (out.orphaned > 0) env.metrics.orphaned.inc({}, out.orphaned)
  return out
}

/** For each thread on a passage that somebody changed since: what stands there now. */
export async function changedPassages(read: typeof readLiveDocument, orgId: string, documentId: string, threads: ReadonlyArray<{ id: string; status: CommentThreadStatus; anchor: CommentAnchor }>): Promise<Map<string, string>> {
  const on = threads.flatMap(({ id, status, anchor }) => (status === 'open' && anchor.type === 'range' ? [{ id, anchor }] : []))
  if (on.length === 0) return new Map()
  const places = await read(orgId, documentId, ({ doc, adapter, kind }) => adapter.commentPlaces(doc, kind, on.map((t) => t.anchor)))
  return new Map(on.flatMap(({ id }, i) => { const now = places?.[i]?.textNow; return now ? [[id, now] as const] : [] }))
}

/**
 * Registers `comments.orphaned` (main.ts, where the co-editing service runs). Returns a function that removes it. It
 * also runs after stored updates that left the Markdown as it was (`unchanged`): a thread on a suggestion's inserted
 * text (GRN-6.2's guesses are on the agent's) loses its text when the suggestion is rejected, and the Markdown, which
 * holds no pending insertion, does not change then.
 */
export function startComments(env: CommentsEnv): () => void {
  onDocumentMaterialized(
    'comments.orphaned',
    async (e) => {
      try {
        await reconcileOrphans(env, e)
      } catch (err) {
        env.logger.warn('Comment orphan check failed', { event: 'specs.comment.orphan_check_failed', document_id: e.documentId, error_name: err instanceof Error ? err.name : typeof err })
      }
    },
    { unchanged: true },
  )
  return () => offDocumentMaterialized('comments.orphaned')
}

// ── routes ──────────────────────────────────────────────────────────────────

type R = typeof SPECS_COMMENTS_ROUTES

export function commentActorOf(ctx: RequestContext): CommentActor {
  return actorOf(ctx)
}

export function commentHandlers(deps: AppDeps): Handlers<R> {
  const env = () => commentsEnv(deps)
  return {
    'specs.comments.listThreads': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource, guests: true },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        return listThreads(orgScope(ctx).tx, commentActorOf(ctx).userId, params.documentId, query as ListThreadsQuery)
      },
    },

    'specs.comments.createThread': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: sharedDocumentResource, transaction: 'authz-only', guests: true },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const view = await createThread(env(), commentActorOf(ctx), params.orgId, params.documentId, body)
        traceProject(ctx, view.projectId)
        return view
      },
    },

    'specs.comments.reply': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: threadResource, transaction: 'authz-only', guests: true },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const view = await replyToThread(env(), commentActorOf(ctx), params.orgId, params.threadId, body)
        traceProject(ctx, view.projectId)
        return view
      },
    },

    'specs.comments.edit': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: commentResource, transaction: 'authz-only', guests: true },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return commentJson(await editComment(env(), commentActorOf(ctx), params.orgId, params.commentId, body))
      },
    },

    'specs.comments.delete': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: commentResource, transaction: 'authz-only', guests: true },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        return commentJson(await deleteComment(env(), commentActorOf(ctx), params.orgId, params.commentId))
      },
    },

    'specs.comments.resolve': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: threadResource, transaction: 'authz-only', guests: true },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const view = await setThreadStatus(env(), commentActorOf(ctx), params.orgId, params.threadId, 'resolved', body ?? {})
        traceProject(ctx, view.projectId)
        return view
      },
    },

    'specs.comments.reopen': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: threadResource, transaction: 'authz-only', guests: true },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const view = await setThreadStatus(env(), commentActorOf(ctx), params.orgId, params.threadId, 'open')
        traceProject(ctx, view.projectId)
        return view
      },
    },

    'specs.comments.setAudience': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: threadResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const view = await setThreadAudience(env(), commentActorOf(ctx), params.orgId, params.threadId, body.membersOnly)
        traceProject(ctx, view.projectId)
        return view
      },
    },

    'specs.comments.setKind': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: threadResource, transaction: 'authz-only', guests: true },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const view = await setThreadKind(env(), commentActorOf(ctx), params.orgId, params.threadId, body.kind)
        traceProject(ctx, view.projectId)
        return view
      },
    },

    'specs.comments.counts': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return openFindingCounts(orgScope(ctx).tx, params.projectId)
      },
    },

    'specs.comments.markRead': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: threadResource, guests: true },
      // a write of the caller's own row: the state-changing bound
      rateLimit: WRITES,
      audit: { none: 'marks a thread read for the caller only (its unread dot); nothing anyone else sees changes' },
      async handle(ctx, { params }) {
        await markThreadRead(deps, orgScope(ctx).tx, commentActorOf(ctx).userId, params.threadId)
        return undefined
      },
    },
  }
}
