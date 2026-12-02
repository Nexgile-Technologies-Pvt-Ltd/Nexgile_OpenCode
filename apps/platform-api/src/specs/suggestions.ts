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
 *   caller (`SuggestionActor`), never from the body.
 * - `registerSuggestion` (`POST …/suggestions/register`, `specs.document.edit`): a writer's editor writes the marks
 *   itself and registers the id with its first mark. Idempotent per person: the same id from its author answers the
 *   record, from anyone else 409 `suggestion_id_taken`.
 * - `decideSuggestion` (accept, reject; `specs.suggestion.decide`) and `withdrawSuggestion` (the author): the record
 *   row is locked (`for update`), only a `pending` one is decided (409 `already_decided` with who and when), and the
 *   decision is one server change through SPC-15's `adapter.edit`. Marks no longer in the document make the record
 *   `outdated` (409 `suggestion_outdated`). A server change is stored before any connection sees it (SPC-02's room),
 *   so a change that cannot be stored leaves the record `pending` and the document as it was (503 `unavailable`,
 *   which the panel shows as `specs.suggestions.errors.notApplied` with Retry).
 * - On an approved document (`spec_documents.lock = 'approved'`) a decision asks the check registered with
 *   `registerLockedDecisionCheck` (SPC-07's `canDecideOnLocked`), in a transaction of its own that commits first;
 *   without one it is 409 `document_locked`.
 * - After every stored change (SPC-02's `onDocumentMaterialized` with `unchanged`, since marks alone leave the
 *   Markdown as it was), `suggestions.outdated` compares the document's pending records with the marks the live
 *   document holds: a record whose marks are gone becomes `outdated` (once its marks had been seen, or 10 minutes
 *   after it was registered), and a writer's record takes its before and after text from its marks.
 *
 * Activity and audit: `specs.suggestion.created|accepted|rejected|withdrawn|outdated` with ids, source, kind and
 * byte counts, never the text.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  SUGGESTION_LIMITS,
  type CreateSuggestionBody,
  type RegisterSuggestionBody,
  type SPECS_SUGGESTIONS_ROUTES,
  type SuggestionAnchorInput,
  type SuggestionKindName,
  type SuggestionSource,
  type SuggestionSourceRef,
  type SuggestionStatus,
} from '@nexgile/platform-client'
import {
  decideSuggestion as decideMarks,
  proposeSuggestion,
  SpecSerializeError,
  suggestionsIn,
  SuggestionTargetError,
  type CollabDocAdapter,
  type SpecAnchor,
  type SpecDocumentKind,
  type SpecQuote,
  type SuggestionInDoc,
} from '@nexgile/spec-editor'
import { defaultResourceGrants, orgScope, type ResourceGrantRegistry, type ResourceRef } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import type { Counter } from '../observability/metrics.ts'
import type { Logger } from '../observability/logger.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext, type SpecsVerb } from './activity.ts'
import { specsResolver } from './authz.ts'
import { applyServerChange, readLiveDocument, ServerChangeStoredError, type ServerChangeMutate, type ServerChangeSource } from './collab/index.ts'
import { onDocumentMaterialized, offDocumentMaterialized, type DocumentMaterialized } from './collab/materialize.ts'
import { actorOf, documentResource, OWN_AUDIT, READS, traceProject, WRITES } from './http.ts'
import type { SpecsChangeActor } from './store.ts'

/** The caller of a suggestion change: a person, or a program acting for one, with what to show on its badge. */
export interface SuggestionActor extends SpecsChangeActor {
  /** The agent run, automation, MCP client or API token behind a non-person source (shown on the badge). */
  sourceDetails?: SuggestionSourceRef
}

/** A writer's record that never showed its marks is outdated after this long (its marks may arrive after it). */
export const UNSEEN_MARKS_GRACE_MS = 10 * 60_000
/** Per person, 60 creations a minute (step 9; programs have their own limit per source, M3). */
export const SUGGESTION_CREATES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

export type LockedDecision = 'reopen_then_decide' | 'refuse'
/** SPC-07's rule for deciding on an approved document. */
export type LockedDecisionCheck = (tx: OrgTx, actor: SuggestionActor, suggestion: SuggestionRow) => Promise<LockedDecision>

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

/** The `spec_suggestion` resolver: a suggestion's project (null for one whose document or spec is deleted). */
export function registerSuggestionResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (registry.get('spec_suggestion')) return
  registry.register(
    specsResolver('spec_suggestion', async (tx, id) => {
      const rows = await tx.named('specs.authz.suggestion')<{ projectId: string; deleted: boolean }>`
        select s.project_id as "projectId", (d.deleted_at is not null or sp.deleted_at is not null) as deleted
        from spec_suggestions s join spec_documents d on d.id = s.document_id and d.org_id = s.org_id
        left join specs sp on sp.id = d.spec_id
        where s.id = ${id} and s.org_id = ${tx.orgId}`
      const row = rows[0]
      return row && !row.deleted ? { projectId: row.projectId } : null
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
  sourceKey: string
  kind: SuggestionKindName
  anchor: { quote?: Partial<SpecQuote>; start?: unknown; end?: unknown }
  beforeText: string
  afterText: string
  afterSha256: string | null
  truncated: boolean
  note: string | null
  decisionNote: string | null
  status: SuggestionStatus
  marksSeenAt: Date | null
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

const ROW_COLUMNS = (tx: OrgTx) => tx.fragment`
  s.id, s.project_id as "projectId", s.document_id as "documentId", s.author_user_id as "authorUserId", ua.display_name as "authorName",
  s.source, s.source_ref as "sourceRef", s.source_key as "sourceKey", s.kind, s.anchor, s.before_text as "beforeText", s.after_text as "afterText",
  s.after_sha256 as "afterSha256", s.truncated, s.note, s.decision_note as "decisionNote", s.status, s.marks_seen_at as "marksSeenAt",
  s.decided_by as "decidedBy", ud.display_name as "decidedByName", s.decided_at as "decidedAt", s.created_at as "createdAt", s.updated_at as "updatedAt"`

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
    sourceRef: r.sourceRef ?? {},
    kind: r.kind,
    quote: { exact: String(quote.exact ?? ''), prefix: String(quote.prefix ?? ''), suffix: String(quote.suffix ?? '') },
    beforeText: r.beforeText,
    afterText: r.afterText,
    truncated: r.truncated,
    note: r.note,
    status: r.status,
    decidedBy: r.decidedBy,
    decidedByName: r.decidedByName,
    decidedAt: iso(r.decidedAt),
    decisionNote: r.decisionNote,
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

/** The badge details of a source, as stored (empty for a person). */
function sourceRefOf(actor: SuggestionActor): SuggestionSourceRef | null {
  if (actor.source === 'person') return null
  const d = actor.sourceDetails ?? {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(d)) if (typeof v === 'string' && v) out[k] = v.slice(0, 200)
  return Object.keys(out).length > 0 ? (out as SuggestionSourceRef) : null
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
}

/** What the suggestion functions need: the database, the audit sink, the clock, metrics, logs and the live documents. */
export interface SuggestionsEnv {
  db: Db
  events: SpecsEventContext
  now: () => number
  metrics: SuggestionsMetrics
  logger: Logger
  /** OPS-16: whether a flag is on for the caller (`specs.agent_drafting` stops agents' suggestions). */
  flagEnabled?: (key: 'specs.agent_drafting', ctx: { orgId: string; userId: string }) => boolean
  /** SPC-02's `applyServerChange` and `readLiveDocument` (tests may pass others). */
  applyServerChange?: typeof applyServerChange
  readLiveDocument?: typeof readLiveDocument
}

export function suggestionsEnv(deps: AppDeps): SuggestionsEnv {
  const m = deps.metrics
  return {
    db: deps.db,
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => m.specsActivityJobsEnqueued.inc({ subscriber }) },
    now: deps.now,
    metrics: { created: m.specsSuggestionsCreated, decided: m.specsSuggestionsDecided, outdated: m.specsSuggestionsOutdated, anchorFailures: m.specsSuggestionsAnchorFailures, applyFailures: m.specsSuggestionsApplyFailures },
    logger: deps.logger,
    flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx),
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
 * copy follows), so its record is written too.
 */
async function change(env: SuggestionsEnv, orgId: string, documentId: string, source: ServerChangeSource, mutate: ServerChangeMutate): Promise<void> {
  try {
    await (env.applyServerChange ?? applyServerChange)(orgId, documentId, source, mutate)
  } catch (err) {
    if (!(err instanceof ServerChangeStoredError)) throw err
    env.logger.warn('Suggestion change stored before its Markdown copy', { event: 'specs.suggestion.copy_pending', document_id: documentId, suggestion_ids: source.ref ? [source.ref] : [] })
  }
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

/** A new suggestion from the API: anchor, marks (one server change), then the record. */
export async function createSuggestion(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, input: CreateSuggestionBody): Promise<SuggestionRow> {
  checkCreateInput(input)
  if (actor.source === 'agent' && env.flagEnabled && !env.flagEnabled('specs.agent_drafting', { orgId, userId: actor.userId })) {
    throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_drafting' } })
  }
  const doc = await env.db.withOrg(orgId, (tx) => readDocument(tx, documentId), { userId: actor.userId, name: 'specs.suggestions.document' })
  if (!doc) throw new ApiError('not_found')
  const id = Bun.randomUUIDv7()
  let made: { anchor: SpecAnchor; s: SuggestionInDoc } | null = null
  try {
    await change(env, orgId, documentId, changeSourceOf(actor, id), ({ doc: live, adapter, kind }) => {
      const range = resolveInputAnchor(adapter, live, kind, input.anchor)
      const anchor = adapter.anchorAt(live, kind, range.from, range.to)
      let s: SuggestionInDoc | undefined
      try {
        adapter.edit(
          live,
          kind,
          (tr) => {
            proposeSuggestion(tr, { id, kind: input.kind, from: range.from, to: range.to, ...(input.text !== undefined ? { text: input.text } : {}) })
            s = suggestionsIn(tr.doc, id).get(id)
          },
          'suggestions',
        )
      } catch (err) {
        targetError(err)
      }
      if (!s) throw invalid('body.anchor', 'nothing there can carry a suggestion')
      made = { anchor, s }
    })
  } catch (err) {
    if (err instanceof ApiError && (err.code === 'anchor_not_found' || err.code === 'anchor_ambiguous')) {
      env.metrics.anchorFailures.inc({ reason: err.code === 'anchor_ambiguous' ? 'ambiguous' : 'not_found' })
    }
    throw err
  }
  const { anchor, s } = made as unknown as { anchor: SpecAnchor; s: SuggestionInDoc }
  const before = cutUtf8(s.deleted, SUGGESTION_LIMITS.displayBytes)
  const after = cutUtf8(s.inserted, SUGGESTION_LIMITS.displayBytes)
  const row = await env.db.withOrg(
    orgId,
    async (tx) => {
      const now = new Date(env.now())
      await tx.named('specs.suggestions.insert')`
        insert into spec_suggestions (id, org_id, project_id, document_id, author_user_id, source, source_ref, source_key, kind, anchor,
                                      before_text, after_text, after_sha256, truncated, note, marks_seen_at, created_at, updated_at)
        values (${id}, ${tx.orgId}, ${doc.projectId}, ${documentId}, ${actor.userId}, ${actor.source}, ${sourceRefOf(actor)}::jsonb, ${sourceKeyOf(actor)}, ${input.kind},
                ${anchor as unknown as Record<string, unknown>}::jsonb, ${before.text}, ${after.text}, ${sha256Hex(s.inserted)}, ${before.cut || after.cut}, ${input.note ?? null},
                ${now}, ${now}, ${now})`
      const created = await readRow(tx, id)
      if (!created) throw new Error('spec_suggestions: the insert returned no row')
      await recordSpecsEvent(tx, env.events, { ...suggestionEvent({ verb: 'specs.suggestion.created', row: created, specId: doc.specId }), ...eventActor(actor), meta: actor.meta })
      return created
    },
    { userId: actor.userId, name: 'specs.suggestions.create' },
  )
  env.metrics.created.inc({ source: actor.source })
  return row
}

/** A writer's suggestion: the marks are the editor's; this stores the record (idempotent per person). */
export async function registerSuggestion(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, input: RegisterSuggestionBody): Promise<SuggestionRow> {
  const anchor = 'relative' in input.anchor ? { start: input.anchor.relative.start, end: input.anchor.relative.end, quote: toQuote(input.anchor.quote) } : { quote: toQuote(input.anchor.quote) }
  const out = await env.db.withOrg(
    orgId,
    async (tx) => {
      const doc = await readDocument(tx, documentId)
      if (!doc) throw new ApiError('not_found')
      const now = new Date(env.now())
      const inserted = await tx.named('specs.suggestions.register')<{ id: string }>`
        insert into spec_suggestions (id, org_id, project_id, document_id, author_user_id, source, source_ref, source_key, kind, anchor, created_at, updated_at)
        values (${input.id}, ${tx.orgId}, ${doc.projectId}, ${documentId}, ${actor.userId}, 'person', null, ${sourceKeyOf({ ...actor, source: 'person' })}, ${input.kind},
                ${anchor}::jsonb, ${now}, ${now})
        on conflict (id) do nothing
        returning id`
      const row = await readRow(tx, input.id)
      if (inserted.length === 0) {
        if (row && row.authorUserId === actor.userId && row.documentId === documentId) return { row, created: false }
        throw new ApiError('suggestion_id_taken')
      }
      if (!row) throw new Error('spec_suggestions: the insert returned no row')
      await recordSpecsEvent(tx, env.events, { ...suggestionEvent({ verb: 'specs.suggestion.created', row, specId: doc.specId }), ...eventActor({ ...actor, source: 'person' }), meta: actor.meta })
      return { row, created: true }
    },
    { userId: actor.userId, name: 'specs.suggestions.register' },
  )
  if (out.created) env.metrics.created.inc({ source: 'person' })
  return out.row
}

export interface ListQuery {
  status: 'pending' | 'outdated' | 'decided' | 'all'
  limit: number
  cursor?: string | undefined
}

const STATUS_SETS: Record<ListQuery['status'], readonly SuggestionStatus[]> = {
  pending: ['pending'],
  outdated: ['outdated'],
  decided: ['accepted', 'rejected', 'withdrawn'],
  all: ['pending', 'accepted', 'rejected', 'outdated', 'withdrawn'],
}

const badCursor = () => invalid('query.cursor', 'is not a cursor of this list')

export function encodeSuggestionCursor(r: Pick<SuggestionRow, 'createdAt' | 'id'>): string {
  return Buffer.from(`s.${r.createdAt.toISOString()}.${r.id}`, 'utf8').toString('base64url')
}

export function decodeSuggestionCursor(cursor: string | undefined): { at: Date; id: string } | null {
  if (cursor === undefined) return null
  const text = /^[A-Za-z0-9_-]{1,200}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : ''
  const m = /^s\.(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\.([0-9a-f-]{36})$/.exec(text)
  if (!m) throw badCursor()
  const at = new Date(m[1] as string)
  if (Number.isNaN(at.getTime())) throw badCursor()
  return { at, id: m[2] as string }
}

/** A document's suggestions of a status, oldest first. */
export async function listSuggestions(tx: OrgTx, documentId: string, query: ListQuery): Promise<{ items: SuggestionRow[]; nextCursor: string | null }> {
  const after = decodeSuggestionCursor(query.cursor)
  const statuses = `{${STATUS_SETS[query.status].join(',')}}`
  const rows = await tx.named('specs.suggestions.list')<SuggestionRow>`
    select ${ROW_COLUMNS(tx)}
    from spec_suggestions s left join users ua on ua.id = s.author_user_id left join users ud on ud.id = s.decided_by
    where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.status = any(${statuses}::text[])
      and (${after?.at ?? null}::timestamptz is null or (s.created_at, s.id) > (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    order by s.created_at, s.id
    limit ${query.limit + 1}`
  const more = rows.length > query.limit
  const items = rows.slice(0, query.limit)
  const last = items[items.length - 1]
  return { items, nextCursor: more && last ? encodeSuggestionCursor(last) : null }
}

export async function getSuggestion(tx: OrgTx, id: string): Promise<SuggestionRow | null> {
  return readRow(tx, id)
}

/** Locks a record for a decision (its row only: the document's row is the server change's). */
async function lockRow(tx: OrgTx, id: string): Promise<(SuggestionRow & { lock: string; kindOfDocument: SpecDocumentKind; specId: string | null }) | null> {
  const rows = await tx.named('specs.suggestions.lock')<{ id: string }>`select id from spec_suggestions where id = ${id} and org_id = ${tx.orgId} for update`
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
  }
  if (changed.length > 0) env.metrics.outdated.inc({}, changed.length)
  return changed.length
}

export type SuggestionDecisionName = 'accept' | 'reject'

/**
 * Accepts or rejects one suggestion. 404 when it (or its document) is gone; 409 `already_decided`,
 * `suggestion_outdated` or `document_locked`; 503 `unavailable` when the change cannot be stored (nothing changed).
 */
export async function decideSuggestion(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, id: string, decision: SuggestionDecisionName, note?: string): Promise<SuggestionRow> {
  await checkLocked(env, actor, orgId, id)
  const out = await env.db.withOrg(
    orgId,
    async (tx): Promise<{ row: SuggestionRow } | { outdated: true }> => {
      const row = await lockRow(tx, id)
      if (!row) throw new ApiError('not_found')
      if (row.status !== 'pending') throw alreadyDecided(row)
      let found = false
      try {
        await change(env, orgId, row.documentId, { kind: 'suggestions', actorUserId: actor.userId, ref: id }, ({ doc, adapter, kind }) => {
          adapter.edit(doc, kind, (tr) => (found = decideMarks(tr, id, decision)), 'suggestions')
        })
      } catch (err) {
        env.metrics.applyFailures.inc()
        env.logger.warn('Suggestion not applied', { event: 'specs.suggestion.apply_failed', suggestion_ids: [id], document_id: row.documentId, error_name: err instanceof Error ? err.name : typeof err })
        throw err instanceof ApiError ? err : new ApiError('unavailable', 'The change could not be applied; try again.', { cause: err })
      }
      if (!found) {
        await markOutdated(env, tx, [id], () => row.specId)
        return { outdated: true }
      }
      const now = new Date(env.now())
      const status: SuggestionStatus = decision === 'accept' ? 'accepted' : 'rejected'
      await tx.named('specs.suggestions.decide')`
        update spec_suggestions set status = ${status}, decided_by = ${actor.userId}, decided_at = ${now}, decision_note = ${note ?? null}, updated_at = ${now}
        where id = ${id} and org_id = ${tx.orgId}`
      const decided = (await readRow(tx, id)) as SuggestionRow
      await recordSpecsEvent(tx, env.events, { ...suggestionEvent({ verb: decision === 'accept' ? 'specs.suggestion.accepted' : 'specs.suggestion.rejected', row: decided, specId: row.specId }), ...eventActor(actor), meta: actor.meta })
      return { row: decided }
    },
    { userId: actor.userId, name: 'specs.suggestions.decide' },
  )
  if ('outdated' in out) throw new ApiError('suggestion_outdated')
  env.metrics.decided.inc({ decision })
  return out.row
}

/** On an approved document: the registered check, in its own transaction (it may reopen the document); else 409 `document_locked`. */
async function checkLocked(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, id: string): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await readRow(tx, id)
      if (!row) throw new ApiError('not_found')
      const doc = await readDocument(tx, row.documentId)
      if (!doc) throw new ApiError('not_found')
      if (doc.lock !== 'approved' || row.status !== 'pending') return
      const verdict = lockedCheck ? await lockedCheck(tx, actor, row) : 'refuse'
      if (verdict !== 'reopen_then_decide') throw new ApiError('document_locked')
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
      const now = new Date(env.now())
      await tx.named('specs.suggestions.withdraw')`
        update spec_suggestions set status = 'withdrawn', decided_by = ${actor.userId}, decided_at = ${now}, updated_at = ${now} where id = ${id} and org_id = ${tx.orgId}`
      const withdrawn = (await readRow(tx, id)) as SuggestionRow
      await recordSpecsEvent(tx, env.events, { ...suggestionEvent({ verb: 'specs.suggestion.withdrawn', row: withdrawn, specId: row.specId }), ...eventActor(actor), meta: actor.meta })
      return withdrawn
    },
    { userId: actor.userId, name: 'specs.suggestions.withdraw' },
  )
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
}

/**
 * The `suggestions.outdated` handler: pending records whose marks are gone become `outdated`; records whose marks are
 * seen for the first time get `marks_seen_at`; a writer's record takes its kind, before and after text from its marks.
 */
export async function reconcileSuggestions(env: SuggestionsEnv, e: Pick<DocumentMaterialized, 'orgId' | 'documentId' | 'specId'>): Promise<{ outdated: number; filled: number }> {
  const pending = await env.db.withOrg(
    e.orgId,
    (tx) =>
      tx.named('specs.suggestions.pending_of_document')<PendingOfDocument>`
        select id, source, kind, before_text as "beforeText", after_text as "afterText", marks_seen_at as "marksSeenAt", created_at as "createdAt"
        from spec_suggestions where org_id = ${tx.orgId} and document_id = ${e.documentId} and status = 'pending'`,
    { name: 'specs.suggestions.pending_of_document' },
  )
  if (pending.length === 0) return { outdated: 0, filled: 0 }
  const read = env.readLiveDocument ?? readLiveDocument
  const marks = await read(e.orgId, e.documentId, ({ doc, adapter, kind }) => suggestionsIn(adapter.read(doc, kind)))
  if (!marks) return { outdated: 0, filled: 0 }
  const now = env.now()
  const gone: string[] = []
  const seen: string[] = []
  const fills: Array<{ id: string; kind: SuggestionKindName; before: { text: string; cut: boolean }; after: { text: string; cut: boolean }; sha: string }> = []
  for (const p of pending) {
    const s = marks.get(p.id)
    if (!s) {
      if (p.marksSeenAt || now - p.createdAt.getTime() > UNSEEN_MARKS_GRACE_MS) gone.push(p.id)
      continue
    }
    if (p.marksSeenAt === null) seen.push(p.id)
    if (p.source !== 'person') continue
    const before = cutUtf8(s.deleted, SUGGESTION_LIMITS.displayBytes)
    const after = cutUtf8(s.inserted, SUGGESTION_LIMITS.displayBytes)
    if (before.text !== p.beforeText || after.text !== p.afterText || s.kind !== p.kind) fills.push({ id: p.id, kind: s.kind, before, after, sha: sha256Hex(s.inserted) })
  }
  if (gone.length === 0 && seen.length === 0 && fills.length === 0) return { outdated: 0, filled: 0 }
  return env.db.withOrg(
    e.orgId,
    async (tx) => {
      const at = new Date(now)
      if (seen.length > 0) {
        await tx.named('specs.suggestions.marks_seen')`
          update spec_suggestions set marks_seen_at = coalesce(marks_seen_at, ${at})
          where org_id = ${tx.orgId} and id = any(${uuidArray(seen)}::uuid[]) and status = 'pending'`
      }
      for (const f of fills) {
        await tx.named('specs.suggestions.fill')`
          update spec_suggestions set kind = ${f.kind}, before_text = ${f.before.text}, after_text = ${f.after.text}, after_sha256 = ${f.sha},
                 truncated = ${f.before.cut || f.after.cut}, updated_at = ${at}
          where id = ${f.id} and org_id = ${tx.orgId} and status = 'pending'`
      }
      const outdated = await markOutdated(env, tx, gone, () => e.specId)
      return { outdated, filled: fills.length }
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
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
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

    'specs.suggestions.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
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
        const row = await decideSuggestion(env(), suggestionActorOf(ctx), params.orgId, params.suggestionId, 'accept', body?.note)
        traceProject(ctx, row.projectId)
        return suggestionJson(row)
      },
    },

    'specs.suggestions.reject': {
      authz: { action: 'specs.suggestion.decide', orgFrom: 'params.orgId', resource: suggestionResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const row = await decideSuggestion(env(), suggestionActorOf(ctx), params.orgId, params.suggestionId, 'reject', body?.note)
        traceProject(ctx, row.projectId)
        return suggestionJson(row)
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
  }
}
