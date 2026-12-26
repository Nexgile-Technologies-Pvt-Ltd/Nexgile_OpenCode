/**
 * The controls of a regulation (SCP-7, docs/specs/controls.md): the demands of a list of the kind `regulation`
 * (`specs-demands.ts`), each with the state that is worked out from its requirements, their tests and its proofs. A list
 * can belong to the organisation and be used by several projects; each project has answers, requirements and proofs of
 * its own. `list` is /api/v1/orgs/:orgId/spec-projects/:projectId/demand-lists/:listId.
 *
 * GET    list/controls                                      specs.controls.list          specs.document.read
 * POST   list/demands/:demandId/checked                     specs.controls.check         specs.document.edit
 * POST   list/demands/:demandId/proofs                      specs.controlProofs.create   specs.document.edit (201)
 * PATCH  list/demands/:demandId/proofs/:proofId             specs.controlProofs.update   specs.document.edit
 * DELETE list/demands/:demandId/proofs/:proofId             specs.controlProofs.delete   specs.document.edit
 * POST   …/spec-projects/:projectId/control-lists           specs.controlLists.use       specs.document.edit
 * DELETE …/spec-projects/:projectId/control-lists/:listId   specs.controlLists.leave     specs.project.manage (204)
 * GET    /api/v1/orgs/:orgId/control-lists                  specs.controlLists.list      org.read
 * POST   /api/v1/orgs/:orgId/control-lists                  specs.controlLists.create    org.update (201)
 * DELETE /api/v1/orgs/:orgId/control-lists/:listId          specs.controlLists.delete    org.update (204)
 * GET    /api/v1/orgs/:orgId/control-lists/:listId/controls specs.controlLists.controls  org.read
 *
 * The organisation's own lists live in its knowledge project (`projectId` of `specs.controlLists.list`): the routes of
 * a list of demands take that id, and there only the organisation's Owners and Admins change anything. A project that
 * uses such a list reads it with its own id, and changes nothing but its answers, requirements and proofs.
 *
 * The state cannot be sent: for a list of this kind, an answer takes only `open` and `not_a_demand` (not relevant),
 * which needs a reason. The file of a proof is an attachment of it (`specs.attachments.create`, target `control_proof`);
 * the proof counts once the file is there and checked. Past 20 proofs a control answers 422 `limit_reached`
 * (`proofs_per_control`), past 50 lists a project uses (`control_lists_per_project`), past 100 projects a list
 * (`projects_per_control_list`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { ExternalLinkTitle, ExternalUrl, Id, Timestamp } from './common.ts'
import { SPEC_DOCUMENT_NAME_CHARS, SPEC_PROJECT_KEY_PATTERN, SpecDocumentKindSchema } from './specs.ts'
import { AttachmentSummary } from './specs-attachments.ts'
import { CONTROL_STATES, CreateDemandListBody, Demand, DEMAND_LIMITS, DemandList } from './specs-demands.ts'

/**
 * Why a control is in its state. `control_changed`: the source has other words for it now, and nobody looked at its
 * requirements and proofs since. `test_failed`: the last result of one of its tests is a fail. `not_tested`: a
 * requirement has a part without an Active test case, or a test without a result that says something. `organisation`:
 * the organisation said that it is not relevant for any of its projects.
 */
export const CONTROL_REASONS = ['control_changed', 'test_failed', 'proof_ended', 'not_tested', 'requirement_gone', 'no_requirement', 'organisation'] as const
export type ControlReason = (typeof CONTROL_REASONS)[number]

export const CONTROL_PROOF_KINDS = ['file', 'link', 'document'] as const
export type ControlProofKind = (typeof CONTROL_PROOF_KINDS)[number]

export const CONTROL_LIMITS = {
  proofsPerControl: 20,
  /** Lists of the organisation one project uses. */
  usedListsPerProject: 50,
  projectsPerList: 100,
  proofTitleChars: 200,
  /** The furthest day a proof can be good until, in years. */
  proofYears: 10,
  /** Controls of one page. */
  page: 100,
  /** Test cases of one requirement an answer names. */
  testsPerRequirement: 50,
} as const

