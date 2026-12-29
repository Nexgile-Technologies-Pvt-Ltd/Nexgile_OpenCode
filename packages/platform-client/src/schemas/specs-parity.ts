/**
 * RPL-1: does the new system do everything the old one did? A parity plan compares two sides, each a project and a
 * folder of its feature tree (docs/specs/parity.md). Every feature of the old side and every rule of these features is
 * an item, paired with any number of features or rules of the new side, and a person decides whether it is kept,
 * changed or dropped. What is on the new side only is listed as added.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/parity                          specs.parity.list      specs.document.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/parity                          specs.parity.create    specs.document.edit (201)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId                  specs.parity.get       specs.document.read
 * PATCH  /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId                  specs.parity.update    specs.document.edit
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId                  specs.parity.delete    specs.project.manage (204)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/items            specs.parity.items     specs.document.read
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/items/:itemId    specs.parity.item      specs.document.read
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/items/:itemId/pairs  specs.parity.pair  specs.document.edit
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/items/:itemId/proof  specs.parity.prove specs.document.edit
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/decisions        specs.parity.decide    specs.document.edit
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/second           specs.parity.second    specs.document.read (and the second person)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/proposals        specs.parity.proposals specs.document.edit
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/undo             specs.parity.undo      specs.document.edit
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/export.csv       specs.parity.export    specs.document.read
 *
 * The plan belongs to the project of the new side. Someone who may not read the old project's documents sees the names
 * and states of its features, and none of the words of its rules (`text: null`), and changes nothing in the plan.
 *
 * RPL-1.2: the agent looks at the features of the old side folder by folder and proposes for each the features of the
 * new side that do the same, with the rules it compared (`ParityProposal`, `ParityCompared`), or that it found none. A
 * proposal pairs and decides nothing: a person accepts it, 100 at once, with or without the decisions it suggests for
 * the rules (same: kept, different: changed), or refuses it. What a request changed can be undone while nobody changed
 * the same items since (`batchId`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, PageQuery, SpreadsheetQuery, Timestamp } from './common.ts'

export const PARITY_LIMITS = {
  /** Parity plans of one project (422 `limit_reached`, `parity_plans_per_project`). */
  plansPerProject: 20,
  /** Items of one plan: the features and rules of both sides. Those past it are left out, and the plan says so. */
  itemsPerPlan: 20_000,
  /** Features or rules of the new side one item is paired with. */
  pairsPerItem: 20,
  /** Items decided, or agreed to, in one request. */
  itemsPerDecision: 100,
  nameChars: 200,
  reasonChars: 2_000,
  /** Entries of an item's history listed, newest first. */
  historyListed: 100,
  /** The agent's sentence for a feature or for a rule that differs. */
  noteChars: 500,
  /** The rules of the proposed features that the agent compared with nothing, as an item's detail lists them. */
  onlyNewListed: 200,
} as const

export const PARITY_LEVELS = ['feature', 'rule'] as const
export type ParityLevel = (typeof PARITY_LEVELS)[number]
export const PARITY_DECISIONS = ['kept', 'changed', 'dropped'] as const
export type ParityDecision = (typeof PARITY_DECISIONS)[number]
/** `open`: nobody decided yet, a drop waits for the second person, or what was decided on changed. `added`: on the new side only. */
export const PARITY_STATES = ['open', 'kept', 'changed', 'dropped', 'added'] as const
export type ParityState = (typeof PARITY_STATES)[number]
/**
 * Why a decision needs another look: the words of a side changed, or the feature or rule is gone from it, the pairs
 * changed, or (a feature that was kept) one of its rules was decided otherwise.
 */
export const PARITY_LOOK_AGAIN = ['old_wording', 'new_wording', 'old_gone', 'new_gone', 'pairs', 'rules'] as const
export type ParityLookAgain = (typeof PARITY_LOOK_AGAIN)[number]
/** Why a feature or rule is no longer on its side: deleted, moved out of the folder, or its line left its document. */
export const PARITY_GONE = ['deleted', 'moved', 'left'] as const
export type ParityGone = (typeof PARITY_GONE)[number]
/**
 * What the list can be narrowed to besides a state. Of the agent's proposals: `proposed` waits for a person and names a
 * partner, `no_partner` found none, `not_looked_at` is what nobody and no agent looked at yet, and `different` has a rule
 * that the agent found different (a rule: is one).
 */
