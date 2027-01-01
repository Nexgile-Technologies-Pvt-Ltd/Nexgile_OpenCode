/**
 * Units inside an organisation (ORG-3, docs/agents/units.md): a tree of at most four levels. A project, a Runtime, a shared text and an entry
 * of the app store belong to a unit or to the whole organisation. Whoever has a place in a unit has it in all units below it too, and sees
 * what belongs to the units above. For everybody else what belongs to a unit does not exist: 404, and no list, count or message names it.
 *
 * Owners and Admins of the organisation see and manage all units. A right in a unit never gives more than the role in the organisation does.
 *
 * Under /api/v1/orgs/:orgId/studio:
 *
 * GET    /units                              studio.units.list           studio.project.view
 * POST   /units                              studio.units.create         studio.unit.manage     and who manages the unit above it
 * GET    /units/sight                        studio.units.sight          studio.project.view    who sees something in one place, and in another
 * GET    /units/:unitId                      studio.units.get            studio.project.view
 * PATCH  /units/:unitId                      studio.units.rename         studio.unit.manage
 * GET    /units/:unitId/move                 studio.units.lookAtMove     studio.unit.manage     what a move would change
 * POST   /units/:unitId/move                 studio.units.move           studio.unit.manage
 * GET    /units/:unitId/close                studio.units.lookAtClose    studio.unit.manage
 * POST   /units/:unitId/close                studio.units.close          studio.unit.manage
 * GET    /units/:unitId/people               studio.units.people         studio.project.view
 * GET    /units/:unitId/find                 studio.units.find           studio.unit.manage
 * POST   /units/:unitId/people               studio.units.addPerson      studio.unit.manage
 * PATCH  /units/:unitId/people/:entryId      studio.units.changePerson   studio.unit.manage
 * DELETE /units/:unitId/people/:entryId      studio.units.removePerson   studio.unit.manage
 * PUT    /projects/:projectId/unit           studio.units.placeProject   studio.project.share
 * PUT    /runtimes/:runtimeId/unit           studio.units.placeRuntime   studio.runtime.manage
 * PUT    /texts/:textId/unit                 studio.units.placeText      studio.package.edit
 * PUT    /store/:entryId/unit                studio.units.placeEntry     studio.store.approve
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { StudioAccessWho, STUDIO_ACCESS_KINDS, StudioRightWhy, StudioRightWhyOnly } from './studio-access.ts'
import { STUDIO_PROJECT_RIGHTS, StudioPerson, StudioUnitRef } from './studio-projects.ts'
import { studioPeople, studioRead } from './studio-rights.ts'

export const STUDIO_UNIT_LIMITS = {
  /** Units of an organisation, and levels of its tree. */
  units: 1_000,
  levels: 4,
  name: 200,
  /** People and groups that one unit names. */
  entries: 1_000,
  query: 200,
  /** People and groups that one search answers with. */
  found: 20,
  /** Entries of a list that one answer has. */
  page: 100,
  /** People whom an answer about who sees something calls by name. */
  names: 10,
} as const
const L = STUDIO_UNIT_LIMITS

const Count = z.number().int().min(0)
/** The same letters make the same name, also when a Mac or a PDF writes "ü" in two signs: there would be two units that nobody can tell apart. */
const Name = z
  .string()
  .normalize('NFC')
  .trim()
  .min(1)
  .max(L.name)
  .refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
  .refine((text) => !/\p{Cc}/u.test(text), 'must not contain control characters')

/**
 * What somebody may do in a unit and in all below it, as far as their role in the organisation allows it: `look`, `change` and `release` in
 * its projects, as on the members page of a project. `people`: look, and look after its people and its budget. `manage`: all of it.
 */
export const STUDIO_UNIT_RIGHTS = ['look', 'change', 'release', 'people', 'manage'] as const
export type StudioUnitRight = (typeof STUDIO_UNIT_RIGHTS)[number]

/** What somebody looks after in a unit: its people and budget, or all of it. */
export const STUDIO_UNIT_RUNS = ['nothing', 'people', 'all'] as const
export type StudioUnitRuns = (typeof STUDIO_UNIT_RUNS)[number]
/** Whether `has` holds `needed`. */
export const studioUnitRuns = (has: StudioUnitRuns, needed: StudioUnitRuns): boolean => STUDIO_UNIT_RUNS.indexOf(has) >= STUDIO_UNIT_RUNS.indexOf(needed)

