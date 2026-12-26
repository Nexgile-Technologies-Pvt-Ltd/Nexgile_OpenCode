/**
 * RPL-5: the plan for a switch-over from an old system to a new one, its rehearsals and its run
 * (`docs/specs/switch-over.md`; service: `apps/platform-api/src/specs/cutover`). Below `/orgs/:orgId/spec-projects/:projectId/cutover`:
 *
 * GET    /                              specs.cutover.list            specs.document.read
 * POST   /                              specs.cutover.create          specs.document.edit (201)
 * GET    /:planId                       specs.cutover.get             specs.document.read
 * PATCH  /:planId                       specs.cutover.update          specs.document.edit
 * DELETE /:planId                       specs.cutover.delete          specs.document.edit
 * POST   /:planId/steps                 specs.cutover.addStep         specs.document.edit (201)
 * PATCH  /:planId/steps/:stepId         specs.cutover.updateStep      specs.document.edit
 * DELETE /:planId/steps/:stepId         specs.cutover.deleteStep      specs.document.edit
 * POST   /:planId/proposal              specs.cutover.acceptProposal  specs.document.edit
 * DELETE /:planId/proposal              specs.cutover.dropProposal    specs.document.edit
 * POST   /:planId/runs                  specs.cutover.startRun        specs.document.edit (201)
 * GET    /:planId/runs/:runId           specs.cutover.run             specs.document.read
 * POST   /:planId/runs/:runId/entries   specs.cutover.act             specs.document.read, and the service's own rules
 *
 * Every change of a plan answers the whole plan, every entry of a run the whole run. Times of a plan are what the clock
 * says in its time zone (`2027-03-28T01:30`); `@nexgile/spec-model/cutover` works out when each step begins and ends, in
 * the web app and on the server alike. Times that happened are UTC.
 *
 * A run is a copy of the plan and a log. Pressing the same button twice, or two people at once, leaves one entry: the
 * second answer is the run as it is. Refusals are 409 `conflict` with `details.reason`, one of `CUTOVER_REFUSALS`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { TIME_ZONE_MAX, TimeZone } from './workspaces.ts'

export const CUTOVER_LIMITS = {
  /** Plans of one project (422 `limit_reached`, `cutover_plans`). */
  plans: 20,
  /** Steps of one plan (422 `limit_reached`, `cutover_steps`). */
  steps: 200,
  waitsFor: 50,
  conditions: 20,
  /** Runs of one plan, rehearsals included (422 `limit_reached`, `cutover_runs`). */
  runs: 50,
  /** Entries in the log of one run (422 `limit_reached`, `cutover_entries`); its last ones, which end it, are always taken. */
  entries: 2_000,
  /** The length of a step, and from the start to the end of the window. */
  stepMinutes: 7 * 24 * 60,
  windowDays: 31,
  nameChars: 200,
  textChars: 2_000,
  conditionChars: 300,
  contactsChars: 4_000,
  entryChars: 1_000,
  /** Steps of the agent's proposal. */
  proposedSteps: 100,
} as const

/** The same lists as `@nexgile/spec-model/cutover`. */
export const CUTOVER_KINDS = ['work', 'check', 'decision', 'no_return'] as const
export type CutoverKind = (typeof CUTOVER_KINDS)[number]
export const CUTOVER_ENTRIES = ['started', 'done', 'problem', 'solved', 'reopened', 'ticked', 'unticked', 'go', 'no_go', 'note', 'going_back', 'undone', 'finished', 'stopped'] as const
export type CutoverEntryKind = (typeof CUTOVER_ENTRIES)[number]
export const CUTOVER_RUN_KINDS = ['rehearsal', 'real'] as const
export type CutoverRunKind = (typeof CUTOVER_RUN_KINDS)[number]
export const CUTOVER_OUTCOMES = ['done', 'went_back', 'stopped'] as const
export type CutoverOutcome = (typeof CUTOVER_OUTCOMES)[number]

