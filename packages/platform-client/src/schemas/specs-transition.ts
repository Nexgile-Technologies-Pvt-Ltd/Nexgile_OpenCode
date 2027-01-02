/**
 * RPL-3: the transition steps of a parity plan (docs/specs/transition.md). While the old and the new system run side by
 * side, each step says where people use each feature, and which system owns each kind of record and what the other one
 * gets of it.
 *
 * Under /api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/transition:
 *
 * GET    (nothing more)          specs.transition.get           specs.document.read
 * POST   /steps                  specs.transition.addStep       specs.document.edit (201)
 * PATCH  /steps/:stepId          specs.transition.updateStep    specs.document.edit
 * DELETE /steps/:stepId          specs.transition.deleteStep    specs.document.edit
 * PUT    /steps/:stepId/cells    specs.transition.set           specs.document.edit
 * POST   /steps/:stepId/spec     specs.transition.makeSpec      specs.spec.create (201)
 * POST   /records                specs.transition.addRecord     specs.document.edit (201)
 * PATCH  /records/:recordId      specs.transition.updateRecord  specs.document.edit
 * DELETE /records/:recordId      specs.transition.deleteRecord  specs.document.edit
 *
 * Every answer is the whole table (`Transition`). A step holds only what changes with it: what it does not say is as in
 * the step before it, and before the first one the old system has everything. `featureThrough`, `recordThrough` and
 * `transitionFindings` of `@nexgile/spec-model/transition` work out the rest, in the web app and on the server alike.
 *
 * A step moved to another day asks what the later steps do: without `later` the answer is 409 `transition_later_steps`
 * (`details.steps`, `details.days`) and nothing changed.
 *
 * RPL-7: a step can name the places it is for (a wave of a rollout). Once it is over, the page of the places proposes what that
 * means for the state of its features there (`specs.places.answerStep`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls } from './common.ts'
import { PARITY_STATES } from './specs-parity.ts'
import { Place, PLACE_LIMITS } from './specs-places.ts'

export const TRANSITION_LIMITS = {
  /** Steps of one plan (422 `limit_reached`, `transition_steps`). */
  steps: 30,
  /** Kinds of record of one plan (422 `limit_reached`, `transition_records`). */
  records: 100,
  /** Features that change one kind of record, and features or records set in one request. */
  perRequest: 500,
  /** Features one step says something about (422 `limit_reached`, `transition_features_per_step`). */
  featuresPerStep: 5_000,
  /** Features of the old system the table lists, in the order of their tree; the plan has the rest. */
  featuresListed: 2_000,
  nameChars: 200,
  textChars: 2_000,
  groupsChars: 200,
  delayChars: 200,
  conflictChars: 1_000,
} as const

/** The same lists as `@nexgile/spec-model/transition`. */
export const TRANSITION_USES = ['old', 'new', 'both', 'off'] as const
export type TransitionUse = (typeof TRANSITION_USES)[number]
export const TRANSITION_OWNERS = ['old', 'new', 'both'] as const
export type TransitionOwner = (typeof TRANSITION_OWNERS)[number]
export const TRANSITION_SHARES = ['none', 'reads', 'copies', 'copies_back', 'both_ways'] as const
export type TransitionShare = (typeof TRANSITION_SHARES)[number]
/** What can be wrong with a step: the kinds of `transitionFindings`. */
export const TRANSITION_PROBLEMS = ['two_owners', 'no_copy_back', 'copy_unclear', 'no_way_back', 'out_of_order'] as const

/** What the activity and the audit log say about a change (`specs.transition.changed`). */
export const TRANSITION_CHANGES = ['step_added', 'step_changed', 'step_deleted', 'set', 'record_added', 'record_changed', 'record_deleted', 'spec_made'] as const
export type TransitionChange = (typeof TRANSITION_CHANGES)[number]

