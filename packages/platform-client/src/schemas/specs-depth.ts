/**
 * Whether a page is complete, and what a second agent did about it (DPH-5, docs/specs/checks.md#is-it-complete).
 *
 * GET    /api/v1/orgs/:orgId/spec-documents/:documentId/depth-check   specs.depthCheck.ofDocument   specs.document.read
 * POST   /api/v1/orgs/:orgId/spec-documents/:documentId/depth-check   specs.depthCheck.start        specs.document.suggest
 * GET    /api/v1/orgs/:orgId/spec-depth-checks/:checkId               specs.depthCheck.get          the check's own rule
 * POST   /api/v1/orgs/:orgId/spec-depth-checks/:checkId/stop          specs.depthCheck.stop         the check's own rule
 * POST   /api/v1/orgs/:orgId/spec-depth-checks/:checkId/again         specs.depthCheck.again        the check's own rule
 *
 * A check begins by itself after an agent wrote requirements (an answer, a draft, a long run, a meeting), and when a person asks for one. It is one
 * agent job (`check_depth`): one agent reads each requirement with the project's list of cases and beside its sources, another one closes what is
 * missing, at most three times. In a page that is still a card of the chat the new criteria stand in its text; in a document they are suggestions.
 *
 * The check's own rule: that of an answer belongs to the person of the chat, as the answer does; that of a document to whoever may read it, and to
 * go on with it takes the right to suggest there. Everybody else gets 404. Whoever it works for stops it, or an Admin, as any agent job. Both are for
 * a session only.
 *
 * Switch `specs.full_depth`: while off, 403 `feature_disabled`, and no check begins.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { CommentOffer } from './specs-comments.ts'

/** What made a check begin: an answer of the chat, an agent job (a draft, a change, what a meeting decided), a long run, or a person. */
export const DEPTH_CHECK_BEGAN = ['answer', 'job', 'run', 'person'] as const
export type DepthCheckBegan = (typeof DEPTH_CHECK_BEGAN)[number]

export const DEPTH_CHECK_STATES = ['waiting', 'working', 'done', 'stopped', 'failed'] as const
export type DepthCheckState = (typeof DEPTH_CHECK_STATES)[number]

/**
 * Why a check ended before it was through. `cost_limit`: its own limit; `daily_limit`: that of the day or of the work at once; `no_ai_connection`:
 * no model is connected; `not_answered`: the model said nothing usable; `error`: everything else.
 */
export const DEPTH_CHECK_REASONS = ['cost_limit', 'daily_limit', 'no_ai_connection', 'runner_unavailable', 'timeout', 'not_answered', 'turned_off', 'gone', 'error'] as const
export type DepthCheckReason = (typeof DEPTH_CHECK_REASONS)[number]

export const DEPTH_CHECK_LIMITS = {
  /** Pages of one check, and requirements of each that `get` lists. */
  pages: 100,
  requirements: 300,
  /** Questions and findings of one page. */
  items: 500,
  /** Names of cases that `ofDocument` counts. */
  cases: 60,
} as const
const L = DEPTH_CHECK_LIMITS

const Count = z.number().int().min(0)

/** How a check stands, as one line says it. */
export const DepthCheck = z.strictObject({
  id: Id,
  state: z.enum(DEPTH_CHECK_STATES),
  reason: z.enum(DEPTH_CHECK_REASONS).nullable(),
  /** What it looks at. */
  pages: Count,
  requirements: Count,
  /** Criteria that it added, and findings that made a criterion another one. */
  added: Count,
  changed: Count,
  /** Questions that it asks people, and findings that only a person can settle. */
  questions: Count,
  told: Count,
  /** Cases that nothing answers although somebody looked, and cases that nobody looked at because it ended early. */
  missing: Count,
  notLooked: Count,
  /** In US dollars; null while nothing is known. */
  costUsd: z.number().min(0).nullable(),
  startedAt: Timestamp,
  endedAt: Timestamp.nullable(),
})
export type DepthCheck = z.infer<typeof DepthCheck>

/** `answered` of `of`: the requirements for which the case comes up, and those among them that a criterion answers. */
export const DepthOfCase = z.strictObject({ caseId: z.string().max(60), name: z.string().max(200), answered: Count, of: Count })
export type DepthOfCase = z.infer<typeof DepthOfCase>

