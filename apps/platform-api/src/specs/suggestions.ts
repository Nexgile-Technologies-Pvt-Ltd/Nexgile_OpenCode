/**
 * Tracked suggestions (SPC-04): the record of each suggestion, and the one way it is created, decided or withdrawn.
 * The change itself is marks in the document's CRDT (`@nexgile/spec-editor`'s `suggestions.ts`): the Markdown copy
 * holds the text as if every pending suggestion were rejected.
 *
 * - `createSuggestion` (`POST …/documents/:documentId/suggestions`, `specs.document.suggest`): for people who may
 *   only suggest and for programs (an agent, an automation, an MCP client, an API token). In one server change
 *   (SPC-02's `applyServerChange`) the anchor is found in the current text, relative positions first, else the
 *   unique occurrence of `prefix + exact + suffix` (409 `anchor_not_found`, 409 `anchor_ambiguous` with
 *   `details.count`), and the marks are written; then the record is stored. `source` and `source_ref` come from the
 *   caller (`SuggestionActor`), never from the body. With `typed`, a person corrects what they suggested themselves: a change
 *   of the words of a pending suggestion of theirs changes that one, whose record is the answer (`proposeTyped`).
 * - `registerSuggestion` (`POST …/suggestions/register`, `specs.document.edit`): a writer's editor writes the marks
 *   itself and registers the id with its first mark. Idempotent per person: the same id from its author answers the
 *   record, from anyone else 409 `suggestion_id_taken`.
 * - Limits (step 9): at most `SPECS_MAX_PENDING_SUGGESTIONS` (500) pending in a document (422 `limit_reached`); an
 *   API token or MCP client creates at most 30 a minute (429 `rate_limited` with `Retry-After`; a person's own are the
 *   route's 60); a program source (an agent run, an automation, an MCP client, a token) that made 200 in a document in
 *   the last hour is paused there until the oldest of them is an hour old (429 `suggestions_paused` with
 *   `Retry-After`), and the people who may decide are told once (`specs.suggestion.proposed`, reason `paused`).
 * - `decideSuggestion` (accept, reject; `specs.suggestion.decide`) and `withdrawSuggestion` (the author): the record
 *   row is locked (`for no key update`), only a `pending` one is decided (409 `already_decided` with who and when), and the
 *   decision is one server change through SPC-15's `adapter.edit`. Marks no longer in the document make the record
 *   `outdated` (409 `suggestion_outdated`). A server change is stored before any connection sees it (SPC-02's room),
 *   so a change that cannot be stored leaves the record `pending` and the document as it was (503 `unavailable`,
 *   which the panel shows as `specs.suggestions.errors.notApplied` with Retry).
 * - `decideSuggestions` (`POST …/suggestions/decide`): up to 500 of a document's pending suggestions, by ids, author or
 *   source (or, for EDT-1's chat changes, an Ask the agent chat), in one server change, all or none. A bulk accept leaves
 *   out a program's suggestion whose marked text is no longer the text it proposed (`skipped`, `changed_after_proposal`;
 *   it can be accepted on its own), unless only the person who accepts wrote in the document since, those that write
 *   different words for the same text (`same_text`: a person takes one of them), and ones whose text is gone (`outdated`).
 *   The text until then is kept as a version when no version holds it yet (`keepTextBefore`, #1865).
 * - #1345: accepting a suggestion takes the words of the others for the same text away with it, and these are `outdated`:
 *   they would stand beside the accepted ones. A replacement an Ask the agent chat makes for a text that its own pending
 *   one replaces takes the place of that one, which is `withdrawn` (`supersedeOwn`).
 * - `pendingDocuments` (`GET …/spec-projects/:projectId/pending-suggestions`, `specs.project.view`; EDT-2's review bar,
 *   **Next document**): the project's documents with pending suggestions under the bar's filter (a source, an author,
 *   an agent chat, a drift check), with their counts, in the project's order or the chat's, starting after the
 *   document open now and wrapping around.
 * - LIV-5: what a person decides in the app is kept for a day with what it takes to undo it (decision-undos.ts). `undoDecisions`
 *   (`POST …/suggestions/undo`) has the suggestions of such a decision wait again, with their sources and the comments they answer.
 * - Notifications (PLT-12 through `SpecsNotifier`, in the decision's transaction, ids only): the author is told of a
 *   decision by someone else (`specs.suggestion.decided`, one per author and decision call); the people who may decide
 *   are told of an agent's or automation's suggestions at most once per document in 10 minutes
 *   (`specs.suggestion.proposed`).
 * - On an approved document (`spec_documents.lock = 'approved'`) a decision asks the check registered with
 *   `registerLockedDecisionCheck` (SPC-07's `canDecideOnLocked`), in a transaction of its own that commits first;
 *   without one it is 409 `document_locked`.
 * - TRC-1: a program may name sources with a suggestion (`sources`: files and the words its criteria rest on, checked by
 *   requirement-sources.ts before). Each is placed in the text as it would be with the suggestion accepted and stored
 *   with the record; accepting makes it count, and rejecting, withdrawing or outdating the suggestion deletes it, in
 *   the same transaction as the decision (source-rows.ts).
 * - After every stored change (SPC-02's `onDocumentMaterialized` with `unchanged`, since marks alone leave the
 *   Markdown as it was), `suggestions.outdated` compares the document's pending records with the marks the live
 *   document holds: a record whose marks are gone becomes `outdated` (once its marks had been seen, or 10 minutes
 *   after it was registered), and a writer's record takes its before and after text from its marks. One whose marks
 *   are in the document again within a day (an undo brings its text back) waits again: marks of a record that nobody can
 *   decide would stay in the text (#1116).
 *
 * Activity and audit: `specs.suggestion.created|accepted|rejected|withdrawn|outdated|taken_back|reopened` with ids, source, kind and
 * byte counts, never the text.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  OFFERS_AT_ONCE,
  SUGGESTION_LIMITS,
  type BulkSkipReason,
  type CommentOffer,
  type CreateSuggestionBody,
  type RegisterSuggestionBody,
  type SPECS_SUGGESTIONS_ROUTES,
  type SuggestionAnchorInput,
  type SuggestionKindName,
  type SuggestionSource,
  type PendingSuggestionsDocument,
  type PendingSuggestionsDocuments,
  type SuggestionSourceRef,
  type SuggestionStatus,
  type TakeBackReason,
  type UndoDecisionReason,
  type WriteSuggestionBody,
} from '@nexgile/platform-client'
import {
  applyUndo,
  decideSuggestion as decideMarks,
  editInTurn,
  findUndo,
  hasNewLines,
  insertPlace,
  newLinesPlace,
  overtakenBy,
  ownInsertedText,
  ownWordsAt,
  parseSpecMarkdown,
  kindNamesItems,
  proposeBlockSuggestion,
  proposeSuggestion,
  proposeTyped,
  replacesNothing,
  rivalsAmong,
  SPEC_QUOTE_LIMITS,
  SpecSerializeError,
  reopen,
  reopenPlaces,
  storedUndo,
  suggestionsIn,
  SuggestionTargetError,
  TYPED_ON_MS,
  undoPlaces,
  type CollabDocAdapter,
  type NewLinesPlace,
  type ReopenPlace,
  type SpecAnchor,
  type SpecDocumentKind,
  type SpecQuote,
  type StoredUndoPlace,
  type SuggestionInDoc,
  type SuggestionTargetReason,
  type UndoPlace,
} from '@nexgile/spec-editor'
import { proposeBlocksChange } from '@nexgile/spec-editor/block-changes'
import { applySuggestionSteps, type SuggestionStepsRefusal } from '@nexgile/spec-editor/suggestion-steps'
import { sourceAnchorsOf, type SourceAnchor } from '@nexgile/spec-model'
import { misplacedRequirements } from '@nexgile/spec-model/feature-rule-ids'
import { countedCriteria } from '@nexgile/spec-model/requirement-form'
import { plainTaskMetaLines } from '@nexgile/spec-model/tasks-md'
import { defaultResourceGrants, orgScope, type ResourceGrantRegistry, type ResourceRef } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { isMoment, momentOf } from '../http/moments.ts'
import type { RateLimitRule, RateLimitStore } from '../http/middleware/rate-limit.ts'
import { stateNote, withStateNote } from '../knowledge/states/note.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../notifications/producers.ts'
import type { Counter } from '../observability/metrics.ts'
import type { Logger } from '../observability/logger.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext, type SpecsVerb } from './activity.ts'
import { peopleToTell, refuseReadOnly, specsResolver } from './authz.ts'
import { insertedAfter } from '../mcp/tools/quote-forms.ts'
import { noteInAnsweredThread, reopenAnsweredThread, resolveAnsweredThread } from './comments.ts'
import { onlyChangedBy } from './collab/authors.ts'
import { applyServerChange, readLiveDocument, ServerChangeStoredError, type ServerChangeMutate, type ServerChangeOptions, type ServerChangeSource } from './collab/index.ts'
import { onDocumentMaterialized, offDocumentMaterialized, runMaterializedHandlers, type DocumentMaterialized } from './collab/materialize.ts'
import { writeDocumentVersion, type VersionContext } from './collab/versions.ts'
import { forgetUndone, keepDecision, keptDecisions, keptPlaces, wholePlaces, type KeptDecision, type KeptPlace } from './decision-undos.ts'
import { documentLink, type DocumentLink } from './document-link.ts'
import { belowHeading, goesOnInHeading, headingOf } from './heading-changes.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, sharedDocumentResource, traceProject, WRITES } from './http.ts'
import { suggestionsDecided } from './old-system/queue.ts'
import { carryTo } from './restricted/carry.ts'
import { insertSources, placeSources, recordSourcesAdded, textWithAccepted, type CheckedSource, type InsertedSource, type SuggestedSources } from './requirement-sources.ts'
import { activateSourcesInTx, dropSourcesInTx, sourcesWaitWith } from './source-rows.ts'
import { keepReplaced, keepSources, restoreSourcesInTx, sourcesCountWith, takeSourcesBackInTx, type UndoneSources } from './source-undo.ts'
import type { SpecsChangeActor } from './store.ts'
import { sourceRefOf, type WordWritten } from './source-ref.ts'

/** The caller of a suggestion change: a person, or a program acting for one, with what to show on its badge. */
export interface SuggestionActor extends SpecsChangeActor {
  /** The agent run, automation, MCP client or API token behind a non-person source (shown on the badge). */
  sourceDetails?: SuggestionSourceRef
  /** SGN-3.3: who made the change in the Word file the caller brings it back from. */
  word?: WordWritten
}

/** A writer's record that never showed its marks is outdated after this long (its marks may arrive after it). */
export const UNSEEN_MARKS_GRACE_MS = 10 * 60_000
/** Per person, 60 creations a minute (step 9; an API token or MCP client also has `PROGRAM_CREATES`). */
export const SUGGESTION_CREATES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Per API token or MCP client, 30 creations a minute (counted in the routes' rate-limit store). */
export const PROGRAM_CREATES = { limit: SUGGESTION_LIMITS.programPerMinute, windowSeconds: 60 } as const
/** A program source's suggestions in a document are counted over this window (the hourly pause). */
export const PAUSE_WINDOW_MS = 60 * 60_000
/** `specs.suggestion.proposed` is sent at most once per document in this window. */
export const PROPOSED_WINDOW_MS = 10 * 60_000

/** `decide_locked`: the decision leaves the approved text as it is (a rejected suggestion goes), so nothing is reopened (SCP-3). */
export type LockedDecision = 'reopen_then_decide' | 'decide_locked' | 'refuse'
/** SPC-07's rule for deciding on an approved document: `suggestion` is the first one, `about` all that the decision is about. */
export type LockedDecisionCheck = (tx: OrgTx, actor: SuggestionActor, suggestion: SuggestionRow, about: { decision: SuggestionDecisionName; ids: readonly string[] }) => Promise<LockedDecision>

let lockedCheck: LockedDecisionCheck | null = null

/**
 * Registers the rule for decisions on an approved document (SPC-07 step 6). It runs in a transaction of its own,
 * committed before the decision, so it may reopen the document. Returns a function that removes it (tests).
 */
export function registerLockedDecisionCheck(check: LockedDecisionCheck): () => void {
  if (lockedCheck) throw new Error('registerLockedDecisionCheck: a check is already registered')
  lockedCheck = check
  return () => {
    if (lockedCheck === check) lockedCheck = null
  }
}

/** The `spec_suggestion` resolver: a suggestion's project (null for one whose document or spec is deleted); a share of its document counts (EDT-7). */
export function registerSuggestionResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (registry.get('spec_suggestion')) return
  registry.register(
    specsResolver('spec_suggestion', async (tx, id) => {
      const rows = await tx.named('specs.authz.suggestion')<{ projectId: string; documentId: string; deleted: boolean }>`
        select s.project_id as "projectId", s.document_id as "documentId", (d.deleted_at is not null or sp.deleted_at is not null) as deleted
        from spec_suggestions s join spec_documents d on d.id = s.document_id and d.org_id = s.org_id
        left join specs sp on sp.id = d.spec_id
        where s.id = ${id} and s.org_id = ${tx.orgId}`
      const row = rows[0]
      return row && !row.deleted ? { projectId: row.projectId, sharedDocumentId: row.documentId } : null
    }),
  )
}

export const suggestionResource = (i: { params: { orgId: string; suggestionId: string } }): ResourceRef => ({ type: 'spec_suggestion', id: i.params.suggestionId, orgId: i.params.orgId })

// ── records ─────────────────────────────────────────────────────────────────

export interface SuggestionRow {
  id: string
  projectId: string
  documentId: string
  authorUserId: string | null
  authorName: string | null
  source: SuggestionSource
  sourceRef: SuggestionSourceRef | null
  /** DPH-1: the title of the finished change it comes from, for a reader who may open that. */
  finishedSpec?: string | null
  sourceKey: string
  kind: SuggestionKindName
  anchor: { quote?: Partial<SpecQuote>; start?: unknown; end?: unknown }
  beforeText: string
  afterText: string
  afterSha256: string | null
  /** The words as they were accepted, when somebody had changed what a program proposed; null otherwise. */
  acceptedText: string | null
  truncated: boolean
  note: string | null
  decisionNote: string | null
  status: SuggestionStatus
  marksSeenAt: Date | null
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: Date | null
  /** SYNC-4: the comment thread it answers (resolved when it is accepted), of the same document or of a finding that contradicts this one; null for most. */
  answersThreadId: string | null
  /** RVW-5: the other findings that this answer settles. */
  settlesThreadIds: string[] | null
  /** The thread is of this document: only then is it named to a reader, who may not be able to open the other one. */
  answersHere: boolean
  /** RVW-4: it was accepted, and what it takes to undo it is stored (`takeBackAccepted`). */
  canUndo: boolean
  createdAt: Date
  updatedAt: Date
}

const ROW_COLUMNS = (tx: OrgTx) => tx.fragment`
  s.id, s.project_id as "projectId", s.document_id as "documentId", s.author_user_id as "authorUserId", ua.display_name as "authorName",
  s.source, s.source_ref as "sourceRef",
  case when s.source_ref ? 'finishedSpecId' then (select left(f.title, 200) from specs f where f.org_id = s.org_id and f.id = (s.source_ref->>'finishedSpecId')::uuid and f.deleted_at is null) end as "finishedSpec", s.source_key as "sourceKey", s.kind, s.anchor, s.before_text as "beforeText", s.after_text as "afterText",
  s.after_sha256 as "afterSha256", s.accepted_text as "acceptedText", s.truncated, s.note, s.decision_note as "decisionNote", s.status, s.marks_seen_at as "marksSeenAt",
  s.decided_by as "decidedBy", ud.display_name as "decidedByName", s.decided_at as "decidedAt", s.answers_thread_id as "answersThreadId", s.settles_thread_ids as "settlesThreadIds",
  exists (select 1 from spec_comment_threads t where t.org_id = s.org_id and t.id = s.answers_thread_id and t.document_id = s.document_id) as "answersHere",
  s.undo is not null as "canUndo", s.created_at as "createdAt", s.updated_at as "updatedAt"`

async function readRow(tx: OrgTx, id: string): Promise<SuggestionRow | null> {
  const rows = await tx.named('specs.suggestions.get')<SuggestionRow>`
    select ${ROW_COLUMNS(tx)}
    from spec_suggestions s left join users ua on ua.id = s.author_user_id left join users ud on ud.id = s.decided_by
    where s.id = ${id} and s.org_id = ${tx.orgId}`
  return rows[0] ?? null
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)

/** The answer of every suggestion route. */
export function suggestionJson(r: SuggestionRow) {
  const quote = r.anchor?.quote ?? {}
  return {
    id: r.id,
    projectId: r.projectId,
    documentId: r.documentId,
    authorUserId: r.authorUserId,
    authorName: r.authorName,
    source: r.source,
    sourceRef: { ...r.sourceRef, ...(r.finishedSpec ? { finishedSpec: r.finishedSpec } : {}) },
    kind: r.kind,
    quote: { exact: String(quote.exact ?? ''), prefix: String(quote.prefix ?? ''), suffix: String(quote.suffix ?? '') },
    beforeText: r.beforeText,
    afterText: r.afterText,
    ...(r.acceptedText !== null ? { acceptedText: r.acceptedText } : {}),
    truncated: r.truncated,
    note: r.note,
    status: r.status,
    decidedBy: r.decidedBy,
    decidedByName: r.decidedByName,
    decidedAt: iso(r.decidedAt),
    decisionNote: r.decisionNote,
    answersThreadId: r.answersHere ? r.answersThreadId : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }
}

/** The first `max` UTF-8 bytes of `text`, never splitting a character. */
export function cutUtf8(text: string, max: number): { text: string; cut: boolean } {
  if (Buffer.byteLength(text, 'utf8') <= max) return { text, cut: false }
  let bytes = 0
  let end = 0
  for (const ch of text) {
    const size = Buffer.byteLength(ch, 'utf8')
    if (bytes + size > max) break
    bytes += size
    end += ch.length
  }
  return { text: text.slice(0, end), cut: true }
}

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