/** `details.reason` of the 409s of these routes. */
export const CUTOVER_REFUSALS = [
  /** The steps would wait for each other in a circle (`details.steps`). */
  'cutover_circle',
  /** The plan was run for real: its record stays, and the plan with it. */
  'cutover_has_record',
  'cutover_no_steps',
  /** A decision has nobody with an account to take it (`details.steps`). */
  'cutover_no_decider',
  /** A run of the plan is going on (`details.runId`). */
  'cutover_running',
  'cutover_ended',
  /** The step waits for others that are not over (`details.steps`): it begins only with an exception. */
  'cutover_waits',
  /** It waits for a decision that is not taken, or was no: no exception helps (`details.steps`). */
  'cutover_not_decided',
  /** Conditions of the decision are not ticked (`details.conditions`). */
  'cutover_conditions',
  /** The run is past the point of no return (`details.steps`). */
  'cutover_passed',
  /** The run is going back: no step begins or ends any more. */
  'cutover_going_back',
  /** Steps are not over, or not taken back (`details.steps`). */
  'cutover_not_done',
  /** What the button does does not fit where the step stands. */
  'cutover_state',
  /** A step that waits for it has begun, so it cannot be opened again (`details.steps`). */
  'cutover_later_begun',
  /** The proposal was answered, or there is a newer one. */
  'cutover_proposal_gone',
] as const
export type CutoverRefusal = (typeof CUTOVER_REFUSALS)[number]

/** What the activity and the audit log say about a change of a plan (`specs.cutover.changed`). */
export const CUTOVER_CHANGES = ['created', 'updated', 'deleted', 'step_added', 'step_changed', 'step_deleted', 'proposed', 'proposal_accepted', 'proposal_refused'] as const
export type CutoverChange = (typeof CUTOVER_CHANGES)[number]

const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
// eslint-disable-next-line no-control-regex
const TEXT_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
// a rule and not a pattern: the agent's tool lists its input as JSON Schema, whose patterns know no `\p`
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => NO_CONTROLS.test(v), { message: 'must not contain control characters' })
    .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !TEXT_CONTROLS.test(v), { message: 'must not contain control characters' })
    .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const Name = line(CUTOVER_LIMITS.nameChars)
const Words = text(CUTOVER_LIMITS.textChars).nullable()
const Version = z.number().int().min(1)
/** What a clock says: a day and a time to the minute, from 2000 to 2100, so that a mistyped year is seen. */
const LOCAL = /^20\d\d-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/
const isLocal = (v: string) => {
  if (!LOCAL.test(v)) return false
  const at = Date.parse(`${v}:00Z`)
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(v)
}
export const CutoverLocalTime = z.string().refine(isLocal, { message: 'must be a day and a time such as 2027-03-28T01:30, between 2000 and 2099' })
const Minutes = z.number().int().min(0).max(CUTOVER_LIMITS.stepMinutes)
const once = (ids: readonly string[]) => new Set(ids.map((i) => i.toLowerCase())).size === ids.length
const WaitsFor = z.array(Id).max(CUTOVER_LIMITS.waitsFor).refine(once, { message: 'names one twice' })
const Conditions = z.array(line(CUTOVER_LIMITS.conditionChars)).max(CUTOVER_LIMITS.conditions)

/** Somebody with an account, or a name the team typed. A deleted account has neither. */
export const CutoverPerson = z.strictObject({ userId: Id.nullable(), name: z.string().nullable() })
export type CutoverPerson = z.infer<typeof CutoverPerson>
const NamedPerson = z.union([z.strictObject({ userId: Id }), z.strictObject({ name: Name })]).nullable()

export const CutoverStep = z.strictObject({
  id: Id,
  version: Version,
  kind: z.enum(CUTOVER_KINDS),
  name: z.string().max(CUTOVER_LIMITS.nameChars),
  owner: CutoverPerson.nullable(),
  deputy: CutoverPerson.nullable(),
  /** The earliest it may begin; null: as soon as what it waits for is over. */
  startsAt: z.string().nullable(),
  minutes: Minutes,
  waitsFor: z.array(Id).max(CUTOVER_LIMITS.waitsFor),
  /** How to check that it is done, and how to undo it. */
  check: z.string().nullable(),
  undo: z.string().nullable(),
  /** What must be true for a decision to go on. */
  conditions: z.array(z.string()).max(CUTOVER_LIMITS.conditions),
})
export type CutoverStep = z.infer<typeof CutoverStep>

const PlanFields = {
  name: z.string().max(CUTOVER_LIMITS.nameChars),
  timeZone: z.string().max(TIME_ZONE_MAX),
  /** The window: from its start to its end. */
  startsAt: z.string(),
  endsAt: z.string(),
}

export const CutoverRunSummary = z.strictObject({
  id: Id,
  kind: z.enum(CUTOVER_RUN_KINDS),
  startedAt: Timestamp,
  endedAt: Timestamp.nullable(),
  outcome: z.enum(CUTOVER_OUTCOMES).nullable(),
  /** Minutes behind the plan when it ended; less than none: ahead of it. */
  behind: z.number().int().nullable(),
})
export type CutoverRunSummary = z.infer<typeof CutoverRunSummary>