export const PARITY_SHOWS = [...PARITY_STATES, 'look_again', 'waiting', 'late', 'gone', 'proved', 'not_proved', 'proposed', 'no_partner', 'not_looked_at', 'different'] as const
export type ParityShow = (typeof PARITY_SHOWS)[number]
export const PARITY_EVENTS = ['paired', 'decided', 'drop_asked', 'drop_agreed', 'drop_refused', 'reopened', 'look_again', 'holds_again', 'proof', 'undone'] as const
export type ParityEventKind = (typeof PARITY_EVENTS)[number]
export const PARITY_PROPOSAL_STATES = ['waiting', 'accepted', 'rejected'] as const
export type ParityProposalState = (typeof PARITY_PROPOSAL_STATES)[number]
/** What the agent found when it compared a rule by meaning. A number that differs is never `same`. */
export const PARITY_RESULTS = ['same', 'different', 'only_old'] as const
export type ParityResult = (typeof PARITY_RESULTS)[number]

const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
const Name = z.string().trim().min(1).max(PARITY_LIMITS.nameChars).regex(NO_CONTROLS, { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
// eslint-disable-next-line no-control-regex
const REASON_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
const Reason = z
  .string()
  .trim()
  .min(1)
  .max(PARITY_LIMITS.reasonChars)
  .refine((v) => !REASON_CONTROLS.test(v), { message: 'must not contain control characters' })
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

const Person = z.strictObject({ id: Id, name: z.string().max(512).nullable() })
export type ParityPerson = z.infer<typeof Person>
const Title = z.string().max(300)
const Words = z.string().max(4_000)
const Count = z.number().int().min(0)

/** One side: its project, and the folder of its feature tree (null: the whole tree). */
export const ParitySide = z.strictObject({
  /** Null: the project was purged. `key` is null for someone who has no role on it. */
  project: z.strictObject({ id: Id, key: z.string().max(10).nullable() }).nullable(),
  projectName: z.string().max(200),
  folder: z.strictObject({ id: Id.nullable(), title: Title }).nullable(),
  /** `project_gone`: archived or purged, its items stay as they were; `folder_gone`: the folder's document was deleted. */
  state: z.enum(['live', 'project_gone', 'folder_gone']),
  /** Whether the person may read the documents of this side. */
  mayRead: z.boolean(),
})
export type ParitySide = z.infer<typeof ParitySide>

/** The old side's items by state: `total` is always the sum of the four. The rest are parts of them, but for `added`. */
export const ParityCounts = z.strictObject({
  total: Count,
  kept: Count,
  changed: Count,
  dropped: Count,
  open: Count,
  /** Kept, and its test passed on both systems. */
  proved: Count,
  /** Open because what was decided on changed. */
  lookAgain: Count,
  /** Open because a drop waits for the second person. */
  waiting: Count,
  /** Came up on the old side after the plan was started. */
  late: Count,
  /** No longer on the old side: kept with the last name. */
  gone: Count,
  /** On the new side only, not part of `total`. */
  added: Count,
})
export type ParityCounts = z.infer<typeof ParityCounts>

/** How far the agent came with the features of the old side. */
export const ParityLook = z.strictObject({
  /** Features that still are on the old side and that the agent looked at, or a person paired or decided on. */
  looked: Count,
  /** The others: what the next run looks at. */
  left: Count,
  /** Proposals with a partner that wait for a person. */
  proposed: Count,
  /** Features the agent found no partner for, which wait for a person. */
  noPartner: Count,
  /** The folder the next run begins with: a feature with others below it; its title is null for the features without one. */
  next: z.strictObject({ id: Id.nullable(), title: z.string().max(300).nullable() }).nullable(),
})
export type ParityLook = z.infer<typeof ParityLook>

export const ParityPlan = z.strictObject({
  id: Id,
  name: z.string().max(PARITY_LIMITS.nameChars),
  old: ParitySide,
  new: ParitySide,
  features: ParityCounts,
  rules: ParityCounts,
  agent: ParityLook,
  /** True when the sides have more than `itemsPerPlan` features and rules: the rest is not in the plan. */
  full: z.boolean(),
  /** Whether the person may pair and decide: they edit this project's documents and read the old one's. */
  mayDecide: z.boolean(),
  /** Whether the person may agree to a drop someone else asked for, on any item (`mayAgree` of an item says it of one). */
  mayAgree: z.boolean(),
  /**
   * Who beside the person can agree to a drop they ask for: an owner or admin of the project who reads both sides, only
   * somebody they name, or nobody. Absent for whoever may not decide.
   */
  othersAgree: z.enum(['admin', 'named', 'nobody']).optional(),
  mayDelete: z.boolean(),
  version: z.number().int().min(1),
  createdBy: Person.nullable(),
  createdAt: Timestamp,
})
export type ParityPlan = z.infer<typeof ParityPlan>

export const ParityPlanList = z.strictObject({
  /** False while the switch `specs.parity` is off: the plans can be read, and nothing in them changes. */
  enabled: z.boolean(),
  items: z.array(ParityPlan).max(PARITY_LIMITS.plansPerProject),
  /** Whether the person may start a plan. */
  mayCreate: z.boolean(),
})
export type ParityPlanList = z.infer<typeof ParityPlanList>

/** A feature of a side, or one of its rules. */
export const ParityEntity = z.strictObject({
  /** The feature document; null once it is purged. */
  featureId: Id.nullable(),
  /** Null for a feature, and for a rule whose row is gone. */
  ruleId: Id.nullable(),
  /** The feature's title; of a rule, its feature's. */
  name: Title,
  /** A rule's stable id when it has one. */
  ref: z.string().max(80).nullable(),
  /** A rule's words; null for a feature, and for someone who may not read the side's documents. */
  text: Words.nullable(),
  gone: z.strictObject({ why: z.enum(PARITY_GONE), at: Timestamp }).nullable(),
})
export type ParityEntity = z.infer<typeof ParityEntity>

export const ParityDecided = z.strictObject({
  state: z.enum(PARITY_DECISIONS),
  reason: z.string().max(PARITY_LIMITS.reasonChars).nullable(),
  by: Person.nullable(),
  at: Timestamp,
  /** Of a drop: the person asked to agree, and who agreed. */
  second: Person.nullable(),
  agreedBy: Person.nullable(),
  agreedAt: Timestamp.nullable(),
  /** A rule's words when it was decided; null for a feature, and for someone who may not read that side. */
  oldText: Words.nullable(),
  newTexts: z.array(z.strictObject({ ref: z.string().max(80).nullable(), text: Words })).max(PARITY_LIMITS.pairsPerItem),
})
export type ParityDecided = z.infer<typeof ParityDecided>

/** One system's test: the execution in which the item's test case passed there. */
export const ParityPassed = z.strictObject({ executionId: Id, runId: Id, runName: z.string().max(200), at: Timestamp.nullable() })
export type ParityPassed = z.infer<typeof ParityPassed>
export const ParityProof = z.strictObject({
  testCase: z.strictObject({ id: Id, key: z.string().max(32), title: z.string().max(300) }).nullable(),
  /** Null: no passed test on that system (none was named, its result changed since, or the run was deleted). */
  old: ParityPassed.nullable(),
  new: ParityPassed.nullable(),
})
export type ParityProof = z.infer<typeof ParityProof>

/** What the agent proposed for a feature. */
export const ParityProposal = z.strictObject({
  state: z.enum(PARITY_PROPOSAL_STATES),
  /** The features of the new side it found; none: it found no partner. */
  with: z.array(ParityEntity).max(PARITY_LIMITS.pairsPerItem),
  /** Its sentence; null for someone who may not read the old project's documents, which it may quote. */
  note: z.string().max(PARITY_LIMITS.noteChars).nullable(),
  /** The rules it compared: those of the feature (`onlyOld`: in none of the proposed features), and those of the proposed features that it compared with none of them. */
  rules: z.strictObject({ same: Count, different: Count, onlyOld: Count, onlyNew: Count }),
  /** The words of a rule it compared changed since, or one is gone. */
  outOfDate: z.boolean(),
  /** For whom the agent worked. */
  by: Person.nullable(),
  at: Timestamp,
})
export type ParityProposal = z.infer<typeof ParityProposal>

/** What the agent found for a rule. */
export const ParityCompared = z.strictObject({
  result: z.enum(PARITY_RESULTS),
  /** The rules of the new side it was compared with. */
  with: z.array(ParityEntity).max(PARITY_LIMITS.pairsPerItem),
  /** What differs, in one sentence; null for someone who may not read the old project's documents. */
  note: z.string().max(PARITY_LIMITS.noteChars).nullable(),
  outOfDate: z.boolean(),
})
export type ParityCompared = z.infer<typeof ParityCompared>

export const ParityItem = z.strictObject({
  id: Id,
  level: z.enum(PARITY_LEVELS),
  /** A rule: the item of its feature. */
  parentId: Id.nullable(),
  /** A feature: its level in its tree, 1 at the top. */
  depth: z.number().int().min(1).max(50),
  /** Null: on the new side only (`added`). */
  old: ParityEntity.nullable(),
  new: z.array(ParityEntity).max(PARITY_LIMITS.pairsPerItem),
  state: z.enum(PARITY_STATES),
  /** The decision as it was made, also while the item is open again. */
  decision: ParityDecided.nullable(),
  /** Why the decision needs another look, and since when. */
  lookAgain: z.strictObject({ why: z.array(z.enum(PARITY_LOOK_AGAIN)).min(1).max(PARITY_LOOK_AGAIN.length), at: Timestamp }).nullable(),
  /** A drop that waits for the second person. */
  waiting: z.boolean(),
  /** A rule nobody decided on that is dropped because its feature is. */
  withFeature: z.boolean(),
  /** Kept, and its test passed on both systems (a feature: or those of all its kept rules did). */
  proved: z.boolean(),
  proof: ParityProof,
  /** Since when it is in the plan; `late`: it came up on the old side after the start. */
  since: Timestamp,
  late: z.boolean(),
  /** A feature: its rules by state; null for a rule. */
  rules: ParityCounts.nullable(),
  /** A feature: what the agent proposed; null: it did not look at it, or the pairs are other ones since. */
  proposal: ParityProposal.nullable(),
  /** A rule: what the agent found; null like `proposal`. */
  compared: ParityCompared.nullable(),
  /** A rule: the numbers of both wordings (its pairs, else what the agent compared it with), when they are not the same. */
  numbers: z.strictObject({ old: z.array(z.string().max(60)).max(20), new: z.array(z.string().max(60)).max(20) }).nullable(),
  /** Whether the person may agree to this drop, or refuse it. */
  mayAgree: z.boolean(),
  /** It waits for a second person, and nobody in both projects can be that person yet. */
  nobodyAgrees: z.literal(true).optional(),
  version: z.number().int().min(1),
})
export type ParityItem = z.infer<typeof ParityItem>

export const ParityItemList = z.strictObject({
  items: z.array(ParityItem).max(100),
  nextCursor: z.string().min(1).max(512).nullable(),
  /** How many the filters find in all. */
  total: Count,
})
export type ParityItemList = z.infer<typeof ParityItemList>

export const ParityEvent = z.strictObject({
  id: Id,
  kind: z.enum(PARITY_EVENTS),
  /** Null: worked out by Nexgile, or a person whose account is gone. */
  by: Person.nullable(),
  at: Timestamp,
  state: z.enum(PARITY_DECISIONS).nullable(),
  reason: z.string().max(PARITY_LIMITS.reasonChars).nullable(),
  why: z.array(z.enum(PARITY_LOOK_AGAIN)).max(PARITY_LOOK_AGAIN.length),
  second: Person.nullable(),
  /** `paired`: the names it was paired with. */
  names: z.array(Title).max(PARITY_LIMITS.pairsPerItem),
  /** `paired`: as the agent proposed it; `decided`: as the comparison of the agent suggested. */
  fromAgent: z.boolean(),
  /** `decided` and `drop_asked` of a rule: the words it was decided on (null for someone who may not read that side). */
  oldText: Words.nullable(),
  newTexts: z.array(z.strictObject({ ref: z.string().max(80).nullable(), text: Words })).max(PARITY_LIMITS.pairsPerItem),
})
export type ParityEvent = z.infer<typeof ParityEvent>
export const ParityItemDetail = ParityItem.extend({
  /** A feature with a proposal: the rules of the proposed features that the agent compared with none of its own. */
  onlyNew: z.array(ParityEntity).max(PARITY_LIMITS.onlyNewListed),
  history: z.array(ParityEvent).max(PARITY_LIMITS.historyListed),
})
export type ParityItemDetail = z.infer<typeof ParityItemDetail>

const Side = z.strictObject({
  projectId: Id,
  /** A feature document of that project: it and everything below it. Absent or null: the whole tree. */
  folderId: Id.nullable().optional(),
})
export const CreateParityPlanBody = z.strictObject({ name: Name, old: Side, new: z.strictObject({ folderId: Id.nullable().optional() }).optional() })
export type CreateParityPlanBody = z.infer<typeof CreateParityPlanBody>
export const UpdateParityPlanBody = z
  .strictObject({ version: z.number().int().min(1), name: Name.optional(), oldFolderId: Id.nullable().optional(), newFolderId: Id.nullable().optional() })
  .refine((b) => b.name !== undefined || b.oldFolderId !== undefined || b.newFolderId !== undefined, { message: 'names nothing to change' })
export type UpdateParityPlanBody = z.infer<typeof UpdateParityPlanBody>

export const ParityItemsQuery = PageQuery.extend({
  level: z.enum(PARITY_LEVELS).default('feature'),
  /** The rules of this feature item (`level` is then `rule`). */
  parent: Id.optional(),
  show: z.enum(PARITY_SHOWS).optional(),
  /** Words of the names, ids and rules the person may read. */
  q: z.string().trim().max(200).optional(),
})
export type ParityItemsQuery = z.infer<typeof ParityItemsQuery>

const ItemRef = z.strictObject({ id: Id, version: z.number().int().min(1) })
const ItemRefs = z
  .array(ItemRef)
  .min(1)
  .max(PARITY_LIMITS.itemsPerDecision)
  .refine((items) => new Set(items.map((i) => i.id.toLowerCase())).size === items.length, { message: 'names an item twice' })

/** The features (of a feature item) or rules (of a rule item) of the new side it is paired with from now on; none takes the pair apart. */
export const PairParityItemBody = z.strictObject({
  version: z.number().int().min(1),
  with: z
    .array(Id)
    .max(PARITY_LIMITS.pairsPerItem)
    .refine((ids) => new Set(ids.map((i) => i.toLowerCase())).size === ids.length, { message: 'names one twice' }),
})
export type PairParityItemBody = z.infer<typeof PairParityItemBody>

/** `open` takes the decision back. `changed` and `dropped` need a reason; `second` names who may agree to a drop besides the project's owners and admins. */
export const DecideParityBody = z
  .strictObject({ items: ItemRefs, decision: z.enum([...PARITY_DECISIONS, 'open']), reason: Reason.optional(), secondId: Id.optional() })
  .refine((b) => b.reason !== undefined || b.decision === 'kept' || b.decision === 'open', { path: ['reason'], message: 'is needed for this decision' })
  .refine((b) => b.secondId === undefined || b.decision === 'dropped', { path: ['secondId'], message: 'goes with a drop only' })
export type DecideParityBody = z.infer<typeof DecideParityBody>

/** The second person's answer to drops; refusing needs a reason and opens the items again. */
export const SecondParityBody = z
  .strictObject({ items: ItemRefs, agree: z.boolean(), reason: Reason.optional() })
  .refine((b) => b.agree || b.reason !== undefined, { path: ['reason'], message: 'is needed to refuse' })
export type SecondParityBody = z.infer<typeof SecondParityBody>

/** The test case that proves the item, and the execution in which it passed on each system; an execution can be named later. `testCaseId: null` takes the proof away. */
export const ProveParityItemBody = z
  .strictObject({ version: z.number().int().min(1), testCaseId: Id.nullable(), oldExecutionId: Id.nullable().optional(), newExecutionId: Id.nullable().optional() })
  .refine((b) => b.testCaseId !== null || (!b.oldExecutionId && !b.newExecutionId), { path: ['testCaseId'], message: 'is needed for a result' })
export type ProveParityItemBody = z.infer<typeof ProveParityItemBody>

/**
 * A person's answer to the agent's proposals of these feature items. `accept` pairs the features and the rules that were
 * compared, and with `decide` also decides on the rules nobody decided on: what is the same is kept, what differs is
 * changed (with the agent's sentence as the reason), and so is the feature when none of its rules is left open. It may be
 * sent again with `decide` for proposals accepted before. `reject` leaves the features as they are. `look_again` takes the
 * proposals away, so that the next run looks at the features again.
 */
export const AnswerParityProposalsBody = z
  .strictObject({ items: ItemRefs, answer: z.enum(['accept', 'reject', 'look_again']), decide: z.boolean().optional() })
  .refine((b) => !b.decide || b.answer === 'accept', { path: ['decide'], message: 'goes with accepting only' })
export type AnswerParityProposalsBody = z.infer<typeof AnswerParityProposalsBody>

/** Takes back what one request changed (`batchId` of its answer). */
export const UndoParityBody = z.strictObject({ batchId: Id })
export type UndoParityBody = z.infer<typeof UndoParityBody>

export const ParityChanged = z.strictObject({
  plan: ParityPlan,
  items: z.array(ParityItem).max(PARITY_LIMITS.itemsPerDecision),
  /** What `specs.parity.undo` takes back; null when nothing changed, or when it cannot be undone (a second person's answer, a proof, a refused proposal). */
  batchId: Id.nullable(),
})
export type ParityChanged = z.infer<typeof ParityChanged>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const PlanParams = ProjectParams.extend({ planId: Id })
const ItemParams = PlanParams.extend({ itemId: Id })
const PLANS = '/api/v1/orgs/:orgId/spec-projects/:projectId/parity'
const PLAN = `${PLANS}/:planId` as const
const ITEM = `${PLAN}/items/:itemId` as const
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_PARITY_ROUTES = {
  'specs.parity.list': defineRoute({ id: 'specs.parity.list', method: 'GET', path: PLANS, params: ProjectParams, response: ParityPlanList, ...session }),
  'specs.parity.create': defineRoute({ id: 'specs.parity.create', method: 'POST', path: PLANS, params: ProjectParams, body: CreateParityPlanBody, response: ParityPlan, status: 201, idempotency: 'supported', ...session }),
  'specs.parity.get': defineRoute({ id: 'specs.parity.get', method: 'GET', path: PLAN, params: PlanParams, response: ParityPlan, ...session }),
  'specs.parity.update': defineRoute({ id: 'specs.parity.update', method: 'PATCH', path: PLAN, params: PlanParams, body: UpdateParityPlanBody, response: ParityPlan, ...session }),
  'specs.parity.delete': defineRoute({ id: 'specs.parity.delete', method: 'DELETE', path: PLAN, params: PlanParams, response: z.undefined(), status: 204, ...session }),
  'specs.parity.items': defineRoute({ id: 'specs.parity.items', method: 'GET', path: `${PLAN}/items`, params: PlanParams, query: ParityItemsQuery, response: ParityItemList, ...session }),
  'specs.parity.item': defineRoute({ id: 'specs.parity.item', method: 'GET', path: ITEM, params: ItemParams, response: ParityItemDetail, ...session }),
  'specs.parity.pair': defineRoute({ id: 'specs.parity.pair', method: 'PUT', path: `${ITEM}/pairs`, params: ItemParams, body: PairParityItemBody, response: ParityChanged, ...session }),
  'specs.parity.prove': defineRoute({ id: 'specs.parity.prove', method: 'PUT', path: `${ITEM}/proof`, params: ItemParams, body: ProveParityItemBody, response: ParityChanged, ...session }),
  'specs.parity.decide': defineRoute({ id: 'specs.parity.decide', method: 'POST', path: `${PLAN}/decisions`, params: PlanParams, body: DecideParityBody, response: ParityChanged, ...session }),
  'specs.parity.second': defineRoute({ id: 'specs.parity.second', method: 'POST', path: `${PLAN}/second`, params: PlanParams, body: SecondParityBody, response: ParityChanged, ...session }),
  'specs.parity.proposals': defineRoute({ id: 'specs.parity.proposals', method: 'POST', path: `${PLAN}/proposals`, params: PlanParams, body: AnswerParityProposalsBody, response: ParityChanged, ...session }),
  'specs.parity.undo': defineRoute({ id: 'specs.parity.undo', method: 'POST', path: `${PLAN}/undo`, params: PlanParams, body: UndoParityBody, response: ParityChanged, ...session }),
  'specs.parity.export': defineRoute({ id: 'specs.parity.export', method: 'GET', path: `${PLAN}/export.csv`, params: PlanParams, query: SpreadsheetQuery, response: { kind: 'stream', contentTypes: ['text/csv'] }, ...session }),
} as const