/** What the hourly pause and the per-source limit count by: the person, the token, the MCP client, the agent run, the automation. */
export function sourceKeyOf(actor: SuggestionActor): string {
  const d = actor.sourceDetails ?? {}
  const ref = actor.sourceRef
  const key = (() => {
    // a person took what a program offered (RVW-4): it is not one more of the program's
    if (d.offer) return `person:${actor.userId}`
    switch (actor.source) {
      case 'person':
        return `person:${actor.userId}`
      case 'api':
        return `api:${d.tokenId ?? ref ?? actor.userId}`
      case 'mcp':
        return `mcp:${actor.userId}:${d.clientName ?? ref ?? 'client'}`
      case 'agent':
        return `agent:${d.agentRunId ?? ref ?? actor.userId}`
      case 'automation':
        return `automation:${d.automationId ?? ref ?? actor.userId}`
    }
  })()
  return key.slice(0, 300)
}

/** The server change's source of a suggestion change. */
function changeSourceOf(actor: SuggestionActor, ref: string): ServerChangeSource {
  const kind: ServerChangeSource['kind'] = actor.source === 'person' ? 'suggestions' : actor.source
  return { kind, actorUserId: actor.userId, ref }
}

interface DocumentInfo {
  id: string
  projectId: string
  specId: string | null
  kind: SpecDocumentKind
  lock: string
}

async function readDocument(tx: OrgTx, documentId: string): Promise<DocumentInfo | null> {
  const rows = await tx.named('specs.suggestions.document')<DocumentInfo & { deleted: boolean }>`
    select d.id, d.project_id as "projectId", d.spec_id as "specId", d.kind, d.lock, (d.deleted_at is not null or s.deleted_at is not null) as deleted
    from spec_documents d left join specs s on s.id = d.spec_id
    where d.id = ${documentId} and d.org_id = ${tx.orgId}`
  const row = rows[0]
  return row && !row.deleted ? row : null
}

// ── the service ─────────────────────────────────────────────────────────────

export interface SuggestionsMetrics {
  created: Pick<Counter, 'inc'>
  decided: Pick<Counter, 'inc'>
  outdated: Pick<Counter, 'inc'>
  anchorFailures: Pick<Counter, 'inc'>
  applyFailures: Pick<Counter, 'inc'>
  paused: Pick<Counter, 'inc'>
}

/** What the suggestion functions need: the database, the audit sink, the clock, metrics, logs and the live documents. */
export interface SuggestionsEnv {
  db: Db
  events: SpecsEventContext
  now: () => number
  metrics: SuggestionsMetrics
  logger: Logger
  /**
   * OPS-16: whether a flag is on for the caller (`specs.agent_drafting` stops agents' suggestions; SYNC-4's
   * `specs.suggestion_answers` stops suggestions that answer a comment thread, and the resolve when one is accepted;
   * TRC-1's `specs.requirement_sources`, without which the taken change of a finding names no source).
   */
  flagEnabled?: (key: 'specs.agent_drafting' | 'specs.suggestion_answers' | 'specs.requirement_sources', ctx: { orgId: string; userId: string }) => boolean
  /** SPC-02's `applyServerChange` and `readLiveDocument` (tests may pass others). */
  applyServerChange?: typeof applyServerChange
  readLiveDocument?: typeof readLiveDocument
  /** SPECS_MAX_PENDING_SUGGESTIONS (at most 500). */
  maxPending?: number
  /** The routes' rate-limit store, for `PROGRAM_CREATES`; without one programs are limited by the pause only. */
  rateLimits?: Pick<RateLimitStore, 'hit'>
  /** PLT-12's notifier for `specs.*` types; without one nobody is notified. */
  notifier?: SpecsNotifier
  /** What a version needs (`keepTextBefore`); without it "Accept all" keeps none. */
  versions?: Pick<VersionContext, 'maxDocumentBytes' | 'onVersionWritten'>
}

export function suggestionsEnv(deps: AppDeps): SuggestionsEnv {
  const m = deps.metrics
  return {
    db: deps.db,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => m.specsActivityJobsEnqueued.inc({ subscriber }) },
    now: deps.now,
    metrics: {
      created: m.specsSuggestionsCreated,
      decided: m.specsSuggestionsDecided,
      outdated: m.specsSuggestionsOutdated,
      anchorFailures: m.specsSuggestionsAnchorFailures,
      applyFailures: m.specsSuggestionsApplyFailures,
      paused: m.specsSuggestionsPaused,
    },
    logger: deps.logger,
    flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx),
    maxPending: deps.config.specs.maxPendingSuggestions,
    rateLimits: deps.rateLimitStore,
    notifier: createSpecsNotifier(deps.notifier),
    versions: { maxDocumentBytes: deps.config.specs.maxDocumentBytes, onVersionWritten: (kind) => m.specsVersionsWritten.inc({ kind }) },
  }
}

/** What ends a trial (`trialEnv`): everything was checked, and nothing was written. */
export class SuggestionTrialDone extends Error {
  override name = 'SuggestionTrialDone'
}

/**
 * An env that makes no suggestion: it is placed in a copy of the live document with every check of a real one, and then
 * thrown away with `SuggestionTrialDone`. For a call that waits for a person: what it says wrong is the agent's to correct
 * now, not a refusal that the person reads after they said yes. A program's trial does not count as one of its suggestions.
 */
export function trialEnv(env: SuggestionsEnv): SuggestionsEnv {
  const { rateLimits: _uncounted, ...rest } = env
  const apply = env.applyServerChange ?? applyServerChange
  return {
    ...rest,
    applyServerChange: (orgId, documentId, source, mutate, options) =>
      apply(
        orgId,
        documentId,
        source,
        (at) => {
          mutate(at)
          throw new SuggestionTrialDone()
        },
        options,
      ),
  }
}

const textBytes = (text: string) => Buffer.byteLength(text, 'utf8')

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** A Postgres uuid[] literal (Bun binds a JS array as comma text). */
function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('spec_suggestions: not an id')
  return `{${ids.join(',')}}`
}

function invalid(path: string, message: string): ApiError {
  return new ApiError('validation_failed', undefined, { details: [{ path, message }] })
}

/** Checks a create's body beyond its schema: text by kind and its size in bytes. */
export function checkCreateInput(input: CreateSuggestionBody): void {
  if (input.kind === 'delete' && input.text !== undefined) throw invalid('body.text', 'a deletion has no text')
  if (input.kind !== 'delete' && !input.text) throw invalid('body.text', `${input.kind === 'insert' ? 'an insertion' : 'a replacement'} needs text`)
  if (input.text !== undefined && textBytes(input.text) > SUGGESTION_LIMITS.textBytes) throw invalid('body.text', `is longer than ${SUGGESTION_LIMITS.textBytes} bytes`)
}

const toQuote = (q: { exact: string; prefix?: string | undefined; suffix?: string | undefined } | undefined): SpecQuote => ({ exact: q?.exact ?? '', prefix: q?.prefix ?? '', suffix: q?.suffix ?? '' })

/** The range of an anchor in the live document; 409 `anchor_not_found` or `anchor_ambiguous`. */
export function resolveInputAnchor(adapter: CollabDocAdapter, doc: Parameters<CollabDocAdapter['read']>[0], kind: SpecDocumentKind, anchor: SuggestionAnchorInput): { from: number; to: number } {
  if ('relative' in anchor) {
    const range = adapter.resolveAnchor(doc, kind, { start: anchor.relative.start, end: anchor.relative.end, quote: toQuote(anchor.quote) })
    if (!range) throw new ApiError('anchor_not_found', undefined, { details: { reason: 'not_found' } })
    return range
  }
  const found = adapter.findQuote(doc, kind, toQuote(anchor.quote))
  if (found.count === 1 && found.from !== undefined && found.to !== undefined) return { from: found.from, to: found.to }
  if (found.count > 1) throw new ApiError('anchor_ambiguous', undefined, { details: { count: found.count } })
  throw new ApiError('anchor_not_found', undefined, { details: { reason: 'not_found' } })
}

function targetError(err: unknown): never {
  if (err instanceof SuggestionTargetError) throw invalid('body.anchor', err.message)
  if (err instanceof SpecSerializeError) throw invalid('body.text', 'the change would leave a document that does not fit its kind')
  throw err
}

/**
 * One server change of a suggestion. A change that was stored but whose Markdown copy is not written yet happened (the
 * copy follows), so its record is written too: `copied` is false then.
 */
async function change(env: SuggestionsEnv, orgId: string, documentId: string, source: ServerChangeSource, mutate: ServerChangeMutate, options?: ServerChangeOptions): Promise<{ copied: boolean }> {
  try {
    await (env.applyServerChange ?? applyServerChange)(orgId, documentId, source, mutate, options)
    return { copied: true }
  } catch (err) {
    if (!(err instanceof ServerChangeStoredError)) throw err
    env.logger.warn('Suggestion change stored before its Markdown copy', { event: 'specs.suggestion.copy_pending', document_id: documentId, suggestion_ids: source.ref ? [source.ref] : [] })
    return { copied: false }
  }
}

/** A decision, or its undoing, whose change of the document was refused or not stored: nothing changed. */
function notApplied(env: SuggestionsEnv, documentId: string, ids: readonly string[], err: unknown): ApiError {
  env.metrics.applyFailures.inc()
  env.logger.warn(ids.length === 1 ? 'Suggestion not applied' : 'Suggestions not applied', { event: 'specs.suggestion.apply_failed', suggestion_ids: ids, document_id: documentId, error_name: err instanceof Error ? err.name : typeof err })
  return err instanceof ApiError ? err : new ApiError('unavailable', 'The change could not be applied; try again.', { cause: err })
}

/** RUL-1: a look at the text without a new suggestion and with it accepted, in the change that writes its marks: throwing refuses it. */
export type AcceptedTextCheck = ((before: string, after: string) => void) & {
  /**
   * DPH-4: a feature's page that an agent writes in parts waits as several suggestions, and the heading that a new requirement stands under may be in an
   * earlier one. When the requirement has no place without them, both texts are read with everything that waits accepted.
   */
  withWaiting?: true
}

type PlacedSource = { anchor: SourceAnchor; checked: CheckedSource }
/** What the change that wrote a new suggestion's marks found. */
type WrittenMarks = { anchor: SpecAnchor; s: SuggestionInDoc; sources: PlacedSource[] }

/** TRC-1: where a new suggestion's sources stand, read in the change that writes its marks. RUL-1: and the check of its text. */
function placeNew(sources: SuggestedSources | undefined, doc: Parameters<CollabDocAdapter['read']>[0], adapter: CollabDocAdapter, kind: SpecDocumentKind, id: string, check?: AcceptedTextCheck): PlacedSource[] {
  const named = sources !== undefined && (sources.items.length > 0 || sources.unnamed !== undefined)
  if (!named && !check) return []
  const accepted = (ids: readonly string[]): string => {
    try {
      return textWithAccepted(doc, adapter, kind, ids)
    } catch (err) {
      // text that cannot be accepted has no places
      if (!(err instanceof SpecSerializeError)) throw err
      return ''
    }
  }
  let text = accepted([id])
  let before = adapter.toMarkdown(doc, kind)
  if (check?.withWaiting && kind === 'feature' && misplacedRequirements(before, text).length > 0) {
    const waiting = [...suggestionsIn(adapter.read(doc, kind)).keys()].filter((other) => other !== id)
    const [so, then] = waiting.length > 0 ? [accepted(waiting), accepted([...waiting, id])] : ['', '']
    if (then !== '' && misplacedRequirements(so, then).length === 0) [before, text] = [so, then]
  }
  check?.(before, text)
  return named ? placeSources(sources, before, text, kind) : []
}

interface EventInput {
  verb: Extract<SpecsVerb, `specs.suggestion.${string}`>
  row: Pick<SuggestionRow, 'id' | 'projectId' | 'documentId' | 'source' | 'kind' | 'beforeText' | 'afterText'>
  specId: string | null
}

function suggestionEvent(e: EventInput) {
  return {
    projectId: e.row.projectId,
    verb: e.verb,
    objectType: 'spec_suggestion',
    objectId: e.row.id,
    documentId: e.row.documentId,
    ...(e.specId ? { specId: e.specId } : {}),
    data: {
      project_id: e.row.projectId,
      document_id: e.row.documentId,
      source: e.row.source,
      kind: e.row.kind,
      before_bytes: textBytes(e.row.beforeText),
      after_bytes: textBytes(e.row.afterText),
    },
  }
}

/** 422 `limit_reached` when the document already holds the most pending suggestions it may. */
async function checkPending(env: SuggestionsEnv, tx: OrgTx, documentId: string): Promise<void> {
  const max = Math.min(env.maxPending ?? SUGGESTION_LIMITS.pendingPerDocument, SUGGESTION_LIMITS.pendingPerDocument)
  const rows = await tx.named('specs.suggestions.pending_count')<{ n: number }>`
    select count(*)::int as n from spec_suggestions where org_id = ${tx.orgId} and document_id = ${documentId} and status = 'pending'`
  if ((rows[0]?.n ?? 0) >= max) throw new ApiError('limit_reached', 'This document has as many pending suggestions as it may; decide some first.', { details: { limit: 'pending_suggestions', max } })
}

/**
 * When a program source's pause in this document ends (epoch ms), or null when it is not paused: it made
 * `perSourceHourly` suggestions there in the last hour, so it may make another once the oldest of them is an hour old.
 * `since` is when that oldest one was made (the pause's notification is sent once for it).
 */
async function pauseOf(env: SuggestionsEnv, tx: OrgTx, documentId: string, sourceKey: string): Promise<{ until: number; since: number; oldestId: string } | null> {
  const since = new Date(env.now() - PAUSE_WINDOW_MS)
  const rows = await tx.named('specs.suggestions.source_hour')<{ id: string; createdAt: Date }>`
    select id, created_at as "createdAt" from spec_suggestions
    where org_id = ${tx.orgId} and document_id = ${documentId} and source_key = ${sourceKey} and created_at > ${since}
    order by created_at desc
    offset ${SUGGESTION_LIMITS.perSourceHourly - 1} limit 1`
  const oldest = rows[0]
  return oldest ? { until: oldest.createdAt.getTime() + PAUSE_WINDOW_MS, since: oldest.createdAt.getTime(), oldestId: oldest.id } : null
}

const retryAfter = (env: SuggestionsEnv, until: number) => Math.max(1, Math.ceil((until - env.now()) / 1000))

/** 429 `rate_limited` past `PROGRAM_CREATES` for an API token or MCP client. */
async function checkProgramRate(env: SuggestionsEnv, actor: SuggestionActor): Promise<void> {
  if ((actor.source !== 'api' && actor.source !== 'mcp') || !env.rateLimits) return
  const hit = await env.rateLimits.hit(`specs.suggestions.program:${sourceKeyOf(actor)}`, PROGRAM_CREATES.limit, PROGRAM_CREATES.windowSeconds)
  if (hit.allowed) return
  const seconds = retryAfter(env, hit.resetAt)
  throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(seconds) }, details: { retryAfterSeconds: seconds } })
}

/** A short, stable form of a source key for dedupe keys (they hold no names). */
const sourceDigest = (key: string) => sha256Hex(key).slice(0, 16)

/**
 * Pauses whose deciders this instance already told (dedupe key → when the pause ends), so a source that keeps trying
 * while paused costs no notifier call (the dedupe key keeps it to one notification across instances too).
 */
const pausesTold = new Map<string, number>()
function rememberPause(key: string, until: number, now: number): void {
  if (pausesTold.size >= 1000) for (const [k, end] of pausesTold) if (end <= now) pausesTold.delete(k)
  if (pausesTold.size < 1000) pausesTold.set(key, until)
}

/** Whether an agent or automation already suggested in this document in this 10-minute window (its deciders were told then). */
async function proposedInWindow(env: SuggestionsEnv, tx: OrgTx, documentId: string, exceptId: string): Promise<boolean> {
  const start = new Date(Math.floor(env.now() / PROPOSED_WINDOW_MS) * PROPOSED_WINDOW_MS)
  const rows = await tx.named('specs.suggestions.proposed_window')<{ id: string }>`
    select id from spec_suggestions
    where org_id = ${tx.orgId} and document_id = ${documentId} and created_at >= ${start} and source in ('agent', 'automation') and id <> ${exceptId}
    limit 1`
  return rows.length > 0
}

/** The people who may decide are told of an agent's or automation's suggestion (at most once per document in 10 minutes). */
async function notifyProposed(env: SuggestionsEnv, tx: OrgTx, actor: SuggestionActor, projectId: string, link: DocumentLink, suggestionId: string, reason: 'proposed' | 'paused', dedupeKey: string): Promise<void> {
  if (!env.notifier) return
  await env.notifier.notify(tx, {
    type: 'specs.suggestion.proposed',
    orgId: tx.orgId,
    recipients: await peopleToTell(tx, projectId, 'suggestion.decide'),
    payload: { ...link, suggestionId, source: actor.source as 'agent' | 'automation' | 'mcp' | 'api', reason },
    actorId: actor.userId,
    dedupeKey,
  })
}

/** Of suggestions that an accepted one overtook, those that are outdated now: the document's own check may have marked them before the decision was stored. */
const outdatedOf = async (tx: OrgTx, ids: readonly string[]): Promise<SuggestionRow[]> => (await Promise.all(ids.map((id) => readRow(tx, id)))).filter((row): row is SuggestionRow => row?.status === 'outdated')

/** What the author of a suggestion is told; `overtaken`: another one was accepted that took its text away or wrote other words for it. */
const TOLD_AS = { accept: 'accepted', reject: 'rejected', overtaken: 'overtaken' } as const

/** Each author is told once of what someone else decided of theirs in one call (`count` of them, the first's id). */
async function notifyDecided(env: SuggestionsEnv, tx: OrgTx, actor: SuggestionActor, documentId: string, rows: readonly SuggestionRow[], decision: keyof typeof TOLD_AS, callId: string): Promise<void> {
  if (!env.notifier || rows.length === 0) return
  const byAuthor = new Map<string, SuggestionRow[]>()
  for (const r of rows) {
    if (!r.authorUserId || r.authorUserId === actor.userId) continue
    byAuthor.set(r.authorUserId, [...(byAuthor.get(r.authorUserId) ?? []), r])
  }
  if (byAuthor.size === 0) return
  const link = await documentLink(tx, documentId)
  if (!link) return
  const decider = await tx.named('specs.suggestions.decider_name')<{ name: string | null }>`select display_name as name from users where id = ${actor.userId}`
  const deciderName = decider[0]?.name ? decider[0].name.slice(0, 200) : null
  for (const [author, theirs] of byAuthor) {
    await env.notifier.notify(tx, {
      type: 'specs.suggestion.decided',
      orgId: tx.orgId,
      recipients: [author],
      // that there is a reason, never the reason
      payload: { ...link, suggestionId: theirs[0]!.id, decision: TOLD_AS[decision], count: theirs.length, deciderName, ...(decision === 'reject' && theirs.length === 1 && theirs[0]!.decisionNote?.trim() ? { hasReason: true as const } : {}) },
      actorId: actor.userId,
      dedupeKey: `suggestion-${decision === 'overtaken' ? decision : 'decided'}:${callId}`,
    })
  }
}

