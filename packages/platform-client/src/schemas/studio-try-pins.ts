/**
 * Answers that somebody pinned for tries of a draft (FLW-10, docs/agents/try-a-draft.md, "Pinned answers"): what a step gave in a try, or what a
 * system answered there. The next try that takes the pin has the answer at once, and nothing is asked for it.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId/try-pins:
 *
 * GET     /           studio.tryPins.list     studio.project.view   one's own and those of the project
 * POST    /           studio.tryPins.add      studio.package.edit   an answer of a try, which the service copies itself
 * DELETE  /:pinId     studio.tryPins.delete   studio.package.edit
 *
 * Whoever starts a try names the pins that it takes (`StudioNewTry.pins`). Only a try knows pins: no file of a project has one, so no release does.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { StudioPerson } from './studio-projects.ts'
import { studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_TRY_PIN_LIMITS = {
  /** Of one person in a project, and as many that everybody in the project has. */
  each: 25,
  /** Bytes of one answer as JSON, and of all of one holder. */
  bytes: 100 * 1024,
  allBytes: 512 * 1024,
  /** A pin that no try had for so many days is deleted. */
  days: 90,
} as const
const L = STUDIO_TRY_PIN_LIMITS

/** Whose tries have it: those of the person who pinned it, or those of everybody in the project. */
export const STUDIO_TRY_PIN_HOLDERS = ['me', 'project'] as const

/** A step of a workflow by its place, as `placeOfKey` of `@nexgile/agent-spec/studio-link` names it, or a read of the package, whatever is asked with it. */
export const StudioPinned = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('step'), workflow: z.string().max(100), step: z.string().max(2_000) }),
  z.strictObject({ kind: z.literal('read'), read: z.string().max(100) }),
])
export type StudioPinned = z.infer<typeof StudioPinned>

export const StudioTryPin = z.strictObject({
  id: Id,
  for: z.enum(STUDIO_TRY_PIN_HOLDERS),
  what: StudioPinned,
  /** The answer. */
  output: z.unknown(),
  /** The try that gave it, null when it was deleted, and when it did. */
  from: z.strictObject({ tryId: Id.nullable(), at: Timestamp }),
  pinnedBy: StudioPerson.nullable(),
  pinnedAt: Timestamp,
})
export type StudioTryPin = z.infer<typeof StudioTryPin>

export const StudioNewTryPin = z.strictObject({
  tryId: Id,
  /** The key of the step, as the try tells it. */
  step: z.string().min(1).max(2_000),
  /** The key of a read in this step: then the answer of the system is pinned, and not that of the step. */
  read: z.string().min(1).max(2_000).optional(),
  for: z.enum(STUDIO_TRY_PIN_HOLDERS),
})
export type StudioNewTryPin = z.infer<typeof StudioNewTryPin>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const PATH = '/api/v1/orgs/:orgId/studio/projects/:projectId/try-pins'

export const STUDIO_TRY_PIN_ROUTES = {
  'studio.tryPins.list': defineRoute({ id: 'studio.tryPins.list', method: 'GET', path: PATH, params: ProjectParams, response: z.strictObject({ pins: z.array(StudioTryPin).max(2 * L.each) }), ...studioRead }),
  /** The one that was there for the same step or read, with the same holder, goes. */
  'studio.tryPins.add': defineRoute({ id: 'studio.tryPins.add', method: 'POST', repeatable: true, path: PATH, params: ProjectParams, body: StudioNewTryPin, response: StudioTryPin, status: 201, idempotency: { refuse: 'the same answer pinned twice is one pin' }, ...studioWrite }),
  'studio.tryPins.delete': defineRoute({ id: 'studio.tryPins.delete', method: 'DELETE', repeatable: true, path: `${PATH}/:pinId`, params: ProjectParams.extend({ pinId: Id }), response: z.strictObject({}), ...studioWrite }),
} as const