const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
// eslint-disable-next-line no-control-regex
const TEXT_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
const line = (max: number) => z.string().trim().min(1).max(max).regex(NO_CONTROLS, { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !TEXT_CONTROLS.test(v), { message: 'must not contain control characters' })
    .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const Name = line(TRANSITION_LIMITS.nameChars)
const Words = text(TRANSITION_LIMITS.textChars).nullable()
/** From 2000 to 2100, so that a mistyped year is seen. */
const Day = z.iso.date().refine((d) => d >= '2000-01-01' && d < '2100-01-01', { message: 'must be between 2000 and 2099' })
const Version = z.number().int().min(1)

const FeatureRule = z.strictObject({ use: z.enum(TRANSITION_USES), groups: z.string().max(TRANSITION_LIMITS.groupsChars).nullable() })
const RecordRule = z.strictObject({
  owner: z.enum(TRANSITION_OWNERS),
  share: z.enum(TRANSITION_SHARES),
  delay: z.string().max(TRANSITION_LIMITS.delayChars).nullable(),
  conflict: z.string().max(TRANSITION_LIMITS.conflictChars).nullable(),
})

export const TransitionStep = z.strictObject({
  id: Id,
  version: Version,
  name: z.string().max(TRANSITION_LIMITS.nameChars),
  plannedOn: z.iso.date().nullable(),
  /** The day it really happened. The last step that has one is how things stand today. */
  doneOn: z.iso.date().nullable(),
  /** What must hold before it begins, and before it is over. */
  entry: z.string().nullable(),
  exit: z.string().nullable(),
  wayBack: z.string().nullable(),
  /** What changes with this step, by the id of the feature's item. */
  features: z.array(FeatureRule.extend({ itemId: Id })),
  records: z.array(RecordRule.extend({ recordId: Id })),
  /** The places it is for, of `Transition.places`; none: the step is not about places (RPL-7). */
  places: z.array(Id).max(PLACE_LIMITS.places),
  /** What a person said about the states in its places once it was over; null: nothing yet. */
  placesAnswer: z.enum(['set', 'left']).nullable(),
  /** The spec made from its rules for copying, while it exists. */
  spec: z.strictObject({ id: Id, slug: z.string(), name: z.string() }).nullable(),
})
export type TransitionStep = z.infer<typeof TransitionStep>

export const TransitionRecord = z.strictObject({
  id: Id,
  version: Version,
  name: z.string().max(TRANSITION_LIMITS.nameChars),
  /** The items of the features that change records of this kind. */
  features: z.array(Id).max(TRANSITION_LIMITS.perRequest),
})
export type TransitionRecord = z.infer<typeof TransitionRecord>

/** A feature of the old system, as the plan names it. */
export const TransitionFeature = z.strictObject({
  itemId: Id,
  name: z.string().max(300),
  /** Its level in its tree, 1 at the top. */
  depth: z.number().int().min(1).max(50),
  state: z.enum(PARITY_STATES),
  /** No longer on the old side; it stays in the table while a step or a record names it. */
  gone: z.boolean(),
})
export type TransitionFeature = z.infer<typeof TransitionFeature>

export const Transition = z.strictObject({
  planId: Id,
  /** The kill switch `specs.transition`. */
  enabled: z.boolean(),
  mayEdit: z.boolean(),
  mayMakeSpec: z.boolean(),
  steps: z.array(TransitionStep).max(TRANSITION_LIMITS.steps),
  records: z.array(TransitionRecord).max(TRANSITION_LIMITS.records),
  features: z.array(TransitionFeature).max(TRANSITION_LIMITS.featuresListed),
  /** Features past the limit of the table. */
  featuresLeftOut: z.number().int().min(0),
  /** The places of the project a step can name (RPL-7). `named`: false for somebody without a role of their own on the project. */
  places: z.strictObject({ enabled: z.boolean(), named: z.boolean(), word: z.string().max(PLACE_LIMITS.wordChars).nullable(), list: z.array(Place).max(PLACE_LIMITS.places) }),
})
export type Transition = z.infer<typeof Transition>

/** None, or places of the project. */
const StepPlaces = z
  .array(Id)
  .max(PLACE_LIMITS.places)
  .refine((ids) => new Set(ids.map((i) => i.toLowerCase())).size === ids.length, { message: 'names one twice' })

export const AddTransitionStepBody = z.strictObject({
  name: Name,
  plannedOn: Day.nullable().optional(),
  entry: Words.optional(),
  exit: Words.optional(),
  wayBack: Words.optional(),
  places: StepPlaces.optional(),
  /** The step it comes after; null: it is the first. Absent: it is the last. */
  after: Id.nullable().optional(),
})
export type AddTransitionStepBody = z.infer<typeof AddTransitionStepBody>

export const TRANSITION_LATER = ['move', 'keep'] as const
export const UpdateTransitionStepBody = z
  .strictObject({
    version: Version,
    name: Name.optional(),
    plannedOn: Day.nullable().optional(),
    doneOn: Day.nullable().optional(),
    entry: Words.optional(),
    exit: Words.optional(),
    wayBack: Words.optional(),
    places: StepPlaces.optional(),
    after: Id.nullable().optional(),
    /** What the steps after it do when its planned date moves: by the same days (`move`), or nothing (`keep`). */
    later: z.enum(TRANSITION_LATER).optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== 'version' && k !== 'later'), { message: 'names nothing to change' })
export type UpdateTransitionStepBody = z.infer<typeof UpdateTransitionStepBody>

const Ids = z
  .array(Id)
  .min(1)
  .max(TRANSITION_LIMITS.perRequest)
  .refine((ids) => new Set(ids.map((i) => i.toLowerCase())).size === ids.length, { message: 'names one twice' })

/** `use: null` and `rule: null` take back what the step says, so that it is as in the step before. */
export const SetTransitionBody = z
  .strictObject({
    features: z
      .strictObject({ items: Ids, use: z.enum(TRANSITION_USES).nullable(), groups: line(TRANSITION_LIMITS.groupsChars).optional(),
        /** What the step itself said of them as the form was opened; one that is not there: nothing. 409 `version_conflict` when it says something else by now. */
        was: z.array(z.strictObject({ itemId: Id, use: z.enum(TRANSITION_USES), groups: z.string().max(10_000).nullable() })).max(TRANSITION_LIMITS.perRequest).optional(),
      })
      .refine((b) => (b.use === 'both') === (b.groups !== undefined), { path: ['groups'], message: 'is needed for a feature that is used in both systems, and only then' })
      .optional(),
    records: z
      .strictObject({
        ids: Ids,
        rule: z
          .strictObject({
            owner: z.enum(TRANSITION_OWNERS),
            share: z.enum(TRANSITION_SHARES),
            delay: line(TRANSITION_LIMITS.delayChars).nullable().optional(),
            conflict: text(TRANSITION_LIMITS.conflictChars).nullable().optional(),
          })
          .refine((r) => r.owner !== 'both' || r.share === 'none' || r.share === 'both_ways', { path: ['share'], message: 'has no direction when both systems own the records' })
          .nullable(),
        /** The step's own rule as the form was opened with it, null for none: 409 `version_conflict` when it is another one by now. */
        was: RecordRule.nullable().optional(),
      })
      .optional(),
  })
  .refine((b) => b.features !== undefined || b.records !== undefined, { message: 'names nothing to change' })
export type SetTransitionBody = z.infer<typeof SetTransitionBody>

const RecordFeatures = z
  .array(Id)
  .max(TRANSITION_LIMITS.perRequest)
  .refine((ids) => new Set(ids.map((i) => i.toLowerCase())).size === ids.length, { message: 'names one twice' })
export const AddTransitionRecordBody = z.strictObject({ name: Name, features: RecordFeatures.optional() })
export type AddTransitionRecordBody = z.infer<typeof AddTransitionRecordBody>
export const UpdateTransitionRecordBody = z
  .strictObject({ version: Version, name: Name.optional(), features: RecordFeatures.optional() })
  .refine((b) => b.name !== undefined || b.features !== undefined, { message: 'names nothing to change' })
export type UpdateTransitionRecordBody = z.infer<typeof UpdateTransitionRecordBody>

const PlanParams = z.strictObject({ orgId: Id, projectId: Id, planId: Id })
const StepParams = PlanParams.extend({ stepId: Id })
const RecordParams = PlanParams.extend({ recordId: Id })
const TABLE = '/api/v1/orgs/:orgId/spec-projects/:projectId/parity/:planId/transition'
const STEP = `${TABLE}/steps/:stepId` as const
const RECORD = `${TABLE}/records/:recordId` as const
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_TRANSITION_ROUTES = {
  'specs.transition.get': defineRoute({ id: 'specs.transition.get', method: 'GET', path: TABLE, params: PlanParams, response: Transition, ...session }),
  'specs.transition.addStep': defineRoute({ id: 'specs.transition.addStep', method: 'POST', path: `${TABLE}/steps`, params: PlanParams, body: AddTransitionStepBody, response: Transition, status: 201, idempotency: 'supported', ...session }),
  'specs.transition.updateStep': defineRoute({ id: 'specs.transition.updateStep', method: 'PATCH', path: STEP, params: StepParams, body: UpdateTransitionStepBody, response: Transition, ...session }),
  'specs.transition.deleteStep': defineRoute({ id: 'specs.transition.deleteStep', method: 'DELETE', path: STEP, params: StepParams, response: Transition, ...session }),
  'specs.transition.set': defineRoute({ id: 'specs.transition.set', method: 'PUT', path: `${STEP}/cells`, params: StepParams, body: SetTransitionBody, response: Transition, ...session }),
  'specs.transition.makeSpec': defineRoute({ id: 'specs.transition.makeSpec', method: 'POST', path: `${STEP}/spec`, params: StepParams, body: z.strictObject({}), response: Transition, status: 201, idempotency: 'supported', ...session }),
  'specs.transition.addRecord': defineRoute({ id: 'specs.transition.addRecord', method: 'POST', path: `${TABLE}/records`, params: PlanParams, body: AddTransitionRecordBody, response: Transition, status: 201, idempotency: 'supported', ...session }),
  'specs.transition.updateRecord': defineRoute({ id: 'specs.transition.updateRecord', method: 'PATCH', path: RECORD, params: RecordParams, body: UpdateTransitionRecordBody, response: Transition, ...session }),
  'specs.transition.deleteRecord': defineRoute({ id: 'specs.transition.deleteRecord', method: 'DELETE', path: RECORD, params: RecordParams, response: Transition, ...session }),
} as const
