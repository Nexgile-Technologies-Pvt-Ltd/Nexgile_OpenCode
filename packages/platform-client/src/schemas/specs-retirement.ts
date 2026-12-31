/**
 * IMP-11: retiring a feature (`docs/specs/features.md`; service: `apps/platform-api/src/specs/retirement`). Below
 * `/orgs/:orgId/documents/:documentId/retirement`, for a feature document:
 *
 * GET    /             specs.retirement.get          specs.document.read
 * POST   /             specs.retirement.plan         specs.document.edit (201)
 * PATCH  /             specs.retirement.change       specs.document.edit
 * POST   /withdraw     specs.retirement.withdraw     specs.document.edit
 * POST   /decision     specs.retirement.decide       specs.document.read, and the plan's approver or who stands in for them
 * PUT    /work         specs.retirement.decideWork   specs.document.read, and who may edit the project's documents
 * POST   /work-items   specs.retirement.makeItems    specs.document.read, and who may edit the project's documents
 * POST   /bring-back   specs.retirement.bringBack    specs.document.read, and who may edit the project's documents
 *
 * The text of a retired feature can be read and no longer changed, so `specs.document.edit` on it is nobody's: what goes on
 * after the day asks for the right on the project. Every answer is the whole plan as it is then.
 *
 * Refusals are 409 `conflict` with `details.reason`, one of `RETIREMENT_REFUSALS`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, OpenedAt, Timestamp } from './common.ts'
import { TEST_CASE_STATUSES } from './limits-and-names.ts'
import { WorkItemRefView } from './specs-work-items.ts'

export const RETIREMENT_LIMITS = {
  /** Every rule of a retired feature says it too. */
  reasonChars: 1_000,
  /** Who is touched, and how they are told. */
  touchedChars: 2_000,
  toldChars: 2_000,
  noteChars: 1_000,
  /** The day is at most so many years away. */
  years: 10,
  /** Open specs with their open work items, places in the code and test cases an answer holds; the counts say how many there are. */
  specsShown: 100,
  itemsShown: 200,
  codeShown: 200,
  casesShown: 100,
  /** Earlier plans of the feature an answer holds, the newest first. */
  earlierShown: 20,
  /** Retired features the feature tree lists, the newest first. */
  listed: 1_000,
} as const

/** `waiting`: for its approver. `approved`: the day has not come. `retired`: it has. The others are over. */
export const RETIREMENT_STATES = ['waiting', 'approved', 'retired', 'refused', 'withdrawn', 'brought_back'] as const
export type RetirementState = (typeof RETIREMENT_STATES)[number]

/** What a feature leaves behind, a work item for each. */
export const RETIREMENT_PARTS = ['code', 'flags', 'data', 'documentation', 'tests', 'contracts'] as const
export type RetirementPart = (typeof RETIREMENT_PARTS)[number]

export const RETIREMENT_WORK_DECISIONS = ['goes_on', 'stops'] as const
export type RetirementWorkDecision = (typeof RETIREMENT_WORK_DECISIONS)[number]

/** What an entry of the activity says about a plan. */
export const RETIREMENT_CHANGES = ['planned', 'changed', 'asked_again', 'withdrawn', 'approved', 'refused', 'work_decided', 'items_made'] as const
export type RetirementChange = (typeof RETIREMENT_CHANGES)[number]

export const RETIREMENT_REFUSALS = [
  /** Only a feature can be retired. */
  'not_feature',
  /** There is a plan already, or the feature is retired. */
  'retirement_planned',
  /** The plan was changed, answered or withdrawn meanwhile: `details.version` when there still is one. */
  'retirement_changed',
  /** The plan is not in a state for this. */
  'retirement_state',
  /** Whoever asked cannot approve it themselves. */
  'retirement_own',
] as const
export type RetirementRefusal = (typeof RETIREMENT_REFUSALS)[number]

const text = (max: number) => z.string().trim().min(1).max(max).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const Day = z.iso.date()
const Version = z.number().int().min(1)

/** A person, or nobody any more: their account was deleted. */
export const RetirementPerson = z.strictObject({ userId: Id.nullable(), name: z.string().nullable() })
export type RetirementPerson = z.infer<typeof RetirementPerson>

export const RetirementFeatureRef = z.strictObject({ id: Id, name: z.string(), title: z.string() })
export type RetirementFeatureRef = z.infer<typeof RetirementFeatureRef>

