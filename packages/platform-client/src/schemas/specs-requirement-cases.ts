/**
 * The cases that every requirement goes through (DPH-3, docs/specs/templates.md "The cases"): the list of a project or of
 * the organisation, and how each requirement of a page stands with each case. The 13 cases of the product and their words
 * are `@nexgile/spec-model/requirement-cases`.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/requirement-cases   specs.requirementCases.get       a role on the project
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/requirement-cases   specs.requirementCases.put       specs.project.manage
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/requirement-cases   specs.requirementCases.reset     specs.project.manage: follow the list above again
 * GET    /api/v1/orgs/:orgId/spec-requirement-cases                       specs.orgRequirementCases.get    org.read
 * PUT    /api/v1/orgs/:orgId/spec-requirement-cases                       specs.orgRequirementCases.put    org.update
 * DELETE /api/v1/orgs/:orgId/spec-requirement-cases                       specs.orgRequirementCases.reset  org.update: the product's list again
 * GET    /api/v1/orgs/:orgId/spec-documents/:documentId/cases             specs.caseStates.get             specs.document.read
 * PUT    /api/v1/orgs/:orgId/spec-documents/:documentId/cases/:caseId     specs.caseStates.put             specs.document.edit: what a person says of one case of one requirement
 *
 * A project without a list of its own follows its organisation's, and an organisation without one the product's. A change
 * sends the whole list with the `version` it was made from: when somebody changed it since, nothing changes and the answer
 * is 409 `stale_revision`. The same list once more changes nothing. More than 20 own cases are 422 `limit_reached`
 * (`own_cases_per_list`).
 *
 * Switch `specs.full_depth`: while off nothing is changed (403 `feature_disabled`), and what was said stays readable.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { SPEC_LANGUAGES } from './specs-templates.ts'

/** Equal to `CASE_LIMITS` of `@nexgile/spec-model/requirement-cases`; a test keeps them so. */
export const REQUIREMENT_CASE_LIMITS = {
  /** Cases of a project's or an organisation's own. */
  own: 20,
  nameChars: 200,
  questionChars: 500,
  exampleChars: 1_000,
  notNeededChars: 500,
  /** Why a case is not needed, or what is asked. */
  reasonChars: 500,
  /** Criteria that answer one case. */
  criteria: 50,
  /** Entries of a list: ours, those of a newer version, and its own. */
  entries: 60,
  /** Deleted own cases that can be taken back. */
  deleted: 40,
} as const
const L = REQUIREMENT_CASE_LIMITS

