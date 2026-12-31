/**
 * Tracked suggestions on spec documents (SPC-04).
 *
 * POST   /api/v1/orgs/:orgId/documents/:documentId/suggestions            specs.suggestions.create     specs.document.suggest (201; Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/documents/:documentId/suggestions/register   specs.suggestions.register   specs.document.edit
 * POST   /api/v1/orgs/:orgId/documents/:documentId/suggestions/written    specs.suggestions.write      specs.document.suggest
 * GET    /api/v1/orgs/:orgId/documents/:documentId/suggestions            specs.suggestions.list       specs.document.read
 * GET    /api/v1/orgs/:orgId/suggestions/:suggestionId                    specs.suggestions.get        specs.document.read
 * POST   /api/v1/orgs/:orgId/suggestions/:suggestionId/accept             specs.suggestions.accept     specs.suggestion.decide
 * POST   /api/v1/orgs/:orgId/suggestions/:suggestionId/reject             specs.suggestions.reject     specs.suggestion.decide
 * POST   /api/v1/orgs/:orgId/documents/:documentId/suggestions/decide     specs.suggestions.decide     specs.suggestion.decide (bulk)
 * POST   /api/v1/orgs/:orgId/documents/:documentId/suggestions/undo       specs.suggestions.undo       specs.suggestion.decide (LIV-5; own decisions of the last day)
 * POST   /api/v1/orgs/:orgId/suggestions/:suggestionId/withdraw           specs.suggestions.withdraw   the author
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/pending-suggestions specs.suggestions.pendingDocuments  specs.project.view (EDT-2)
 *
 * A suggestion is marks in the document (`suggestionInsert` and `suggestionDelete`, both with the suggestion's id)
 * plus this record. `create` is for everyone who may only suggest and for programs (agents, automations, MCP
 * clients, API tokens): the server finds the anchor in the current text and writes the marks. `register` is for
 * people who edit the live document in Suggesting mode: their editor writes the marks and registers the id when the
 * first one is written. The Markdown of a document holds its text as if every pending suggestion were rejected.
 *
 * `source` and `sourceRef` come from the authenticated caller, never from a request body.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { SPEC_DOCUMENT_NAME_CHARS, SpecDocumentKindSchema } from './specs.ts'

export const SUGGESTION_SOURCES = ['person', 'agent', 'automation', 'mcp', 'api'] as const
export type SuggestionSource = (typeof SUGGESTION_SOURCES)[number]

export const SUGGESTION_KINDS = ['insert', 'delete', 'replace'] as const
export type SuggestionKindName = (typeof SUGGESTION_KINDS)[number]

export const SUGGESTION_STATUSES = ['pending', 'accepted', 'rejected', 'outdated', 'withdrawn'] as const
export type SuggestionStatus = (typeof SUGGESTION_STATUSES)[number]

/** RVW-4: the change of a finding is for its own passage, or for the other place that it contradicts. */
export const OFFER_SIDES = ['here', 'there'] as const
export type OfferSide = (typeof OFFER_SIDES)[number]

/** Limits of SPC-04 step 9. */
export const SUGGESTION_LIMITS = {
  /** UTF-8 bytes of the text to insert. */
  textBytes: 65_536,
  /** The first part of the before and after texts kept on the record (UTF-8 bytes); the document holds the rest. */
  displayBytes: 16_384,
  noteChars: 2000,
  /** Pending suggestions of one document (SPECS_MAX_PENDING_SUGGESTIONS may lower it). */
  pendingPerDocument: 500,
  /** Suggestions one source (an agent run, automation, MCP client or token) may create in one document in an hour. */
  perSourceHourly: 200,
  /** Creations a minute of one API token or MCP client (a person's own are the route's 60). */
  programPerMinute: 30,
  /** Suggestions one bulk decision may decide. */
  bulkMax: 500,
  quoteExact: 4000,
  quoteContext: 64,
  /** EDT-2: documents one answer of `pendingDocuments` lists at most (the review bar's Next document needs the first). */
  pendingDocumentsMax: 50,
  /** Steps of a suggestion that the app wrote as a whole (`WriteSuggestionBody`): a dialog makes a few for each place. */
  steps: 500,
} as const