/**
 * The checks before a new suggestion's marks are written: the kill switch for agents, a program's rate, the document,
 * whether its project can be written, its pending limit, the thread it answers (SYNC-4) and a program source's hourly pause (whose deciders hear of it
 * once).
 */
async function checkCreate(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, answersThreadId?: string): Promise<DocumentInfo> {
  // RVW-4: a person pressed the button of a finding, or KNW-4 of a meeting: the words are the agent's, writing them is not its work
  const pressed = actor.sourceDetails?.offer !== undefined || actor.sourceDetails?.meeting === true
  // an automation's agent job (SAG-04) is the agent's work too: the same kill switch stops it
  const agentWork = !pressed && (actor.source === 'agent' || (actor.source === 'automation' && Boolean(actor.sourceDetails?.agentRunId)))
  if (agentWork && env.flagEnabled && !env.flagEnabled('specs.agent_drafting', { orgId, userId: actor.userId })) {
    throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_drafting' } })
  }
  if (answersThreadId !== undefined && env.flagEnabled && !env.flagEnabled('specs.suggestion_answers', { orgId, userId: actor.userId })) {
    throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.suggestion_answers' } })
  }
  if (!pressed) await checkProgramRate(env, actor)
  const checked = await env.db.withOrg(
    orgId,
    async (tx) => {
      const found = await readDocument(tx, documentId)
      if (!found) throw new ApiError('not_found')
      // RPL-9: an answer with many suggestions may still be at it when the system is switched off
      await refuseReadOnly(tx, found.projectId)
      if (answersThreadId !== undefined) await checkAnsweredThread(tx, documentId, answersThreadId)
      await checkPending(env, tx, documentId)
      if (pressed || actor.source === 'person') return { doc: found, paused: null }
      const key = sourceKeyOf(actor)
      const paused = await pauseOf(env, tx, documentId, key)
      if (!paused) return { doc: found, paused: null }
      // the deciders hear of it once per pause (this transaction commits; the refusal follows)
      const dedupeKey = `suggestions-paused:${documentId}:${sourceDigest(key)}:${paused.since}`
      if (!pausesTold.has(dedupeKey)) {
        const link = await documentLink(tx, documentId)
        // the link opens the oldest suggestion of the hour (the refused one has no record)
        if (link) await notifyProposed(env, tx, actor, found.projectId, link, paused.oldestId, 'paused', dedupeKey)
      }
      return { doc: found, paused: { ...paused, dedupeKey } }
    },
    { userId: actor.userId, name: 'specs.suggestions.document' },
  )
  if (checked.paused) {
    rememberPause(checked.paused.dedupeKey, checked.paused.until, env.now())
    env.metrics.paused.inc({ source: actor.source })
    env.logger.warn('Suggestions paused for a source', { event: 'specs.suggestion.paused', source: actor.source, source_ref: sourceDigest(sourceKeyOf(actor)), document_id: documentId })
    const seconds = retryAfter(env, checked.paused.until)
    throw new ApiError('suggestions_paused', undefined, { headers: { 'Retry-After': String(seconds) }, details: { retryAfterSeconds: seconds } })
  }
  return checked.doc
}

/**
 * SYNC-4: the thread a new suggestion answers must be an open thread of the same document, or a finding of another one that
 * contradicts this one (RVW-4). A resolved one has nothing left to answer; any other, one of another organisation too, is not
 * found here. 400 `validation_failed`.
 */
async function checkAnsweredThread(tx: OrgTx, documentId: string, threadId: string): Promise<void> {
  const rows = UUID.test(threadId)
    ? await tx.named('specs.suggestions.answered_thread')<{ status: string }>`
        select status from spec_comment_threads
        where org_id = ${tx.orgId} and id = ${threadId}::uuid and (document_id = ${documentId} or (other->>'type' = 'document' and other->>'documentId' = ${documentId}))`
    : []
  if (!rows[0]) throw invalid('body.answersThreadId', 'is not a comment thread of this document')
  if (rows[0].status !== 'open') throw invalid('body.answersThreadId', 'is a resolved thread: only an open thread can be answered')
}

/** A new suggestion's record, and what became of the sources named with it (in their order; one without a place is left out). */
export interface MadeSuggestion {
  row: SuggestionRow
  sources: InsertedSource[]
  /** The ids of the suggestions whose place it took (`supersedeOwn`). */
  superseded: string[]
}

/** Stores the record of a suggestion whose marks were written, with its sources, its activity and the deciders' notification. */
async function storeCreated(
  env: SuggestionsEnv,
  actor: SuggestionActor,
  orgId: string,
  doc: DocumentInfo,
  made: { id: string; anchor: SpecAnchor; s: SuggestionInDoc; kind: SuggestionKindName; note?: string | undefined; answersThreadId?: string | undefined; settlesThreadIds?: readonly string[] | undefined; quiet?: boolean | undefined; sources: readonly PlacedSource[] },
): Promise<MadeSuggestion> {
  const { id, anchor, s } = made
  const documentId = doc.id
  const before = cutUtf8(s.deleted, SUGGESTION_LIMITS.displayBytes)
  const after = cutUtf8(s.inserted, SUGGESTION_LIMITS.displayBytes)
  const out = await env.db.withOrg(
    orgId,
    async (tx) => {
      const now = new Date(env.now())
      // REG-3: an agent's text that rests on a draft or a replaced file says so
      const byAgent = actor.source === 'agent' || actor.source === 'automation'
      const files = byAgent ? made.sources.flatMap(({ checked }) => (checked.fileId ? [checked.fileId] : [])) : []
      const note = withStateNote(made.note ?? null, files.length > 0 ? await stateNote(tx, files, 'rests') : null, SUGGESTION_LIMITS.noteChars)
      await tx.named('specs.suggestions.insert')`
        insert into spec_suggestions (id, org_id, project_id, document_id, author_user_id, source, source_ref, source_key, kind, anchor,
                                      before_text, after_text, after_sha256, truncated, note, answers_thread_id, settles_thread_ids, marks_seen_at, created_at, updated_at)
        values (${id}, ${tx.orgId}, ${doc.projectId}, ${documentId}, ${actor.userId}, ${actor.source}, ${sourceRefOf(actor)}::jsonb, ${sourceKeyOf(actor)}, ${made.kind},
                ${anchor as unknown as Record<string, unknown>}::jsonb, ${before.text}, ${after.text}, ${sha256Hex(s.inserted)}, ${before.cut || after.cut}, ${note},
                ${made.answersThreadId ?? null}::uuid, ${made.settlesThreadIds?.length ? uuidArray(made.settlesThreadIds) : null}::uuid[], ${now}, ${now}, ${now})`
      const created = await readRow(tx, id)
      if (!created) throw new Error('spec_suggestions: the insert returned no row')
      // TRC-9: a text that its person let through although it rests on restricted files
      await carryTo(tx, documentId, id, now)
      await recordSpecsEvent(tx, env.events, { ...suggestionEvent({ verb: 'specs.suggestion.created', row: created, specId: doc.specId }), ...eventActor(actor), meta: actor.meta })
      if (byAgent && !made.quiet && !(await proposedInWindow(env, tx, documentId, id))) {
        const link = await documentLink(tx, documentId)
        if (link) await notifyProposed(env, tx, actor, doc.projectId, link, id, 'proposed', `suggestions:${documentId}:${Math.floor(env.now() / PROPOSED_WINDOW_MS)}`)
      }
      const sources = await insertSources(tx, actor, doc, made.sources.map((source) => ({ ...source, suggestionId: id })), now)
      await recordSourcesAdded(tx, env.events, actor, doc, sources.flatMap((source, i) => ('id' in source ? [{ id: source.id, kind: made.sources[i]!.checked.kind, proposed: true }] : [])))
      return { row: created, sources }
    },
    { userId: actor.userId, name: 'specs.suggestions.create' },
  )
  env.metrics.created.inc({ source: actor.source })
  return { ...out, superseded: await supersedeOwn(env, actor, orgId, documentId, s, id) }
}

/**
 * An Ask the agent chat that writes other words for a text that its own pending suggestion replaces means the new ones
 * (it cannot take a suggestion back by itself): that one is withdrawn, so nobody has to choose between the two. The ids
 * of those that went.
 */
async function supersedeOwn(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, made: SuggestionInDoc, id: string): Promise<string[]> {
  // what a person took from two findings of a chat (RVW-4) is theirs to choose between
  const chatId = actor.source === 'agent' && !actor.sourceDetails?.offer ? actor.sourceDetails?.agentChatId : undefined
  if (!chatId || made.kind === 'insert') return []
  const own = await env.db.withOrg(
    orgId,
    (tx) => tx.named('specs.suggestions.own_of_chat')<{ id: string }>`
      select id from spec_suggestions
      where org_id = ${tx.orgId} and document_id = ${documentId} and status = 'pending' and id <> ${id} and author_user_id = ${actor.userId}
        and source = 'agent' and source_ref->>'agentChatId' = ${chatId} and kind <> 'insert'`,
    { userId: actor.userId, name: 'specs.suggestions.own_of_chat' },
  )
  if (own.length === 0) return []
  let overtaken: string[] = []
  await (env.readLiveDocument ?? readLiveDocument)(orgId, documentId, ({ doc, adapter, kind }) => {
    overtaken = overtakenBy(suggestionsIn(adapter.read(doc, kind)), new Set([id]))
  })
  const gone: string[] = []
  for (const old of own.filter((o) => overtaken.includes(o.id))) {
    try {
      await withdrawSuggestion(env, actor, orgId, old.id)
      gone.push(old.id)
    } catch (err) {
      // somebody decided it in this moment
      if (!(err instanceof ApiError && ['already_decided', 'suggestion_outdated', 'not_found'].includes(err.code))) throw err
    }
  }
  return gone
}

/** An agent reads a document as Markdown and writes Markdown: `name` in its text is code, and not a word between two backticks. */
const writesMarkdown = (actor: SuggestionActor): boolean => actor.source !== 'person' && actor.source !== 'api'

/** A new suggestion from the API: anchor, marks (one server change), then the record. */
export async function createSuggestion(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, input: CreateSuggestionBody): Promise<SuggestionRow> {
  if (input.typed && actor.source === 'person') return typedSuggestion(env, actor, orgId, documentId, input)
  return (await makeSuggestion(env, actor, orgId, documentId, input)).row
}

/**
 * What a person who may only suggest types in the text (`proposeTyped`): a correction of their own pending suggestion changes that
 * one. Its record has the new words at once, and is `withdrawn` when they took all of them back.
 */
async function typedSuggestion(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, input: CreateSuggestionBody): Promise<SuggestionRow> {
  checkCreateInput(input)
  const doc = await checkCreate(env, actor, orgId, documentId, input.answersThreadId)
  const id = Bun.randomUUIDv7()
  const written = await env.db.withOrg(
    orgId,
    async (tx): Promise<{ made: WrittenMarks | null; rows: SuggestionRow[] }> => {
      // held until their new words are stored: nobody decides about the ones of before meanwhile
      const mine = await tx.named('specs.suggestions.own_typed')<{ id: string; updatedAt: Date }>`
        select id, updated_at as "updatedAt" from spec_suggestions
        where org_id = ${tx.orgId} and document_id = ${documentId} and status = 'pending' and source = 'person' and author_user_id = ${actor.userId}
        order by created_at, id for no key update`
      const own = new Set(mine.map((s) => s.id))
      const recent = new Set(mine.filter((s) => env.now() - s.updatedAt.getTime() < TYPED_ON_MS).map((s) => s.id))
      let made: WrittenMarks | null = null
      const changed = new Map<string, SuggestionInDoc | null>()
      await change(env, orgId, documentId, changeSourceOf(actor, id), ({ doc: live, adapter, kind }) => {
        made = null
        changed.clear()
        const range = resolveInputAnchor(adapter, live, kind, input.anchor)
        const anchor = adapter.anchorAt(live, kind, range.from, range.to)
        let s: SuggestionInDoc | undefined
        try {
          const typed = { id, from: input.kind === 'insert' ? range.to : range.from, to: range.to, ...(input.text !== undefined ? { text: input.text } : {}), own, recent }
          const before = adapter.read(live, kind)
          if (input.kind === 'replace' && replacesNothing(before, typed)) throw new SuggestionTargetError('unchanged')
          let touched: string[] = []
          editInTurn(adapter, live, kind, (tr) => (touched = proposeTyped(tr, typed)), 'suggestions')
          const marks = suggestionsIn(adapter.read(live, kind))
          s = marks.get(id)
          for (const one of touched) if (one !== id) changed.set(one, marks.get(one) ?? null)
        } catch (err) {
          targetError(err)
        }
        if (s) made = { anchor, s, sources: [] }
        else if (changed.size === 0) throw invalid('body.anchor', 'nothing there can carry a suggestion')
      })
      return { made, rows: await storeTyped(env, tx, actor, doc, changed) }
    },
    { userId: actor.userId, name: 'specs.suggestions.typed' },
  )
  if (!written.made) return written.rows.at(-1)!
  const { row } = await storeCreated(env, actor, orgId, doc, { id, ...written.made, kind: written.made.s.kind, ...(input.note !== undefined ? { note: input.note } : {}), ...(input.answersThreadId !== undefined ? { answersThreadId: input.answersThreadId } : {}) })
  return row
}

/** The records of the suggestions that their author typed in: their words of now, or withdrawn when none are left. */
async function storeTyped(env: SuggestionsEnv, tx: OrgTx, actor: SuggestionActor, doc: DocumentInfo, changed: ReadonlyMap<string, SuggestionInDoc | null>): Promise<SuggestionRow[]> {
  const now = new Date(env.now())
  const rows: SuggestionRow[] = []
  for (const [id, marks] of changed) {
    if (marks) {
      const fill = textFill((await readRow(tx, id)) as SuggestionRow, marks)
      if (fill) await writeFills(tx, [fill], now)
      rows.push((await readRow(tx, id)) as SuggestionRow)
    } else rows.push(await storeWithdrawn(env, tx, actor, id, doc.specId, now))
  }
  return rows
}

/** The record of a suggestion that its author took back; its marks are gone already. */
async function storeWithdrawn(env: SuggestionsEnv, tx: OrgTx, actor: SuggestionActor, id: string, specId: string | null, now: Date): Promise<SuggestionRow> {
  await tx.named('specs.suggestions.withdraw')`
    update spec_suggestions set status = 'withdrawn', decided_by = ${actor.userId}, decided_at = ${now}, updated_at = ${now} where id = ${id} and org_id = ${tx.orgId}`
  const withdrawn = (await readRow(tx, id)) as SuggestionRow
  await recordSpecsEvent(tx, env.events, { ...suggestionEvent({ verb: 'specs.suggestion.withdrawn', row: withdrawn, specId }), ...eventActor(actor), meta: actor.meta })
  await suggestionsDecided(tx, withdrawn.projectId)
  await dropSourcesInTx(tx, [id])
  return withdrawn
}

/**
 * `createSuggestion` for a program that names what its text rests on (TRC-1): `sources`, their files and words checked.
 * With `ownId`, the suggestion gets this id: 409 `conflict` when the document has marks of it already.
 */
export async function makeSuggestion(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, input: CreateSuggestionBody, sources?: SuggestedSources, ownId?: string, check?: AcceptedTextCheck): Promise<MadeSuggestion> {
  checkCreateInput(input)
  const doc = await checkCreate(env, actor, orgId, documentId, input.answersThreadId)
  const id = ownId ?? Bun.randomUUIDv7()
  let made: WrittenMarks | null = null
  try {
    await change(env, orgId, documentId, changeSourceOf(actor, id), ({ doc: live, adapter, kind }) => {
      if (ownId && suggestionsIn(adapter.read(live, kind), id).has(id)) throw new ApiError('conflict')
      const range = resolveInputAnchor(adapter, live, kind, input.anchor)
      const anchor = adapter.anchorAt(live, kind, range.from, range.to)
      let s: SuggestionInDoc | undefined
      try {
        adapter.edit(
          live,
          kind,
          (tr) => {
            const proposed = { id, kind: input.kind, from: range.from, to: range.to, ...(input.text !== undefined ? { text: input.text } : {}), markdown: writesMarkdown(actor), afterOthers: actor.source !== 'person' || actor.word !== undefined }
            // nobody could decide on it: what it says to write stands there. With sources it adds these.
            if (input.kind === 'replace' && !sources?.items.length && replacesNothing(tr.doc, proposed)) throw new SuggestionTargetError('unchanged')
            proposeSuggestion(tr, proposed)
            s = suggestionsIn(tr.doc, id).get(id)
          },
          'suggestions',
        )
      } catch (err) {
        targetError(err)
      }
      if (!s) throw invalid('body.anchor', 'nothing there can carry a suggestion')
      made = { anchor, s, sources: placeNew(sources, live, adapter, kind, id, check) }
    })
  } catch (err) {
    if (err instanceof ApiError && (err.code === 'anchor_not_found' || err.code === 'anchor_ambiguous')) {
      env.metrics.anchorFailures.inc({ reason: err.code === 'anchor_ambiguous' ? 'ambiguous' : 'not_found' })
    }
    throw err
  }
  return storeCreated(env, actor, orgId, doc, { id, ...(made as unknown as WrittenMarks), kind: input.kind, ...(input.note !== undefined ? { note: input.note } : {}), ...(input.answersThreadId !== undefined ? { answersThreadId: input.answersThreadId } : {}) })
}

