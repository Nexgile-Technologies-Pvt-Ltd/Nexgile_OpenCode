/**
 * BIG-1: how much room a project has left for features and for designs (`docs/specs/features.md`, "Limits"; server:
 * `apps/platform-api/src/specs/project-room.ts`). The feature tree and the design map say it once little is left, and a
 * long recovery run says it before it starts. Nobody with a part of the project is told: it would say how many others there are.
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/may-go            specs.room.mayGo           specs.document.read
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/features/delete   specs.room.deleteFeatures  specs.spec.delete
 *
 * The second deletes features that were taken into another project (`specs.projects.copy` with `features`), many at once. Each
 * can be restored for 30 days, as one that was deleted by itself.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { SPEC_DOCUMENT_NAME_CHARS } from './specs.ts'

/** From this share of the limit on, the pages say how much room is left. */
export const ROOM_SHORT_FROM = 0.9
/** A longer time than this is no reason to act today. */
export const ROOM_WEEKS_MAX = 52

export const RoomLeft = z.strictObject({
  /** Retired and deleted ones are not counted. */
  used: z.number().int().min(0),
  max: z.number().int().min(1),
  /** In how many weeks the room is used up at the speed of the last four; null when nobody can say, or not within a year. */
  weeksLeft: z.number().int().min(1).max(ROOM_WEEKS_MAX).nullable(),
})
export type RoomLeft = z.infer<typeof RoomLeft>

export const ProjectRoom = z.strictObject({ features: RoomLeft, designs: RoomLeft })
export type ProjectRoom = z.infer<typeof ProjectRoom>

/** Whether so little room is left that a page says it. */
export const isRoomShort = ({ used, max }: Pick<RoomLeft, 'used' | 'max'>): boolean => used >= Math.ceil(max * ROOM_SHORT_FROM)

/** How many more fit. */
export const roomLeft = ({ used, max }: Pick<RoomLeft, 'used' | 'max'>): number => Math.max(0, max - used)

// ---- what can go, and what went into a second project ----

export const ROOM_LIMITS = {
  /** What the list of what can go holds; `count` says how many there are. */
  mayGo: 200,
  /** Features that one request deletes; the page sends one after another. */
  deletedAtOnce: 50,
  /** Features that somebody takes into a second project, each with everything below it. */
  branches: 1_000,
} as const

/** What the room is asked for. */
export const ROOM_KINDS = ['feature', 'system_design'] as const
export type RoomKind = (typeof ROOM_KINDS)[number]

/**
 * Why a document may go, the clearest reason first. `empty`: nobody wrote in it for 30 days. `feature_gone`: a design whose
 * feature was retired or deleted. `code_gone`: all of its links lead to code that is not there any more. `same_title`: another
 * one has this title, so the two may be one. `quiet`: nobody changed it for a year, and no open spec changes it.
 */
export const MAY_GO_REASONS = ['empty', 'feature_gone', 'code_gone', 'same_title', 'quiet'] as const
export type MayGoReason = (typeof MAY_GO_REASONS)[number]

export const MayGo = z.strictObject({
  id: Id,
  name: z.string().max(SPEC_DOCUMENT_NAME_CHARS),
  title: z.string().max(200),
  reason: z.enum(MAY_GO_REASONS),
  updatedAt: Timestamp,
  /** `same_title`: the other one, which was there first. */
  other: z.strictObject({ id: Id, name: z.string().max(SPEC_DOCUMENT_NAME_CHARS), title: z.string().max(200) }).optional(),
})
export type MayGo = z.infer<typeof MayGo>
/** Those with the clearest reason first, then those that nobody changed for the longest time. */
export const MayGoList = z.strictObject({ items: z.array(MayGo).max(ROOM_LIMITS.mayGo), count: z.number().int().min(0) })
export type MayGoList = z.infer<typeof MayGoList>

export const DeleteFeaturesBody = z.strictObject({
  ids: z.array(Id).min(1).max(ROOM_LIMITS.deletedAtOnce),
  /** Their designs (the system design documents that say how they work inside) go too. With `specs.full_depth` they always do: a feature and its one design go and come back together. */
  withDesigns: z.boolean().default(false),
})
/** What this request deleted; what somebody else had deleted before is not counted. */
export const DeletedFeatures = z.strictObject({ features: z.number().int().min(0), designs: z.number().int().min(0) })
export type DeletedFeatures = z.infer<typeof DeletedFeatures>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })

export const SPECS_ROOM_ROUTES = {
  'specs.room.mayGo': defineRoute({
    id: 'specs.room.mayGo',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/may-go',
    params: ProjectParams,
    query: z.strictObject({ kind: z.enum(ROOM_KINDS).default('feature') }),
    response: MayGoList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.room.deleteFeatures': defineRoute({
    id: 'specs.room.deleteFeatures',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/features/delete',
    params: ProjectParams,
    body: DeleteFeaturesBody,
    response: DeletedFeatures,
    auth: 'session',
    scope: 'org',
  }),
} as const