export const StudioUnit = z.strictObject({
  id: Id,
  name: z.string(),
  /** The unit above it; null at the top. */
  parentId: Id.nullable(),
  /** What the person who asks may do in its projects that are for everybody in the unit. */
  may: z.enum(STUDIO_PROJECT_RIGHTS),
  runs: z.enum(STUDIO_UNIT_RUNS),
})
export type StudioUnit = z.infer<typeof StudioUnit>

export const StudioUnitList = z.strictObject({
  /** The units that the person sees, by name. The ones above theirs are among them, so that the way down to each one is there. */
  units: z.array(StudioUnit).max(L.units),
  /** Whether the person runs the organisation: makes units at the top, and says what belongs to the whole of it. */
  runsAll: z.boolean(),
  limit: Count,
})
export type StudioUnitList = z.infer<typeof StudioUnitList>

/** What a unit and all below it have, as far as the person who asks sees it. */
export const StudioUnitHas = z.strictObject({ units: Count, projects: Count, runtimes: Count, texts: Count, storeEntries: Count })
export type StudioUnitHas = z.infer<typeof StudioUnitHas>

export const StudioUnitDetail = z.strictObject({
  unit: StudioUnit,
  /** The units above it, from the top down. */
  above: z.array(StudioUnitRef).max(L.levels - 1),
  /** People with a place in it or in a unit below, by themselves or through a group. */
  people: Count,
  has: StudioUnitHas,
  /** What the models of its Runtimes, and of its packages in other Runtimes, cost since the first of this month, in US dollars. */
  costUsd: z.string().max(30),
  /** Left out: false. A Runtime keeps back what its models cost (OBS-5), so the sum can be too small. */
  isCostPartly: z.boolean().optional(),
  createdAt: Timestamp,
})
export type StudioUnitDetail = z.infer<typeof StudioUnitDetail>

/** `parentId` null: at the top, for whoever runs the organisation. */
export const StudioUnitNew = z.strictObject({ name: Name, parentId: Id.nullable() })
export type StudioUnitNew = z.input<typeof StudioUnitNew>
/** `was`: what the person saw. 409 `changed_meanwhile` when it is not so any more. */
export const StudioUnitRename = z.strictObject({ name: Name, was: z.string().max(L.name) })
export type StudioUnitRename = z.input<typeof StudioUnitRename>

// ── people ───────────────────────────────────────────────────────────────────

export const StudioUnitEntry = z.strictObject({
  id: Id,
  /** Where the entry stands: the unit that was asked for, one above it or one below. */
  unit: StudioUnitRef,
  who: StudioAccessWho,
  may: z.enum(STUDIO_UNIT_RIGHTS),
  /** Whether the role of the person allows less than that. False for a group: it depends on who is in it. */
  roleForbids: z.boolean(),
  by: StudioPerson.nullable(),
  at: Timestamp,
})
export type StudioUnitEntry = z.infer<typeof StudioUnitEntry>
/**
 * `administrators`: who looks after the people or all of the unit, also of the units above and below. `others`: everybody else with a place
 * in it or below.
 */
export const STUDIO_UNIT_PEOPLE = ['administrators', 'others'] as const
export const StudioUnitPeopleQuery = z.strictObject({
  which: z.enum(STUDIO_UNIT_PEOPLE).default('others'),
  q: z.string().trim().max(L.query).default(''),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
})
/** Those of the unit itself first, then those above and below it, each by name. */
export const StudioUnitPeople = z.strictObject({ entries: z.array(StudioUnitEntry).max(L.page), total: Count })
export type StudioUnitPeople = z.infer<typeof StudioUnitPeople>

export const StudioUnitFindQuery = z.strictObject({ q: z.string().trim().max(L.query).default('') })
export const StudioUnitFound = z.strictObject({
  /** `may`: what it may in the unit already, by an entry of its own there. */
  found: z.array(z.strictObject({ who: StudioAccessWho, may: z.enum(STUDIO_UNIT_RIGHTS).nullable() })).max(L.found),
  more: z.boolean(),
})
export type StudioUnitFound = z.infer<typeof StudioUnitFound>
export const StudioUnitAdd = z.strictObject({ kind: z.enum(STUDIO_ACCESS_KINDS), id: Id, may: z.enum(STUDIO_UNIT_RIGHTS), reason: StudioRightWhy })
export type StudioUnitAdd = z.input<typeof StudioUnitAdd>
export const StudioUnitChange = z.strictObject({ may: z.enum(STUDIO_UNIT_RIGHTS), was: z.enum(STUDIO_UNIT_RIGHTS), reason: StudioRightWhy })
export type StudioUnitChange = z.input<typeof StudioUnitChange>