/**
 * Where a whole-block suggestion goes, read from the live document when its marks are written (SAG-01's
 * `placeHunk`): `from`..`to` between top-level blocks (the blocks to delete; equal for none) and the Markdown of the
 * blocks to insert at `to`. Null when it no longer fits there.
 */
export type BlockSuggestionPlace = (doc: ReturnType<CollabDocAdapter['read']>, kind: SpecDocumentKind) => { from: number; to: number; markdown: string } | null

/** A text as its kind of document has it: what agents write beside a task belongs to the task (`plainTaskMetaLines`), and `1.1.` before a criterion is a number of the list. */
const asWritten = (markdown: string, kind: SpecDocumentKind): string => (kind === 'tasks' ? plainTaskMetaLines(markdown) : kind === 'requirements' || kind === 'feature' ? countedCriteria(markdown) : markdown)

/** Why a whole-block suggestion was not written: it no longer fits the live document, or SPC-15 cannot put it there. */
export type BlockSuggestionSkip = 'changed' | SuggestionTargetReason | 'misfit'

/**
 * A suggestion on top-level blocks (SAG-01's agent jobs; SPC-15's `proposeBlocksChange`): the same checks, limits, record,
 * activity and notifications as `createSuggestion`, for blocks the agent deletes, replaces or adds. Where only words of
 * them change, or a list gets or loses items, these alone are marked. Answers the record, or why it was skipped
 * (nothing is written then).
 */
export async function createBlockSuggestion(
  env: SuggestionsEnv,
  actor: SuggestionActor,
  orgId: string,
  documentId: string,
  input: { place: BlockSuggestionPlace; note?: string; id?: string; answersThreadId?: string | undefined; quiet?: boolean | undefined; sources?: SuggestedSources | undefined; check?: AcceptedTextCheck | undefined },
): Promise<MadeSuggestion | { skipped: BlockSuggestionSkip }> {
  const { place, ...rest } = input
  return createWrittenSuggestion(env, actor, orgId, documentId, { ...rest, write: () => blocksWriter(place) })
}

/** Writes whole blocks at the place that is found in the document. */
export const blocksWriter = (placeOf: BlockSuggestionPlace): SuggestionWriter => (tr, id, kind) => {
  const place = placeOf(tr.doc, kind)
  if (!place) return false
  // agents begin a text with an empty line to say that it is lines of its own: read, that line is an empty block, which no document takes
  const markdown = asWritten(place.markdown.replace(/^(?:[ \t]*\r?\n)+/, ''), kind)
  const blocks = markdown ? (parseSpecMarkdown(markdown, kind).doc.content ?? []).map((json) => tr.doc.type.schema.nodeFromJSON(json)) : []
  proposeBlocksChange(tr, { id, from: place.from, to: place.to, blocks, numbersStay: kindNamesItems(kind) })
  return true
}

/** Writes a suggestion's marks into the live document's transaction; false when it does not fit there any more. */
export type SuggestionWriter = (tr: Parameters<Parameters<CollabDocAdapter['edit']>[2]>[0], id: string, kind: SpecDocumentKind) => boolean

/** Thrown out of the change when nothing is written, so that a trial (`trialEnv`) hears of it as well: one that goes through ends at the end of the change. */
class NotWritten extends Error {}

/**
 * A suggestion whose marks the caller writes (`createBlockSuggestion`; RUL-1's numbers of rules, one suggestion with an
 * id at each line): `write` reads the live document and answers what writes them, in the same change. The same checks,
 * limits, record, activity and notifications as `createSuggestion`; with `quiet`, nobody is told that it waits (it is
 * accepted at once). A suggestion with an `id` of the caller's is written once: `write` is not asked when the document has marks of it.
 */
export async function createWrittenSuggestion(
  env: SuggestionsEnv,
  actor: SuggestionActor,
  orgId: string,
  documentId: string,
  input: { write: (live: Parameters<CollabDocAdapter['read']>[0], adapter: CollabDocAdapter, kind: SpecDocumentKind) => SuggestionWriter; note?: string; id?: string; answersThreadId?: string | undefined; settlesThreadIds?: readonly string[] | undefined; quiet?: boolean | undefined; sources?: SuggestedSources | undefined; check?: AcceptedTextCheck | undefined },
): Promise<MadeSuggestion | { skipped: BlockSuggestionSkip }> {
  const doc = await checkCreate(env, actor, orgId, documentId, input.answersThreadId)
  const id = input.id ?? Bun.randomUUIDv7()
  let made: WrittenMarks | null = null
  let skipped: BlockSuggestionSkip | null = null
  await change(env, orgId, documentId, changeSourceOf(actor, id), ({ doc: live, adapter, kind }) => {
    let s: SuggestionInDoc | undefined
    const write = input.write(live, adapter, kind)
    try {
      adapter.edit(
        live,
        kind,
        (tr) => {
          if ((input.id && suggestionsIn(tr.doc, id).has(id)) || !write(tr, id, kind)) {
            skipped = 'changed'
            return
          }
          s = suggestionsIn(tr.doc, id).get(id)
        },
        'suggestions',
      )
    } catch (err) {
      if (err instanceof SuggestionTargetError) skipped = err.reason
      else if (err instanceof SpecSerializeError) skipped = 'misfit'
      else throw err
    }
    if (skipped || !s) {
      skipped ??= 'empty'
      throw new NotWritten()
    }
    // The anchor: the start of the suggestion's first part (a quote holds at most SPEC_QUOTE_LIMITS.exact characters).
    const first = s.parts[0]!
    const anchorTo = Math.min(first.to, first.from + Math.floor(SPEC_QUOTE_LIMITS.exact / 2))
    made = { anchor: adapter.anchorAt(live, kind, first.from, anchorTo), s, sources: placeNew(input.sources, live, adapter, kind, id, input.check) }
  }).catch((err) => {
    if (!(err instanceof NotWritten)) throw err
  })
  if (skipped || !made) {
    env.metrics.anchorFailures.inc({ reason: skipped === 'changed' ? 'not_found' : 'not_placed' })
    return { skipped: skipped ?? 'empty' }
  }
  const written = made as unknown as WrittenMarks
  return storeCreated(env, actor, orgId, doc, { id, ...written, kind: written.s.kind, quiet: input.quiet, settlesThreadIds: input.settlesThreadIds, ...(input.note !== undefined ? { note: input.note } : {}), ...(input.answersThreadId !== undefined ? { answersThreadId: input.answersThreadId } : {}) })
}

/** Writes a text with lines of its own at the place that `newLinesPlace` found for it. */
const linesWriter = (place: Exclude<NewLinesPlace, 'inline' | { refused: string }>): SuggestionWriter => (tr, id, kind) => {
  if ('lines' in place) {
    const changed = place.lines.map((line) => ({ ...line, id, kind: 'replace' as const, markdown: true })).filter((line) => !replacesNothing(tr.doc, line))
    // from the end, so that the earlier positions stay right
    for (const line of changed.reverse()) proposeSuggestion(tr, line)
  } else {
    const blocks = (parseSpecMarkdown(asWritten(place.markdown, kind), kind).doc.content ?? []).map((json) => tr.doc.type.schema.nodeFromJSON(json))
    proposeBlocksChange(tr, { id, from: place.from, to: place.to, blocks })
  }
  if (!tr.docChanged) throw new SuggestionTargetError('unchanged')
  return true
}

/**
 * RVW-4: writes the change that a finding offers at its passage: what is replaced or deleted there, or the text that comes after it,
 * with lines of its own as `suggestNewLines` places them. A new criterion takes the next free number when somebody added one
 * since. False where it does not fit.
 * `ownWords`: a person wrote the text for this passage, and says nothing about the lines that it begins (`ownWordsAt`).
 */
export const offerWriter = (offer: Pick<CommentOffer, 'change' | 'text'>, at: { from: number; to: number }, ownWords = false): SuggestionWriter => (tr, id, kind) => {
  const { change, text: said } = belowHeading(offer, headingOf(tr.doc, at))
  const text = change === 'insert' && (ownWords || goesOnInHeading(tr.doc, at.to, said)) ? ownWordsAt(tr.doc, at.to, said) : said
  if (change === 'delete') {
    proposeSuggestion(tr, { id, kind: change, ...at })
    return true
  }
  const quoted = tr.doc.textBetween(at.from, at.to, '\n', '\n')
  if (hasNewLines(change, text, quoted)) {
    const place = change === 'insert' ? insertPlace(tr.doc, { ...at, text }) : newLinesPlace(tr.doc, { kind: change, ...at, text })
    if (place !== 'inline') return 'refused' in place ? false : linesWriter(place)(tr, id, kind)
  }
  const $to = tr.doc.resolve(at.to)
  // the pipes around the words of one cell are the table's
  const isCell = $to.depth > 1 && $to.node(1).type.name === 'specTable'
  const words = isCell ? text.replace(/^\s*\|\s*/, '').replace(/(?:(?<!\s)\s+)?(?<!\\)\|\s*$/, '') : text
  const proposed = { id, kind: change, ...at, text: change === 'insert' ? insertedAfter(quoted, words) : words, markdown: true, afterOthers: true }
  if (change === 'replace' && replacesNothing(tr.doc, proposed)) throw new SuggestionTargetError('unchanged')
  proposeSuggestion(tr, proposed)
  return true
}

/** Thrown out of the change when the text belongs into the quoted line as it is. */
class StaysInline extends Error {}

/**
 * A program's text with lines of its own at a quote (#1240): a further criterion, a heading with its text. It becomes
 * whole blocks beside the quoted one (`newLinesPlace`), where `makeSuggestion` would write it into the quoted line. The
 * lines of a quote of several are replaced one by one, and a table's further row is a row.
 * Answers the record, why it has no place, or `inline` when it is a text for `makeSuggestion`; nothing is written then.
 */
export async function suggestNewLines(
  env: SuggestionsEnv,
  actor: SuggestionActor,
  orgId: string,
  documentId: string,
  input: { id?: string; kind: 'insert' | 'replace'; quote: { exact: string; prefix?: string | undefined; suffix?: string | undefined }; text: string; note?: string; answersThreadId?: string | undefined; sources?: SuggestedSources | undefined; check?: AcceptedTextCheck | undefined },
): Promise<MadeSuggestion | { skipped: BlockSuggestionSkip } | Extract<NewLinesPlace, { refused: string }> | 'inline'> {
  const { kind, quote, text, ...rest } = input
  checkCreateInput({ kind, anchor: { quote }, text })
  if (!hasNewLines(kind, text, quote.exact)) return 'inline'
  let refused: Extract<NewLinesPlace, { refused: string }> | null = null
  try {
    return await createWrittenSuggestion(env, actor, orgId, documentId, {
      ...rest,
      write: (live, adapter, documentKind) => {
        const place = newLinesPlace(adapter.read(live, documentKind), { kind, ...resolveInputAnchor(adapter, live, documentKind, { quote }), text })
        if (place === 'inline') throw new StaysInline()
        if ('refused' in place) {
          refused = place
          throw new StaysInline()
        }
        return linesWriter(place)
      },
    })
  } catch (err) {
    if (err instanceof StaysInline) return refused ?? 'inline'
    throw err
  }
}

/**
 * A suggestion that the app wrote as a whole where its person cannot write in the document, as in an approved one: the
 * steps of the editor's change, which must make this suggestion and nothing else (`applySuggestionSteps`). Idempotent per person.
 */
export async function writeSuggestion(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, { id, ...sent }: WriteSuggestionBody): Promise<SuggestionRow> {
  const existing = await env.db.withOrg(orgId, (tx) => readRow(tx, id), { userId: actor.userId, name: 'specs.suggestions.write' })
  if (existing) {
    if (existing.authorUserId === actor.userId && existing.documentId === documentId) return existing
    throw new ApiError('suggestion_id_taken')
  }
  let refused: SuggestionStepsRefusal | null = null
  const made = await createWrittenSuggestion(env, actor, orgId, documentId, {
    id,
    write: () => (tr) => {
      refused = applySuggestionSteps(tr, id, sent)
      return refused === null
    },
  })
  if (!('skipped' in made)) return made.row
  if (refused === 'changed') throw new ApiError('conflict', 'The document changed meanwhile. Write the suggestion again.', { details: { reason: 'document_changed' } })
  throw invalid('body.steps', 'must make this one suggestion and change nothing else')
}

/** A writer's suggestion: the marks are the editor's; this stores the record (idempotent per person). */
export async function registerSuggestion(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, input: RegisterSuggestionBody): Promise<SuggestionRow> {
  const anchor = 'relative' in input.anchor ? { start: input.anchor.relative.start, end: input.anchor.relative.end, quote: toQuote(input.anchor.quote) } : { quote: toQuote(input.anchor.quote) }
  const out = await env.db.withOrg(
    orgId,
    async (tx) => {
      const doc = await readDocument(tx, documentId)
      if (!doc) throw new ApiError('not_found')
      const existing = await readRow(tx, input.id)
      if (existing) {
        if (existing.authorUserId === actor.userId && existing.documentId === documentId) return { row: existing, created: false }
        throw new ApiError('suggestion_id_taken')
      }
      await checkPending(env, tx, documentId)
      const now = new Date(env.now())
      const inserted = await tx.named('specs.suggestions.register')<{ id: string }>`
        insert into spec_suggestions (id, org_id, project_id, document_id, author_user_id, source, source_ref, source_key, kind, anchor, created_at, updated_at)
        values (${input.id}, ${tx.orgId}, ${doc.projectId}, ${documentId}, ${actor.userId}, 'person', null, ${sourceKeyOf({ ...actor, source: 'person' })}, ${input.kind},
                ${anchor}::jsonb, ${now}, ${now})
        on conflict (org_id, id) do nothing
        returning id`
      const row = await readRow(tx, input.id)
      if (inserted.length === 0) {
        if (row && row.authorUserId === actor.userId && row.documentId === documentId) return { row, created: false }
        throw new ApiError('suggestion_id_taken')
      }
      if (!row) throw new Error('spec_suggestions: the insert returned no row')
      await recordSpecsEvent(tx, env.events, { ...suggestionEvent({ verb: 'specs.suggestion.created', row, specId: doc.specId }), ...eventActor({ ...actor, source: 'person' }), meta: actor.meta })
      return { row, created: true, specId: doc.specId }
    },
    { userId: actor.userId, name: 'specs.suggestions.register' },
  )
  if (!out.created) return out.row
  env.metrics.created.inc({ source: 'person' })
  // The words may be there already, with the last revision written before this record was: nothing would come after it to give the record its text
  try {
    await reconcileSuggestions(env, { orgId, documentId, specId: out.specId ?? null }, out.row.id)
  } catch (err) {
    env.logger.warn('A new suggestion was not compared with its document', { event: 'specs.suggestion.not_compared', document_id: documentId, suggestion_id: out.row.id, err })
  }
  return out.row
}

export interface ListQuery {
  status: 'pending' | 'outdated' | 'decided' | 'all'
  limit: number
  cursor?: string | undefined
  order?: 'asc' | 'desc' | undefined
}

const STATUS_SETS: Record<ListQuery['status'], readonly SuggestionStatus[]> = {
  pending: ['pending'],
  outdated: ['outdated'],
  decided: ['accepted', 'rejected', 'withdrawn'],
  all: ['pending', 'accepted', 'rejected', 'outdated', 'withdrawn'],
}

const badCursor = () => invalid('query.cursor', 'is not a cursor of this list')

export function encodeSuggestionCursor(r: { moment: string; id: string }): string {
  return Buffer.from(`s.${r.moment}.${r.id}`, 'utf8').toString('base64url')
}

export function decodeSuggestionCursor(cursor: string | undefined): { at: string; id: string } | null {
  if (cursor === undefined) return null
  const text = /^[A-Za-z0-9_-]{1,200}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : ''
  const m = /^s\.(.+Z)\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(text)
  if (!m || !isMoment(m[1])) throw badCursor()
  return { at: m[1], id: m[2] as string }
}

/** A document's suggestions of a status, oldest first. */
export async function listSuggestions(tx: OrgTx, documentId: string, query: ListQuery): Promise<{ items: SuggestionRow[]; nextCursor: string | null }> {
  const after = decodeSuggestionCursor(query.cursor)
  const statuses = `{${STATUS_SETS[query.status].join(',')}}`
  const desc = query.order === 'desc'
  const rows = await tx.named('specs.suggestions.list')<SuggestionRow & { moment: string }>`
    select ${ROW_COLUMNS(tx)}, ${momentOf(tx, tx.fragment`s.created_at`)} as moment
    from spec_suggestions s left join users ua on ua.id = s.author_user_id left join users ud on ud.id = s.decided_by
    where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.status = any(${statuses}::text[])
      and (${after?.at ?? null}::timestamptz is null or ${desc ? tx.fragment`(s.created_at, s.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid)` : tx.fragment`(s.created_at, s.id) > (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid)`})
    order by ${desc ? tx.fragment`s.created_at desc, s.id desc` : tx.fragment`s.created_at, s.id`}
    limit ${query.limit + 1}`
  const more = rows.length > query.limit
  const items = rows.slice(0, query.limit)
  const last = items[items.length - 1]
  return { items, nextCursor: more && last ? encodeSuggestionCursor(last) : null }
}

/** EDT-2: the review bar's filter, and the document open now. */
export interface PendingDocumentsInput {
  source?: SuggestionSource | undefined
  author?: string | undefined
  chat?: string | undefined
  drift?: string | undefined
  /** DFT-6: the agent job whose answer made them. */
  job?: string | undefined
  /** OLD-1: the run that wrote them from the code. */
  recovery?: string | undefined
  after?: string | undefined
  limit: number
}

/**
 * OLD-1: whether the suggestion `s` is text that a run wrote from the code: of the very answer that somebody created its document from, or
 * (OLD-3) the new words that its check found for a rule. What another answer suggests in the same document later is not the run's.
 */
const ofRecovery = (tx: OrgTx, runId: string | null | undefined) =>
  runId
    ? tx.fragment`(s.source = 'agent' and (exists (select 1 from recovery_documents r where r.org_id = s.org_id and r.run_id = ${runId}::uuid and r.document_id = s.document_id and r.message_id::text = s.source_ref->>'agentChatMessageId')
        or exists (select 1 from rule_verdicts v where v.org_id = s.org_id and v.run_id = ${runId}::uuid and v.suggestion_id = s.id)))`
    : tx.fragment`true`

