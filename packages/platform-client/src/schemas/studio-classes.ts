/**
 * Whether the scores of a step `classify` are worth what they say (FLW-6, docs/agents/scores.md#are-the-scores-right): people mark cases with the
 * class that is right, a connected Runtime says how sure its model is of each one, and Studio sets the scores right with both.
 *
 * GET    /projects/:projectId/classes                                       studio.classes.list      studio.project.view
 * GET    /projects/:projectId/classes/:workflow/:step                       studio.classes.get       studio.project.view
 * POST   /projects/:projectId/classes/:workflow/:step/cases                 studio.classes.add       studio.package.edit
 * GET    /projects/:projectId/classes/:workflow/:step/cases/:caseId         studio.classes.case      studio.project.view
 * PATCH  /projects/:projectId/classes/:workflow/:step/cases/:caseId         studio.classes.mark      studio.package.edit
 * POST   /projects/:projectId/classes/:workflow/:step/cases/delete          studio.classes.delete    studio.package.edit
 * POST   /projects/:projectId/classes/:workflow/:step/take                  studio.classes.take      studio.package.edit
 * POST   /projects/:projectId/classes/:workflow/:step/measure               studio.classes.measure   studio.package.edit
 * POST   /projects/:projectId/classes/:workflow/:step/measure/:id/stop      studio.classes.stop      studio.package.edit
 *
 * A case has no `said` before somebody has marked it: a mark that follows the model measures nothing.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { STUDIO_MEASUREMENT_STATES } from './studio-judges.ts'
import { StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_CLASS_LIMITS = {
  /** Cases of one step. */
  cases: 500,
  /** Characters of a case, written as JSON when it is no text. */
  caseChars: 100_000,
  /** Bytes of all cases of a step together: a Runtime gets all of them in one order. */
  caseBytes: 5 * 1024 * 1024,
  requestBytes: 8 * 1024 * 1024,
  /** Measurements of a step that are kept. */
  measurements: 20,
  /** Characters of a case in the list. */
  excerpt: 200,
} as const
const L = STUDIO_CLASS_LIMITS

const Count = z.number().int().min(0)
/** A workflow, a step or a class, as the package names it: `ID_PATTERN` of `@nexgile/agent-spec`. */
const Name = z.string().max(100).regex(/^[a-z0-9][a-z0-9-]*$/, 'is no id of a package')
/** `digestOfClasses` of `@nexgile/agent-spec/scores`. */
const DigestOfClasses = z.string().regex(/^sha256:[0-9a-f]{64}$/)
/** From 0 to 1, with two digits. */
const Score = z.string().regex(/^(?:0(?:\.\d{1,4})?|1(?:\.0{1,4})?)$/)

export const StudioClassCase = z.strictObject({
  id: Id,
  characters: Count,
  excerpt: z.string(),
  /** The class that is right, as a person said it. It can be one that the step does not have any more. */
  class: Name.nullable(),
  markedBy: StudioPerson.nullable(),
  markedAt: Timestamp.nullable(),
  /** What the model said in the last measurement with a result. Null: it was not asked yet, or nobody has marked the case. `class` null: it gave no result. */
  said: z.strictObject({ class: Name.nullable(), score: Score.nullable() }).nullable(),
})
export type StudioClassCase = z.infer<typeof StudioClassCase>

export const StudioClassMeasurement = z.strictObject({
  id: Id,
  /** Of the question, the classes and the model that were measured. The step can have others now. */
  of: DigestOfClasses,
  runtime: z.string(),
  area: z.string(),
  model: z.string().nullable(),
  startedBy: StudioPerson.nullable(),
  startedAt: Timestamp,
  state: z.enum(STUDIO_MEASUREMENT_STATES),
  endedAt: Timestamp.nullable(),
  /** Why it failed. */
  message: z.string().nullable(),
  /** Cases that the model was asked about, and those of them without a result. */
  cases: Count,
  none: Count,
  /** In US dollars. */
  costUsd: z.string().nullable(),
})
export type StudioClassMeasurement = z.infer<typeof StudioClassMeasurement>

/** An area for tests of a connected Runtime that can be asked. */
export const StudioClassPlace = z.strictObject({
  runtimeId: Id, name: z.string(), area: z.string(), isThere: z.boolean(), isTooOld: z.boolean(),
  /** Roles that this area has a model for. Null: the program is too old to say so. */
  roles: z.array(z.string()).nullable(),
})
export type StudioClassPlace = z.infer<typeof StudioClassPlace>

export const StudioClassCases = z.strictObject({
  cases: z.array(StudioClassCase),
  limit: Count,
  /** The last one that somebody started, and the last one with results: the scores of `cases` are from there. */
  measurement: StudioClassMeasurement.nullable(),
  results: StudioClassMeasurement.nullable(),
  places: z.array(StudioClassPlace),
})
export type StudioClassCases = z.infer<typeof StudioClassCases>