const L = CONTROL_LIMITS
const Count = z.number().int().min(0)
const Day = z.iso.date()
const ProofTitle = ExternalLinkTitle

/** A test case that checks a requirement, with its last result that says something (a skipped or an invalid one does not). */
export const ControlTest = z.strictObject({
  caseId: Id,
  key: z.string().max(20),
  title: z.string().max(300),
  /** Null: no result yet. */
  result: z.enum(['pass', 'fail', 'blocked']).nullable(),
  resultAt: Timestamp.nullable(),
  runId: Id.nullable(),
})

/** What the tests say about a requirement that answers the control (`linkId`: its entry in the demand's `requirements`). */
export const ControlRequirement = z.strictObject({
  linkId: Id,
  /** `passed`: each part of it has an Active test case, and the last result of each is a pass. */
  tested: z.enum(['passed', 'failed', 'open']),
  /** Null when the caller may not read the project's tests. */
  tests: z.array(ControlTest).max(L.testsPerRequirement).nullable(),
  /** How many Active test cases check it. */
  testCases: Count,
})

export const ControlProof = z.strictObject({
  id: Id,
  kind: z.enum(CONTROL_PROOF_KINDS),
  title: z.string().max(L.proofTitleChars),
  url: z.string().max(2_048).nullable(),
  /** Null while the document is deleted, too. */
  document: z.strictObject({ id: Id, kind: SpecDocumentKindSchema, title: z.string().max(200), specSlug: z.string().max(80).nullable(), name: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable() }).nullable(),
  /** Null until the file is uploaded and checked. */
  file: AttachmentSummary.nullable(),
  /** The last day it is good, in UTC. */
  goodUntil: Day,
  isEnded: z.boolean(),
  /** Its file is there, or its document is not deleted; one that is not there proves nothing. */
  isThere: z.boolean(),
  revision: z.number().int().min(1),
  createdBy: Id.nullable(),
  createdByName: z.string().max(200).nullable(),
  createdAt: Timestamp,
})

const NotRelevant = z.strictObject({
  by: z.enum(['project', 'organisation']),
  reason: z.string().max(DEMAND_LIMITS.reasonChars),
  userId: Id.nullable(),
  name: z.string().max(200).nullable(),
  at: Timestamp.nullable(),
})

export const Control = z.strictObject({
  demand: Demand,
  state: z.enum(CONTROL_STATES),
  reasons: z.array(z.enum(CONTROL_REASONS)).max(CONTROL_REASONS.length),
  /** Since when it is in this state; null when that is not known yet. */
  since: Timestamp.nullable(),
  /** Who said that it is not relevant, why and when. */
  notRelevant: NotRelevant.nullable(),
  /** The tests of the requirements a person accepted and whose place is there. */
  requirements: z.array(ControlRequirement).max(DEMAND_LIMITS.linksPerDemand),
  proofs: z.array(ControlProof).max(L.proofsPerControl),
})

export const ControlCounts = z.strictObject({ covered_proved: Count, covered_no_proof: Count, proof_too_old: Count, not_covered: Count, not_relevant: Count })

/** The reasons a control that has to be proved is not: what the gaps of a list are sorted by. */
export const CONTROL_GAP_REASONS = ['test_failed', 'control_changed', 'proof_ended', 'not_tested', 'requirement_gone', 'no_requirement'] as const
export type ControlGapReason = (typeof CONTROL_GAP_REASONS)[number]
const Gaps = z.strictObject({ test_failed: Count, control_changed: Count, proof_ended: Count, not_tested: Count, requirement_gone: Count, no_requirement: Count })

export const ControlPage = z.strictObject({
  /** False while the switch `specs.controls` is off: nothing can be changed. */
  enabled: z.boolean(),
  /** All controls of the list by their state, whatever the filter. */
  counts: ControlCounts,
  /** How many controls have a gap for each reason; one can have several. */
  gaps: Gaps,
  items: z.array(Control).max(L.page),
  /** How many the filter finds. */
  total: Count,
  nextCursor: z.string().max(200).nullable(),
})