/** The project's order of documents: a spec's in workflow order, then the project's own as its tabs show them. */
const KIND_ORDER = `{requirements,bugfix,design,tasks,product,steering,feature,system_design,skill,knowledge}`
const NO_ID = '00000000-0000-0000-0000-000000000000'

/**
 * EDT-2: the project's documents with pending suggestions under the filter, with their counts. In the project's order
 * (its live specs oldest first, each one's documents in workflow order; then its own documents by kind and name), or
 * with `chat` in the chat's (the first it changed first, as EDT-1's Agent changes box lists them). With `after`, the
 * list starts at the document after that one and wraps around, and leaves it out; `total` counts them all. Deleted
 * documents and specs, and other projects' documents, are left out.
 *
 * LIV-5: `place` says which one of them `after` is ("Document 1 of 3"), itself counted, whether or not something waits in it. Of a
 * chat, a document in which everything is decided still counts, so the numbers stay while a person goes through them. DFT-6: with
 * `job` all of this holds for one answer of an agent job in place of a chat. OLD-1: with `recovery` it holds for what a run wrote, in the
 * project's order, which is that of the page that leads there; a retired document is none of them.
 *
 * `waiting` counts what one decision on all of them would take: what waits in the documents that are not approved.
 */
export async function pendingDocuments(tx: OrgTx, projectId: string, input: PendingDocumentsInput): Promise<PendingSuggestionsDocuments> {
  const chat = input.chat?.toLowerCase() ?? null
  const job = input.job?.toLowerCase() ?? null
  const run = input.recovery ?? null
  const isOfOne = chat !== null || job !== null
  const ofChat = chat ? tx.fragment`s.source = 'agent' and s.id in (select suggestions_of_agent_chat(${chat}))` : tx.fragment`true`
  const ofOne = tx.fragment`(${ofChat} and ${job ? tx.fragment`s.project_id = ${projectId} and s.source = 'agent' and s.source_ref->>'agentRunId' = ${job}` : tx.fragment`true`})`
  const after = input.after ?? null
  // the order's key, the same six columns either way (row comparison needs no nulls)
  const key = isOfOne
    ? tx.fragment`0 as k1, coalesce(cf.first_at, 'infinity'::timestamptz) as k2, ${NO_ID}::uuid as k3, 0 as k4, ''::text as k5`
    : tx.fragment`(case when d.spec_id is null then 1 else 0 end) as k1, coalesce(sp.created_at, '-infinity'::timestamptz) as k2,
        coalesce(sp.id, ${NO_ID}::uuid) as k3, coalesce(array_position(${KIND_ORDER}::text[], d.kind), 99) as k4, coalesce(d.name, '') collate "C" as k5`
  const chatFirst = isOfOne
    ? tx.fragment`left join (
        select x.document_id, min(x.at) as first_at, bool_or(x.counts) as counts from (
          select s.document_id, s.created_at as at, s.status in ('pending', 'accepted', 'rejected') as counts from spec_suggestions s
          where s.org_id = ${tx.orgId} and ${ofOne}
          union all
          select t.document_id, c.created_at, false from spec_comments c join spec_comment_threads t on t.id = c.thread_id and t.org_id = c.org_id
          where c.org_id = ${tx.orgId} and c.source = 'agent' and c.id in (select comments_of_agent_chat(${chat})) and c.deleted_at is null
        ) x group by x.document_id
      ) cf on cf.document_id = d.id`
    : run
      ? tx.fragment`left join (
          select r.document_id, true as counts
          from recovery_documents r join spec_suggestions s on s.org_id = r.org_id and s.document_id = r.document_id and s.source = 'agent' and s.source_ref->>'agentChatMessageId' = r.message_id::text
          where r.org_id = ${tx.orgId} and r.run_id = ${run}::uuid and s.status in ('pending', 'accepted', 'rejected')
          union
          select s.document_id, true
          from rule_verdicts v join spec_suggestions s on s.org_id = v.org_id and s.id = v.suggestion_id
          where v.org_id = ${tx.orgId} and v.run_id = ${run}::uuid and s.status in ('pending', 'accepted', 'rejected')
        ) cf on cf.document_id = d.id`
      : tx.fragment``
  const counts = isOfOne || run !== null ? tx.fragment`coalesce(cf.counts, false)` : tx.fragment`(pend.document_id is not null or d.id = ${after}::uuid)`
  const rows = await tx.named('specs.suggestions.pending_documents')<
    Omit<PendingSuggestionsDocument, 'pending' | 'documentId'> & { documentId: string | null; pending: number | string; total: number | string; places: number | string; place: number | string | null; openDocuments: number | string; openSuggestions: number | string }
  >`
    with pend as (
      select s.document_id, count(*) as pending
      from spec_suggestions s
      where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.status = 'pending'
        and (${input.source ?? null}::text is null or s.source = ${input.source ?? null}::text)
        and (${input.author ?? null}::uuid is null or s.author_user_id = ${input.author ?? null}::uuid)
        and ${ofOne} and ${ofRecovery(tx, run)}
        and (${input.drift?.toLowerCase() ?? null}::text is null or (s.source = 'automation' and s.source_ref->>'driftCheckId' = ${input.drift?.toLowerCase() ?? null}::text))
      group by s.document_id
    ), keyed as (
      select d.id as "documentId", d.spec_id as "specId", sp.slug as "specSlug", sp.title as "specName", d.kind, d.name, d.title,
             d.lock = 'approved' as locked, pend.pending, ${counts} as counts, ${key}, d.id as k6
      from spec_documents d
      left join specs sp on sp.id = d.spec_id and sp.org_id = d.org_id
      left join pend on pend.document_id = d.id
      ${chatFirst}
      where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null
        and (d.spec_id is null or (sp.id is not null and sp.deleted_at is null))
        and (${run}::uuid is null or d.retired_at is null)
        and (${counts} or d.id = ${after}::uuid)
    ), cur as (
      select k1, k2, k3, k4, k5, k6, counts from keyed where k6 = ${after}::uuid
    ), places as (
      select (select count(*) from keyed where counts) as places,
             (select count(*) from keyed where pending is not null and not locked) as open_documents,
             (select coalesce(sum(pending), 0) from keyed where not locked) as open_suggestions,
             (select count(*) from keyed, cur where keyed.counts and cur.counts and (keyed.k1, keyed.k2, keyed.k3, keyed.k4, keyed.k5, keyed.k6) <= (cur.k1, cur.k2, cur.k3, cur.k4, cur.k5, cur.k6)) as place
    ), listed as (
      select keyed.*, count(*) over () as total,
             case when cur.k6 is null then 0 when (keyed.k1, keyed.k2, keyed.k3, keyed.k4, keyed.k5, keyed.k6) > (cur.k1, cur.k2, cur.k3, cur.k4, cur.k5, cur.k6) then 0 else 1 end as k0
      from keyed left join cur on true
      where keyed.pending is not null and keyed.k6 is distinct from ${after}::uuid
    )
    select listed."documentId", listed."specId", listed."specSlug", listed."specName", listed.kind, listed.name, listed.title, listed.locked,
           listed.pending, listed.total, places.places, places.place, places.open_documents as "openDocuments", places.open_suggestions as "openSuggestions"
    from places left join (select * from listed order by k0, k1, k2, k3, k4, k5, k6 limit ${input.limit}) listed on true
    order by listed.k0, listed.k1, listed.k2, listed.k3, listed.k4, listed.k5, listed.k6`
  const [first] = rows
  const documents = rows.flatMap(({ total: _total, places: _places, place: _place, openDocuments: _openDocuments, openSuggestions: _openSuggestions, documentId, ...r }) => (documentId === null ? [] : [{ ...r, documentId, pending: Number(r.pending) }]))
  const position = Number(first?.place ?? 0)
  return {
    documents,
    total: Number(first?.total ?? 0),
    place: position > 0 ? { position, documents: Number(first?.places) } : null,
    waiting: { documents: Number(first?.openDocuments ?? 0), suggestions: Number(first?.openSuggestions ?? 0) },
  }
}

export async function getSuggestion(tx: OrgTx, id: string): Promise<SuggestionRow | null> {
  return readRow(tx, id)
}

/** Locks a record for a decision (its row only: the document's row is the server change's). */
async function lockRow(tx: OrgTx, id: string): Promise<(SuggestionRow & { lock: string; kindOfDocument: SpecDocumentKind; specId: string | null }) | null> {
  const rows = await tx.named('specs.suggestions.lock')<{ id: string }>`select id from spec_suggestions where id = ${id} and org_id = ${tx.orgId} for no key update`
  if (!rows[0]) return null
  const row = await readRow(tx, id)
  if (!row) return null
  const doc = await readDocument(tx, row.documentId)
  if (!doc) return null
  return { ...row, lock: doc.lock, kindOfDocument: doc.kind, specId: doc.specId }
}

function alreadyDecided(row: SuggestionRow): ApiError {
  if (row.status === 'outdated') return new ApiError('suggestion_outdated')
  return new ApiError('already_decided', undefined, { details: { status: row.status, decidedBy: row.decidedBy, decidedByName: row.decidedByName, decidedAt: iso(row.decidedAt) } })
}

async function markOutdated(env: SuggestionsEnv, tx: OrgTx, ids: readonly string[], specIdOf: (row: SuggestionRow) => string | null): Promise<number> {
  if (ids.length === 0) return 0
  const now = new Date(env.now())
  const changed = await tx.named('specs.suggestions.outdate')<{ id: string }>`
    update spec_suggestions set status = 'outdated', updated_at = ${now}
    where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and status = 'pending'
    returning id`
  for (const { id } of changed) {
    const row = await readRow(tx, id)
    if (!row) continue
    await recordSpecsEvent(tx, env.events, { ...suggestionEvent({ verb: 'specs.suggestion.outdated', row, specId: specIdOf(row) }), source: 'system', actorUserId: null })
    await suggestionsDecided(tx, row.projectId)
  }
  await dropSourcesInTx(tx, changed.map((c) => c.id))
  if (changed.length > 0) env.metrics.outdated.inc({}, changed.length)
  return changed.length
}

export type SuggestionDecisionName = 'accept' | 'reject'

/** `canUndo`: the person decides in the app, and nothing else hangs on it: they can undo it for a day (`undoDecisions`). */
export interface DecideOptions {
  canUndo?: boolean
}

/**
 * Accepts or rejects one suggestion. 404 when it (or its document) is gone; 409 `already_decided`,
 * `suggestion_outdated` or `document_locked`; 503 `unavailable` when the change cannot be stored (nothing changed).
 */
export async function decideSuggestion(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, id: string, decision: SuggestionDecisionName, note?: string, options: DecideOptions = {}): Promise<SuggestionRow> {
  await checkLocked(env, actor, orgId, id, decision)
  const out = await env.db.withOrg(
    orgId,
    async (tx): Promise<{ row: SuggestionRow; hidden: SuggestionRow[] } | { outdated: true }> => {
      const row = await lockRow(tx, id)
      if (!row) throw new ApiError('not_found')
      if (row.status !== 'pending') throw alreadyDecided(row)
      let found = false
      let nested: Nested[] = []
      let overtaken: string[] = []
      let fill: TextFill | null = null
      let undo: Undos = new Map()
      let places: KeptPlace[] | null = null
      const sourced = decision === 'accept' && (await sourcesWaitWith(tx, [id]))
      const texts = { before: '', after: '' }
      let accepted: AcceptedText | null = null
      let copied = true
      try {
        ;({ copied } = await change(env, orgId, row.documentId, { kind: 'suggestions', actorUserId: actor.userId, ref: id }, ({ doc, adapter, kind }) => {
          // a writer's record decided before the next revision filled it takes its texts from the marks now
          const read = adapter.read(doc, kind)
          const inDoc = row.source === 'person' || decision === 'accept' ? suggestionsIn(read).get(id) : undefined
          fill = inDoc ? textFill(row, inDoc) : null
          accepted = inDoc && decision === 'accept' ? acceptedText(row, inDoc, read) : null
          if (sourced) texts.before = adapter.toMarkdown(doc, kind)
          ;({ found, nested, overtaken, undo, places } = decideInDocument(doc, adapter, kind, [id], decision, { typed: typedOf([row]), undoOf: undoableOf([row], sourced), ...options }))
          if (sourced && found) texts.after = adapter.toMarkdown(doc, kind)
        }))
      } catch (err) {
        throw notApplied(env, row.documentId, [id], err)
      }
      if (!found) {
        await markOutdated(env, tx, [id], () => row.specId)
        return { outdated: true }
      }
      const now = new Date(env.now())
      const sources = places && (await keepSources(tx, [id, ...overtaken], decision))
      if (fill) await writeFills(tx, [fill], now)
      await writeNested(tx, nested, now)
      await markOutdated(env, tx, overtaken, () => row.specId)
      const status: SuggestionStatus = decision === 'accept' ? 'accepted' : 'rejected'
      await tx.named('specs.suggestions.decide')`
        update spec_suggestions set status = ${status}, decided_by = ${actor.userId}, decided_at = ${now}, decision_note = ${note ?? null}, updated_at = ${now}
        where id = ${id} and org_id = ${tx.orgId}`
      if (accepted) await writeAccepted(tx, [accepted])
      await writeUndo(tx, undo)
      const decided = (await readRow(tx, id)) as SuggestionRow
      await recordSpecsEvent(tx, env.events, { ...suggestionEvent({ verb: decision === 'accept' ? 'specs.suggestion.accepted' : 'specs.suggestion.rejected', row: decided, specId: row.specId }), ...eventActor(actor), meta: actor.meta })
      // a key of its own for each decision: one that was undone is decided again
      const callId = Bun.randomUUIDv7()
      await notifyDecided(env, tx, actor, row.documentId, [decided], decision, callId)
      // whoever wrote both knows that the one was about the other
      await notifyDecided(env, tx, actor, row.documentId, (await outdatedOf(tx, overtaken)).filter((t) => t.authorUserId !== row.authorUserId), 'overtaken', callId)
      await suggestionsDecided(tx, row.projectId)
      const hidden = await tellAnswered(env, tx, actor, orgId, [decided])
      if (sourced) await activateSourcesInTx(tx, { documentId: row.documentId, suggestions: [{ id, changed: accepted !== null }], before: texts.before, after: texts.after, stored: copied }, now)
      else if (decision === 'reject') await dropSourcesInTx(tx, [id], { rejected: true })
      await keepDecided(tx, actor, row.projectId, { documentId: row.documentId, decision, suggestionIds: [id], takenIds: overtaken, places, sources, decidedAt: now })
      return { row: decided, hidden }
    },
    { userId: actor.userId, name: 'specs.suggestions.decide' },
  )
  if ('outdated' in out) throw new ApiError('suggestion_outdated')
  await tellHidden(env, actor, orgId, out.hidden)
  env.metrics.decided.inc({ decision })
  return out.row
}

/** On an approved document: the registered check, in its own transaction (it may reopen the document); else 409 `document_locked`. */
async function checkLocked(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, id: string, decision: SuggestionDecisionName): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await readRow(tx, id)
      if (!row) throw new ApiError('not_found')
      const doc = await readDocument(tx, row.documentId)
      if (!doc) throw new ApiError('not_found')
      if (doc.lock !== 'approved' || row.status !== 'pending') return
      const verdict = lockedCheck ? await lockedCheck(tx, actor, row, { decision, ids: [id] }) : 'refuse'
      if (verdict === 'refuse') throw new ApiError('document_locked')
    },
    { userId: actor.userId, name: 'specs.suggestions.locked_check' },
  )
}

/**
 * SYNC-4, once suggestions are decided, in the same transaction: each open thread that an accepted one answers is resolved
 * with a note that names the suggestion (comments.ts `resolveAnsweredThread`), and of a rejected one the thread says so and
 * stays open (RVW-4). A thread resolved meanwhile or deleted is left as it is; nothing happens while
 * `specs.suggestion_answers` is off. Answers the suggestions whose thread the person who decided cannot see (`tellHidden`).
 */
async function tellAnswered(env: SuggestionsEnv, tx: OrgTx, actor: SuggestionActor, orgId: string, decided: readonly SuggestionRow[]): Promise<SuggestionRow[]> {
  const answering = decided.filter((r) => (r.status === 'accepted' || r.status === 'rejected') && r.answersThreadId)
  if (answering.length === 0) return []
  if (env.flagEnabled && !env.flagEnabled('specs.suggestion_answers', { orgId, userId: actor.userId })) return []
  const comments = { events: env.events, now: env.now, ...(env.notifier ? { notifier: env.notifier } : {}) }
  const hidden: SuggestionRow[] = []
  await holdAnswered(tx, answering)
  for (const r of answering) {
    const documentId = await documentOfThread(tx, r.answersThreadId!)
    if (!documentId) hidden.push(r)
    else {
      const about = { threadId: r.answersThreadId!, documentId, note: answeredNote(r, documentId) }
      if (r.status === 'accepted') {
        await resolveAnsweredThread(comments, tx, actor, { ...about, settledBy: r.id })
        // RVW-5: the findings that this answer settles too
        for (const threadId of r.settlesThreadIds ?? []) await resolveAnsweredThread(comments, tx, actor, { threadId, documentId, note: SETTLED_TOO, settledBy: r.id })
      } else await noteInAnsweredThread(comments, tx, actor, about)
    }
  }
  return hidden
}

/** All comments that these suggestions answer or settle too, held in one order: two people can decide two answers that settle each other's findings. */
async function holdAnswered(tx: OrgTx, rows: readonly SuggestionRow[]): Promise<void> {
  const ids = [...new Set(rows.flatMap((r) => (r.answersThreadId ? [r.answersThreadId, ...(r.settlesThreadIds ?? [])] : [])))]
  if (ids.length > 1) await tx.named('specs.suggestions.hold_answered')`select id from spec_comment_threads where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) order by id for no key update`
}

/** What a finding says that the answer of another one settled. */
const SETTLED_TOO = 'Resolved: the answer to another finding settles this one too.'

async function documentOfThread(tx: OrgTx, threadId: string): Promise<string | null> {
  const rows = await tx.named('specs.suggestions.thread_document')<{ documentId: string }>`select document_id as "documentId" from spec_comment_threads where org_id = ${tx.orgId} and id = ${threadId}`
  return rows[0]?.documentId ?? null
}