/** Where a suggestion goes, as the text: `exact` with the text just before and after it. */
export const SuggestionQuote = z.strictObject({
  exact: z.string().min(1).max(SUGGESTION_LIMITS.quoteExact),
  prefix: z.string().max(SUGGESTION_LIMITS.quoteContext).optional(),
  suffix: z.string().max(SUGGESTION_LIMITS.quoteContext).optional(),
})
export type SuggestionQuote = z.infer<typeof SuggestionQuote>

const CrdtId = z.strictObject({ client: z.number().int().min(0), clock: z.number().int().min(0) })
/** A Yjs relative position as `Y.relativePositionToJSON` writes it. */
export const SuggestionRelativePosition = z.strictObject({
  type: CrdtId.nullable().optional(),
  tname: z.string().max(200).nullable().optional(),
  item: CrdtId.nullable().optional(),
  assoc: z.number().int().min(-1).max(0).optional(),
})

/**
 * The anchor of a new suggestion: a quote (the unique occurrence of `prefix + exact + suffix` in the current text),
 * or the relative positions of the range (with its quote, if known, which decides when the positions no longer
 * resolve).
 * An insertion goes right after the anchored text.
 */
export const SuggestionAnchorInput = z.union([
  z.strictObject({ quote: SuggestionQuote }),
  z.strictObject({ relative: z.strictObject({ start: SuggestionRelativePosition, end: SuggestionRelativePosition }), quote: SuggestionQuote.optional() }),
])
export type SuggestionAnchorInput = z.infer<typeof SuggestionAnchorInput>

/**
 * What the source of a suggestion is, for its badge: the agent run and model (SAG-01), the automation and its run
 * (SAG-04), the MCP client (HND-01), the API token (PLT-14), the drift check (SAG-06). Empty for a person.
 */
export const SuggestionSourceRef = z.strictObject({
  agentRunId: z.string().max(100).optional(),
  /**
   * SAG-09: the Ask the agent chat a person applied the suggestion from (`source: 'agent'`); AGT-2: the chat whose
   * agent made it through its Specs tools.
   */
  agentChatId: z.string().max(100).optional(),
  /** AGT-2: the chat's answer (its turn) whose agent made the suggestion or comment through its Specs tools. */
  agentChatMessageId: z.string().max(100).optional(),
  model: z.string().max(100).optional(),
  automationId: z.string().max(100).optional(),
  automationName: z.string().max(200).optional(),
  runId: z.string().max(100).optional(),
  /** AUTO-3: made by an automation's Test run (shown "Test run"). */
  testRun: z.boolean().optional(),
  clientName: z.string().max(200).optional(),
  clientVersion: z.string().max(50).optional(),
  tokenId: z.string().max(100).optional(),
  tokenName: z.string().max(200).optional(),
  /** SAG-06: the drift check behind an `automation` suggestion, and its pull request (shown "Drift check on #<n>"). */
  driftCheckId: z.string().max(100).optional(),
  prRepository: z.string().max(200).optional(),
  prNumber: z.string().max(20).optional(),
  headSha: z.string().max(64).optional(),
  /** BRN-3: the paths a push moved that it rewrites links for, each with the commit where its old place was last found. */
  movedPaths: z.array(z.strictObject({ from: z.string().max(4096), to: z.string().max(4096), base: z.string().max(64) })).max(20).optional(),
  /**
   * SGN-3.3: brought back from a Word file by the person: the name and the time the file gives (the name is a text, and
   * says nothing about an account; empty when the file has none), and what says the same item again in a later copy.
   */
  wordAuthor: z.string().max(200).optional(),
  wordAt: Timestamp.optional(),
  wordKey: z.string().max(64).optional(),
  /** SGN-6: the requirement of another project whose new version it takes over: `PAY REQ-SEC-003: Session timeout (v2)`. */
  sharedRequirement: z.string().max(200).optional(),
  /** RVW-4: a person took the change that a finding offered: for its own passage, or for the other place it contradicts. */
  offer: z.enum(OFFER_SIDES).optional(),
  /**
   * RVW-5: it answers a question about a finding: the question, the answer that was taken and what spoke for it. Without `answer` the
   * person said it in their own words.
   */
  answerTo: z.string().max(200).optional(),
  answer: z.string().max(120).optional(),
  because: z.string().max(120).optional(),
  /** KNW-4: a decision of a meeting that a person took over; its source has the words and the minute. */
  meeting: z.boolean().optional(),
  /** SRC-18: somebody changed the published page there. The person of the record stands in for them, and is not shown. */
  publishedPage: z.boolean().optional(),
  /** DPH-1: the finished change whose requirements it puts on the page of the feature, and its title for a reader who may open it. */
  finishedSpecId: Id.optional(),
  finishedSpec: z.string().max(200).optional(),
  /**
   * DPH-1: the requirements it brings: the id of each in the change and its number on the page. `unsure`: the change is for several features, and only
   * the words of the requirement spoke for this one.
   */
  requirements: z.array(z.strictObject({ id: z.string().max(40), ref: z.string().max(40), digest: z.string().max(64), unsure: z.literal(true).optional() })).max(500).optional(),
  /**
   * DPH-1: it brings a rule of one line to the new form: the key of the rule's words, and what each of its lines without a number became, `<key of
   * the words>:<key of the new ones>`.
   */
  newForm: z.strictObject({ rule: z.string().max(64), moves: z.array(z.string().max(80)).max(50).optional() }).optional(),
})
export type SuggestionSourceRef = z.infer<typeof SuggestionSourceRef>

