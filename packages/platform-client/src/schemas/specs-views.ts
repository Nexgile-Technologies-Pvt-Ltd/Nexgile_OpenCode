/**
 * Saved views and phases of a project's work items (SPC-11).
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/views     specs.views.list         specs.project.view
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/views     specs.views.create       specs.project.view (shared: specs.workItem.write)
 * GET    /api/v1/orgs/:orgId/my-work/views                      specs.views.myWorkList   a member
 * POST   /api/v1/orgs/:orgId/my-work/views                      specs.views.myWorkCreate a member
 * PATCH  /api/v1/orgs/:orgId/views/:viewId                      specs.views.update       its owner; a shared view also an admin
 * DELETE /api/v1/orgs/:orgId/views/:viewId                      specs.views.delete       its owner; a shared view also an admin
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/phases    specs.phases.list        specs.project.view
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/phases    specs.phases.create      specs.workItem.write
 * PATCH  /api/v1/orgs/:orgId/phases/:phaseId                    specs.phases.update      specs.workItem.write
 * DELETE /api/v1/orgs/:orgId/phases/:phaseId                    specs.phases.delete      specs.workItem.write
 *
 * A view keeps a `WorkItemViewQuery` (the URL's filters, sort and columns) and a layout. A personal view is listed for
 * its owner only, a shared one for everyone who can view the project; another person's personal view answers 404, as
 * one of another organisation does. A stored query that no longer parses (a later change of `WorkItemQuery`) is
 * answered with `outdated: true`, never refused: the view opens with the built-in filters and "This view's filters are
 * out of date". Deleting a phase moves its items to "No phase".
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { WORK_ITEM_GROUP_FIELDS, WorkItemDate, WorkItemViewQuery } from './specs-work-items.ts'
import { WorkItemNextAnswer } from './work-item-next.ts'
import { TimeZone } from './workspaces.ts'

export const SAVED_VIEW_KINDS = ['table', 'board', 'roadmap'] as const
export type SavedViewKind = (typeof SAVED_VIEW_KINDS)[number]

/** The built-in views of every project (not stored; their ids are these names). */
export const BUILT_IN_VIEWS = ['phase', 'all', 'board', 'roadmap', 'mine', 'blocked'] as const
export type BuiltInView = (typeof BUILT_IN_VIEWS)[number]

export const ROADMAP_ZOOMS = ['week', 'month', 'quarter'] as const
export const BOARD_SWIMLANES = ['assignee', 'spec', 'phase'] as const
export const TABLE_LOOKS = ['list'] as const

/** SPC-11's limits of saved views and phases. */
export const VIEW_LIMITS = {
  /** Personal views one person keeps in one project (and in "My work"). */
  personalPerProject: 100,
  /** Shared views of one project. */
  sharedPerProject: 50,
  nameChars: 100,
  /** Phases of one project that people plan, and as many again that were taken over from the history of its code (PAS-3). */
  phasesPerProject: 200,
  phasesListed: 400,
  phaseNameChars: 100,
  phaseNoteChars: 2000,
  /** Columns a table view remembers. */
  columns: 30,
} as const

const ONE_LINE = /^[^\p{Cc}]*$/u
const Name = z
  .string()
  .trim()
  .min(1)
  .max(VIEW_LIMITS.nameChars)
  .regex(ONE_LINE, { message: 'must not contain control characters' })
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

/** How a view lays its items out: the table's columns and widths, the group field, the board's swimlanes, the roadmap's zoom. */
export const ViewLayout = z.strictObject({
  columns: z
    .array(z.strictObject({ id: z.string().min(1).max(40).regex(/^[a-zA-Z][a-zA-Z0-9_]*$/), width: z.number().int().min(40).max(2000).optional() }))
    .max(VIEW_LIMITS.columns)
    .optional(),
  groupBy: z.enum(WORK_ITEM_GROUP_FIELDS).nullable().optional(),
  swimlanes: z.enum(BOARD_SWIMLANES).nullable().optional(),
  zoom: z.enum(ROADMAP_ZOOMS).optional(),
  /** WRK-4: a `table` drawn as a list of quiet rows under headings. Absent: the table with its columns, as every view of before. */
  look: z.enum(TABLE_LOOKS).optional(),
  /** Groups shown folded (the board's Done and Canceled by default), by value. */
  collapsed: z.array(z.string().min(1).max(200)).max(50).optional(),
})
export type ViewLayout = z.infer<typeof ViewLayout>