/** `gaps`: the controls that are relevant and not proved. */
export const CONTROL_VIEWS = ['all', 'gaps'] as const
export const ControlQuery = z.strictObject({
  view: z.enum(CONTROL_VIEWS).default('all'),
  state: z.enum(CONTROL_STATES).optional(),
  reason: z.enum(CONTROL_REASONS).optional(),
  demandId: Id.optional(),
  ownerUserId: Id.optional(),
  /** Words of the control, its number or its title. */
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(L.page).default(L.page),
  cursor: z.string().max(200).optional(),
})

const GoodUntil = Day
export const CreateControlProofBody = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('link'), title: ProofTitle, url: ExternalUrl, goodUntil: GoodUntil }),
  z.strictObject({ kind: z.literal('document'), title: ProofTitle, documentId: Id, goodUntil: GoodUntil }),
  /** The file follows as an attachment of the proof (target `control_proof`, `targetId`: the proof's id). */
  z.strictObject({ kind: z.literal('file'), title: ProofTitle, goodUntil: GoodUntil }),
])
export const UpdateControlProofBody = z.strictObject({ revision: z.number().int().min(1).max(2_147_483_647), title: ProofTitle.optional(), goodUntil: GoodUntil.optional() })
/** `proofId` is the one that was added. */
export const CreateControlProofResponse = z.strictObject({ proofId: Id, control: Control })

// ── lists of the organisation ───────────────────────────────────────────────

/** A project that uses a list, only for who may open it. */
const UsingProject = z.strictObject({ id: Id, key: z.string().regex(SPEC_PROJECT_KEY_PATTERN), name: z.string().max(200) })
export const OrgControlList = z.strictObject({
  list: DemandList,
  projects: z.array(UsingProject).max(L.projectsPerList),
  /** All projects that use it, also those the caller cannot open. */
  projectCount: Count,
})
export const OrgControlLists = z.strictObject({
  enabled: z.boolean(),
  /** The caller may make, change and delete them (the organisation's Owners and Admins). */
  mayEdit: z.boolean(),
  /** Where the routes of a list of demands find them; null while there is no list. */
  projectId: Id.nullable(),
  items: z.array(OrgControlList).max(DEMAND_LIMITS.listsPerProject),
})
export const UseControlListBody = z.strictObject({ listId: Id })

/** A control of the organisation's list: its state in each project that uses the list, and the weakest of them. */
export const OrgControl = z.strictObject({
  demandId: Id,
  number: z.string().max(DEMAND_LIMITS.numberChars).nullable(),
  title: z.string().max(DEMAND_LIMITS.titleChars).nullable(),
  /** How it begins. */
  text: z.string().max(2 * DEMAND_LIMITS.shortTextChars + 1),
  state: z.enum(CONTROL_STATES),
  reasons: z.array(z.enum(CONTROL_REASONS)).max(CONTROL_REASONS.length),
  /** Why the organisation says that it is not relevant for any project; null when it does not. */
  notRelevant: NotRelevant.nullable(),
  ownerUserId: Id.nullable(),
  ownerName: z.string().max(200).nullable(),
  /** In the order of `projects` of the answer. */
  projects: z.array(z.strictObject({ projectId: Id, state: z.enum(CONTROL_STATES), reasons: z.array(z.enum(CONTROL_REASONS)).max(CONTROL_REASONS.length) })).max(L.projectsPerList),
})
export const OrgControlPage = z.strictObject({
  counts: ControlCounts,
  /** The projects that use the list and that the caller may open. */
  projects: z.array(UsingProject).max(L.projectsPerList),
  /** Projects that count for the state and that the caller cannot open. */
  hiddenProjects: Count,
  items: z.array(OrgControl).max(L.page),
  total: Count,
  nextCursor: z.string().max(200).nullable(),
})

export type ControlTest = z.infer<typeof ControlTest>
export type ControlRequirement = z.infer<typeof ControlRequirement>
export type ControlProof = z.infer<typeof ControlProof>
export type Control = z.infer<typeof Control>
export type ControlCounts = z.infer<typeof ControlCounts>
export type ControlGaps = z.infer<typeof Gaps>
export type ControlPage = z.infer<typeof ControlPage>
export type ControlQuery = z.infer<typeof ControlQuery>
export type CreateControlProofBody = z.infer<typeof CreateControlProofBody>
export type UpdateControlProofBody = z.infer<typeof UpdateControlProofBody>
export type OrgControlList = z.infer<typeof OrgControlList>
export type OrgControlLists = z.infer<typeof OrgControlLists>
export type OrgControl = z.infer<typeof OrgControl>
export type OrgControlPage = z.infer<typeof OrgControlPage>