/** RVW-4: the finding is in a private area, and its change in a document of a project: it is settled as well, for the one who reads it. */
async function tellHidden(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, hidden: readonly SuggestionRow[]): Promise<void> {
  if (hidden.length > 0) await env.db.withOrg(orgId, (tx) => tellAnswered(env, tx, actor, orgId, hidden), { name: 'specs.suggestions.tell_hidden', privateAreas: 'platform' })
}

/**
 * The note a decided suggestion leaves in the thread it answers: what it changes, in a few quoted words. For a thread of
 * another document (`threadDocumentId`) it says none of them: not everybody who reads the thread may open that document.
 */
export function answeredNote(r: Pick<SuggestionRow, 'kind' | 'beforeText' | 'afterText'> & Partial<Pick<SuggestionRow, 'status' | 'documentId' | 'acceptedText'>>, threadDocumentId?: string): string {
  const after = r.acceptedText ?? r.afterText
  const words = (text: string) => {
    const one = text.replace(/\s+/g, ' ').trim()
    return `“${one.length > ANSWERED_QUOTE_CHARS ? `${one.slice(0, ANSWERED_QUOTE_CHARS - 1).trimEnd()}…` : one}”`
  }
  const isElsewhere = threadDocumentId !== undefined && r.documentId !== threadDocumentId
  const what = isElsewhere
    ? 'a change of the other document'
    : r.kind === 'replace'
      ? `replace ${words(r.beforeText)} with ${words(after)}`
      : r.kind === 'delete'
        ? `delete ${words(r.beforeText)}`
        : `insert ${words(after)}`
  return r.status === 'rejected' ? `Still open: the suggestion that answers this comment was rejected (${what}).` : `Resolved: the suggestion that answers this comment was accepted (${what}).`
}

/** Characters of each text an answered thread's note quotes. */
const ANSWERED_QUOTE_CHARS = 120

export interface BulkDecision {
  decision: SuggestionDecisionName
  ids?: readonly string[] | undefined
  authorUserId?: string | undefined
  source?: SuggestionSource | undefined
  /** EDT-1: only the agent's suggestions of this Ask the agent chat (`source: 'agent'`, `sourceRef.agentChatId`). */
  agentChatId?: string | undefined
  /** OLD-1: only what this run wrote from the code. */
  recovery?: string | undefined
  /** Only what was suggested by then: the person who decides was asked at this time. */
  until?: Date | undefined
}

export interface BulkResult {
  decided: SuggestionRow[]
  skipped: Array<{ id: string; reason: BulkSkipReason }>
}

/**
 * The suggestions a bulk decision is about, locked (`for no key update`): with `ids`, those of this document whatever their
 * status (an id of another document is 404); else the pending ones of the author and source given. What somebody changed on
 * a published page (SRC-18) is no author's: the person of its record only stands in for whoever it was.
 */
async function lockBulk(tx: OrgTx, documentId: string, input: BulkDecision): Promise<SuggestionRow[]> {
  const ids = input.ids ? uuidArray([...new Set(input.ids)]) : null
  const rows = await tx.named('specs.suggestions.bulk_lock')<SuggestionRow>`
    select ${ROW_COLUMNS(tx)}
    from spec_suggestions s left join users ua on ua.id = s.author_user_id left join users ud on ud.id = s.decided_by
    where s.org_id = ${tx.orgId} and s.document_id = ${documentId}
      and (${ids}::uuid[] is null or s.id = any(${ids}::uuid[]))
      and (${ids}::uuid[] is not null or s.status = 'pending')
      and (${input.authorUserId ?? null}::uuid is null or (s.author_user_id = ${input.authorUserId ?? null}::uuid and not (s.source = 'automation' and s.source_ref @> '{"publishedPage": true}')))
      and (${input.source ?? null}::text is null or s.source = ${input.source ?? null}::text)
      and (${input.agentChatId ?? null}::text is null or (s.source = 'agent' and s.source_ref->>'agentChatId' = ${input.agentChatId ?? null}::text))
      and ${ofRecovery(tx, input.recovery)}
      and (${input.until ?? null}::timestamptz is null or s.created_at <= ${input.until ?? null}::timestamptz)
    order by s.created_at, s.id
    limit ${SUGGESTION_LIMITS.bulkMax + 1}
    for no key update of s`
  if (ids && rows.length !== new Set(input.ids).size) throw new ApiError('not_found')
  if (rows.length > SUGGESTION_LIMITS.bulkMax) throw invalid('body', `selects more than ${SUGGESTION_LIMITS.bulkMax} suggestions`)
  return rows
}

/**
 * Whether a program's suggestion no longer holds the text it proposed (a person's may be changed by its author). What
 * another pending suggestion proposes inside it is that one's, and does not count.
 */
function changedAfterProposal(row: Pick<SuggestionRow, 'source' | 'afterSha256'>, inDoc: SuggestionInDoc, doc: ReturnType<CollabDocAdapter['read']>): boolean {
  if (row.source === 'person' || row.afterSha256 === null || sha256Hex(inDoc.inserted) === row.afterSha256) return false
  return sha256Hex(ownInsertedText(doc, inDoc)) !== row.afterSha256
}

/**
 * Whether what stands in the changed ones of these suggestions is known to be this person's own: a bulk accept leaves a changed one out, because
 * nobody read what somebody else typed in, and takes it when only the person who accepts wrote in the document since. Answers what has to run
 * right before the change, when everything typed until then is stored; nothing when no suggestion was changed.
 */
async function ownChanges(
  env: SuggestionsEnv,
  tx: OrgTx,
  actor: SuggestionActor,
  orgId: string,
  documentId: string,
  pending: readonly SuggestionRow[],
): Promise<{ own: boolean; before?: () => Promise<void> }> {
  const out: { own: boolean; before?: () => Promise<void> } = { own: false }
  if (actor.source !== 'person') return out
  const changed = await (env.readLiveDocument ?? readLiveDocument)(orgId, documentId, ({ doc, adapter, kind }) => {
    const read = adapter.read(doc, kind)
    const marks = suggestionsIn(read)
    return pending.filter((r) => {
      const inDoc = marks.get(r.id)
      return inDoc !== undefined && changedAfterProposal(r, inDoc, read)
    })
  })
  if (!changed?.length) return out
  const since = new Date(Math.min(...changed.map((r) => r.createdAt.getTime())))
  out.before = async () => {
    out.own = await onlyChangedBy(tx, { documentId, since, userId: actor.userId })
  }
  return out
}

/**
 * "Accept all" keeps the text until then as a version, when no version holds it yet (SPC-06). The automatic one comes two minutes after the last
 * word: it would hold what somebody typed just before together with everything that was accepted, and nobody could go back to the moment between.
 * Runs right before the change. The decision does not depend on it: a text over the size limit, for one, can still be decided.
 */
async function keepTextBefore(env: SuggestionsEnv, orgId: string, documentId: string, userId: string): Promise<DocumentMaterialized | null> {
  const { versions } = env
  if (!versions) return null
  try {
    const kept = await env.db.withOrg(orgId, (tx) => writeDocumentVersion(tx, documentId, { kind: 'auto' }, { ...env.events, ...versions }), { userId, name: 'specs.suggestions.keep_text_before' })
    return kept.materialized
  } catch (err) {
    env.logger.warn('The text before a bulk decision was not kept as a version', { event: 'specs.suggestion.version_not_kept', document_id: documentId, err })
    return null
  }
}

/** The text of a pending suggestion before and after a decision on another one inside it. */
interface Nested {
  id: string
  before: string
  after: string
}

/**
 * The suggestions of `before` that stay pending and hold one of the `decided` inside them: a decision is about to
 * change (or changed) their text.
 */
function holdersOf(marks: ReadonlyMap<string, SuggestionInDoc>, decided: ReadonlySet<string>): SuggestionInDoc[] {
  const parts = [...decided].flatMap((id) => marks.get(id)?.parts ?? [])
  return [...marks.values()].filter((s) => !decided.has(s.id) && s.parts.some((p) => p.kind === 'insert' && parts.some((d) => d.from < p.to && p.from < d.to)))
}

/**
 * Decides `ids` in the document and answers the pending suggestions whose text that changed. Somebody decided this
 * change, so it is no text typed into them behind the back of who proposed them. `overtaken` are the pending ones that
 * wrote other words for the text an accepted one takes away: their words go with it, or they would stand beside its own.
 *
 * `typed`: those that a person wrote in the text, whose lines below a list item are items of their own then.
 * `undoOf`: those of `ids` that somebody may want to undo when they are accepted (RVW-4), with what it takes. `canUndo`: with
 * what it takes to have all of them wait again (`places`).
 */
function decideInDocument(
  live: Parameters<CollabDocAdapter['edit']>[0],
  adapter: CollabDocAdapter,
  kind: SpecDocumentKind,
  ids: readonly string[],
  decision: SuggestionDecisionName,
  { typed, undoOf = [], canUndo = false }: DecideOptions & { typed: ReadonlySet<string>; undoOf?: readonly string[] },
): { found: boolean; nested: Nested[]; overtaken: string[]; undo: Undos; places: KeptPlace[] | null } {
  const doc = adapter.read(live, kind)
  const takeBack = decision === 'accept' ? undoOf.map((id) => [id, undoPlaces(doc, id, ids, typed)] as const) : []
  const before = suggestionsIn(doc)
  const overtaken = decision === 'accept' ? overtakenBy(before, new Set(ids)) : []
  const holders = holdersOf(before, new Set([...ids, ...overtaken])).map((s) => ({ id: s.id, before: ownInsertedText(doc, s) }))
  let found = false
  let changed: ReopenPlace[] | null = null
  adapter.edit(
    live,
    kind,
    (tr) => {
      // first, so that a line whose whole text goes is empty and goes as well
      for (const id of overtaken) decideMarks(tr, id, 'reject')
      for (const id of ids) found = decideMarks(tr, id, decision, typed.has(id)) || found
      if (canUndo) changed = reopenPlaces(tr, [...ids, ...overtaken])
    },
    'suggestions',
  )
  const undo: Undos = new Map(takeBack.flatMap(([id, of]) => {
    const stored = of && storedPlaces(live, adapter, kind, of)
    return stored ? [[id, stored]] : []
  }))
  const places = keptPlaces(live, adapter, kind, changed)
  if (holders.length === 0) return { found, nested: [], overtaken, undo, places }
  const now = adapter.read(live, kind)
  const marks = suggestionsIn(now)
  const nested = holders.flatMap((h) => {
    const s = marks.get(h.id)
    const after = s && ownInsertedText(now, s)
    return after !== undefined && after !== h.before ? [{ ...h, after }] : []
  })
  return { found, nested, overtaken, undo, places }
}

/** Keeps a decision that its person can undo: one whose places are known. */
async function keepDecided(tx: OrgTx, actor: SuggestionActor, projectId: string, of: Omit<KeptDecision, 'id' | 'places'> & { places: KeptPlace[] | null }): Promise<void> {
  if (!of.places) return
  const sources = of.sources && of.decision === 'accept' ? await keepReplaced(tx, of.documentId, of.sources, of.decidedAt) : of.sources
  await keepDecision(tx, { ...of, places: of.places, sources, projectId, decidedBy: actor.userId })
}

/** One place of `spec_suggestions.undo`: what the document needs to be as it was, and where, by its relative positions. */
type StoredUndo = StoredUndoPlace & Pick<SpecAnchor, 'start' | 'end'>
type Undos = Map<string, StoredUndo[]>

/**
 * Suggestions of one decision that can be undone later: those that settle a comment. With sources (`sourced`) only what a finding
 * offered, whose source is the file that it names (`takeSourcesBackInTx`). A person takes the offers of 50 at once.
 */
const undoableOf = (rows: readonly SuggestionRow[], sourced: boolean): string[] => rows.flatMap((r) => (r.answersThreadId && (!sourced || r.sourceRef?.offer) ? [r.id] : [])).slice(0, OFFERS_AT_ONCE)

/** Those that a person wrote in the text: a program writes Markdown, where one line break goes on with the item. */
const typedOf = (rows: ReadonlyArray<Pick<SuggestionRow, 'id' | 'source'>>): Set<string> => new Set(rows.flatMap((r) => (r.source === 'person' ? [r.id] : [])))

/** The most that is kept for one undo (UTF-8 bytes): a change that takes more is not undone. */
const UNDO_BYTES = 131_072
const NO_QUOTE: SpecQuote = { exact: '', prefix: '', suffix: '' }

/** `places` of the document as it is now, to be stored; null when they are not what stands there. */
function storedPlaces(live: Parameters<CollabDocAdapter['read']>[0], adapter: CollabDocAdapter, kind: SpecDocumentKind, places: readonly UndoPlace[]): StoredUndo[] | null {
  const now = adapter.read(live, kind)
  if (places.some((place) => place.to > now.content.size)) return null
  const at = adapter.placesAt(live, kind, places)
  const stored = places.map((place, i) => ({ ...at[i]!, ...storedUndo(now, place) }))
  return stored.every((place, i) => findUndo(now, place, places[i]!)) && textBytes(JSON.stringify(stored)) <= UNDO_BYTES ? stored : null
}

async function writeUndo(tx: OrgTx, undo: Undos): Promise<void> {
  for (const [id, places] of undo) await tx.named('specs.suggestions.undo')`update spec_suggestions set undo = ${places}::jsonb where id = ${id} and org_id = ${tx.orgId}`
}

/** Stores the text that a decision left in the pending suggestions of a program around it, unless somebody had typed in them before. */
async function writeNested(tx: OrgTx, nested: readonly Nested[], at: Date): Promise<void> {
  for (const n of nested) {
    const after = cutUtf8(n.after, SUGGESTION_LIMITS.displayBytes)
    await tx.named('specs.suggestions.nested')`
      update spec_suggestions set after_text = ${after.text}, after_sha256 = ${sha256Hex(n.after)}, truncated = truncated or ${after.cut}, updated_at = ${at}
      where id = ${n.id} and org_id = ${tx.orgId} and status = 'pending' and source <> 'person' and after_sha256 = ${sha256Hex(n.before)}`
  }
}

interface TextFill {
  id: string
  kind: SuggestionKindName
  before: { text: string; cut: boolean }
  after: { text: string; cut: boolean }
  sha: string
}

/**
 * A writer's record takes its kind, before and after text from its marks (a program's has them from when it was made);
 * null when the record already holds them.
 */
function textFill(row: Pick<SuggestionRow, 'id' | 'source' | 'kind' | 'beforeText' | 'afterText'>, inDoc: SuggestionInDoc): TextFill | null {
  if (row.source !== 'person') return null
  const before = cutUtf8(inDoc.deleted, SUGGESTION_LIMITS.displayBytes)
  const after = cutUtf8(inDoc.inserted, SUGGESTION_LIMITS.displayBytes)
  if (before.text === row.beforeText && after.text === row.afterText && inDoc.kind === row.kind) return null
  return { id: row.id, kind: inDoc.kind, before, after, sha: sha256Hex(inDoc.inserted) }
}

interface AcceptedText {
  id: string
  text: string
}

/** The words of a program's suggestion as they are accepted, when somebody changed them after it proposed them; else null. */
function acceptedText(row: Pick<SuggestionRow, 'id' | 'source' | 'afterSha256'>, inDoc: SuggestionInDoc, doc: ReturnType<CollabDocAdapter['read']>): AcceptedText | null {
  return changedAfterProposal(row, inDoc, doc) ? { id: row.id, text: cutUtf8(ownInsertedText(doc, inDoc), SUGGESTION_LIMITS.displayBytes).text } : null
}

async function writeAccepted(tx: OrgTx, accepted: readonly AcceptedText[]): Promise<void> {
  for (const a of accepted) await tx.named('specs.suggestions.accepted_text')`update spec_suggestions set accepted_text = ${a.text} where id = ${a.id} and org_id = ${tx.orgId}`
}

async function writeFills(tx: OrgTx, fills: readonly TextFill[], at: Date): Promise<void> {
  for (const f of fills) {
    await tx.named('specs.suggestions.fill')`
      update spec_suggestions set kind = ${f.kind}, before_text = ${f.before.text}, after_text = ${f.after.text}, after_sha256 = ${f.sha},
             truncated = ${f.before.cut || f.after.cut}, updated_at = ${at}
      where id = ${f.id} and org_id = ${tx.orgId} and status = 'pending'`
  }
}

/**
 * Accepts or rejects up to 500 suggestions of one document in one server change, all or none: a change that cannot
 * be stored leaves every one pending (503 `unavailable`). On an approved document the registered check is asked once.
 */
