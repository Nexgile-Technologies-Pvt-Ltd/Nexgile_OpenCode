/**
 * PGE-7 (#1886): the one-page summary of a product, a folder or a spec (docs/specs/one-page-summary.md).
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/summaries   specs.summaries.list
 * GET  /api/v1/orgs/:orgId/documents/:documentId/summary        specs.summaries.get
 * POST …/summary/right                                          specs.summaries.right
 * POST …/summary/later                                          specs.summaries.later
 *
 * A summary is a product document of the project: its text is read, edited, exported and deleted as any other one. What is kept besides is
 * what it sums up, from which sources it was made, and whether a person said that it is right. The agent of a chat makes one
 * (`propose_summary`) for a person who may add documents to the project, and changes it with suggestions only.
 *
 * - Read: `specs.document.read` on the summary, also through a share of it, a guest's too: they are not told what it was made from. `right` and `later`: `specs.document.edit` on it.
 * - It is a draft until a person says that it is right, and again as soon as its text is another one.
 * - A source is changed when its text (a document) or its state (an item, a theme, a phase, a release, an open point) is another one than when the summary was made or
 *   last brought up to date. One that the reader may not open has no name, and nothing is said about what changed in it.
 * - While the kill switch `specs.summaries` is off, no summary is made and none is said to be right (403 `feature_disabled`); what there is
 *   can be read, and `isDraft` stays.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { SpecDocumentKindSchema } from './specs.ts'

export const SUMMARY_OF_KINDS = ['product', 'folder', 'spec'] as const
export type SummaryOfKind = (typeof SUMMARY_OF_KINDS)[number]

export const SUMMARY_SOURCE_KINDS = ['document', 'item', 'theme', 'phase', 'release', 'point'] as const
export type SummarySourceKind = (typeof SUMMARY_SOURCE_KINDS)[number]

/** The parts of the page, in its order (`SUMMARY_PARTS` of `@nexgile/spec-model/summary`; a test keeps them equal, and the limits of a statement too). */
export const SUMMARY_PART_NAMES = ['what', 'why', 'in', 'out', 'when', 'needs', 'decisions', 'risk'] as const
export type SummaryPartName = (typeof SUMMARY_PART_NAMES)[number]

export const SUMMARIES_LIMITS = {
  statementChars: 400,
  /** Statements of one part, and sources of one statement. */
  statements: 5,
  statementSources: 5,
  /** A source as the agent names it: a document's id with a heading, or the name of a phase or a release. */
  sourceChars: 340,
  /** Sources of one summary: eight parts of five statements with five sources each are 200. */
  sources: 200,
  /** Summaries that a project's list names. */
  listed: 500,
} as const

/** What a summary is of: the product, or one folder or spec by its id. */
export const SummaryOf = z.strictObject({ kind: z.enum(SUMMARY_OF_KINDS), id: Id.nullable() })
export type SummaryOf = z.infer<typeof SummaryOf>

export const SummaryRef = z.strictObject({
  documentId: Id,
  /** The name and the title of the summary's document. */
  name: z.string().max(200),
  title: z.string().max(1000),
  of: SummaryOf,
  isDraft: z.boolean(),
})
export type SummaryRef = z.infer<typeof SummaryRef>

export const SummarySource = z.strictObject({
  kind: z.enum(SUMMARY_SOURCE_KINDS),
  id: Id,
  /** A title, or the name of a phase or a release; null when the reader may not open it or it is gone. */
  name: z.string().max(1200).nullable(),
  /** The key of an item, a theme or an open point. */
  key: z.string().max(40).nullable(),
  /** Where a document is. */
  document: z.strictObject({ kind: SpecDocumentKindSchema, name: z.string().max(200).nullable(), specSlug: z.string().max(200).nullable() }).nullable(),
  /** `changed`: it is another one than when the summary was made; `gone`: it was deleted; `closed`: the reader may not open it. */
  state: z.enum(['same', 'changed', 'gone', 'closed']),
})
export type SummarySource = z.infer<typeof SummarySource>

export const SummaryDetail = z.strictObject({
  documentId: Id,
  of: SummaryOf,
  /** When it was made, or last brought up to date, and for whom. */
  madeAt: Timestamp,
  madeBy: z.strictObject({ id: Id, name: z.string().max(200).nullable() }).nullable(),
  isDraft: z.boolean(),
  rightAt: Timestamp.nullable(),
  rightBy: z.strictObject({ id: Id, name: z.string().max(200).nullable() }).nullable(),
  /** In the order in which the page first names them. */
  sources: z.array(SummarySource).max(SUMMARIES_LIMITS.sources),
  /** Those that changed since and that nobody put off, and that the reader may open or that are gone. */
  changed: z.array(Id).max(SUMMARIES_LIMITS.sources),
  mayChange: z.boolean(),
})
export type SummaryDetail = z.infer<typeof SummaryDetail>

const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const READ = { auth: 'session_or_token', scopes: ['specs:read'], scope: 'org' } as const
/** Only a person says that a summary is right. */
const PERSON = { auth: 'session', scope: 'org' } as const
const ONE = '/api/v1/orgs/:orgId/documents/:documentId/summary'

export const SPECS_SUMMARY_ROUTES = {
  'specs.summaries.list': defineRoute({
    id: 'specs.summaries.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/summaries',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    response: z.strictObject({
      items: z.array(SummaryRef).max(SUMMARIES_LIMITS.listed),
      /** Whether one can be made here: the kill switch is on, and the caller may add documents. */
      mayMake: z.boolean(),
    }),
    ...READ,
  }),
  // null for a document that is no summary
  'specs.summaries.get': defineRoute({ id: 'specs.summaries.get', method: 'GET', path: ONE, params: DocumentParams, response: z.strictObject({ summary: SummaryDetail.nullable() }), ...READ }),
  'specs.summaries.right': defineRoute({
    id: 'specs.summaries.right',
    method: 'POST',
    path: `${ONE}/right`,
    params: DocumentParams,
    // the text that the person read: 409 `conflict` when there is another one now
    body: z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
    response: z.strictObject({ summary: SummaryDetail }),
    ...PERSON,
  }),
  'specs.summaries.later': defineRoute({
    id: 'specs.summaries.later',
    method: 'POST',
    path: `${ONE}/later`,
    params: DocumentParams,
    // the changed sources that the person saw; one that changes again is told again
    body: z.strictObject({ sources: z.array(Id).min(1).max(SUMMARIES_LIMITS.sources) }),
    response: z.strictObject({ summary: SummaryDetail }),
    ...PERSON,
  }),
} as const
