/**
 * The way of an organisation (BLD-9, docs/agents/ways.md): from "development" through "test" to "live". Each step says which branch of a project it is, what must
 * be true before something comes into it, and which area of which Runtime gets the releases of it. A project goes the way of the organisation, another
 * one, or none.
 *
 * What is different on purpose between the steps, such as a limit, a connection or a text, is a value of the step. It is named once for the project;
 * whatever is brought from one step into another leaves the value of the other one as it is.
 *
 * Behind the switch `studio.gaps.lib`. Under /api/v1/orgs/:orgId/studio:
 *
 * GET    /ways                               studio.ways.list          studio.project.view
 * POST   /ways                               studio.ways.create        studio.git.manage
 * PUT    /ways/:wayId                        studio.ways.change        studio.git.manage
 * DELETE /ways/:wayId                        studio.ways.delete        studio.git.manage
 * GET    /projects/:projectId/way            studio.ways.get           studio.project.view
 * PUT    /projects/:projectId/way            studio.ways.choose        studio.git.manage
 * GET    /projects/:projectId/way/values     studio.ways.values        studio.project.view
 * GET    /projects/:projectId/way/settings   studio.ways.settings      studio.project.view     what can be a value of the step
 * POST   /projects/:projectId/way/values     studio.ways.addValue      studio.package.edit
 * PUT    /projects/:projectId/way/values/:valueId     studio.ways.putValue      studio.package.edit     saves a version of that branch
 * DELETE /projects/:projectId/way/values/:valueId     studio.ways.removeValue   studio.package.edit
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { StudioBranchName } from './studio-branches.ts'
import { STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead } from './studio-rights.ts'

export const STUDIO_WAY_LIMITS = {
  /** Ways of an organisation, and steps of one. */
  ways: 20,
  stepsLeast: 2,
  stepsMost: 6,
  name: 60,
  /** People of whom one has to say yes, and the words that say who they are. */
  people: 10,
  title: 60,
  /** Areas that get the releases of a step. */
  places: 10,
  /** Values of the steps that a project names. */
  values: 100,
  /** Characters of one value. */
  value: 4_000,
  /** Settings of one answer, when somebody looks for one. */
  settings: 100,
  search: 200,
} as const
const L = STUDIO_WAY_LIMITS

const Count = z.number().int().min(0)
const Version = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
const words = (max: number) => z.string().normalize('NFC').trim().min(1).max(max).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).refine((text) => !/\p{Cc}/u.test(text), 'must not contain control characters')

/** Which branch of a project a step is. `others`: every branch that is no step of its own; only the first step can be that. */
export const StudioStepBranch = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('others') }),
  z.strictObject({ kind: z.literal('main') }),
  z.strictObject({ kind: z.literal('named'), name: StudioBranchName }),
])
export type StudioStepBranch = z.infer<typeof StudioStepBranch>

/** An area of a connected Runtime, by the id that its settings give it. */
const Place = z.strictObject({ runtimeId: Id, area: z.string().min(1).max(100) })

const needs = {
  /** The tests of the version that comes passed, and still count. */
  tests: z.boolean(),
  /** Somebody says yes who may release the project and has written nothing of what comes. */
  second: z.boolean(),
  /** What these people are called together, such as "Head of finance". Null: their names say it. */
  title: words(L.title).nullable(),
  /** Every judge of these tests gave at least this on average, on its own scale. Null: no judge has to. */
  judge: z.number().min(0).max(100).nullable(),
}
export const StudioWayStepWrite = z.strictObject({
  /** Of a step that is there already. Null: a new one. */
  id: Id.nullable(),
  name: words(L.name),
  branch: StudioStepBranch,
  /** What must be true before something comes from the step before. The first step has none of it. */
  needs: z.strictObject({ ...needs, /** One of these says yes. */ people: z.array(Id).max(L.people) }),
  places: z.array(Place).max(L.places),
})
export type StudioWayStepWrite = z.infer<typeof StudioWayStepWrite>

