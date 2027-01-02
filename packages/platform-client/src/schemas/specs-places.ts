/**
 * RPL-7: where each feature of a project is live (docs/specs/places.md): its places (countries, customers or sites, in
 * groups), and the state of each feature in each of them.
 *
 * Under /api/v1/orgs/:orgId/spec-projects/:projectId/places:
 *
 * GET    (nothing more)              specs.places.get         specs.document.read
 * POST   (nothing more)              specs.places.add         specs.document.edit (201)
 * PATCH  (nothing more)              specs.places.change      specs.document.edit   what they are called, and the group of several
 * PATCH  /:placeId                   specs.places.rename      specs.document.edit
 * DELETE /:placeId                   specs.places.delete      specs.document.edit
 * PUT    /states                     specs.places.set         specs.document.edit   one state for features times places
 * POST   /changes/:changeId/undo     specs.places.undo        specs.document.edit
 * POST   /steps/:stepId              specs.places.answerStep  specs.document.edit   what a transition step that is over means
 * GET    /export.csv?names=          specs.places.export      specs.document.read
 *
 * GET /api/v1/orgs/:orgId/documents/:documentId/places   specs.places.ofFeature   specs.document.read
 *
 * The names of the places can be those of customers. Only people with a role of their own on the project see them (its
 * members, and the organisation's owners and admins): for somebody who reads the project because it is open to the whole
 * organisation, `named` is false and every `name` and `group` is null. The export holds them only with `names=true`.
 *
 * A state nobody set is `not_yet`: the answers name only the others.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, SpreadsheetQuery, Timestamp } from './common.ts'
import { SPEC_FEATURE_LIMITS } from './limits-and-names.ts'
import { SPEC_PROJECT_KEY_PATTERN } from './specs.ts'
import { FEATURE_TREE_MAX_DEPTH } from './specs-features.ts'
import { PARITY_STATES } from './specs-parity.ts'

export const PLACE_LIMITS = {
  /** Places of one project (422 `limit_reached`, `places`). */
  places: 300,
  nameChars: 200,
  groupChars: 100,
  /** What the places are called: "countries". */
  wordChars: 40,
  /** Features one request sets: all of a project. */
  features: SPEC_FEATURE_LIMITS.perProject * 2,
  /** The latest changes of a project that are kept, and can be taken back. */
  changes: 100,
  /** Those the page lists. */
  changesListed: 20,
  /** The features of old systems one feature names. */
  old: 50,
} as const

/** The same list as `@nexgile/spec-model/places`. */
export const PLACE_STATES = ['not_yet', 'pilot', 'live', 'off', 'not_planned'] as const
export type PlaceState = (typeof PLACE_STATES)[number]
const Stored = z.enum(PLACE_STATES).exclude(['not_yet'])

/** What the activity and the audit log say about a change (`specs.places.changed`). */
export const PLACE_CHANGES = ['added', 'renamed', 'grouped', 'called', 'deleted', 'set', 'undone', 'step_set', 'step_left'] as const
export type PlaceChangeKind = (typeof PLACE_CHANGES)[number]

/** Why a change is refused (409 `conflict`, `details.reason`). */
export const PLACE_REFUSALS = ['place_exists', 'places_undone', 'places_step_answered'] as const
export type PlaceRefusal = (typeof PLACE_REFUSALS)[number]