/** A saved view as the API answers it. */
export const SavedView = z.strictObject({
  id: Id,
  /** The project, or null for a view of "My work". */
  projectId: Id.nullable(),
  /** The owner; null after they deleted their account. */
  ownerId: Id.nullable(),
  /** The owner's display name; null once they are no longer a member (the page then says "Former member"). */
  ownerName: z.string().max(200).nullable(),
  /** The owner is no longer a member of the organisation ("Former member"). */
  ownerFormer: z.boolean(),
  name: z.string().max(VIEW_LIMITS.nameChars * 4),
  kind: z.enum(SAVED_VIEW_KINDS),
  /** The stored query as it is; parse it with `WorkItemViewQuery` (it fails when `outdated`). */
  query: z.record(z.string(), z.unknown()),
  /** The stored query no longer parses: open the view with the built-in filters and say so. */
  outdated: z.boolean(),
  layout: z.record(z.string(), z.unknown()),
  shared: z.boolean(),
  position: z.number().int().min(0),
  /** The caller may rename, change, share or delete it. */
  canEdit: z.boolean(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type SavedView = z.infer<typeof SavedView>

export const SavedViews = z.strictObject({
  items: z.array(SavedView).max(VIEW_LIMITS.personalPerProject + VIEW_LIMITS.sharedPerProject + 50),
})

/** `POST …/views`: a new view (personal unless `shared`; sharing needs `specs.workItem.write`). */
export const CreateSavedViewBody = z.strictObject({
  name: Name,
  kind: z.enum(SAVED_VIEW_KINDS),
  query: WorkItemViewQuery,
  layout: ViewLayout.optional(),
  shared: z.boolean().optional(),
})
export type CreateSavedViewBody = z.input<typeof CreateSavedViewBody>

/** `POST …/my-work/views`: a personal view of "My work" (never shared). */
export const CreateMyWorkViewBody = CreateSavedViewBody.omit({ shared: true })
export type CreateMyWorkViewBody = z.input<typeof CreateMyWorkViewBody>

/** `PATCH /views/:viewId`: what to change (a query given replaces the stored one, so it fixes an outdated view). */
export const UpdateSavedViewBody = z
  .strictObject({
    name: Name.optional(),
    query: WorkItemViewQuery.optional(),
    layout: ViewLayout.optional(),
    shared: z.boolean().optional(),
    position: z.number().int().min(0).max(10_000).optional(),
    /** What the person saw of what they change. When somebody else has written something else there since, nothing happens: 409 `changed_meanwhile`, with what stands there `now`. */
    was: z.strictObject({ name: z.string().max(VIEW_LIMITS.nameChars * 4).optional(), query: z.record(z.string(), z.unknown()).optional(), layout: z.record(z.string(), z.unknown()).optional() }).optional(),
  })
  .refine((b) => Object.keys(b).some((key) => key !== 'was'), { message: 'must change at least one field' })
export type UpdateSavedViewBody = z.input<typeof UpdateSavedViewBody>

/** A phase of a project: a name, its place among the others, and its dates. */
export const WorkItemPhase = z.strictObject({
  id: Id,
  projectId: Id,
  name: z.string().max(VIEW_LIMITS.phaseNameChars * 4),
  position: z.number().int().min(0),
  startDate: WorkItemDate.nullable(),
  targetDate: WorkItemDate.nullable(),
  /** What was said about its time, one line for each thing (KNW-4: "Invoice payment: not before February"). Absent: nothing. */
  note: z.string().max(VIEW_LIMITS.phaseNoteChars).optional(),
  /** PAS-2: it was not planned here, but taken over from the history of the code. */
  fromPast: z.literal(true).optional(),
  /** Items in the phase, the canceled ones too. */
  itemCount: z.number().int().min(0),
  /** Those that are done, and those that are neither done nor canceled: "2 of 5 done" is `doneCount` of both together. */
  doneCount: z.number().int().min(0),
  openCount: z.number().int().min(0),
  /** The phase is finished: something in it is done and nothing is open. When the last of its items was done; null while it is not. */
  finishedAt: Timestamp.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type WorkItemPhase = z.infer<typeof WorkItemPhase>

export const WorkItemPhases = z.strictObject({
  items: z.array(WorkItemPhase).max(VIEW_LIMITS.phasesListed),
  /** PAS-2: how many items of the project were taken over from the history of the code, in a phase or in none. Absent: none. */
  itemsFromPast: z.number().int().min(1).optional(),
})
export type WorkItemPhases = z.infer<typeof WorkItemPhases>

const PhaseName = z
  .string()
  .trim()
  .min(1)
  .max(VIEW_LIMITS.phaseNameChars)
  .regex(ONE_LINE, { message: 'must not contain control characters' })
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

/** The note of a phase; null clears it. */
const PhaseNote = z
  .string()
  .trim()
  .max(VIEW_LIMITS.phaseNoteChars)
  .refine((v) => !/[\u0000-\u0009\u000b-\u001f\u007f]/.test(v), { message: 'must not contain control characters' })
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
  .transform((v) => v || null)

const datesInOrder = (b: { startDate?: string | null; targetDate?: string | null }) => !b.startDate || !b.targetDate || b.targetDate >= b.startDate
const DATES_MESSAGE = { message: 'targetDate must not be before startDate', path: ['targetDate'] }

/** `POST …/phases`: a new phase (last unless `position` places it; names are unique in a project, ignoring case). */
export const CreateWorkItemPhaseBody = z
  .strictObject({
    name: PhaseName,
    position: z.number().int().min(0).max(VIEW_LIMITS.phasesListed).optional(),
    startDate: WorkItemDate.nullable().optional(),
    targetDate: WorkItemDate.nullable().optional(),
    note: PhaseNote.nullable().optional(),
  })
  .refine(datesInOrder, DATES_MESSAGE)
export type CreateWorkItemPhaseBody = z.input<typeof CreateWorkItemPhaseBody>

/** `PATCH /phases/:phaseId`: rename, move among the others (the rest shift), change dates or the note (null clears one). */
export const UpdateWorkItemPhaseBody = z
  .strictObject({
    name: PhaseName.optional(),
    position: z.number().int().min(0).max(VIEW_LIMITS.phasesListed).optional(),
    startDate: WorkItemDate.nullable().optional(),
    targetDate: WorkItemDate.nullable().optional(),
    note: PhaseNote.nullable().optional(),
    /**
     * What stood in the fields that change, as far as the sender knows. When somebody else changed one of them since, nothing changes: 409
     * `version_conflict`, `details` with the `name`, `startDate`, `targetDate` and `note` as they are now.
     */
    was: z.strictObject({ name: z.string(), startDate: z.string().nullable(), targetDate: z.string().nullable(), note: z.string().nullable() }).partial().optional(),
  })
  .refine((b) => Object.keys(b).some((field) => field !== 'was'), { message: 'must change at least one field' })
  .refine(datesInOrder, DATES_MESSAGE)
export type UpdateWorkItemPhaseBody = z.input<typeof UpdateWorkItemPhaseBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const ViewParams = z.strictObject({ orgId: Id, viewId: Id })
const PhaseParams = z.strictObject({ orgId: Id, phaseId: Id })

export const SPECS_VIEW_ROUTES = {
  'specs.views.list': defineRoute({
    id: 'specs.views.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/views',
    params: ProjectParams,
    response: SavedViews,
    auth: 'session',
    scope: 'org',
  }),
  'specs.views.create': defineRoute({
    id: 'specs.views.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/views',
    params: ProjectParams,
    body: CreateSavedViewBody,
    response: SavedView,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.views.myWorkList': defineRoute({
    id: 'specs.views.myWorkList',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/my-work/views',
    params: z.strictObject({ orgId: Id }),
    response: SavedViews,
    auth: 'session',
    scope: 'org',
  }),
  'specs.views.myWorkCreate': defineRoute({
    id: 'specs.views.myWorkCreate',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/my-work/views',
    params: z.strictObject({ orgId: Id }),
    body: CreateMyWorkViewBody,
    response: SavedView,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.views.update': defineRoute({
    id: 'specs.views.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/views/:viewId',
    params: ViewParams,
    body: UpdateSavedViewBody,
    response: SavedView,
    auth: 'session',
    scope: 'org',
  }),
  'specs.views.delete': defineRoute({
    id: 'specs.views.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/views/:viewId',
    params: ViewParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.next': defineRoute({
    id: 'specs.workItems.next',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/work-items/next',
    params: ProjectParams,
    // whose day it is, for the phase that work goes on in
    query: z.strictObject({ tz: TimeZone.optional() }),
    response: WorkItemNextAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.phases.list': defineRoute({
    id: 'specs.phases.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/phases',
    params: ProjectParams,
    response: WorkItemPhases,
    auth: 'session',
    scope: 'org',
  }),
  'specs.phases.create': defineRoute({
    id: 'specs.phases.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/phases',
    params: ProjectParams,
    body: CreateWorkItemPhaseBody,
    response: WorkItemPhase,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.phases.update': defineRoute({
    id: 'specs.phases.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/phases/:phaseId',
    params: PhaseParams,
    body: UpdateWorkItemPhaseBody,
    response: WorkItemPhase,
    auth: 'session',
    scope: 'org',
  }),
  'specs.phases.delete': defineRoute({
    id: 'specs.phases.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/phases/:phaseId',
    params: PhaseParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