const isSame = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
const Steps = z.array(StudioWayStepWrite).min(L.stepsLeast).max(L.stepsMost).superRefine((steps, ctx) => {
  const wrong = (at: number, field: string, message: string): void => void ctx.addIssue({ code: 'custom', path: [at, field], message })
  steps.forEach(({ name, branch, needs, id }, at) => {
    const before = steps.slice(0, at)
    if (before.some((one) => isSame(one.name, name))) wrong(at, 'name', 'another step has this name')
    if (id !== null && before.some((one) => one.id === id)) wrong(at, 'id', 'another step is this one')
    if (at === 0 && branch.kind !== 'others') wrong(at, 'branch', 'the first step is every branch that is no step of its own')
    if (at > 0 && branch.kind === 'others') wrong(at, 'branch', 'only the first step can be every other branch')
    if (branch.kind !== 'others' && before.some(({ branch: one }) => one.kind === branch.kind && (one.kind !== 'named' || branch.kind !== 'named' || isSame(one.name, branch.name)))) wrong(at, 'branch', 'another step has this branch')
    if (at === 0 && (needs.tests || needs.second || needs.judge !== null || needs.people.length > 0)) wrong(at, 'needs', 'nothing is asked before the first step')
    if (new Set(needs.people).size < needs.people.length) wrong(at, 'needs', 'somebody stands there twice')
    if (needs.title !== null && needs.people.length === 0) wrong(at, 'needs', 'say who that is')
  })
})

export const StudioWayWrite = z.strictObject({ name: words(L.name), /** It is the way of every project that has chosen none. */ isDefault: z.boolean(), steps: Steps })
export type StudioWayWrite = z.input<typeof StudioWayWrite>

/** `name` null: this Runtime is not connected any more, or this person does not see it. `isTest`: the area is only for tests. */
export const StudioStepPlace = Place.extend({ name: z.string().nullable(), isTest: z.boolean().nullable(), /** False: nothing was heard of the Runtime for a while, or it has no such area now. */ isThere: z.boolean() })
export type StudioStepPlace = z.infer<typeof StudioStepPlace>
export const StudioWayStep = z.strictObject({
  id: Id,
  name: z.string(),
  branch: StudioStepBranch,
  /** `gone`: how many of the named people are not in the organisation any more. While nobody else is named, nobody can say yes. */
  needs: z.strictObject({ ...needs, title: z.string().nullable(), people: z.array(StudioPerson).max(L.people), gone: Count }),
  places: z.array(StudioStepPlace).max(L.places),
})
export type StudioWayStep = z.infer<typeof StudioWayStep>

export const StudioWay = z.strictObject({
  id: Id,
  name: z.string(),
  isDefault: z.boolean(),
  /** One more with every change. */
  version: Count,
  steps: z.array(StudioWayStep).min(L.stepsLeast).max(L.stepsMost),
  changed: z.strictObject({ by: StudioPerson.nullable(), at: Timestamp }),
  /** Projects that go this way and that the person sees. */
  projects: Count,
  /** And those that the person does not see, because they are only for their own people. Only for who may delete the way, else 0. */
  unseen: Count,
})
export type StudioWay = z.infer<typeof StudioWay>

export const StudioWays = z.strictObject({
  ways: z.array(StudioWay).max(L.ways),
  may: z.strictObject({ change: z.boolean() }),
  /** Areas of connected Runtimes that can get the releases of a step, and people who may say yes. Empty for whoever may not change a way. */
  places: z.array(StudioStepPlace).max(500),
  people: z.array(StudioPerson).max(200),
})
export type StudioWays = z.infer<typeof StudioWays>

// ── the way of one project ───────────────────────────────────────────────────

/** `default`: the way that the organisation has for everybody; `own`: one that somebody chose for this project; `none`: somebody said that it goes none. */
export const STUDIO_WAY_CHOICES = ['default', 'own', 'none'] as const

export const StudioProjectStep = StudioWayStep.extend({
  /** The branch of this step. Null: there is none yet. Of the first step it is the branch that was asked about, or null when that is another step. */
  at: z.strictObject({ id: Id, name: z.string(), version: Version }).nullable(),
  /** Versions of the step before that are not here yet. Null: one of the two has no branch, or it is the first step. */
  waits: Count.nullable(),
  /** The newest release that came from this branch and is not taken back. */
  release: z.strictObject({ id: Id, version: z.string(), at: Timestamp }).nullable(),
})
export type StudioProjectStep = z.infer<typeof StudioProjectStep>