const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
const line = (max: number) => z.string().trim().min(1).max(max).regex(NO_CONTROLS, { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const Name = line(PLACE_LIMITS.nameChars)
const Group = line(PLACE_LIMITS.groupChars)
/** From 2000 to 2100, so that a mistyped year is seen. */
const Day = z.iso.date().refine((d) => d >= '2000-01-01' && d < '2100-01-01', { message: 'must be between 2000 and 2099' })
const ids = (max: number) =>
  z
    .array(Id)
    .min(1)
    .max(max)
    .refine((list) => new Set(list.map((i) => i.toLowerCase())).size === list.length, { message: 'names one twice' })

export const Place = z.strictObject({
  id: Id,
  /** Null for somebody without a role of their own on the project (`named`). */
  name: z.string().max(PLACE_LIMITS.nameChars).nullable(),
  group: z.string().max(PLACE_LIMITS.groupChars).nullable(),
})
export type Place = z.infer<typeof Place>

/** One state of a feature with the places that have it, by their index in `places`. */
export const PlaceFeatureState = z.strictObject({ state: Stored, since: z.iso.date().nullable(), places: z.array(z.number().int().min(0).max(PLACE_LIMITS.places - 1)).min(1).max(PLACE_LIMITS.places) })
export const PlaceFeature = z.strictObject({
  /** The feature document. */
  id: Id,
  name: z.string().max(64),
  title: z.string().max(200),
  /** Its level in the feature tree, 1 at the top. */
  level: z.number().int().min(1).max(FEATURE_TREE_MAX_DEPTH),
  states: z.array(PlaceFeatureState),
})
export type PlaceFeature = z.infer<typeof PlaceFeature>

const Person = z.strictObject({ id: Id, name: z.string().nullable() }).nullable()

/** A transition step that is over and names places, while nobody said what it means for them. */
export const PlaceStep = z.strictObject({
  planId: Id,
  stepId: Id,
  name: z.string().max(200),
  doneOn: z.iso.date(),
  places: z.array(Id).max(PLACE_LIMITS.places),
  /** The states that would change: how many features, and how many cells get each state. */
  features: z.number().int().min(1),
  live: z.number().int().min(0),
  pilot: z.number().int().min(0),
  off: z.number().int().min(0),
})
export type PlaceStep = z.infer<typeof PlaceStep>

export const PlaceChange = z.strictObject({
  id: Id,
  at: Timestamp,
  by: Person,
  /** The state that was set; null for what a transition step said, which can be several. */
  state: z.enum(PLACE_STATES).nullable(),
  since: z.iso.date().nullable(),
  features: z.number().int().min(1),
  places: z.number().int().min(1),
  cells: z.number().int().min(1),
  /** The transition step it came from. */
  step: z.string().max(200).nullable(),
  undone: z.strictObject({ at: Timestamp, by: Person }).nullable(),
})
export type PlaceChange = z.infer<typeof PlaceChange>

export const Places = z.strictObject({
  /** The kill switch `specs.places`. */
  enabled: z.boolean(),
  mayEdit: z.boolean(),
  named: z.boolean(),
  /** What the places are, in the team's word: "countries". Null: places. */
  word: z.string().max(PLACE_LIMITS.wordChars).nullable(),
  /** By group and name; those without a group last. */
  places: z.array(Place).max(PLACE_LIMITS.places),
  /** Every feature of the project, in the order of its tree. */
  features: z.array(PlaceFeature).max(PLACE_LIMITS.features),
  steps: z.array(PlaceStep),
  /** The latest first. */
  changes: z.array(PlaceChange).max(PLACE_LIMITS.changesListed),
})
export type Places = z.infer<typeof Places>

/** What the old system does in place of a feature: from the parity plans of the project. */
export const PlaceOldFeature = z.strictObject({
  planId: Id,
  itemId: Id,
  name: z.string().max(300),
  /** The old system's project. */
  system: z.string().max(200),
  state: z.enum(PARITY_STATES),
  /** Its document, for somebody who may read the old project. */
  link: z.strictObject({ projectKey: z.string().regex(SPEC_PROJECT_KEY_PATTERN), name: z.string().max(64) }).nullable(),
})
export type PlaceOldFeature = z.infer<typeof PlaceOldFeature>

/** One feature in every place. */
export const FeaturePlaces = z.strictObject({
  enabled: z.boolean(),
  mayEdit: z.boolean(),
  named: z.boolean(),
  word: z.string().max(PLACE_LIMITS.wordChars).nullable(),
  places: z.array(Place.extend({ state: z.enum(PLACE_STATES), since: z.iso.date().nullable() })).max(PLACE_LIMITS.places),
  old: z.array(PlaceOldFeature).max(PLACE_LIMITS.old),
})
export type FeaturePlaces = z.infer<typeof FeaturePlaces>

export const AddPlacesBody = z.strictObject({
  names: z.array(Name).min(1).max(PLACE_LIMITS.places),
  group: Group.nullable().optional(),
  word: line(PLACE_LIMITS.wordChars).nullable().optional(),
})
export type AddPlacesBody = z.infer<typeof AddPlacesBody>
export const ChangePlacesBody = z
  .strictObject({
    word: line(PLACE_LIMITS.wordChars).nullable().optional(),
    /** As in `RenamePlaceBody`: the word that the person saw. */
    was: z.strictObject({ word: z.string().max(1000).nullable() }).optional(),
    group: z.strictObject({ places: ids(PLACE_LIMITS.places), name: Group.nullable() }).optional(),
  })
  .refine((b) => b.word !== undefined || b.group !== undefined, { message: 'names nothing to change' })
export type ChangePlacesBody = z.infer<typeof ChangePlacesBody>
/** `was`: what the person saw. When somebody else gave another name since, nothing changes: 409 `conflict` with the reason `changed_meanwhile` and the name of `now`. */
export const RenamePlaceBody = z.strictObject({ name: Name, was: z.strictObject({ name: z.string().max(1000) }).optional() })
export type RenamePlaceBody = z.infer<typeof RenamePlaceBody>

/** Every one of `features` gets the state in every one of `places`. */
export const SetPlaceStatesBody = z
  .strictObject({ features: ids(PLACE_LIMITS.features), places: ids(PLACE_LIMITS.places), state: z.enum(PLACE_STATES), since: Day.optional() })
  .refine((b) => b.since !== undefined || (b.state !== 'live' && b.state !== 'off'), { path: ['since'], message: 'is needed for a feature that is live or off' })
  .refine((b) => b.since === undefined || (b.state !== 'not_yet' && b.state !== 'not_planned'), { path: ['since'], message: 'goes with a feature that is live, off or in pilot' })
export type SetPlaceStatesBody = z.infer<typeof SetPlaceStatesBody>

export const PLACE_STEP_ANSWERS = ['set', 'leave'] as const
export const AnswerPlaceStepBody = z.strictObject({ answer: z.enum(PLACE_STEP_ANSWERS) })
export type AnswerPlaceStepBody = z.infer<typeof AnswerPlaceStepBody>

/** Cells that changed again since then stay as they are (`kept`). */
export const PlacesUndone = z.strictObject({ places: Places, undone: z.number().int().min(0), kept: z.number().int().min(0) })
export type PlacesUndone = z.infer<typeof PlacesUndone>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const LIST = '/api/v1/orgs/:orgId/spec-projects/:projectId/places'
const PLACE = `${LIST}/:placeId` as const
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_PLACE_ROUTES = {
  'specs.places.get': defineRoute({ id: 'specs.places.get', method: 'GET', path: LIST, params: ProjectParams, response: Places, ...session }),
  'specs.places.add': defineRoute({ id: 'specs.places.add', method: 'POST', path: LIST, params: ProjectParams, body: AddPlacesBody, response: Places, status: 201, idempotency: 'supported', ...session }),
  'specs.places.change': defineRoute({ id: 'specs.places.change', method: 'PATCH', path: LIST, params: ProjectParams, body: ChangePlacesBody, response: Places, ...session }),
  'specs.places.rename': defineRoute({ id: 'specs.places.rename', method: 'PATCH', path: PLACE, params: ProjectParams.extend({ placeId: Id }), body: RenamePlaceBody, response: Places, ...session }),
  'specs.places.delete': defineRoute({ id: 'specs.places.delete', method: 'DELETE', path: PLACE, params: ProjectParams.extend({ placeId: Id }), response: Places, ...session }),
  'specs.places.set': defineRoute({ id: 'specs.places.set', method: 'PUT', path: `${LIST}/states`, params: ProjectParams, body: SetPlaceStatesBody, response: Places, ...session }),
  'specs.places.undo': defineRoute({ id: 'specs.places.undo', method: 'POST', path: `${LIST}/changes/:changeId/undo`, params: ProjectParams.extend({ changeId: Id }), body: z.strictObject({}), response: PlacesUndone, idempotency: 'supported', ...session }),
  'specs.places.answerStep': defineRoute({ id: 'specs.places.answerStep', method: 'POST', path: `${LIST}/steps/:stepId`, params: ProjectParams.extend({ stepId: Id }), body: AnswerPlaceStepBody, response: Places, idempotency: 'supported', ...session }),
  'specs.places.export': defineRoute({
    id: 'specs.places.export',
    method: 'GET',
    path: `${LIST}/export.csv`,
    params: ProjectParams,
    query: SpreadsheetQuery.extend({ names: z.enum(['true', 'false']).default('false') }),
    response: { kind: 'stream', contentTypes: ['text/csv'] },
    ...session,
  }),
  'specs.places.ofFeature': defineRoute({ id: 'specs.places.ofFeature', method: 'GET', path: '/api/v1/orgs/:orgId/documents/:documentId/places', params: z.strictObject({ orgId: Id, documentId: Id }), response: FeaturePlaces, ...session }),
} as const