/** What a person decided about an open spec or work item. A work item without its own answer follows its spec. */
export const RetirementWorkAnswer = z.strictObject({ decision: z.enum(RETIREMENT_WORK_DECISIONS), note: z.string().nullable(), by: RetirementPerson, at: Timestamp })
export type RetirementWorkAnswer = z.infer<typeof RetirementWorkAnswer>

export const RetirementWorkItem = WorkItemRefView.extend({ answer: RetirementWorkAnswer.nullable() })
export const RetirementSpec = z.strictObject({
  id: Id,
  slug: z.string(),
  title: z.string(),
  answer: RetirementWorkAnswer.nullable(),
  /** Its open work items. */
  items: z.array(RetirementWorkItem),
})
export type RetirementSpec = z.infer<typeof RetirementSpec>

/** A place in the code that the feature's text links to, or that one of its rules was read in. */
export const RetirementCode = z.strictObject({
  repository: z.string().nullable(),
  path: z.string(),
  lineFrom: z.number().int().min(1).nullable(),
  lineTo: z.number().int().min(1).nullable(),
  /** The rule read there: its id or its first words; null for a link of the text. */
  rule: z.string().nullable(),
  /** Whether it is there as far as the last look at the repository says; false: nobody could look yet. */
  checked: z.boolean(),
})
export type RetirementCode = z.infer<typeof RetirementCode>

export const RetirementCase = z.strictObject({ id: Id, number: z.number().int().min(1), title: z.string(), status: z.enum(TEST_CASE_STATUSES) })
export type RetirementCase = z.infer<typeof RetirementCase>

const Said = {
  reason: z.string(),
  retireOn: Day,
  replacedBy: RetirementFeatureRef.nullable(),
  askedBy: RetirementPerson,
  askedAt: Timestamp,
  decidedBy: RetirementPerson.nullable(),
  decidedAt: Timestamp.nullable(),
  decisionNote: z.string().nullable(),
  retiredAt: Timestamp.nullable(),
}

export const RetirementPlan = z.strictObject({
  id: Id,
  version: Version,
  state: z.enum(['waiting', 'approved', 'retired']),
  ...Said,
  /** Who is touched, and how they are told. */
  touched: z.string(),
  told: z.string(),
  approver: RetirementPerson,
  /** The spec that holds the work of retiring it, and the impact report; null once it was deleted. */
  spec: z.strictObject({ id: Id, slug: z.string(), title: z.string() }).nullable(),
  /** For each part, the work item made for it; null while nobody made one, or it was deleted. */
  parts: z.array(z.strictObject({ part: z.enum(RETIREMENT_PARTS), item: WorkItemRefView.nullable() })),
})
export type RetirementPlan = z.infer<typeof RetirementPlan>

/** An earlier plan: refused, withdrawn, or the feature was brought back. */
export const RetirementEarlier = z.strictObject({
  id: Id,
  state: z.enum(['refused', 'withdrawn', 'brought_back']),
  ...Said,
  backBy: RetirementPerson.nullable(),
  backAt: Timestamp.nullable(),
  backReason: z.string().nullable(),
})
export type RetirementEarlier = z.infer<typeof RetirementEarlier>

export const FeatureRetirement = z.strictObject({
  /** The kill switch `specs.feature_retirement`. While it is off, a retired feature can still be brought back. */
  enabled: z.boolean(),
  feature: RetirementFeatureRef,
  /** May plan it, change and withdraw the plan, decide about open work and make the work items. */
  mayPlan: z.boolean(),
  /** The plan waits for the person's answer. `standsInFor`: they answer for somebody who is away. */
  mayDecide: z.boolean(),
  standsInFor: z.string().nullable(),
  mayBringBack: z.boolean(),
  /** The server's day: a plan is carried out on its day in UTC. */
  today: Day,
  /** Who can be chosen as the approver, by name; empty for whoever may not plan. */
  approvers: z.array(RetirementPerson),
  plan: RetirementPlan.nullable(),
  /** What the feature still has: before a plan is made, too. */
  specs: z.array(RetirementSpec).max(RETIREMENT_LIMITS.specsShown),
  code: z.array(RetirementCode).max(RETIREMENT_LIMITS.codeShown),
  /** Test cases that check nothing but retired features and this one, and are not Deprecated; null for whoever may not read test cases. */
  testCases: z.array(RetirementCase).max(RETIREMENT_LIMITS.casesShown).nullable(),
  /** May set them to Deprecated. */
  mayDeprecate: z.boolean(),
  counts: z.strictObject({ specs: z.number().int().min(0), code: z.number().int().min(0), testCases: z.number().int().min(0).nullable() }),
  earlier: z.array(RetirementEarlier).max(RETIREMENT_LIMITS.earlierShown),
})
export type FeatureRetirement = z.infer<typeof FeatureRetirement>