export const StudioProjectWay = z.strictObject({
  choice: z.enum(STUDIO_WAY_CHOICES),
  way: z.strictObject({ id: Id, name: z.string(), steps: z.array(StudioProjectStep).max(L.stepsMost) }).nullable(),
  /** The step of the branch that was asked about; null without a way. */
  here: Id.nullable(),
  /** All that can be chosen. */
  ways: z.array(z.strictObject({ id: Id, name: z.string(), isDefault: z.boolean() })).max(L.ways),
  may: z.strictObject({ choose: z.boolean(), change: z.boolean() }),
})
export type StudioProjectWay = z.infer<typeof StudioProjectWay>

const Default = z.strictObject({ choice: z.literal('default') })
const None = z.strictObject({ choice: z.literal('none') })
const Own = z.strictObject({ choice: z.literal('own'), wayId: Id })
/** `was`: what the person saw. When somebody else has chosen something else since, the service says so and keeps that. */
const was = { was: z.discriminatedUnion('choice', [Default, None, Own]).optional() }
export const StudioWayChoice = z.discriminatedUnion('choice', [Default.extend(was), None.extend(was), Own.extend(was)])
export type StudioWayChoice = z.infer<typeof StudioWayChoice>

// ── the values of a step ─────────────────────────────────────────────────────

/** Null is a value of its own: the file says there that there is nothing. */
export const StudioStepSingle = z.union([z.string().max(L.value), z.number(), z.boolean(), z.null()])
export type StudioStepSingle = z.infer<typeof StudioStepSingle>

const File = z.string().min(1).max(STUDIO_PROJECT_LIMITS.path)
/** The fields that lead to it, and the `id` of an item of a list. Empty: the whole file. */
const Path = z.array(z.string().max(1_000)).max(50)

/** `value`: what stands there; `file`: the whole file is the value; `missing`: the branch has no such place; `secret`: it looks like a password or a key, and nobody is shown it. */
export const STUDIO_STEP_VALUE_STATES = ['value', 'file', 'missing', 'secret'] as const
const Cell = z.strictObject({
  step: Id,
  branch: z.strictObject({ id: Id, name: z.string(), version: Version }),
  state: z.enum(STUDIO_STEP_VALUE_STATES),
  value: StudioStepSingle,
  /** Whether this person may write another one there. */
  mayChange: z.boolean(),
})
export const StudioStepValue = z.strictObject({
  id: Id,
  file: File,
  path: Path,
  added: z.strictObject({ by: StudioPerson.nullable(), at: Timestamp }),
  /** One for each step that has a branch, in the order of the steps. */
  cells: z.array(Cell).max(L.stepsMost),
  /** The steps do not say the same there. */
  differs: z.boolean(),
})
export type StudioStepValue = z.infer<typeof StudioStepValue>
export const StudioStepValues = z.strictObject({ values: z.array(StudioStepValue).max(L.values), may: z.strictObject({ change: z.boolean() }) })
export type StudioStepValues = z.infer<typeof StudioStepValues>

export const StudioStepSettingsQuery = z.strictObject({ /** Words of the file, of the place or of what stands there. */ search: z.string().trim().max(L.search).default('') })
export const StudioStepSettings = z.strictObject({
  /** What the branch says now and what can be a value of the step: not yet named ones, those first that most often are. */
  settings: z.array(z.strictObject({ file: File, path: Path, state: z.enum(['value', 'file']), value: StudioStepSingle })).max(L.settings),
  /** All that fit the search. */
  total: Count,
})
export type StudioStepSettings = z.infer<typeof StudioStepSettings>

export const StudioStepValueAdd = z.strictObject({ file: File, path: Path })
export type StudioStepValueAdd = z.infer<typeof StudioStepValueAdd>
/** `branch` and `version`: the branch whose value it is, and the newest version of it that the person saw. */
export const StudioStepValuePut = z.strictObject({ branch: Id, version: Version, value: StudioStepSingle })
export type StudioStepValuePut = z.infer<typeof StudioStepValuePut>