// ── moving and closing ───────────────────────────────────────────────────────

/** Some people by name, and how many there are. */
const Some = z.strictObject({ total: Count, names: z.array(z.string()).max(L.names) })
/**
 * Who sees something that belongs to one place, and who sees it in the other. Owners and Admins see everything, and are not counted. A project
 * that is only for its own people is seen by the same people in each place.
 */
export const StudioUnitSight = z.strictObject({
  /** How many see it now, and there. Null: everybody in the organisation. */
  before: Count.nullable(),
  after: Count.nullable(),
  gain: Some,
  lose: Some,
})
export type StudioUnitSight = z.infer<typeof StudioUnitSight>

/** `company`: the whole organisation. */
export const STUDIO_UNIT_COMPANY = 'company'
const PlaceQuery = z.union([Id, z.literal(STUDIO_UNIT_COMPANY)])
export const StudioUnitSightQuery = z.strictObject({ from: PlaceQuery, to: PlaceQuery })
export const StudioUnitMoveQuery = z.strictObject({ to: PlaceQuery })

/** What goes with a unit that moves, and who sees it then. */
export const StudioUnitMoveLook = z.strictObject({
  has: StudioUnitHas,
  /** Projects that move too, and that the person who asks does not see: they are only for their own people. */
  unseen: Count,
  sight: StudioUnitSight,
})
export type StudioUnitMoveLook = z.infer<typeof StudioUnitMoveLook>
/** `to` null: to the top. `was`: the unit above it that the person saw. */
export const StudioUnitMove = z.strictObject({ to: Id.nullable(), was: Id.nullable() })
export type StudioUnitMove = z.input<typeof StudioUnitMove>

export const StudioUnitCloseLook = z.strictObject({
  /** What belongs to the unit itself. Units below it and what they have move up with it. */
  has: StudioUnitHas,
  /** Projects that the person who asks does not see. They always move up. */
  unseen: Count,
  /** Projects that cannot be deleted: a release of them is published, somebody locked something in them, or the person may not. They move up. */
  stay: Some,
  /** Chats that hear of its findings. They are taken away with it: the unit above is more than they were meant for. */
  chats: Count,
  /** Who sees its things when they have moved up. */
  sight: StudioUnitSight,
})
export type StudioUnitCloseLook = z.infer<typeof StudioUnitCloseLook>
/** `projects`: what becomes of the projects of the unit itself. `saw`: how many it had, with those unseen. 409 `changed_meanwhile` when there are more or fewer. */
export const StudioUnitClose = z.strictObject({ projects: z.enum(['up', 'delete']), saw: Count })
export type StudioUnitClose = z.input<typeof StudioUnitClose>

/** Another place for a project, a Runtime, a text or an entry of the store. Null: the whole organisation. `was`: the place that the person saw. */
export const StudioUnitPlace = z.strictObject({ unitId: Id.nullable(), was: Id.nullable() })
export type StudioUnitPlace = z.input<typeof StudioUnitPlace>
export const StudioUnitPlaced = z.strictObject({ unit: StudioUnitRef.nullable() })
export type StudioUnitPlaced = z.infer<typeof StudioUnitPlaced>

const STUDIO = '/api/v1/orgs/:orgId/studio'
const UNITS = `${STUDIO}/units` as const
const UNIT = `${UNITS}/:unitId` as const
const ENTRY = `${UNIT}/people/:entryId` as const
const ofOrg = z.strictObject({ orgId: Id })
const ofUnit = z.strictObject({ orgId: Id, unitId: Id })
const ofEntry = z.strictObject({ orgId: Id, unitId: Id, entryId: Id })