const Fields = {
  reason: text(RETIREMENT_LIMITS.reasonChars),
  /** Not in the past; today: as soon as it is approved. */
  retireOn: Day,
  /** Another live feature of the project; null: nothing. */
  replacedById: Id.nullable(),
  touched: text(RETIREMENT_LIMITS.touchedChars),
  told: text(RETIREMENT_LIMITS.toldChars),
  /** Somebody who may approve in the project. */
  approverId: Id,
}
export const PlanRetirementBody = z.strictObject(Fields)
export type PlanRetirementBody = z.infer<typeof PlanRetirementBody>

/** Another reason, day, feature or approver asks the approver again; who is touched and how they are told does not. */
export const ChangeRetirementBody = z
  .strictObject({ version: Version, ...Fields })
  .partial({ reason: true, retireOn: true, replacedById: true, touched: true, told: true, approverId: true })
  .refine((b) => Object.keys(b).some((k) => k !== 'version'), { message: 'names nothing to change' })
export type ChangeRetirementBody = z.infer<typeof ChangeRetirementBody>

export const DecideRetirementBody = z
  .strictObject({ version: Version, decision: z.enum(['approve', 'refuse']), note: text(RETIREMENT_LIMITS.noteChars).nullable().optional() })
  .refine((b) => b.decision === 'approve' || !!b.note, { message: 'says why it is refused', path: ['note'] })
export type DecideRetirementBody = z.infer<typeof DecideRetirementBody>

/** Null takes the answer back. */
export const DecideRetirementWorkBody = z.strictObject({
  kind: z.enum(['spec', 'work_item']),
  id: Id,
  decision: z.enum(RETIREMENT_WORK_DECISIONS).nullable(),
  note: text(RETIREMENT_LIMITS.noteChars).nullable().optional(),
  /** The `at` of the answer that the form was opened with; null: nobody had answered. */
  expectedUpdatedAt: OpenedAt,
})
export type DecideRetirementWorkBody = z.infer<typeof DecideRetirementWorkBody>

export const MakeRetirementItemsBody = z.strictObject({
  parts: z
    .array(z.enum(RETIREMENT_PARTS))
    .min(1)
    .max(RETIREMENT_PARTS.length)
    .refine((p) => new Set(p).size === p.length, { message: 'names one twice' }),
})
export type MakeRetirementItemsBody = z.infer<typeof MakeRetirementItemsBody>

export const BringFeatureBackBody = z.strictObject({ version: Version, reason: text(RETIREMENT_LIMITS.reasonChars) })
export type BringFeatureBackBody = z.infer<typeof BringFeatureBackBody>

const Params = z.strictObject({ orgId: Id, documentId: Id })
const RETIREMENT = '/api/v1/orgs/:orgId/documents/:documentId/retirement'
const session = { params: Params, auth: 'session', scope: 'org', response: FeatureRetirement } as const

export const SPECS_RETIREMENT_ROUTES = {
  'specs.retirement.get': defineRoute({ id: 'specs.retirement.get', method: 'GET', path: RETIREMENT, ...session }),
  'specs.retirement.plan': defineRoute({ id: 'specs.retirement.plan', method: 'POST', path: RETIREMENT, body: PlanRetirementBody, status: 201, idempotency: 'supported', ...session }),
  'specs.retirement.change': defineRoute({ id: 'specs.retirement.change', method: 'PATCH', path: RETIREMENT, body: ChangeRetirementBody, ...session }),
  'specs.retirement.withdraw': defineRoute({ id: 'specs.retirement.withdraw', method: 'POST', path: `${RETIREMENT}/withdraw`, body: z.strictObject({ version: Version }), ...session }),
  'specs.retirement.decide': defineRoute({ id: 'specs.retirement.decide', method: 'POST', path: `${RETIREMENT}/decision`, body: DecideRetirementBody, ...session }),
  'specs.retirement.decideWork': defineRoute({ id: 'specs.retirement.decideWork', method: 'PUT', path: `${RETIREMENT}/work`, body: DecideRetirementWorkBody, ...session }),
  'specs.retirement.makeItems': defineRoute({ id: 'specs.retirement.makeItems', method: 'POST', path: `${RETIREMENT}/work-items`, body: MakeRetirementItemsBody, ...session }),
  'specs.retirement.bringBack': defineRoute({ id: 'specs.retirement.bringBack', method: 'POST', path: `${RETIREMENT}/bring-back`, body: BringFeatureBackBody, ...session }),
} as const