/**
 * `details` of 409 `conflict`. `newer_version`: somebody changed the way or the branch since; `name_taken`: another way has the name; `named_already`: the place is a
 * value of the step already, or a part of it; `no_such_place`: the file has no single value there; `no_way`: the project goes no way.
 */
export const STUDIO_WAY_CONFLICTS = ['newer_version', 'name_taken', 'named_already', 'no_such_place', 'no_way'] as const
export const StudioWayRefusal = z.strictObject({ reason: z.enum(STUDIO_WAY_CONFLICTS) })
export type StudioWayRefusal = z.infer<typeof StudioWayRefusal>

const WAYS = '/api/v1/orgs/:orgId/studio/ways'
const WAY = `${WAYS}/:wayId` as const
const OF_PROJECT = '/api/v1/orgs/:orgId/studio/projects/:projectId/way'
const VALUES = `${OF_PROJECT}/values` as const
const VALUE = `${VALUES}/:valueId` as const
const ofOrg = z.strictObject({ orgId: Id })
const ofWay = z.strictObject({ orgId: Id, wayId: Id })
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofValue = z.strictObject({ orgId: Id, projectId: Id, valueId: Id })
const Seen = z.strictObject({ version: z.coerce.number().pipe(Version) })

export const STUDIO_WAY_ROUTES = {
  'studio.ways.list': defineRoute({ ...studioRead, id: 'studio.ways.list', method: 'GET', path: WAYS, params: ofOrg, response: StudioWays }),
  'studio.ways.create': defineRoute({ ...studioPeople('settings'), id: 'studio.ways.create', method: 'POST', path: WAYS, params: ofOrg, body: StudioWayWrite, response: StudioWay, status: 201, idempotency: 'supported' }),
  'studio.ways.change': defineRoute({ ...studioPeople('settings'), id: 'studio.ways.change', method: 'PUT', repeatable: true, path: WAY, params: ofWay, query: Seen, body: StudioWayWrite, response: StudioWay }),
  'studio.ways.delete': defineRoute({ ...studioPeople('settings'), id: 'studio.ways.delete', method: 'DELETE', repeatable: true, path: WAY, params: ofWay, query: Seen, response: z.undefined(), status: 204 }),
  'studio.ways.get': defineRoute({ ...studioRead, id: 'studio.ways.get', method: 'GET', path: OF_PROJECT, params: ofProject, response: StudioProjectWay }),
  'studio.ways.choose': defineRoute({ ...studioPeople('git'), id: 'studio.ways.choose', method: 'PUT', repeatable: true, path: OF_PROJECT, params: ofProject, body: StudioWayChoice, response: StudioProjectWay }),
  'studio.ways.values': defineRoute({ ...studioRead, ...STUDIO_PACKAGE_WORK, id: 'studio.ways.values', method: 'GET', path: VALUES, params: ofProject, response: StudioStepValues }),
  'studio.ways.settings': defineRoute({ ...studioRead, ...STUDIO_PACKAGE_WORK, id: 'studio.ways.settings', method: 'GET', path: `${OF_PROJECT}/settings`, params: ofProject, query: StudioStepSettingsQuery, response: StudioStepSettings }),
  'studio.ways.addValue': defineRoute({ ...studioPeople('git'), ...STUDIO_PACKAGE_WORK, id: 'studio.ways.addValue', method: 'POST', path: VALUES, params: ofProject, body: StudioStepValueAdd, response: StudioStepValues, idempotency: 'supported' }),
  'studio.ways.putValue': defineRoute({ ...studioPeople('git'), ...STUDIO_PACKAGE_WORK, id: 'studio.ways.putValue', method: 'PUT', repeatable: true, path: VALUE, params: ofValue, body: StudioStepValuePut, response: StudioStepValues }),
  'studio.ways.removeValue': defineRoute({ ...studioPeople('git'), id: 'studio.ways.removeValue', method: 'DELETE', repeatable: true, path: VALUE, params: ofValue, response: z.undefined(), status: 204 }),
} as const