const PROJECT = '/api/v1/orgs/:orgId/spec-projects/:projectId' as const
const LIST = `${PROJECT}/demand-lists/:listId` as const
const CONTROL = `${LIST}/demands/:demandId` as const
const ORG_LISTS = '/api/v1/orgs/:orgId/control-lists' as const
const ListParams = z.strictObject({ orgId: Id, projectId: Id, listId: Id })
const ControlParams = z.strictObject({ ...ListParams.shape, demandId: Id })
const ProofParams = z.strictObject({ ...ControlParams.shape, proofId: Id })
const OrgListParams = z.strictObject({ orgId: Id, listId: Id })

export const SPECS_CONTROL_ROUTES = {
  'specs.controls.list': defineRoute({ id: 'specs.controls.list', method: 'GET', path: `${LIST}/controls`, params: ListParams, query: ControlQuery, response: ControlPage, auth: 'session', scope: 'org' }),
  /** A person looked at the requirements and proofs of a control whose words changed: they hold. */
  'specs.controls.check': defineRoute({
    id: 'specs.controls.check',
    method: 'POST',
    path: `${CONTROL}/checked`,
    params: ControlParams,
    response: Control,
    auth: 'session',
    scope: 'org',
  }),
  'specs.controlProofs.create': defineRoute({
    id: 'specs.controlProofs.create',
    method: 'POST',
    path: `${CONTROL}/proofs`,
    params: ControlParams,
    body: CreateControlProofBody,
    response: CreateControlProofResponse,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.controlProofs.update': defineRoute({
    id: 'specs.controlProofs.update',
    method: 'PATCH',
    path: `${CONTROL}/proofs/:proofId`,
    params: ProofParams,
    body: UpdateControlProofBody,
    response: Control,
    auth: 'session',
    scope: 'org',
  }),
  'specs.controlProofs.delete': defineRoute({
    id: 'specs.controlProofs.delete',
    method: 'DELETE',
    path: `${CONTROL}/proofs/:proofId`,
    params: ProofParams,
    response: Control,
    auth: 'session',
    scope: 'org',
  }),
  'specs.controlLists.use': defineRoute({
    id: 'specs.controlLists.use',
    method: 'POST',
    path: `${PROJECT}/control-lists`,
    params: z.strictObject({ orgId: Id, projectId: Id }),
    body: UseControlListBody,
    response: DemandList,
    auth: 'session',
    scope: 'org',
  }),
  /** The project does not use the list any more: its answers, requirements and proofs for it go. */
  'specs.controlLists.leave': defineRoute({
    id: 'specs.controlLists.leave',
    method: 'DELETE',
    path: `${PROJECT}/control-lists/:listId`,
    params: ListParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.controlLists.list': defineRoute({ id: 'specs.controlLists.list', method: 'GET', path: ORG_LISTS, params: z.strictObject({ orgId: Id }), response: OrgControlLists, auth: 'session', scope: 'org' }),
  'specs.controlLists.create': defineRoute({
    id: 'specs.controlLists.create',
    method: 'POST',
    path: ORG_LISTS,
    params: z.strictObject({ orgId: Id }),
    body: CreateDemandListBody,
    response: DemandList,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  /** The list goes with the answers, requirements and proofs of every project that uses it. */
  'specs.controlLists.delete': defineRoute({
    id: 'specs.controlLists.delete',
    method: 'DELETE',
    path: `${ORG_LISTS}/:listId`,
    params: OrgListParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.controlLists.controls': defineRoute({
    id: 'specs.controlLists.controls',
    method: 'GET',
    path: `${ORG_LISTS}/:listId/controls`,
    params: OrgListParams,
    query: ControlQuery,
    response: OrgControlPage,
    auth: 'session',
    scope: 'org',
  }),
} as const