export const Suggestion = z.strictObject({
  id: Id,
  projectId: Id,
  documentId: Id,
  /** The person, or the person the source acts for; null once that person's account is deleted. */
  authorUserId: Id.nullable(),
  authorName: z.string().max(200).nullable(),
  source: z.enum(SUGGESTION_SOURCES),
  sourceRef: SuggestionSourceRef,
  kind: z.enum(SUGGESTION_KINDS),
  /** The anchored text when the suggestion was made. */
  quote: z.strictObject({ exact: z.string().max(SUGGESTION_LIMITS.quoteExact), prefix: z.string().max(64), suffix: z.string().max(64) }),
  /** The text it proposes to delete and the text it inserts (the first 16 KB of each; `truncated` when either was cut). */
  beforeText: z.string(),
  afterText: z.string(),
  /** QAL-1: the words as they were accepted, when somebody had changed what a program proposed (`afterText`). Absent otherwise. */
  acceptedText: z.string().optional(),
  truncated: z.boolean(),
  note: z.string().max(SUGGESTION_LIMITS.noteChars).nullable(),
  status: z.enum(SUGGESTION_STATUSES),
  decidedBy: Id.nullable(),
  decidedByName: z.string().max(200).nullable(),
  decidedAt: Timestamp.nullable(),
  /** What the person who accepted or rejected it wrote. */
  decisionNote: z.string().max(SUGGESTION_LIMITS.noteChars).nullable(),
  /**
   * SYNC-4: the comment thread this suggestion answers (a drift comment it fixes, a finding whose change it is): accepting the
   * suggestion resolves that thread, with a note in it that names the suggestion. Null for every other suggestion, once the thread
   * is deleted, and for the change that a finding of another document offers here (RVW-4): its reader may not be able to open that one.
   */
  answersThreadId: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type Suggestion = z.infer<typeof Suggestion>

export const SuggestionList = z.strictObject({
  items: z.array(Suggestion).max(SUGGESTION_LIMITS.pendingPerDocument),
  nextCursor: z.string().min(1).max(512).nullable(),
})

export const CreateSuggestionBody = z.strictObject({
  kind: z.enum(SUGGESTION_KINDS),
  anchor: SuggestionAnchorInput,
  /** The text to insert: required for `insert` and `replace`, absent for `delete`. At most 64 KB (UTF-8). */
  text: z.string().max(SUGGESTION_LIMITS.textBytes).optional(),
  note: z.string().max(SUGGESTION_LIMITS.noteChars).optional(),
  /** The revision the caller read (`SpecDocument.revision`); an older one is accepted while the anchor still resolves. */
  baseRevision: z.number().int().min(1).optional(),
  /**
   * SYNC-4: an open comment thread of this document that the change answers; accepting the suggestion resolves it.
   * 400 `validation_failed` (`body.answersThreadId`) when it is not an open thread of this document; 403
   * `feature_disabled` while `specs.suggestion_answers` is off.
   */
  answersThreadId: Id.optional(),
  /**
   * The person typed it in the text itself. What they delete of their own pending suggestions goes, and what they write in these, or
   * at their edge within 30 seconds, belongs to them: the answer is then that suggestion as it is now, `withdrawn` when nothing of
   * it is left. Programs always make a new one.
   */
  typed: z.boolean().optional(),
})
export type CreateSuggestionBody = z.input<typeof CreateSuggestionBody>

/** A writer's editor registers a suggestion when it writes its first mark; `id` is the marks' `suggestionId`. */
export const RegisterSuggestionBody = z.strictObject({
  id: Id,
  kind: z.enum(SUGGESTION_KINDS),
  anchor: SuggestionAnchorInput,
})
export type RegisterSuggestionBody = z.input<typeof RegisterSuggestionBody>

/**
 * A suggestion that the app wrote as a whole (a line for whom a rule is, a section with quality targets) for a document that
 * nobody can write in, such as an approved one: the steps of the editor's change (`@nexgile/spec-editor/suggestion-steps`).
 * They must make this one suggestion and nothing else: 400 `validation_failed` (`body.steps`). `on` is the sign of the
 * document they were made on: 409 `conflict` with the reason `document_changed` when it has another one by now. The same
 * `id` a second time gives the suggestion back.
 */
export const WriteSuggestionBody = z.strictObject({
  id: Id,
  on: z.string().min(1).max(40),
  steps: z.array(z.record(z.string(), z.unknown())).min(1).max(SUGGESTION_LIMITS.steps),
})
export type WriteSuggestionBody = z.input<typeof WriteSuggestionBody>

/** The body of accept and reject; it may be left out. */
export const DecideSuggestionBody = z.strictObject({ note: z.string().max(SUGGESTION_LIMITS.noteChars).optional() })

/**
 * A bulk decision (`POST …/documents/:documentId/suggestions/decide`): the document's pending suggestions with these ids,
 * or by this author, or from this source (the filters that are given all apply; none is every pending one), at most
 * `SUGGESTION_LIMITS.bulkMax`, applied in one change, all or none.
 */
export const DecideSuggestionsBody = z
  .strictObject({
    decision: z.enum(['accept', 'reject']),
    ids: z.array(Id).min(1).max(SUGGESTION_LIMITS.bulkMax).optional(),
    authorUserId: Id.optional(),
    source: z.enum(SUGGESTION_SOURCES).optional(),
    /** OLD-1: only the text that this run wrote from the code when somebody created the document (`PendingDocumentsQuery.recovery`). */
    recovery: Id.optional(),
  })
export type DecideSuggestionsBody = z.input<typeof DecideSuggestionsBody>

/**
 * Why a suggestion of a bulk decision was left as it was: `changed_after_proposal` (a program's suggestion someone typed
 * in since, unless only the person who accepts wrote in the document; it can only be accepted on its own), `same_text` (another one of the decision writes other words for the same
 * text: a person takes one of them, and the others go), `outdated` (its text is gone), `already_decided`.
 */
export const BULK_SKIP_REASONS = ['changed_after_proposal', 'same_text', 'outdated', 'already_decided'] as const
export type BulkSkipReason = (typeof BULK_SKIP_REASONS)[number]

export const DecideSuggestionsResult = z.strictObject({
  decided: z.array(Suggestion).max(SUGGESTION_LIMITS.bulkMax),
  skipped: z.array(z.strictObject({ id: Id, reason: z.enum(BULK_SKIP_REASONS) })).max(SUGGESTION_LIMITS.bulkMax),
})
export type DecideSuggestionsResult = z.infer<typeof DecideSuggestionsResult>

/** LIV-5: the decisions that the caller made on these suggestions are undone, each as a whole: whatever else it decided waits again too. */
export const UndoDecisionsBody = z.strictObject({ ids: z.array(Id).min(1).max(SUGGESTION_LIMITS.bulkMax) })
export type UndoDecisionsBody = z.input<typeof UndoDecisionsBody>

/**
 * Why a suggestion stays decided: `waiting` (it waits already), `not_yours` (somebody else decided it), `not_kept` (a day has passed, or the
 * decision changed too much of the document to be kept), `changed` (somebody changed its place in the document since), `gone` (its
 * author took it back, or its text went).
 */
export const UNDO_DECISION_REASONS = ['waiting', 'not_yours', 'not_kept', 'changed', 'gone'] as const
export type UndoDecisionReason = (typeof UNDO_DECISION_REASONS)[number]

export const UndoDecisionsResult = z.strictObject({
  /** Those that wait again, with the ones that an accepted one had taken along. */
  undone: z.array(Suggestion),
  refused: z.array(z.strictObject({ id: Id, reason: z.enum(UNDO_DECISION_REASONS) })),
})
export type UndoDecisionsResult = z.infer<typeof UndoDecisionsResult>

export const ListSuggestionsQuery = z.strictObject({
  /** `decided` is accepted, rejected and withdrawn; `all` is every status. */
  status: z.enum(['pending', 'outdated', 'decided', 'all']).default('pending'),
  limit: z.coerce.number().int().min(1).max(SUGGESTION_LIMITS.pendingPerDocument).default(SUGGESTION_LIMITS.pendingPerDocument),
  cursor: z.string().min(1).max(512).optional(),
  /** By when they were made: `asc` (the default) oldest first, `desc` newest first (the panel's Decided list). */
  order: z.enum(['asc', 'desc']).optional(),
})

/**
 * EDT-2: the review bar's **Next document**. The project's documents with pending suggestions under the bar's filter
 * (`source`, `author`, an agent chat's `chat` from EDT-1's Agent changes box, a drift check's `drift` from SAG-06), in
 * order: the project's order (its specs oldest first, each one's requirements or bugfix, design and tasks; then the
 * product, steering and feature documents, system designs, skills and knowledge notes by name), or with `chat` the
 * chat's (the first it changed first, as its Agent changes box lists them). With `after` (the document open now) the
 * list starts at the one after it and wraps around, and leaves it out.
 */
export const PendingDocumentsQuery = z.strictObject({
  source: z.enum(SUGGESTION_SOURCES).optional(),
  author: Id.optional(),
  chat: Id.optional(),
  drift: Id.optional(),
  /** DFT-6: an agent job, whose changes are gone through like those of a chat. */
  job: Id.optional(),
  /** OLD-1: a run that wrote documents from the code: the text of its answers in the documents that people created of them. */
  recovery: Id.optional(),
  after: Id.optional(),
  limit: z.coerce.number().int().min(1).max(SUGGESTION_LIMITS.pendingDocumentsMax).default(SUGGESTION_LIMITS.pendingDocumentsMax),
})
export type PendingDocumentsQuery = z.input<typeof PendingDocumentsQuery>

export const PendingSuggestionsDocument = z.strictObject({
  documentId: Id,
  /** The spec, its slug and name, for the link; null for a project document (product, steering, system design, …). */
  specId: Id.nullable(),
  specSlug: z.string().max(200).nullable(),
  specName: z.string().max(200).nullable(),
  kind: SpecDocumentKindSchema,
  /** A project document's name (its file); null for a spec's document. */
  name: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(),
  title: z.string().max(200),
  /** Approved (SPC-07): deciding there reopens its phase first. */
  locked: z.boolean(),
  /** Its pending suggestions under the filter. */
  pending: z.number().int().min(1),
})
export type PendingSuggestionsDocument = z.infer<typeof PendingSuggestionsDocument>

export const PendingSuggestionsDocuments = z.strictObject({
  documents: z.array(PendingSuggestionsDocument).max(SUGGESTION_LIMITS.pendingDocumentsMax),
  /** Every document with pending suggestions under the filter (`after` left out), also those past `limit`. */
  total: z.number().int().min(0),
  /**
   * LIV-5: which one of them `after` is, itself counted ("Document 1 of 3"). Of a `chat`, a `job` or a `recovery` every document in which it suggested
   * something counts, also one where all is decided, so the numbers stay while a person goes through them. Null without `after`, or
   * when that document is none of them.
   */
  place: z.strictObject({ position: z.number().int().min(1), documents: z.number().int().min(1) }).nullable(),
  /**
   * What one decision on all of them would take: the pending suggestions under the filter in every document that is not approved, the one
   * that is open (`after`) and those past `limit` included.
   */
  waiting: z.strictObject({ documents: z.number().int().min(0), suggestions: z.number().int().min(0) }),
})
export type PendingSuggestionsDocuments = z.infer<typeof PendingSuggestionsDocuments>

const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const SuggestionParams = z.strictObject({ orgId: Id, suggestionId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })

export const SPECS_SUGGESTIONS_ROUTES = {
  'specs.suggestions.create': defineRoute({
    id: 'specs.suggestions.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/suggestions',
    params: DocumentParams,
    body: CreateSuggestionBody,
    response: Suggestion,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
    maxBodyBytes: 131_072,
  }),
  'specs.suggestions.register': defineRoute({
    id: 'specs.suggestions.register',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/suggestions/register',
    params: DocumentParams,
    body: RegisterSuggestionBody,
    response: Suggestion,
    auth: 'session',
    scope: 'org',
  }),
  'specs.suggestions.write': defineRoute({
    id: 'specs.suggestions.write',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/suggestions/written',
    params: DocumentParams,
    body: WriteSuggestionBody,
    response: Suggestion,
    auth: 'session',
    scope: 'org',
    maxBodyBytes: 262_144,
  }),
  'specs.suggestions.list': defineRoute({
    id: 'specs.suggestions.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/suggestions',
    params: DocumentParams,
    query: ListSuggestionsQuery,
    response: SuggestionList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.suggestions.get': defineRoute({
    id: 'specs.suggestions.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/suggestions/:suggestionId',
    params: SuggestionParams,
    response: Suggestion,
    auth: 'session',
    scope: 'org',
  }),
  'specs.suggestions.accept': defineRoute({
    id: 'specs.suggestions.accept',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/suggestions/:suggestionId/accept',
    params: SuggestionParams,
    body: DecideSuggestionBody.optional(),
    response: Suggestion,
    auth: 'session',
    scope: 'org',
  }),
  'specs.suggestions.reject': defineRoute({
    id: 'specs.suggestions.reject',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/suggestions/:suggestionId/reject',
    params: SuggestionParams,
    body: DecideSuggestionBody.optional(),
    response: Suggestion,
    auth: 'session',
    scope: 'org',
  }),
  'specs.suggestions.decide': defineRoute({
    id: 'specs.suggestions.decide',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/suggestions/decide',
    params: DocumentParams,
    body: DecideSuggestionsBody,
    response: DecideSuggestionsResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.suggestions.undo': defineRoute({
    id: 'specs.suggestions.undo',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/suggestions/undo',
    params: DocumentParams,
    body: UndoDecisionsBody,
    response: UndoDecisionsResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.suggestions.withdraw': defineRoute({
    id: 'specs.suggestions.withdraw',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/suggestions/:suggestionId/withdraw',
    params: SuggestionParams,
    response: Suggestion,
    auth: 'session',
    scope: 'org',
  }),
  'specs.suggestions.pendingDocuments': defineRoute({
    id: 'specs.suggestions.pendingDocuments',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/pending-suggestions',
    params: ProjectParams,
    query: PendingDocumentsQuery,
    response: PendingSuggestionsDocuments,
    auth: 'session',
    scope: 'org',
  }),
} as const