export const DocumentDepthCheck = z.strictObject({
  /** The newest check that looked at this page. */
  check: DepthCheck.nullable(),
  /** The cases that come up on this page, in the project's order. */
  cases: z.array(DepthOfCase).max(L.cases),
  /** Cases that nothing answers and nobody was asked about, those that nobody looked at yet among them. */
  gaps: Count,
  requirements: Count,
  /** Whether the caller may have it looked at now, and stop the one at work. */
  mayStart: z.boolean(),
  mayStop: z.boolean(),
})
export type DocumentDepthCheck = z.infer<typeof DocumentDepthCheck>

export const DepthAnswer = z.strictObject({ title: z.string().max(80), text: z.string().max(1_000) })

/** Something that a check leaves to a person. */
export const DepthQuestionOfPage = z.strictObject({
  /** The requirement, by its number and its title. */
  anchor: z.string().max(200),
  title: z.string().max(1_000),
  question: z.string().max(1_000),
  why: z.string().max(1_000),
  answers: z.array(DepthAnswer).max(3),
  /** Who might know. */
  who: z.strictObject({ id: Id, name: z.string().max(200) }).nullable(),
  /** What the two agents said when they did not agree. */
  reasons: z.strictObject({ writer: z.string().max(1_000), reader: z.string().max(1_000) }).nullable(),
  /** Its comment, once the page is a document. */
  threadId: Id.nullable(),
})
export type DepthQuestionOfPage = z.infer<typeof DepthQuestionOfPage>

export const DEPTH_FINDINGS = ['contradicts', 'sources_differ', 'left_out', 'open', 'twice', 'unclear', 'not_asked'] as const
export type DepthFinding = (typeof DEPTH_FINDINGS)[number]
const Place = z.strictObject({ name: z.string().max(300), words: z.string().max(2_000) })

export const DepthFindingOfPage = z.strictObject({
  anchor: z.string().max(200),
  title: z.string().max(1_000),
  kind: z.enum(DEPTH_FINDINGS),
  at: Place,
  other: Place.nullable(),
  why: z.string().max(1_000),
  offer: CommentOffer.nullable(),
})
export type DepthFindingOfPage = z.infer<typeof DepthFindingOfPage>

export const DepthCheckedPage = z.strictObject({
  /** The card of the answer that it stands on; null for a document. */
  proposalId: z.string().max(60).nullable(),
  documentId: Id.nullable(),
  title: z.string().max(300),
  requirements: Count,
  questions: z.array(DepthQuestionOfPage).max(L.items),
  told: z.array(DepthFindingOfPage).max(L.items),
})
export type DepthCheckedPage = z.infer<typeof DepthCheckedPage>

export const DepthCheckDetail = z.strictObject({ check: DepthCheck, pages: z.array(DepthCheckedPage).max(L.pages) })
export type DepthCheckDetail = z.infer<typeof DepthCheckDetail>

const OfDocument = z.strictObject({ orgId: Id, documentId: Id })
const OfCheck = z.strictObject({ orgId: Id, checkId: Id })

export const SPECS_DEPTH_ROUTES = {
  'specs.depthCheck.ofDocument': defineRoute({
    id: 'specs.depthCheck.ofDocument', method: 'GET', path: '/api/v1/orgs/:orgId/spec-documents/:documentId/depth-check', params: OfDocument,
    response: DocumentDepthCheck, auth: 'session_or_token', scopes: ['specs:read'], scope: 'org',
  }),
  'specs.depthCheck.start': defineRoute({
    id: 'specs.depthCheck.start', method: 'POST', path: '/api/v1/orgs/:orgId/spec-documents/:documentId/depth-check', params: OfDocument, body: z.strictObject({}),
    response: DepthCheck, auth: 'session_or_token', scopes: ['specs:write'], scope: 'org',
  }),
  'specs.depthCheck.get': defineRoute({
    id: 'specs.depthCheck.get', method: 'GET', path: '/api/v1/orgs/:orgId/spec-depth-checks/:checkId', params: OfCheck,
    response: DepthCheckDetail, auth: 'session_or_token', scopes: ['specs:read'], scope: 'org',
  }),
  'specs.depthCheck.stop': defineRoute({
    id: 'specs.depthCheck.stop', method: 'POST', path: '/api/v1/orgs/:orgId/spec-depth-checks/:checkId/stop', params: OfCheck, body: z.strictObject({}),
    response: DepthCheck, auth: 'session', scope: 'org',
  }),
  'specs.depthCheck.again': defineRoute({
    id: 'specs.depthCheck.again', method: 'POST', path: '/api/v1/orgs/:orgId/spec-depth-checks/:checkId/again', params: OfCheck, body: z.strictObject({}),
    response: DepthCheck, auth: 'session', scope: 'org',
  }),
} as const