export async function decideSuggestions(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, input: BulkDecision, options: DecideOptions = {}): Promise<BulkResult> {
  await checkLockedDocument(env, actor, orgId, documentId, input)
  const callId = Bun.randomUUIDv7()
  const kept: { event: DocumentMaterialized | null } = { event: null }
  const out = await env.db.withOrg(
    orgId,
    async (tx): Promise<BulkResult & { hidden: SuggestionRow[] }> => {
      const doc = await readDocument(tx, documentId)
      if (!doc) throw new ApiError('not_found')
      const rows = await lockBulk(tx, documentId, input)
      const skipped: BulkResult['skipped'] = []
      const pending: SuggestionRow[] = []
      for (const r of rows) {
        if (r.status === 'pending') pending.push(r)
        else skipped.push({ id: r.id, reason: r.status === 'outdated' ? 'outdated' : 'already_decided' })
      }
      let chosen: SuggestionRow[] = []
      let gone: string[] = []
      let changed: string[] = []
      let rivals: string[] = []
      let fills: TextFill[] = []
      let nested: Nested[] = []
      let overtaken: string[] = []
      let undo: Undos = new Map()
      let places: KeptPlace[] | null = null
      const sourced = input.decision === 'accept' && (await sourcesWaitWith(tx, pending.map((r) => r.id)))
      const texts = { before: '', after: '' }
      const edited = new Map<string, AcceptedText>()
      let copied = true
      if (pending.length > 0) {
        try {
          const mine = input.decision === 'accept' ? await ownChanges(env, tx, actor, orgId, documentId, pending) : { own: false }
          const mutate: ServerChangeMutate = ({ doc: live, adapter, kind }) => {
            const read = adapter.read(live, kind)
            const marks = suggestionsIn(read)
            chosen = []
            edited.clear()
            gone = []
            changed = []
            rivals = []
            fills = []
            nested = []
            overtaken = []
            places = null
            // which of two texts for the same place is meant is for the person to say, never both
            const competing = input.decision === 'accept' ? rivalsAmong(marks, pending.map((r) => r.id)) : new Set<string>()
            for (const r of pending) {
              const inDoc = marks.get(r.id)
              if (!inDoc) gone.push(r.id)
              else if (competing.has(r.id)) rivals.push(r.id)
              else if (input.decision === 'accept' && !mine.own && changedAfterProposal(r, inDoc, read)) changed.push(r.id)
              else {
                const words = mine.own ? acceptedText(r, inDoc, read) : null
                if (words) edited.set(r.id, words)
                chosen.push(r)
                const fill = textFill(r, inDoc)
                if (fill) fills.push(fill)
              }
            }
            if (chosen.length === 0) return
            if (sourced) texts.before = adapter.toMarkdown(live, kind)
            ;({ nested, overtaken, undo, places } = decideInDocument(live, adapter, kind, chosen.map((r) => r.id), input.decision, { typed: typedOf(chosen), undoOf: undoableOf(chosen, sourced), ...options }))
            if (sourced) texts.after = adapter.toMarkdown(live, kind)
          }
          const before = async () => {
            await mine.before?.()
            kept.event = await keepTextBefore(env, orgId, documentId, actor.userId)
          }
          ;({ copied } = await change(env, orgId, documentId, { kind: 'suggestions', actorUserId: actor.userId, ref: pending[0]!.id }, mutate, input.decision === 'accept' ? { before } : undefined))
        } catch (err) {
          throw notApplied(env, documentId, pending.map((r) => r.id), err)
        }
      }
      for (const id of changed) skipped.push({ id, reason: 'changed_after_proposal' })
      for (const id of rivals) skipped.push({ id, reason: 'same_text' })
      for (const id of gone) skipped.push({ id, reason: 'outdated' })
      const sources = places && (await keepSources(tx, [...chosen.map((r) => r.id), ...overtaken], input.decision))
      await markOutdated(env, tx, [...gone, ...overtaken], () => doc.specId)
      if (chosen.length === 0) return { decided: [], skipped, hidden: [] }
      const now = new Date(env.now())
      await writeFills(tx, fills, now)
      await writeNested(tx, nested, now)
      const status: SuggestionStatus = input.decision === 'accept' ? 'accepted' : 'rejected'
      const ids = uuidArray(chosen.map((r) => r.id))
      await tx.named('specs.suggestions.bulk_decide')`
        update spec_suggestions set status = ${status}, decided_by = ${actor.userId}, decided_at = ${now}, updated_at = ${now}
        where org_id = ${tx.orgId} and id = any(${ids}::uuid[]) and status = 'pending'`
      await writeAccepted(tx, [...edited.values()])
      await writeUndo(tx, undo)
      const decided = await tx.named('specs.suggestions.bulk_read')<SuggestionRow>`
        select ${ROW_COLUMNS(tx)}
        from spec_suggestions s left join users ua on ua.id = s.author_user_id left join users ud on ud.id = s.decided_by
        where s.org_id = ${tx.orgId} and s.id = any(${ids}::uuid[])
        order by s.created_at, s.id`
      const verb = input.decision === 'accept' ? 'specs.suggestion.accepted' : 'specs.suggestion.rejected'
      for (const row of decided) await recordSpecsEvent(tx, env.events, { ...suggestionEvent({ verb, row, specId: doc.specId }), ...eventActor(actor), meta: actor.meta })
      await notifyDecided(env, tx, actor, documentId, decided, input.decision, callId)
      await notifyDecided(env, tx, actor, documentId, await outdatedOf(tx, overtaken), 'overtaken', callId)
      await suggestionsDecided(tx, doc.projectId)
      const hidden = await tellAnswered(env, tx, actor, orgId, decided)
      if (sourced) await activateSourcesInTx(tx, { documentId, suggestions: chosen.map((r) => ({ id: r.id, changed: edited.has(r.id) })), ...texts, stored: copied }, now)
      else if (input.decision === 'reject') await dropSourcesInTx(tx, chosen.map((r) => r.id), { rejected: true })
      await keepDecided(tx, actor, doc.projectId, { documentId, decision: input.decision, suggestionIds: chosen.map((r) => r.id), takenIds: overtaken, places, sources, decidedAt: now })
      return { decided, skipped, hidden }
    },
    { userId: actor.userId, name: 'specs.suggestions.bulk_decide' },
  )
  if (kept.event) await runMaterializedHandlers(kept.event, env.logger)
  await tellHidden(env, actor, orgId, out.hidden)
  if (out.decided.length > 0) env.metrics.decided.inc({ decision: input.decision }, out.decided.length)
  return { decided: out.decided, skipped: out.skipped }
}

/** A bulk decision on an approved document asks the registered check once, with the suggestions it is about. */
async function checkLockedDocument(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, input: BulkDecision): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const doc = await readDocument(tx, documentId)
      if (!doc) throw new ApiError('not_found')
      if (doc.lock !== 'approved') return
      const ids = input.ids ? uuidArray([...new Set(input.ids)]) : null
      const about = await tx.named('specs.suggestions.bulk_locked')<{ id: string }>`
        select s.id from spec_suggestions s
        where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.status = 'pending'
          and (${ids}::uuid[] is null or s.id = any(${ids}::uuid[]))
          and ${ofRecovery(tx, input.recovery)}
          and (${input.authorUserId ?? null}::uuid is null or (author_user_id = ${input.authorUserId ?? null}::uuid and not (source = 'automation' and source_ref @> '{"publishedPage": true}')))
          and (${input.source ?? null}::text is null or source = ${input.source ?? null}::text)
          and (${input.agentChatId ?? null}::text is null or (source = 'agent' and source_ref->>'agentChatId' = ${input.agentChatId ?? null}::text))
          and (${input.until ?? null}::timestamptz is null or s.created_at <= ${input.until ?? null}::timestamptz)
        order by s.created_at, s.id limit ${SUGGESTION_LIMITS.bulkMax + 1}`
      const row = about[0] ? await readRow(tx, about[0].id) : null
      if (!row) return
      const verdict = lockedCheck ? await lockedCheck(tx, actor, row, { decision: input.decision, ids: about.map((s) => s.id) }) : 'refuse'
      if (verdict === 'refuse') throw new ApiError('document_locked')
    },
    { userId: actor.userId, name: 'specs.suggestions.locked_check' },
  )
}

/** The author takes their pending suggestion back: its marks go (as on reject) and it is `withdrawn`. 403 for anyone else. */
export async function withdrawSuggestion(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, id: string): Promise<SuggestionRow> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await lockRow(tx, id)
      if (!row) throw new ApiError('not_found')
      if (row.authorUserId !== actor.userId) throw new ApiError('forbidden')
      if (row.status !== 'pending') throw alreadyDecided(row)
      await change(env, orgId, row.documentId, { kind: 'suggestions', actorUserId: actor.userId, ref: id }, ({ doc, adapter, kind }) => {
        adapter.edit(doc, kind, (tr) => decideMarks(tr, id, 'reject'), 'suggestions')
      })
      return storeWithdrawn(env, tx, actor, id, row.specId, new Date(env.now()))
    },
    { userId: actor.userId, name: 'specs.suggestions.withdraw' },
  )
}

export interface TakenBackResult {
  undone: string[]
  refused: Array<{ id: string; reason: Extract<TakeBackReason, 'gone' | 'decided' | 'changed'> }>
}

/**
 * RVW-4: undoes accepted suggestions of one document that settled comments, in one change: the text is as if they had been
 * rejected, each is `withdrawn` by the caller with the sources it named, and the comment that one settled is open again with a note that says so. One whose
 * text somebody changed since is refused, and stays accepted. 409 `document_locked` on an approved document: it is opened again first.
 */
export async function takeBackAccepted(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, ids: readonly string[]): Promise<TakenBackResult> {
  const out = await env.db.withOrg(
    orgId,
    async (tx): Promise<TakenBackResult & { hidden: SuggestionRow[] }> => {
      const doc = await readDocument(tx, documentId)
      if (!doc) throw new ApiError('not_found')
      if (doc.lock === 'approved') throw new ApiError('document_locked')
      const rows = await lockBulk(tx, documentId, { decision: 'reject', ids })
      const refused: TakenBackResult['refused'] = [...new Set(ids)].filter((id) => !rows.some((r) => r.id === id)).map((id) => ({ id, reason: 'gone' }))
      for (const r of rows) if (r.status !== 'accepted') refused.push({ id: r.id, reason: 'decided' })
      const accepted = rows.filter((r) => r.status === 'accepted')
      const stored = accepted.length === 0 ? [] : await tx.named('specs.suggestions.read_undo')<{ id: string; undo: StoredUndo[] }>`
        select id, undo from spec_suggestions where org_id = ${tx.orgId} and id = any(${uuidArray(accepted.map((r) => r.id))}::uuid[]) and undo is not null`
      const undone = new Set<string>()
      const sourced = await sourcesCountWith(tx, stored.map((r) => r.id))
      const texts = { before: '', after: '' }
      const comments = await passagesOfAnswered(tx, documentId, stored.map((r) => r.id))
      let again: CommentPassage[] = []
      if (stored.length > 0) {
        await change(env, orgId, documentId, { kind: 'suggestions', actorUserId: actor.userId, ref: stored[0]!.id }, ({ doc: live, adapter, kind }) => {
          undone.clear()
          if (sourced) texts.before = adapter.toMarkdown(live, kind)
          const anchors = stored.flatMap(({ undo }) => undo.map(({ start, end }) => ({ start, end, quote: NO_QUOTE })))
          const at = adapter.resolveAnchors(live, kind, anchors)
          adapter.edit(
            live,
            kind,
            (tr) => {
              let next = 0
              // the text that stands first comes back first: two lines that went one after the other keep their order
              const inOrder = stored
                .map(({ id, undo }) => ({ id, places: undo.map((place) => ({ place, at: at[next++] ?? null })) }))
                .sort((a, b) => (a.places[0]?.at?.from ?? 0) - (b.places[0]?.at?.from ?? 0))
              for (const { id, places } of inOrder) {
                const found = places.map(({ place, at: was }) => findUndo(tr.doc, place, was && { from: tr.mapping.map(was.from), to: tr.mapping.map(was.to) }))
                if (!found.every((place) => place !== null)) continue
                applyUndo(tr, found)
                undone.add(id)
              }
            },
            'suggestions',
          )
          if (sourced) texts.after = adapter.toMarkdown(live, kind)
          const standing = adapter.unchangedPassages(live, kind, comments.map((c) => c.anchor))
          again = comments.flatMap(({ id, anchor }, i) => (standing[i] ? [{ id, anchor: { ...anchor, ...adapter.anchorAt(live, kind, standing[i].from, standing[i].to) } }] : []))
        })
      }
      for (const r of accepted) if (!undone.has(r.id)) refused.push({ id: r.id, reason: 'changed' })
      if (undone.size === 0) return { undone: [], refused, hidden: [] }
      const now = new Date(env.now())
      await standOnPassages(tx, again)
      if (sourced) await takeSourcesBackInTx(tx, actor.userId, accepted.filter((r) => undone.has(r.id)), { documentId, kind: doc.kind, ...texts }, now)
      const taken = uuidArray([...undone])
      await tx.named('specs.suggestions.take_back')`
        update spec_suggestions set status = 'withdrawn', undo = null, decided_by = ${actor.userId}, decided_at = ${now}, updated_at = ${now}
        where org_id = ${tx.orgId} and id = any(${taken}::uuid[])`
      const back = await tx.named('specs.suggestions.bulk_read')<SuggestionRow>`
        select ${ROW_COLUMNS(tx)}
        from spec_suggestions s left join users ua on ua.id = s.author_user_id left join users ud on ud.id = s.decided_by
        where s.org_id = ${tx.orgId} and s.id = any(${taken}::uuid[])
        order by s.created_at, s.id`
      for (const row of back) await recordSpecsEvent(tx, env.events, { ...suggestionEvent({ verb: 'specs.suggestion.taken_back', row, specId: doc.specId }), ...eventActor(actor), meta: actor.meta })
      return { undone: back.map((r) => r.id), refused, hidden: await openAgain(env, tx, actor, back) }
    },
    { userId: actor.userId, name: 'specs.suggestions.take_back' },
  )
  if (out.hidden.length > 0) await env.db.withOrg(orgId, (tx) => openAgain(env, tx, actor, out.hidden), { name: 'specs.suggestions.tell_hidden', privateAreas: 'platform' })
  return { undone: out.undone, refused: out.refused }
}

interface CommentPassage {
  id: string
  anchor: SpecAnchor & { type: 'range' }
}

/** Where the comments of this document stand that these suggestions settled. */
async function passagesOfAnswered(tx: OrgTx, documentId: string, suggestionIds: readonly string[]): Promise<CommentPassage[]> {
  if (suggestionIds.length === 0) return []
  return tx.named('specs.suggestions.answered_passages')<CommentPassage>`
    select t.id, t.anchor from spec_comment_threads t
    where t.org_id = ${tx.orgId} and t.document_id = ${documentId} and t.settled_by = any(${uuidArray(suggestionIds)}::uuid[]) and t.anchor->>'type' = 'range'
    order by t.id`
}

/** RVW-4: the words that a taken change replaced are new text once it is taken back: their comments stand on all of them again, not on what had stayed. */
async function standOnPassages(tx: OrgTx, passages: readonly CommentPassage[]): Promise<void> {
  if (passages.length === 0) return
  await tx.named('specs.suggestions.stand_again')`
    update spec_comment_threads t set anchor = c.anchor from jsonb_to_recordset((${{ v: passages }}::jsonb) -> 'v') as c (id uuid, anchor jsonb)
    where t.org_id = ${tx.orgId} and t.id = c.id`
}

/** The comments that these suggestions settled are open again; those that the caller cannot see are answered. */
async function openAgain(env: SuggestionsEnv, tx: OrgTx, actor: SuggestionActor, rows: readonly SuggestionRow[]): Promise<SuggestionRow[]> {
  const hidden: SuggestionRow[] = []
  await holdAnswered(tx, rows)
  for (const r of rows) {
    if (!r.answersThreadId) continue
    const documentId = await documentOfThread(tx, r.answersThreadId)
    if (!documentId) hidden.push(r)
    else
      for (const threadId of [r.answersThreadId, ...(r.settlesThreadIds ?? [])])
        await reopenAnsweredThread({ events: env.events, now: env.now }, tx, actor, { threadId, documentId, note: 'Open again: the change that settled this comment was taken back.', settledBy: r.id })
  }
  return hidden
}

export interface UndoneDecisions {
  undone: SuggestionRow[]
  refused: Array<{ id: string; reason: UndoDecisionReason }>
}

/**
 * LIV-5: undoes the decisions that the caller made on `ids` in the last day, each as a whole, in one change of the document: what they
 * decided waits again, with what an accepted one took along. A suggestion whose place somebody changed since stays decided, and so do
 * the others of that place. 404 for a suggestion of another document; 409 `document_locked` for accepted ones of an approved document: its text
 * would change, and it is opened again first. Undoing a second time changes nothing.
 */
export async function undoDecisions(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, ids: readonly string[]): Promise<UndoneDecisions> {
  const out = await env.db.withOrg(
    orgId,
    async (tx): Promise<UndoneDecisions & { hidden: SuggestionRow[] }> => {
      const doc = await readDocument(tx, documentId)
      if (!doc) throw new ApiError('not_found')
      const kept = await keptDecisions(tx, documentId, actor.userId, ids, env.now())
      const named = await lockBulk(tx, documentId, { decision: 'reject', ids })
      const about = new Map([...named, ...(await lockAlso(tx, documentId, kept.flatMap((k) => [...k.suggestionIds, ...k.takenIds]), named))].map((r) => [r.id, r]))
      const stillDecided = (k: KeptDecision, id: string) => {
        const r = about.get(id)
        return r?.status === (k.decision === 'accept' ? 'accepted' : 'rejected') && r.decidedBy === actor.userId && r.decidedAt?.getTime() === k.decidedAt.getTime()
      }
      const decisions = kept.filter((k) => k.suggestionIds.some((id) => stillDecided(k, id)))
      const theirs = new Set(decisions.flatMap((k) => k.suggestionIds.filter((id) => stillDecided(k, id))))
      const refused = named.flatMap((r) => (theirs.has(r.id) ? [] : [{ id: r.id, reason: whyNotUndone(r, actor.userId) }]))
      if (theirs.size === 0) return { undone: [], refused, hidden: [] }
      if (doc.lock === 'approved' && decisions.some((k) => k.decision === 'accept')) throw new ApiError('document_locked')
      const places = decisions.flatMap((k) => wholePlaces(k, new Set([...k.suggestionIds.filter((id) => theirs.has(id)), ...k.takenIds.filter((id) => about.get(id)?.status === 'outdated')])))
      let back = new Set<string>()
      let nested: Nested[] = []
      const texts = { before: '', after: '' }
      if (places.length > 0) {
        try {
          await change(env, orgId, documentId, { kind: 'suggestions', actorUserId: actor.userId, ref: decisions[0]!.suggestionIds[0]! }, ({ doc: live, adapter, kind }) => {
            const was = adapter.read(live, kind)
            if (decisions.some((k) => k.sources)) texts.before = adapter.toMarkdown(live, kind)
            const at = adapter.resolveAnchors(live, kind, places.map(({ start, end }) => ({ start, end, quote: NO_QUOTE })))
            back = new Set()
            adapter.edit(live, kind, (tr) => void (back = reopen(tr, places.map((place, i) => ({ stored: place, ids: place.ids, at: at[i] ?? null })))), 'suggestions')
            if (decisions.some((k) => k.sources)) texts.after = adapter.toMarkdown(live, kind)
            nested = textsAround(was, adapter.read(live, kind), back)
          })
        } catch (err) {
          throw notApplied(env, documentId, [...theirs], err)
        }
      }
      for (const id of theirs) if (!back.has(id)) refused.push({ id, reason: 'changed' })
      if (back.size === 0) return { undone: [], refused, hidden: [] }
      const now = new Date(env.now())
      await writeNested(tx, nested, now)
      await tx.named('specs.suggestions.reopen')`
        update spec_suggestions set status = 'pending', undo = null, accepted_text = null, decided_by = null, decided_at = null, decision_note = null, updated_at = ${now}
        where org_id = ${tx.orgId} and id = any(${uuidArray([...back])}::uuid[])`
      const undone = await tx.named('specs.suggestions.bulk_read')<SuggestionRow>`
        select ${ROW_COLUMNS(tx)}
        from spec_suggestions s left join users ua on ua.id = s.author_user_id left join users ud on ud.id = s.decided_by
        where s.org_id = ${tx.orgId} and s.id = any(${uuidArray([...back])}::uuid[])
        order by s.created_at, s.id`
      for (const row of undone) await recordSpecsEvent(tx, env.events, { ...suggestionEvent({ verb: 'specs.suggestion.reopened', row, specId: doc.specId }), ...eventActor(actor), meta: actor.meta })
      for (const k of decisions) {
        if (k.sources) await sourcesWaitAgain(env, tx, k, { documentId, kind: doc.kind, ...texts, undone: back })
        await forgetUndone(tx, k, back)
      }
      return { undone, refused, hidden: await tellWaitsAgain(env, tx, actor, orgId, [...about.values()].filter((r) => back.has(r.id))) }
    },
    { userId: actor.userId, name: 'specs.suggestions.undo_decisions' },
  )
  if (out.hidden.length > 0) await env.db.withOrg(orgId, (tx) => tellWaitsAgain(env, tx, actor, orgId, out.hidden), { name: 'specs.suggestions.tell_hidden', privateAreas: 'platform' })
  return { undone: out.undone, refused: out.refused }
}