export const CutoverPlanSummary = z.strictObject({ id: Id, ...PlanFields, steps: z.number().int().min(0), running: CutoverRunSummary.nullable() })
export type CutoverPlanSummary = z.infer<typeof CutoverPlanSummary>

const ParityLink = z.strictObject({ id: Id, name: z.string() })
export const CutoverPlanList = z.strictObject({
  /** The kill switch `specs.cutover`. */
  enabled: z.boolean(),
  mayEdit: z.boolean(),
  items: z.array(CutoverPlanSummary).max(CUTOVER_LIMITS.plans),
  /** The project's parity plans, one of which a plan can belong to. */
  parityPlans: z.array(ParityLink),
})
export type CutoverPlanList = z.infer<typeof CutoverPlanList>

/** A step the agent proposes; `waitsFor` counts the proposal's own steps from 1, `waitsForPlan` holds steps that the plan has already. */
export const CutoverProposedStep = z.strictObject({
  name: Name,
  kind: z.enum(CUTOVER_KINDS).default('work'),
  minutes: Minutes,
  waitsFor: z.array(z.number().int().min(1).max(CUTOVER_LIMITS.proposedSteps)).max(CUTOVER_LIMITS.waitsFor).default([]),
  owner: Name.optional(),
  check: text(CUTOVER_LIMITS.textChars).optional(),
  undo: text(CUTOVER_LIMITS.textChars).optional(),
  conditions: Conditions.default([]),
  waitsForPlan: z.array(Id).max(CUTOVER_LIMITS.waitsFor).optional(),
})
export type CutoverProposedStep = z.infer<typeof CutoverProposedStep>
/** The same as the agent sends it: it knows the steps of the plan by their numbers. */
export const CutoverStepToPropose = CutoverProposedStep.extend({
  waitsForPlan: z.array(z.number().int().min(1).max(CUTOVER_LIMITS.steps)).max(CUTOVER_LIMITS.waitsFor).optional(),
})
export type CutoverStepToPropose = z.infer<typeof CutoverStepToPropose>

export const CutoverPlan = z.strictObject({
  id: Id,
  version: Version,
  ...PlanFields,
  /** How to reach the people of the night, as the team typed it. */
  contacts: z.string().nullable(),
  parityPlan: ParityLink.nullable(),
  enabled: z.boolean(),
  mayEdit: z.boolean(),
  steps: z.array(CutoverStep).max(CUTOVER_LIMITS.steps),
  /** What the agent proposes and nobody answered. */
  proposal: z.strictObject({ id: Id, at: Timestamp, steps: z.array(CutoverProposedStep).min(1).max(CUTOVER_LIMITS.proposedSteps) }).nullable(),
  /** The newest first. */
  runs: z.array(CutoverRunSummary).max(CUTOVER_LIMITS.runs),
})
export type CutoverPlan = z.infer<typeof CutoverPlan>

export const CutoverEntry = z.strictObject({
  /** Its place in the log, from 1. */
  n: z.number().int().min(1),
  at: Timestamp,
  by: CutoverPerson,
  kind: z.enum(CUTOVER_ENTRIES),
  stepId: Id.nullable(),
  /** The condition that was ticked, by its place in the step. */
  condition: z.number().int().min(0).nullable(),
  /** Why, or what happened. With `started`: the exception it began with. */
  text: z.string().nullable(),
  /** With `started`: the steps it waited for that were not over. */
  open: z.array(Id),
})
export type CutoverEntry = z.infer<typeof CutoverEntry>

export const CutoverRun = z.strictObject({
  id: Id,
  planId: Id,
  kind: z.enum(CUTOVER_RUN_KINDS),
  /** The plan as it was when the run began. */
  plan: z.strictObject({ ...PlanFields, contacts: z.string().nullable(), steps: z.array(CutoverStep).max(CUTOVER_LIMITS.steps) }),
  startedAt: Timestamp,
  startedBy: CutoverPerson,
  endedAt: Timestamp.nullable(),
  outcome: z.enum(CUTOVER_OUTCOMES).nullable(),
  entries: z.array(CutoverEntry),
  /** The server's clock when it answered. */
  now: Timestamp,
  enabled: z.boolean(),
  /** May press every button but a decision's; else only those of the steps in `mine`. */
  mayRun: z.boolean(),
  /** The steps that name the person as owner or deputy. */
  mine: z.array(Id),
  /** The record of a real run, as a document of the project that nobody can change. */
  document: z.strictObject({ id: Id, name: z.string(), title: z.string() }).nullable(),
})
export type CutoverRun = z.infer<typeof CutoverRun>