const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
const line = (max: number, min = 1) =>
  z.string().trim().min(min).max(max).regex(NO_CONTROLS, { message: 'must be one line without control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

/** `no_right`, or the id of an own case: a UUID that whoever adds it makes. */
export const RequirementCaseId = z.string().regex(/^(?:[a-z][a-z0-9_]{0,59}|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/, { message: 'must be a case of the product, or a UUID' })

/** One case of a list that is sent. A case of ours needs no words: those that are left out, or the same as ours, are ours. */
export const RequirementCaseEntry = z.strictObject({
  id: RequirementCaseId,
  on: z.boolean(),
  name: line(L.nameChars).optional(),
  question: line(L.questionChars).optional(),
  example: line(L.exampleChars, 0).optional(),
  notNeeded: line(L.notNeededChars, 0).optional(),
})
export type RequirementCaseEntry = z.infer<typeof RequirementCaseEntry>

const Entries = z
  .array(RequirementCaseEntry)
  .min(1)
  .max(L.entries)
  .refine((v) => new Set(v.map((e) => e.id)).size === v.length, { message: 'must not name a case twice' })

/** Whose list it is and its number: another one than the newest answers 409 `stale_revision`. */
export const RequirementCasesVersion = z.string().regex(/^(?:product|organisation|project):\d{1,10}$/)

export const PutRequirementCasesBody = z.strictObject({ version: RequirementCasesVersion, cases: Entries })
export type PutRequirementCasesBody = z.infer<typeof PutRequirementCasesBody>

/** The list, or the project whose list becomes the organisation's: that project follows it from then on. */
export const PutOrgRequirementCasesBody = z
  .strictObject({ version: RequirementCasesVersion, cases: Entries.optional(), fromProjectId: Id.optional() })
  .refine((v) => (v.cases === undefined) !== (v.fromProjectId === undefined), { message: 'needs either cases or fromProjectId', path: ['cases'] })
export type PutOrgRequirementCasesBody = z.infer<typeof PutOrgRequirementCasesBody>

/** The version that the page showed, so that a list somebody changed since is not given up unseen (409 `stale_revision`). */
export const ResetRequirementCasesQuery = z.strictObject({ version: RequirementCasesVersion.optional() })
export type ResetRequirementCasesQuery = z.infer<typeof ResetRequirementCasesQuery>

const words = {
  name: z.string().max(4 * L.nameChars),
  question: z.string().max(4 * L.questionChars),
  example: z.string().max(4 * L.exampleChars),
  notNeeded: z.string().max(4 * L.notNeededChars),
}

export const RequirementCase = z.strictObject({
  id: z.string().max(60),
  on: z.boolean(),
  /** Added by the project or the organisation. */
  isOwn: z.boolean(),
  /** One of ours whose words were changed. */
  isReworded: z.boolean(),
  ...words,
})
export type RequirementCase = z.infer<typeof RequirementCase>

export const RequirementCaseList = z.strictObject({
  /** False while the switch `specs.full_depth` is off: then the list cannot be changed, and nothing goes through it. */
  enabled: z.boolean(),
  /** Whose list it is: a project may follow the organisation's or ours. */
  from: z.enum(['product', 'organisation', 'project']),
  /** Whose list holds once this one is given up; null for the list of the product. */
  above: z.enum(['product', 'organisation']).nullable(),
  version: RequirementCasesVersion,
  /** The language of the project's documents, in which our cases are asked (an organisation's list: English). */
  language: z.enum(SPEC_LANGUAGES),
  /** In the order in which they are asked. */
  cases: z.array(RequirementCase).max(L.entries + 40),
  /** Own cases that were deleted, the newest first: sending one again with its id takes it back, with all that was said about it. */
  deleted: z.array(z.strictObject({ id: z.string().max(60), ...words })).max(L.deleted),
  updatedAt: Timestamp.nullable(),
  updatedByName: z.string().max(200).nullable(),
})
export type RequirementCaseList = z.infer<typeof RequirementCaseList>

// ── how a requirement stands with a case ────────────────────────────────────

/** `unchecked`: nobody looked yet. `missing`: an agent looked, and nothing answers it. */
export const CASE_STATES = ['unchecked', 'missing', 'question', 'answered', 'not_needed'] as const
export type CaseState = (typeof CASE_STATES)[number]

const Anchor = z.string().min(1).max(200)

export const RequirementCaseState = z.strictObject({
  caseId: z.string().max(60),
  state: z.enum(CASE_STATES),
  /** Whether the case has something to ask of this requirement, from its words alone: for a number before anybody looked. */
  applies: z.boolean(),
  /** The criteria that answer it, by their numbers of now. */
  criteria: z.array(Anchor).max(L.criteria),
  /** Why it is not needed, or what is asked. */
  reason: z.string().max(4 * L.reasonChars).nullable(),
  /** Who said so; null while nobody did. */
  source: z.enum(['agent', 'person']).nullable(),
  byName: z.string().max(200).nullable(),
  at: Timestamp.nullable(),
  /** The comment that asks somebody. */
  threadId: Id.nullable(),
  /** The requirement says something else than when an agent looked. */
  isOutdated: z.boolean(),
})
export type RequirementCaseState = z.infer<typeof RequirementCaseState>

export const CasedRequirementStates = z.strictObject({
  anchor: Anchor,
  title: z.string().max(1_000),
  /** How many criteria it has. */
  criteria: z.number().int().min(0),
  /** One for each case of the list that is on, in its order. */
  cases: z.array(RequirementCaseState).max(L.entries + 40),
})
export type CasedRequirementStates = z.infer<typeof CasedRequirementStates>

export const DocumentCaseStates = z.strictObject({
  enabled: z.boolean(),
  /** The revision of the text that was read. */
  revision: z.number().int().min(0),
  /** The cases that are on. */
  cases: z.array(z.strictObject({ id: z.string().max(60), isOwn: z.boolean(), name: words.name, question: words.question })).max(L.entries + 40),
  requirements: z.array(CasedRequirementStates).max(5_000),
})
export type DocumentCaseStates = z.infer<typeof DocumentCaseStates>

/**
 * What a person says of one case: it is not needed, and why (an agent never says otherwise afterwards); somebody was asked,
 * with the comment that asks; or null: what was said is taken back, and the case is open again. `from` is the `at` of the state the
 * page showed (null: nobody had looked): when somebody said something else since, nothing changes, 409 `stale_revision`.
 */
export const PutCaseStateBody = z
  .strictObject({
    requirement: z.strictObject({ anchor: Anchor, title: z.string().max(1_000) }),
    state: z.enum(['not_needed', 'question']).nullable(),
    reason: line(L.reasonChars).optional(),
    threadId: Id.optional(),
    from: Timestamp.nullable(),
  })
  .refine((v) => v.state !== 'not_needed' || v.reason !== undefined, { message: 'must say why the case is not needed', path: ['reason'] })
  .refine((v) => v.threadId === undefined || v.state === 'question', { message: 'belongs to a question only', path: ['threadId'] })
export type PutCaseStateBody = z.infer<typeof PutCaseStateBody>

const OrgParams = z.strictObject({ orgId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const StateParams = z.strictObject({ orgId: Id, documentId: Id, caseId: RequirementCaseId })

/** Room for a full list in JSON, its longest words escaped. */
const LIST_BODY_BYTES = 512 * 1024

const project = '/api/v1/orgs/:orgId/spec-projects/:projectId/requirement-cases'
const org = '/api/v1/orgs/:orgId/spec-requirement-cases'
const states = '/api/v1/orgs/:orgId/spec-documents/:documentId/cases'

export const SPECS_REQUIREMENT_CASE_ROUTES = {
  'specs.requirementCases.get': defineRoute({ id: 'specs.requirementCases.get', method: 'GET', path: project, params: ProjectParams, response: RequirementCaseList, auth: 'session', scope: 'org' }),
  'specs.requirementCases.put': defineRoute({ id: 'specs.requirementCases.put', method: 'PUT', path: project, params: ProjectParams, body: PutRequirementCasesBody, response: RequirementCaseList, maxBodyBytes: LIST_BODY_BYTES, auth: 'session', scope: 'org' }),
  'specs.requirementCases.reset': defineRoute({ id: 'specs.requirementCases.reset', method: 'DELETE', path: project, params: ProjectParams, query: ResetRequirementCasesQuery, response: RequirementCaseList, auth: 'session', scope: 'org' }),
  'specs.orgRequirementCases.get': defineRoute({ id: 'specs.orgRequirementCases.get', method: 'GET', path: org, params: OrgParams, response: RequirementCaseList, auth: 'session', scope: 'org' }),
  'specs.orgRequirementCases.put': defineRoute({ id: 'specs.orgRequirementCases.put', method: 'PUT', path: org, params: OrgParams, body: PutOrgRequirementCasesBody, response: RequirementCaseList, maxBodyBytes: LIST_BODY_BYTES, auth: 'session', scope: 'org' }),
  'specs.orgRequirementCases.reset': defineRoute({ id: 'specs.orgRequirementCases.reset', method: 'DELETE', path: org, params: OrgParams, query: ResetRequirementCasesQuery, response: RequirementCaseList, auth: 'session', scope: 'org' }),
  'specs.caseStates.get': defineRoute({ id: 'specs.caseStates.get', method: 'GET', path: states, params: DocumentParams, response: DocumentCaseStates, auth: 'session', scope: 'org' }),
  'specs.caseStates.put': defineRoute({ id: 'specs.caseStates.put', method: 'PUT', path: `${states}/:caseId`, params: StateParams, body: PutCaseStateBody, response: CasedRequirementStates, auth: 'session', scope: 'org' }),
} as const
