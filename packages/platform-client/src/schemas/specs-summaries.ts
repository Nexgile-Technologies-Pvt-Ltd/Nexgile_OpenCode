/**
 * PGE-7 (#1886): the one-page summary for people who decide (docs/specs/one-page-summary.md).
 *
 * GET /api/v1/orgs/:orgId/documents/:documentId/one-page-summary     specs.summaries.get      what it is about, what it was made from
 * PUT …/one-page-summary                                             specs.summaries.confirm  "This is right", or taken back
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/one-page-summaries  specs.summaries.list     which there are
 *
 * A summary is a product document of its own. The agent of a chat writes it (`propose_summary`), and Create makes the page. What is kept
 * beside the page is what it is about (the product, a folder or a spec), its sources with a mark of each as it was then, and who said
 * that it is right.
 *
 * - Read: `specs.document.read` on the page, or `specs.project.view`. A source that the reader may not open is counted and not named.
 * - "This is right" needs `specs.document.edit`. It holds for the text and the sources that the person saw (`seen`): once either is
 *   another one, the answer is 409 `stale`, and once the text changes the page is a draft again.
 * - While the kill switch `specs.one_page_summaries` is off, nothing is made and nobody confirms one (403 `feature_disabled`); the pages stay.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/** The eight parts, in their order (`SUMMARY_PARTS` of `@nexgile/spec-model`; a test of the service holds the two together). */
export const ONE_PAGE_PARTS = ['what', 'why_now', 'included', 'not_included', 'when', 'needs', 'decisions', 'risk'] as const

export const ONE_PAGE_OF = ['product', 'folder', 'spec'] as const
export type OnePageOf = (typeof ONE_PAGE_OF)[number]

export const ONE_PAGE_SOURCE_KINDS = ['document', 'phase', 'release', 'point', 'theme', 'item', 'knowledge'] as const
export type OnePageSourceKind = (typeof ONE_PAGE_SOURCE_KINDS)[number]

export const ONE_PAGE_LIMITS = {
  words: 350,
  statementChars: 600,
  statements: 40,
  sourcesPerStatement: 5,
  /** Different sources of one summary. */
  sources: 40,
  /** Summaries of a project that the list names. */
  listed: 200,
} as const

/** What a summary is about. `id` is null for the product; `name` is null once the folder or the spec is gone. */
export const OnePageAbout = z.strictObject({ kind: z.enum(ONE_PAGE_OF), id: Id.nullable(), name: z.string().max(200).nullable() })
export type OnePageAbout = z.infer<typeof OnePageAbout>

export const OnePageSource = z.strictObject({
  kind: z.enum(ONE_PAGE_SOURCE_KINDS),
  id: Id,
  title: z.string().max(300),
  /** Its page in the web app, from `/o/` on; null once it is gone. */
  path: z.string().max(600).nullable(),
  /** `same` as when the summary was last compared with it, `changed` since, or `gone`. */
  state: z.enum(['same', 'changed', 'gone']),
  /** Of a document: the version that the summary was made from, or the newest before it. Null when none was kept. */
  versionId: Id.nullable(),
})
export type OnePageSource = z.infer<typeof OnePageSource>

const Person = z.string().max(200).nullable()

export const OnePageSummary = z.strictObject({
  documentId: Id,
  about: OnePageAbout,
  words: z.number().int().min(0),
  /** A person said that it is right as it stands. Null: it is a draft. */
  right: z.strictObject({ by: Person, at: Timestamp }).nullable(),
  /** Who asked for it. */
  madeBy: Person,
  madeAt: Timestamp,
  /** When it was last compared with its sources: made, brought up to date, or said to be right. */
  comparedAt: Timestamp,
  sources: z.array(OnePageSource).max(ONE_PAGE_LIMITS.sources),
  /** Sources that the reader may not open. */
  hidden: z.number().int().min(0),
  /** The text and the sources that this answer is about. */
  seen: z.string().max(64),
  mayConfirm: z.boolean(),
  /** The person may ask the agent to bring it up to date. */
  mayMake: z.boolean(),
})
export type OnePageSummary = z.infer<typeof OnePageSummary>

export const ConfirmOnePageBody = z.strictObject({ right: z.boolean(), seen: z.string().min(1).max(64) })
export type ConfirmOnePageBody = z.infer<typeof ConfirmOnePageBody>

export const OnePageSummaryList = z.strictObject({
  items: z.array(z.strictObject({ documentId: Id, name: z.string().max(64), title: z.string().max(200), about: OnePageAbout.omit({ name: true }) })).max(ONE_PAGE_LIMITS.listed),
  /** The page that a summary of the product is about, on whose menu it is made; null without one. */
  overviewId: Id.nullable(),
  /** The person may have one made. */
  mayMake: z.boolean(),
})
export type OnePageSummaryList = z.infer<typeof OnePageSummaryList>

const ONE = '/api/v1/orgs/:orgId/documents/:documentId/one-page-summary'
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const common = { auth: 'session', scope: 'org' } as const

export const SPECS_SUMMARY_ROUTES = {
  'specs.summaries.get': defineRoute({ id: 'specs.summaries.get', method: 'GET', path: ONE, params: DocumentParams, response: OnePageSummary, ...common }),
  'specs.summaries.confirm': defineRoute({ id: 'specs.summaries.confirm', method: 'PUT', path: ONE, params: DocumentParams, body: ConfirmOnePageBody, response: OnePageSummary, ...common }),
  'specs.summaries.list': defineRoute({
    id: 'specs.summaries.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/one-page-summaries',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    response: OnePageSummaryList,
    ...common,
  }),
} as const