/** The other suggestions of the same decisions, locked as well. */
async function lockAlso(tx: OrgTx, documentId: string, ids: readonly string[], locked: readonly SuggestionRow[]): Promise<SuggestionRow[]> {
  const known = new Set(locked.map((r) => r.id))
  const others = [...new Set(ids)].filter((id) => !known.has(id))
  if (others.length === 0) return []
  return tx.named('specs.suggestions.lock_also')<SuggestionRow>`
    select ${ROW_COLUMNS(tx)}
    from spec_suggestions s left join users ua on ua.id = s.author_user_id left join users ud on ud.id = s.decided_by
    where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.id = any(${uuidArray(others)}::uuid[])
    order by s.created_at, s.id for no key update of s`
}

/** Why a decision on this suggestion is not one that this person can undo now. */
function whyNotUndone(row: Pick<SuggestionRow, 'status' | 'decidedBy'>, userId: string): UndoDecisionReason {
  if (row.status === 'pending') return 'waiting'
  if (row.status !== 'accepted' && row.status !== 'rejected') return 'gone'
  return row.decidedBy === userId ? 'not_kept' : 'not_yours'
}

/** The texts of the suggestions of a program around those that came `back` into the document. */
function textsAround(was: ReturnType<CollabDocAdapter['read']>, now: ReturnType<CollabDocAdapter['read']>, back: ReadonlySet<string>): Nested[] {
  const before = suggestionsIn(was)
  return holdersOf(suggestionsIn(now), back).flatMap((s) => {
    const old = before.get(s.id)
    const texts = old && { before: ownInsertedText(was, old), after: ownInsertedText(now, s) }
    return texts && texts.before !== texts.after ? [{ id: s.id, ...texts }] : []
  })
}

/** The suggestions wait again whether their sources can or not: a document or a file that they name may be gone. */
async function sourcesWaitAgain(env: SuggestionsEnv, tx: OrgTx, kept: KeptDecision, of: UndoneSources): Promise<void> {
  await tx.named('specs.suggestions.sources_begin')`savepoint undone_sources`
  try {
    await restoreSourcesInTx(tx, kept.sources!, kept.decidedAt, of, new Date(env.now()))
    await tx.named('specs.suggestions.sources_end')`release savepoint undone_sources`
  } catch (err) {
    await tx.named('specs.suggestions.sources_undo')`rollback to savepoint undone_sources`
    env.logger.warn('The sources of an undone decision were not put back', { event: 'specs.suggestion.sources_not_back', document_id: of.documentId, suggestion_ids: kept.suggestionIds, err })
  }
}

/** The comments that these suggestions answer hear that they wait again (`rows` as they were decided): one that an accepted one settled is open again. */
async function tellWaitsAgain(env: SuggestionsEnv, tx: OrgTx, actor: SuggestionActor, orgId: string, rows: readonly SuggestionRow[]): Promise<SuggestionRow[]> {
  const comments = { events: env.events, now: env.now }
  const isSaid = !env.flagEnabled || env.flagEnabled('specs.suggestion_answers', { orgId, userId: actor.userId })
  const hidden: SuggestionRow[] = []
  await holdAnswered(tx, rows)
  for (const r of rows) {
    if (!r.answersThreadId || (r.status !== 'accepted' && !(r.status === 'rejected' && isSaid))) continue
    const documentId = await documentOfThread(tx, r.answersThreadId)
    if (!documentId) hidden.push(r)
    else if (r.status === 'accepted')
      for (const threadId of [r.answersThreadId, ...(r.settlesThreadIds ?? [])])
        await reopenAnsweredThread(comments, tx, actor, { threadId, documentId, note: 'Open again: the change that settled this comment waits for a decision again.', settledBy: r.id })
    else await noteInAnsweredThread(comments, tx, actor, { threadId: r.answersThreadId, documentId, note: 'The suggestion that answers this comment waits for a decision again: its rejection was undone.' })
  }
  return hidden
}

/**
 * An agent takes back suggestions of its own that it writes anew (`insteadOf` of `suggest_spec_change`): they are its
 * person's, came the same way (`source`), and wait in this document. One that is withdrawn already is passed over, so a
 * call that was refused afterwards can name it again. All are checked before the first one goes; the ids of those that went.
 */
export async function withdrawOwn(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, ids: readonly string[]): Promise<{ withdrawn: string[] } | { id: string; refused: 'not_yours' | 'decided' }> {
  const rows = await env.db.withOrg(
    orgId,
    (tx) => tx.named('specs.suggestions.own')<Pick<SuggestionRow, 'id' | 'status'>>`
      select id, status from spec_suggestions
      where org_id = ${tx.orgId} and document_id = ${documentId} and author_user_id = ${actor.userId} and source = ${actor.source} and id = any(${`{${ids.join(',')}}`}::uuid[])`,
    { userId: actor.userId, name: 'specs.suggestions.own' },
  )
  const statusOf = new Map(rows.map((r) => [r.id, r.status]))
  for (const id of ids) {
    const status = statusOf.get(id)
    if (status === undefined) return { id, refused: 'not_yours' }
    if (status !== 'pending' && status !== 'withdrawn') return { id, refused: 'decided' }
  }
  const withdrawn: string[] = []
  for (const id of new Set(ids)) {
    if (statusOf.get(id) !== 'pending') continue
    await withdrawSuggestion(env, actor, orgId, id)
    withdrawn.push(id)
  }
  return { withdrawn }
}

/** Which of these suggestions have their marks in the document at this moment. */
export async function marked(env: SuggestionsEnv, orgId: string, documentId: string, ids: readonly string[]): Promise<ReadonlySet<string>> {
  const there = await (env.readLiveDocument ?? readLiveDocument)(orgId, documentId, ({ doc, adapter, kind }) => [...suggestionsIn(adapter.read(doc, kind)).keys()])
  return new Set(ids.filter((id) => there?.includes(id)))
}

/**
 * BIG-3: the undoing of a decision whose server stopped after the document had changed and before the records said so: accepted suggestions whose marks are there
 * again. They wait again, as `undoDecisions` leaves them.
 */
export async function waitAgain(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, ids: readonly string[]): Promise<void> {
  const back = [...(await marked(env, orgId, documentId, ids))]
  if (back.length === 0) return
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const rows = await tx.named('specs.suggestions.wait_again')<{ id: string; specId: string | null }>`
        update spec_suggestions set status = 'pending', undo = null, accepted_text = null, decided_by = null, decided_at = null, decision_note = null, updated_at = ${new Date(env.now())}
        where org_id = ${tx.orgId} and document_id = ${documentId} and id = any(${uuidArray(back)}::uuid[]) and status = 'accepted' and decided_by = ${actor.userId}
        returning id, (select d.spec_id from spec_documents d where d.org_id = ${tx.orgId} and d.id = ${documentId}) as "specId"`
      for (const { id, specId } of rows) {
        const row = (await readRow(tx, id))!
        await recordSpecsEvent(tx, env.events, { ...suggestionEvent({ verb: 'specs.suggestion.reopened', row, specId }), ...eventActor(actor), meta: actor.meta })
      }
    },
    { userId: actor.userId, name: 'specs.suggestions.wait_again' },
  )
}

/**
 * BIG-3: takes marks out of a document that no record knows, for the server stopped after it had written them and before it wrote the record.
 * `isOwn` says which of them the caller meant to make; those of a person who types at this moment are registered a little later, and stay.
 */
export async function dropUnrecorded(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, isOwn: (s: Pick<SuggestionInDoc, 'inserted' | 'deleted'>) => boolean): Promise<string[]> {
  const found = (await (env.readLiveDocument ?? readLiveDocument)(orgId, documentId, ({ doc, adapter, kind }) => [...suggestionsIn(adapter.read(doc, kind)).values()].filter(isOwn).map((s) => s.id))) ?? []
  if (found.length === 0) return []
  const known = await env.db.withOrg(orgId, (tx) => tx.named('specs.suggestions.recorded')<{ id: string }>`select id from spec_suggestions where org_id = ${tx.orgId} and id = any(${uuidArray(found)}::uuid[])`, { userId: actor.userId, name: 'specs.suggestions.recorded' })
  const gone = found.filter((id) => !known.some((k) => k.id === id))
  if (gone.length > 0)
    await change(env, orgId, documentId, { kind: 'suggestions', actorUserId: actor.userId, ref: gone[0]! }, ({ doc, adapter, kind }) => {
      adapter.edit(doc, kind, (tr) => { for (const id of gone) decideMarks(tr, id, 'reject') }, 'suggestions')
    })
  return gone
}

// ── after each new revision ─────────────────────────────────────────────────

interface PendingOfDocument {
  id: string
  source: SuggestionSource
  kind: SuggestionKindName
  beforeText: string
  afterText: string
  marksSeenAt: Date | null
  createdAt: Date
  status: 'pending' | 'outdated'
}

/** How long after a record became `outdated` its marks are looked for again. */
const COMES_BACK_MS = 86_400_000

/**
 * The `suggestions.outdated` handler: pending records whose marks are gone become `outdated`, and pending again when
 * the marks come back; records whose marks are seen for the first time get `marks_seen_at`; a writer's record takes its
 * kind, before and after text from its marks. One that somebody decides at this moment is left to that decision: to wait for it, while it
 * waits for another one that is held here, would stop both. `only`: this record, and no other one of the document.
 */
export async function reconcileSuggestions(env: SuggestionsEnv, e: Pick<DocumentMaterialized, 'orgId' | 'documentId' | 'specId'>, only: string | null = null): Promise<{ outdated: number; filled: number; back: number }> {
  const now = env.now()
  const pending = await env.db.withOrg(
    e.orgId,
    (tx) =>
      tx.named('specs.suggestions.pending_of_document')<PendingOfDocument>`
        select id, source, kind, before_text as "beforeText", after_text as "afterText", marks_seen_at as "marksSeenAt", created_at as "createdAt", status
        from spec_suggestions where org_id = ${tx.orgId} and document_id = ${e.documentId}
          and (${only}::uuid is null or id = ${only}::uuid)
          and (status = 'pending' or (status = 'outdated' and updated_at > ${new Date(now - COMES_BACK_MS)}))`,
    { name: 'specs.suggestions.pending_of_document' },
  )
  if (pending.length === 0) return { outdated: 0, filled: 0, back: 0 }
  const read = env.readLiveDocument ?? readLiveDocument
  const marks = await read(e.orgId, e.documentId, ({ doc, adapter, kind }) => suggestionsIn(adapter.read(doc, kind)))
  if (!marks) return { outdated: 0, filled: 0, back: 0 }
  const gone: string[] = []
  const seen: string[] = []
  const back: string[] = []
  const fills: TextFill[] = []
  for (const p of pending) {
    const s = marks.get(p.id)
    if (p.status === 'outdated') {
      if (s) back.push(p.id)
      continue
    }
    if (!s) {
      if (p.marksSeenAt || now - p.createdAt.getTime() > UNSEEN_MARKS_GRACE_MS) gone.push(p.id)
      continue
    }
    if (p.marksSeenAt === null) seen.push(p.id)
    const fill = textFill(p, s)
    if (fill) fills.push(fill)
  }
  if (gone.length === 0 && seen.length === 0 && back.length === 0 && fills.length === 0) return { outdated: 0, filled: 0, back: 0 }
  return env.db.withOrg(
    e.orgId,
    async (tx) => {
      const at = new Date(now)
      const free = new Set((await tx.named('specs.suggestions.reconcile_lock')<{ id: string }>`
        select id from spec_suggestions where org_id = ${tx.orgId} and id = any(${uuidArray([...new Set([...gone, ...seen, ...back, ...fills.map((f) => f.id)])])}::uuid[])
        for update skip locked`).map((r) => r.id))
      const [seenNow, backNow, fillsNow] = [seen.filter((id) => free.has(id)), back.filter((id) => free.has(id)), fills.filter((f) => free.has(f.id))]
      if (seenNow.length > 0) {
        await tx.named('specs.suggestions.marks_seen')`
          update spec_suggestions set marks_seen_at = coalesce(marks_seen_at, ${at})
          where org_id = ${tx.orgId} and id = any(${uuidArray(seenNow)}::uuid[]) and status = 'pending'`
      }
      if (backNow.length > 0) {
        await tx.named('specs.suggestions.back')`
          update spec_suggestions set status = 'pending', marks_seen_at = coalesce(marks_seen_at, ${at}), updated_at = ${at}
          where org_id = ${tx.orgId} and id = any(${uuidArray(backNow)}::uuid[]) and status = 'outdated'`
      }
      await writeFills(tx, fillsNow, at)
      const outdated = await markOutdated(env, tx, gone.filter((id) => free.has(id)), () => e.specId)
      return { outdated, filled: fillsNow.length, back: backNow.length }
    },
    { name: 'specs.suggestions.reconcile' },
  )
}

/** Registers `suggestions.outdated` (main.ts, where the co-editing service runs). Returns a function that removes it. */
export function startSuggestions(env: SuggestionsEnv): () => void {
  // also after updates that changed marks only (a writer's suggestion, a deleted insertion): the Markdown is the same
  onDocumentMaterialized(
    'suggestions.outdated',
    async (e) => {
      await reconcileSuggestions(env, e)
    },
    { unchanged: true },
  )
  return () => offDocumentMaterialized('suggestions.outdated')
}

// ── routes ──────────────────────────────────────────────────────────────────

type R = typeof SPECS_SUGGESTIONS_ROUTES

function suggestionActorOf(ctx: RequestContext): SuggestionActor {
  return actorOf(ctx)
}

export function suggestionHandlers(deps: AppDeps): Handlers<R> {
  const env = () => suggestionsEnv(deps)
  return {
    'specs.suggestions.create': {
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: sharedDocumentResource, transaction: 'authz-only' },
      rateLimit: SUGGESTION_CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const row = await createSuggestion(env(), suggestionActorOf(ctx), params.orgId, params.documentId, body)
        traceProject(ctx, row.projectId)
        return suggestionJson(row)
      },
    },

    'specs.suggestions.register': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const row = await registerSuggestion(env(), suggestionActorOf(ctx), params.orgId, params.documentId, body)
        traceProject(ctx, row.projectId)
        return suggestionJson(row)
      },
    },

    'specs.suggestions.write': {
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: SUGGESTION_CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const row = await writeSuggestion(env(), suggestionActorOf(ctx), params.orgId, params.documentId, body)
        traceProject(ctx, row.projectId)
        return suggestionJson(row)
      },
    },

    'specs.suggestions.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const page = await listSuggestions(orgScope(ctx).tx, params.documentId, query as ListQuery)
        return { items: page.items.map(suggestionJson), nextCursor: page.nextCursor }
      },
    },

    'specs.suggestions.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: suggestionResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const row = await getSuggestion(orgScope(ctx).tx, params.suggestionId)
        if (!row) throw new ApiError('not_found')
        traceProject(ctx, row.projectId)
        return suggestionJson(row)
      },
    },

    'specs.suggestions.accept': {
      authz: { action: 'specs.suggestion.decide', orgFrom: 'params.orgId', resource: suggestionResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const row = await decideSuggestion(env(), suggestionActorOf(ctx), params.orgId, params.suggestionId, 'accept', body?.note, { canUndo: true })
        traceProject(ctx, row.projectId)
        return suggestionJson(row)
      },
    },

    'specs.suggestions.reject': {
      authz: { action: 'specs.suggestion.decide', orgFrom: 'params.orgId', resource: suggestionResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const row = await decideSuggestion(env(), suggestionActorOf(ctx), params.orgId, params.suggestionId, 'reject', body?.note, { canUndo: true })
        traceProject(ctx, row.projectId)
        return suggestionJson(row)
      },
    },

    'specs.suggestions.decide': {
      authz: { action: 'specs.suggestion.decide', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const result = await decideSuggestions(env(), suggestionActorOf(ctx), params.orgId, params.documentId, body, { canUndo: true })
        return { decided: result.decided.map(suggestionJson), skipped: result.skipped }
      },
    },

    'specs.suggestions.undo': {
      authz: { action: 'specs.suggestion.decide', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const result = await undoDecisions(env(), suggestionActorOf(ctx), params.orgId, params.documentId, body.ids)
        return { undone: result.undone.map(suggestionJson), refused: result.refused }
      },
    },

    'specs.suggestions.withdraw': {
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: suggestionResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const row = await withdrawSuggestion(env(), suggestionActorOf(ctx), params.orgId, params.suggestionId)
        traceProject(ctx, row.projectId)
        return suggestionJson(row)
      },
    },

    'specs.suggestions.pendingDocuments': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        return pendingDocuments(orgScope(ctx).tx, params.projectId, query)
      },
    },
  }
}