const inOrder = (b: { startsAt?: string | undefined; endsAt?: string | undefined }) => b.startsAt === undefined || b.endsAt === undefined || b.startsAt < b.endsAt
const short = (b: { startsAt?: string | undefined; endsAt?: string | undefined }) =>
  b.startsAt === undefined || b.endsAt === undefined || !isLocal(b.startsAt) || !isLocal(b.endsAt) || Date.parse(`${b.endsAt}:00Z`) - Date.parse(`${b.startsAt}:00Z`) <= CUTOVER_LIMITS.windowDays * 86_400_000

export const CreateCutoverPlanBody = z
  .strictObject({ name: Name, timeZone: TimeZone, startsAt: CutoverLocalTime, endsAt: CutoverLocalTime, contacts: text(CUTOVER_LIMITS.contactsChars).nullable().optional(), parityPlanId: Id.nullable().optional() })
  .refine(inOrder, { path: ['endsAt'], message: 'must be after the start' })
  .refine(short, { path: ['endsAt'], message: `must be at most ${CUTOVER_LIMITS.windowDays} days after the start` })
export type CreateCutoverPlanBody = z.infer<typeof CreateCutoverPlanBody>

export const UpdateCutoverPlanBody = z
  .strictObject({
    version: Version,
    name: Name.optional(),
    timeZone: TimeZone.optional(),
    /** Both together: a window is moved as one. */
    startsAt: CutoverLocalTime.optional(),
    endsAt: CutoverLocalTime.optional(),
    /** The steps' own starts move with the window's start. */
    moveSteps: z.boolean().optional(),
    contacts: text(CUTOVER_LIMITS.contactsChars).nullable().optional(),
    parityPlanId: Id.nullable().optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== 'version' && k !== 'moveSteps'), { message: 'names nothing to change' })
  .refine((b) => (b.startsAt === undefined) === (b.endsAt === undefined), { path: ['endsAt'], message: 'is needed with the start' })
  .refine(inOrder, { path: ['endsAt'], message: 'must be after the start' })
  .refine(short, { path: ['endsAt'], message: `must be at most ${CUTOVER_LIMITS.windowDays} days after the start` })
export type UpdateCutoverPlanBody = z.infer<typeof UpdateCutoverPlanBody>

const StepFields = {
  owner: NamedPerson.optional(),
  deputy: NamedPerson.optional(),
  startsAt: CutoverLocalTime.nullable().optional(),
  waitsFor: WaitsFor.optional(),
  check: Words.optional(),
  undo: Words.optional(),
  conditions: Conditions.optional(),
  /** The step it comes after in the list; null: it is the first. Absent: a new one is the last. */
  after: Id.nullable().optional(),
}
export const AddCutoverStepBody = z.strictObject({ kind: z.enum(CUTOVER_KINDS), name: Name, minutes: Minutes, ...StepFields })
export type AddCutoverStepBody = z.infer<typeof AddCutoverStepBody>
export const UpdateCutoverStepBody = z
  .strictObject({ version: Version, kind: z.enum(CUTOVER_KINDS).optional(), name: Name.optional(), minutes: Minutes.optional(), ...StepFields })
  .refine((b) => Object.keys(b).some((k) => k !== 'version'), { message: 'names nothing to change' })
export type UpdateCutoverStepBody = z.infer<typeof UpdateCutoverStepBody>

/** Absent `steps`: all of them. A step that waits for one that is left out waits for what that one waits for. */
export const AcceptCutoverProposalBody = z.strictObject({
  proposalId: Id,
  steps: z
    .array(z.number().int().min(1).max(CUTOVER_LIMITS.proposedSteps))
    .min(1)
    .max(CUTOVER_LIMITS.proposedSteps)
    .refine((n) => new Set(n).size === n.length, { message: 'names one twice' })
    .optional(),
})
export type AcceptCutoverProposalBody = z.infer<typeof AcceptCutoverProposalBody>

/** The proposal that is refused; a newer one stays. */
export const DropCutoverProposalQuery = z.strictObject({ proposalId: Id })

export const StartCutoverRunBody = z.strictObject({ kind: z.enum(CUTOVER_RUN_KINDS) })
export type StartCutoverRunBody = z.infer<typeof StartCutoverRunBody>