/** The steps of a project that have cases, also those that the package does not have any more: their cases can go to another step. */
export const StudioClassList = z.strictObject({
  steps: z.array(z.strictObject({ workflow: Name, step: Name, cases: Count, marked: Count, measured: z.strictObject({ of: DigestOfClasses, at: Timestamp }).nullable() })),
})
export type StudioClassList = z.infer<typeof StudioClassList>

/** What the step looks at: a text, or data. */
const Content = z.union([z.string(), z.record(z.string().max(200), z.unknown()), z.array(z.unknown())])
export const StudioClassCaseText = z.strictObject({ case: StudioClassCase, of: z.unknown(), /** Why the model said it. */ reason: z.string().nullable() })
export type StudioClassCaseText = z.infer<typeof StudioClassCaseText>

export const StudioClassCasesNew = z.strictObject({ cases: z.array(z.strictObject({ of: Content, class: Name.nullable().default(null) })).min(1).max(L.cases) })
export type StudioClassCasesNew = z.input<typeof StudioClassCasesNew>

export const StudioClassMark = z.strictObject({
  /** Null takes the mark away. */
  class: Name.nullable(),
  /** The mark that the person saw. 409 `newer_mark` when somebody else gave another one meanwhile. */
  was: Name.nullable(),
})
export type StudioClassMark = z.input<typeof StudioClassMark>

export const StudioClassDelete = z.strictObject({ cases: z.array(Id).min(1).max(L.cases) })
export type StudioClassDelete = z.input<typeof StudioClassDelete>

/** Another step of the project whose cases this one gets. */
export const StudioClassTake = z.strictObject({ workflow: Name, step: Name })
export type StudioClassTake = z.input<typeof StudioClassTake>

export const StudioClassMeasure = z.strictObject({
  /** The classes that the person sees. 409 `newer_version` when the newest version of the project has others. */
  of: DigestOfClasses,
  runtimeId: Id,
  area: z.string().min(1).max(63),
})
export type StudioClassMeasure = z.input<typeof StudioClassMeasure>

const CLASSES = '/api/v1/orgs/:orgId/studio/projects/:projectId/classes'
const STEP = `${CLASSES}/:workflow/:step` as const
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const step = { orgId: Id, projectId: Id, workflow: Name, step: Name }
const ofStep = z.strictObject(step)
const ofCase = z.strictObject({ ...step, caseId: Id })

export const STUDIO_CLASS_ROUTES = {
  'studio.classes.list': defineRoute({ ...studioRead, id: 'studio.classes.list', method: 'GET', path: CLASSES, params: ofProject, response: StudioClassList }),
  'studio.classes.get': defineRoute({ ...studioRead, id: 'studio.classes.get', method: 'GET', path: STEP, params: ofStep, response: StudioClassCases }),
  'studio.classes.add': defineRoute({ ...studioPeople('marks'), id: 'studio.classes.add', method: 'POST', path: `${STEP}/cases`, params: ofStep, body: StudioClassCasesNew, response: StudioClassCases, status: 201, idempotency: 'supported', maxBodyBytes: L.requestBytes }),
  'studio.classes.case': defineRoute({ ...studioRead, id: 'studio.classes.case', method: 'GET', path: `${STEP}/cases/:caseId`, params: ofCase, response: StudioClassCaseText }),
  'studio.classes.mark': defineRoute({ ...studioPeople('marks'), id: 'studio.classes.mark', method: 'PATCH', repeatable: true, path: `${STEP}/cases/:caseId`, params: ofCase, body: StudioClassMark, response: StudioClassCaseText }),
  'studio.classes.delete': defineRoute({ ...studioWrite, id: 'studio.classes.delete', method: 'POST', repeatable: true, path: `${STEP}/cases/delete`, params: ofStep, body: StudioClassDelete, response: StudioClassCases }),
  'studio.classes.take': defineRoute({ ...studioWrite, id: 'studio.classes.take', method: 'POST', path: `${STEP}/take`, params: ofStep, body: StudioClassTake, response: StudioClassCases, idempotency: 'supported' }),
  'studio.classes.measure': defineRoute({ ...studioWrite, id: 'studio.classes.measure', method: 'POST', path: `${STEP}/measure`, params: ofStep, body: StudioClassMeasure, response: StudioClassMeasurement, status: 201, idempotency: 'supported' }),
  'studio.classes.stop': defineRoute({ ...studioWrite, id: 'studio.classes.stop', method: 'POST', repeatable: true, path: `${STEP}/measure/:id/stop`, params: z.strictObject({ ...step, id: Id }), response: StudioClassMeasurement }),
} as const