export const STUDIO_UNIT_ROUTES = {
  'studio.units.list': defineRoute({ ...studioRead, id: 'studio.units.list', method: 'GET', path: UNITS, params: ofOrg, response: StudioUnitList }),
  'studio.units.create': defineRoute({ ...studioPeople('members'), id: 'studio.units.create', method: 'POST', path: UNITS, params: ofOrg, body: StudioUnitNew, response: StudioUnitDetail, status: 201, idempotency: 'supported' }),
  'studio.units.sight': defineRoute({ ...studioPeople('members'), id: 'studio.units.sight', method: 'GET', path: `${UNITS}/sight`, params: ofOrg, query: StudioUnitSightQuery, response: StudioUnitSight }),
  'studio.units.get': defineRoute({ ...studioPeople('members'), id: 'studio.units.get', method: 'GET', path: UNIT, params: ofUnit, response: StudioUnitDetail }),
  'studio.units.rename': defineRoute({ ...studioPeople('members'), id: 'studio.units.rename', method: 'PATCH', repeatable: true, path: UNIT, params: ofUnit, body: StudioUnitRename, response: StudioUnitDetail }),
  'studio.units.lookAtMove': defineRoute({ ...studioPeople('members'), id: 'studio.units.lookAtMove', method: 'GET', path: `${UNIT}/move`, params: ofUnit, query: StudioUnitMoveQuery, response: StudioUnitMoveLook }),
  'studio.units.move': defineRoute({ ...studioPeople('members'), id: 'studio.units.move', method: 'POST', path: `${UNIT}/move`, params: ofUnit, body: StudioUnitMove, response: StudioUnitDetail, idempotency: 'supported' }),
  'studio.units.lookAtClose': defineRoute({ ...studioPeople('members'), id: 'studio.units.lookAtClose', method: 'GET', path: `${UNIT}/close`, params: ofUnit, response: StudioUnitCloseLook }),
  'studio.units.close': defineRoute({ ...studioPeople('members'), id: 'studio.units.close', method: 'POST', path: `${UNIT}/close`, params: ofUnit, body: StudioUnitClose, response: z.undefined(), status: 204, idempotency: 'supported' }),
  'studio.units.people': defineRoute({ ...studioPeople('members'), id: 'studio.units.people', method: 'GET', path: `${UNIT}/people`, params: ofUnit, query: StudioUnitPeopleQuery, response: StudioUnitPeople }),
  'studio.units.find': defineRoute({ ...studioPeople('members'), id: 'studio.units.find', method: 'GET', path: `${UNIT}/find`, params: ofUnit, query: StudioUnitFindQuery, response: StudioUnitFound }),
  'studio.units.addPerson': defineRoute({ ...studioPeople('members'), id: 'studio.units.addPerson', method: 'POST', path: `${UNIT}/people`, params: ofUnit, body: StudioUnitAdd, response: StudioUnitEntry, idempotency: 'supported' }),
  'studio.units.changePerson': defineRoute({ ...studioPeople('members'), id: 'studio.units.changePerson', method: 'PATCH', repeatable: true, path: ENTRY, params: ofEntry, body: StudioUnitChange, response: StudioUnitEntry }),
  'studio.units.removePerson': defineRoute({ ...studioPeople('members'), id: 'studio.units.removePerson', method: 'DELETE', repeatable: true, path: ENTRY, params: ofEntry, body: StudioRightWhyOnly, response: z.undefined(), status: 204 }),
  'studio.units.placeProject': defineRoute({ ...studioPeople('members'), id: 'studio.units.placeProject', method: 'PUT', repeatable: true, path: `${STUDIO}/projects/:projectId/unit`, params: z.strictObject({ orgId: Id, projectId: Id }), body: StudioUnitPlace, response: StudioUnitPlaced }),
  'studio.units.placeRuntime': defineRoute({ ...studioPeople('members'), id: 'studio.units.placeRuntime', method: 'PUT', repeatable: true, path: `${STUDIO}/runtimes/:runtimeId/unit`, params: z.strictObject({ orgId: Id, runtimeId: Id }), body: StudioUnitPlace, response: StudioUnitPlaced }),
  'studio.units.placeText': defineRoute({ ...studioPeople('members'), id: 'studio.units.placeText', method: 'PUT', repeatable: true, path: `${STUDIO}/texts/:textId/unit`, params: z.strictObject({ orgId: Id, textId: Id }), body: StudioUnitPlace, response: StudioUnitPlaced }),
  'studio.units.placeEntry': defineRoute({ ...studioPeople('members'), id: 'studio.units.placeEntry', method: 'PUT', repeatable: true, path: `${STUDIO}/store/:entryId/unit`, params: z.strictObject({ orgId: Id, entryId: Id }), body: StudioUnitPlace, response: StudioUnitPlaced }),
} as const