const Why = text(CUTOVER_LIMITS.entryChars)
const ofStep = <A extends string, S extends z.core.$ZodLooseShape>(action: A, more: S) => z.strictObject({ action: z.literal(action), stepId: Id, ...more })
export const CutoverActionBody = z.discriminatedUnion('action', [
  /** `exception`: why it begins although what it waits for is not over. */
  ofStep('start', { exception: Why.optional() }),
  ofStep('done', {}),
  ofStep('problem', { text: Why }),
  ofStep('solved', { text: Why.optional() }),
  /** One state back from the one the person sees, for a button pressed by mistake; a decision is taken again. */
  ofStep('reopen', { from: z.enum(['running', 'problem', 'done', 'no_go']) }),
  ofStep('tick', { condition: z.number().int().min(0).max(CUTOVER_LIMITS.conditions - 1), on: z.boolean() }),
  ofStep('decide', { go: z.boolean(), text: Why.optional() }),
  z.strictObject({ action: z.literal('note'), stepId: Id.optional(), text: Why }),
  z.strictObject({ action: z.literal('go_back'), text: Why }),
  ofStep('undone', {}),
  /** Every step is over, or taken back. */
  z.strictObject({ action: z.literal('finish') }),
  /** Ends the run before that, and says why. */
  z.strictObject({ action: z.literal('stop'), text: Why }),
])
export type CutoverActionBody = z.infer<typeof CutoverActionBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const PlanParams = ProjectParams.extend({ planId: Id })
const StepParams = PlanParams.extend({ stepId: Id })
const RunParams = PlanParams.extend({ runId: Id })
const PLANS = '/api/v1/orgs/:orgId/spec-projects/:projectId/cutover'
const PLAN = `${PLANS}/:planId` as const
const STEP = `${PLAN}/steps/:stepId` as const
const RUN = `${PLAN}/runs/:runId` as const
const session = { auth: 'session', scope: 'org' } as const
const creates = { status: 201, idempotency: 'supported', ...session } as const

export const SPECS_CUTOVER_ROUTES = {
  'specs.cutover.list': defineRoute({ id: 'specs.cutover.list', method: 'GET', path: PLANS, params: ProjectParams, response: CutoverPlanList, ...session }),
  'specs.cutover.create': defineRoute({ id: 'specs.cutover.create', method: 'POST', path: PLANS, params: ProjectParams, body: CreateCutoverPlanBody, response: CutoverPlan, ...creates }),
  'specs.cutover.get': defineRoute({ id: 'specs.cutover.get', method: 'GET', path: PLAN, params: PlanParams, response: CutoverPlan, ...session }),
  'specs.cutover.update': defineRoute({ id: 'specs.cutover.update', method: 'PATCH', path: PLAN, params: PlanParams, body: UpdateCutoverPlanBody, response: CutoverPlan, ...session }),
  'specs.cutover.delete': defineRoute({ id: 'specs.cutover.delete', method: 'DELETE', path: PLAN, params: PlanParams, response: z.undefined(), status: 204, ...session }),
  'specs.cutover.addStep': defineRoute({ id: 'specs.cutover.addStep', method: 'POST', path: `${PLAN}/steps`, params: PlanParams, body: AddCutoverStepBody, response: CutoverPlan, ...creates }),
  'specs.cutover.updateStep': defineRoute({ id: 'specs.cutover.updateStep', method: 'PATCH', path: STEP, params: StepParams, body: UpdateCutoverStepBody, response: CutoverPlan, ...session }),
  'specs.cutover.deleteStep': defineRoute({ id: 'specs.cutover.deleteStep', method: 'DELETE', path: STEP, params: StepParams, response: CutoverPlan, ...session }),
  'specs.cutover.acceptProposal': defineRoute({ id: 'specs.cutover.acceptProposal', method: 'POST', path: `${PLAN}/proposal`, params: PlanParams, body: AcceptCutoverProposalBody, response: CutoverPlan, ...session }),
  'specs.cutover.dropProposal': defineRoute({ id: 'specs.cutover.dropProposal', method: 'DELETE', path: `${PLAN}/proposal`, params: PlanParams, query: DropCutoverProposalQuery, response: CutoverPlan, ...session }),
  'specs.cutover.startRun': defineRoute({ id: 'specs.cutover.startRun', method: 'POST', path: `${PLAN}/runs`, params: PlanParams, body: StartCutoverRunBody, response: CutoverRun, ...creates }),
  'specs.cutover.run': defineRoute({ id: 'specs.cutover.run', method: 'GET', path: RUN, params: RunParams, response: CutoverRun, ...session }),
  'specs.cutover.act': defineRoute({ id: 'specs.cutover.act', method: 'POST', path: `${RUN}/entries`, params: RunParams, body: CutoverActionBody, response: CutoverRun, ...session }),
} as const
