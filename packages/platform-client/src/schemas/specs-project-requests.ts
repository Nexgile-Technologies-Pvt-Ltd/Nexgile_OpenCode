/**
 * Requests between projects (SGN-5): a project asks another project of its organisation for something it needs by a
 * date, and hears yes with a date, or no with a reason.
 *
 * GET   /api/v1/orgs/:orgId/spec-projects/:projectId/requests                       specs.projectRequests.list      specs.project.view
 * POST  /api/v1/orgs/:orgId/spec-projects/:projectId/requests                       specs.projectRequests.create    specs.workItem.write
 * GET   /api/v1/orgs/:orgId/spec-projects/:projectId/requests/targets               specs.projectRequests.targets   specs.workItem.write
 * PUT   /api/v1/orgs/:orgId/spec-projects/:projectId/requests/settings              specs.projectRequests.settings  specs.project.manage
 * GET   /api/v1/orgs/:orgId/spec-projects/:projectId/requests/:requestId            specs.projectRequests.get       specs.project.view
 * PATCH /api/v1/orgs/:orgId/spec-projects/:projectId/requests/:requestId            specs.projectRequests.update    specs.workItem.write (the asking project)
 * POST  /api/v1/orgs/:orgId/spec-projects/:projectId/requests/:requestId/withdraw   specs.projectRequests.withdraw  specs.workItem.write (the asking project)
 * POST  /api/v1/orgs/:orgId/spec-projects/:projectId/requests/:requestId/accept     specs.projectRequests.accept    specs.workItem.write (who answers for the receiving project)
 * POST  /api/v1/orgs/:orgId/spec-projects/:projectId/requests/:requestId/refuse     specs.projectRequests.refuse    specs.workItem.write (who answers for the receiving project)
 * POST  /api/v1/orgs/:orgId/spec-projects/:projectId/requests/:requestId/date       specs.projectRequests.move      specs.workItem.write (who answers for the receiving project)
 *
 * `:projectId` is the side the caller stands on: a request answers from its asking project (`side` `asked`) and from its
 * receiving one (`received`), and 404 from any other. Those who answer for the receiving project are its Owners and
 * Admins and the person it names for requests; anyone else who may write there gets 403.
 *
 * Both sides read the title, the need, the dates, the state, the other project's name and the key of the other work
 * item, and nothing else of the other project: people's names are shown to their own side only, and the other project's
 * key only to someone with a role there.
 *
 * The date promised is the due date of the work item that answers, wherever it is changed; that item done makes the
 * request done. While a request is `sent` or `accepted`, the item it was sent for waits. Writes name the `version` they
 * read (409 `version_conflict`); an act its state does not take answers 409 `conflict` with `details.reason`; accepting
 * with an item that waits for the asking one answers 409 `dependency_cycle` with `details.projects`. While the kill switch
 * `specs.project_requests` is off, every route here answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Page, PageQuery, Timestamp } from './common.ts'
import { PROJECT_REQUEST_KEY_PATTERN, PROJECT_REQUEST_SIDES, PROJECT_REQUEST_STATES, PROJECT_REQUEST_WARNINGS } from './project-request-codes.ts'
import { WORK_ITEM_LIMITS, WORK_ITEM_STATUSES, WorkItemRef } from './specs-work-items.ts'

export const PROJECT_REQUEST_LIMITS = {
  titleChars: 300,
  /** What is needed, in UTF-8 bytes: it becomes the purpose of the item that answers. */
  needBytes: WORK_ITEM_LIMITS.sectionBytes,
  /** Why a request was refused. */
  reasonChars: 2_000,
  /** Requests of one work item that are sent or accepted. */
  openPerItem: 20,
  /** Requests a project has sent that are sent or accepted. */
  openPerProject: 500,
  /** Working days (Monday to Friday) without an answer after which the asking side is warned. */
  unansweredWorkingDays: 5,
  /** Projects one answer of `targets` lists. */
  targetsPage: 50,
  /** Requests one work item answers, as its page lists them. */
  answersListed: 50,
} as const

const RequestKey = z.string().max(17).regex(PROJECT_REQUEST_KEY_PATTERN)

const Day = z.iso.date()
const Person = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })

export const ProjectRequestSummary = z.strictObject({
  id: Id,
  key: RequestKey,
  side: z.enum(PROJECT_REQUEST_SIDES),
  title: z.string().max(PROJECT_REQUEST_LIMITS.titleChars * 4),
  neededBy: Day,
  state: z.enum(PROJECT_REQUEST_STATES),
  /** The date promised; kept when the item that answers loses its date. */
  acceptedFor: Day.nullable(),
  sentAt: Timestamp,
  answeredAt: Timestamp.nullable(),
  /** The other project: its key only for someone with a role there. `gone`: archived or deleted. */
  project: z.strictObject({ name: z.string().max(120), key: z.string().max(6).nullable(), gone: z.boolean() }),
  /** The work item on the caller's side: the one it was sent for, or the one that answers. */
  item: z.strictObject({ id: Id, key: z.string().max(16), title: z.string().max(WORK_ITEM_LIMITS.titleChars * 4), status: z.enum(WORK_ITEM_STATUSES) }).nullable(),
  /** The spec it was sent for (`asked` only). */
  spec: z.strictObject({ id: Id, slug: z.string().max(64), title: z.string().max(800) }).nullable(),
  /** The key of the work item on the other side. */
  otherItemKey: z.string().max(16).nullable(),
  warnings: z.array(z.enum(PROJECT_REQUEST_WARNINGS)).max(PROJECT_REQUEST_WARNINGS.length),
  version: z.number().int().min(1),
})
export type ProjectRequestSummary = z.infer<typeof ProjectRequestSummary>

/** What the caller may do with a request now. */
export const PROJECT_REQUEST_ACTS = ['edit', 'withdraw', 'accept', 'refuse', 'move'] as const
export type ProjectRequestAct = (typeof PROJECT_REQUEST_ACTS)[number]

export const ProjectRequest = ProjectRequestSummary.extend({
  need: z.string().max(PROJECT_REQUEST_LIMITS.needBytes),
  /** Why it was refused. */
  reason: z.string().max(PROJECT_REQUEST_LIMITS.reasonChars * 2).nullable(),
  /** The person of the caller's side: who sent it, or who answered. */
  by: Person.nullable(),
  allowed: z.array(z.enum(PROJECT_REQUEST_ACTS)).max(PROJECT_REQUEST_ACTS.length),
})
export type ProjectRequest = z.infer<typeof ProjectRequest>

export const ProjectRequestSettings = z.strictObject({
  /** Whether other projects may send requests; until somebody says so, a project the whole organisation sees takes them. */
  allowed: z.boolean(),
  /** Who hears of new requests and may answer them beside the Owners and Admins; null: the project's Owners hear. */
  person: Person.nullable(),
})
export type ProjectRequestSettings = z.infer<typeof ProjectRequestSettings>

export const ProjectRequestList = Page(ProjectRequestSummary).extend({
  /** Open requests of each list. */
  counts: z.strictObject({ asked: z.number().int().min(0), received: z.number().int().min(0) }),
  settings: ProjectRequestSettings,
  mayAsk: z.boolean(),
  mayChangeSettings: z.boolean(),
})
export type ProjectRequestList = z.infer<typeof ProjectRequestList>

/** A project that takes requests: its name, whatever the caller may see there; its key only for someone with a role there. */
export const ProjectRequestTargets = z.strictObject({
  items: z.array(z.strictObject({ id: Id, name: z.string().max(120), key: z.string().max(6).optional() })).max(PROJECT_REQUEST_LIMITS.targetsPage),
  /** More projects match: the caller should type more of the name. */
  more: z.boolean(),
})
export type ProjectRequestTargets = z.infer<typeof ProjectRequestTargets>

const ONE_LINE = /^[^\p{Cc}]*$/u
const MULTI_LINE = /^(?:[^\p{Cc}]|[\t\n\r])*$/u
const Title = z
  .string()
  .trim()
  .min(1)
  .max(PROJECT_REQUEST_LIMITS.titleChars * 4)
  .regex(ONE_LINE, { message: 'must not contain control characters' })
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
  .refine((s) => [...s].length <= PROJECT_REQUEST_LIMITS.titleChars, { message: `must be at most ${PROJECT_REQUEST_LIMITS.titleChars} characters` })
const Need = z
  .string()
  .trim()
  .min(1)
  .max(PROJECT_REQUEST_LIMITS.needBytes)
  .regex(MULTI_LINE, { message: 'must not contain control characters other than line breaks and tabs' })
  .refine((s) => new TextEncoder().encode(s).length <= PROJECT_REQUEST_LIMITS.needBytes, { message: `must be at most ${PROJECT_REQUEST_LIMITS.needBytes} bytes` })
const Reason = z
  .string()
  .trim()
  .min(1)
  .max(PROJECT_REQUEST_LIMITS.reasonChars * 2)
  .regex(MULTI_LINE, { message: 'must not contain control characters other than line breaks and tabs' })
  .refine((s) => [...s].length <= PROJECT_REQUEST_LIMITS.reasonChars, { message: `must be at most ${PROJECT_REQUEST_LIMITS.reasonChars} characters` })
const Version = z.number().int().min(1)

export const CreateProjectRequestBody = z
  .strictObject({
    toProjectId: Id,
    title: Title,
    need: Need,
    neededBy: Day,
    /** The work item that waits for it, or the spec that needs it: one of the two, of the asking project. */
    item: WorkItemRef.optional(),
    specId: Id.optional(),
  })
  .refine((b) => (b.item === undefined) !== (b.specId === undefined), { message: 'name either a work item or a spec: one of them, not both', path: ['item'] })
export type CreateProjectRequestBody = z.infer<typeof CreateProjectRequestBody>

export const UpdateProjectRequestBody = z
  .strictObject({ version: Version, title: Title.optional(), need: Need.optional(), neededBy: Day.optional() })
  .refine((b) => b.title !== undefined || b.need !== undefined || b.neededBy !== undefined, { message: 'names nothing to change' })
export type UpdateProjectRequestBody = z.infer<typeof UpdateProjectRequestBody>

/** Without `item`, a new work item is made from the request; with it, that item answers. `date` becomes its due date. */
export const AcceptProjectRequestBody = z.strictObject({ version: Version, date: Day, item: WorkItemRef.optional() })
export type AcceptProjectRequestBody = z.infer<typeof AcceptProjectRequestBody>

export const RefuseProjectRequestBody = z.strictObject({ version: Version, reason: Reason })
export type RefuseProjectRequestBody = z.infer<typeof RefuseProjectRequestBody>

export const MoveProjectRequestBody = z.strictObject({ version: Version, date: Day })
export const ProjectRequestVersionBody = z.strictObject({ version: Version })

const RequestRules = z.strictObject({ allowed: z.boolean(), personId: Id.nullable() })
/** `expected`: what the change was made from. When somebody changed it since, nothing changes: 409 `conflict`, `details: { reason: 'settings_changed', current }`. */
export const UpdateProjectRequestSettingsBody = RequestRules.extend({ expected: RequestRules.optional() })
export type UpdateProjectRequestSettingsBody = z.infer<typeof UpdateProjectRequestSettingsBody>

/** `open`: sent and accepted ones. `late`: those of them that come later than they are needed, or are needed before today. */
export const PROJECT_REQUEST_FILTERS = ['open', 'late', ...PROJECT_REQUEST_STATES] as const
export type ProjectRequestFilter = (typeof PROJECT_REQUEST_FILTERS)[number]

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const RequestParams = z.strictObject({ orgId: Id, projectId: Id, requestId: Id })
const BASE = '/api/v1/orgs/:orgId/spec-projects/:projectId/requests' as const

export const SPECS_PROJECT_REQUEST_ROUTES = {
  'specs.projectRequests.list': defineRoute({
    id: 'specs.projectRequests.list',
    method: 'GET',
    path: BASE,
    params: ProjectParams,
    /** `side`: what the project needs from others (`asked`), or what others need from it. */
    query: PageQuery.extend({ side: z.enum(PROJECT_REQUEST_SIDES), show: z.enum(PROJECT_REQUEST_FILTERS).optional(), specId: Id.optional() }),
    response: ProjectRequestList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectRequests.create': defineRoute({
    id: 'specs.projectRequests.create',
    method: 'POST',
    path: BASE,
    params: ProjectParams,
    body: CreateProjectRequestBody,
    response: ProjectRequest,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.projectRequests.targets': defineRoute({
    id: 'specs.projectRequests.targets',
    method: 'GET',
    path: `${BASE}/targets`,
    params: ProjectParams,
    query: z.strictObject({ q: z.string().trim().max(120).optional() }),
    response: ProjectRequestTargets,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectRequests.settings': defineRoute({
    id: 'specs.projectRequests.settings',
    method: 'PUT',
    path: `${BASE}/settings`,
    params: ProjectParams,
    body: UpdateProjectRequestSettingsBody,
    response: ProjectRequestSettings,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectRequests.get': defineRoute({
    id: 'specs.projectRequests.get',
    method: 'GET',
    path: `${BASE}/:requestId`,
    params: RequestParams,
    response: ProjectRequest,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectRequests.update': defineRoute({
    id: 'specs.projectRequests.update',
    method: 'PATCH',
    path: `${BASE}/:requestId`,
    params: RequestParams,
    body: UpdateProjectRequestBody,
    response: ProjectRequest,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectRequests.withdraw': defineRoute({
    id: 'specs.projectRequests.withdraw',
    method: 'POST',
    path: `${BASE}/:requestId/withdraw`,
    params: RequestParams,
    body: ProjectRequestVersionBody,
    response: ProjectRequest,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectRequests.accept': defineRoute({
    id: 'specs.projectRequests.accept',
    method: 'POST',
    path: `${BASE}/:requestId/accept`,
    params: RequestParams,
    body: AcceptProjectRequestBody,
    response: ProjectRequest,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectRequests.refuse': defineRoute({
    id: 'specs.projectRequests.refuse',
    method: 'POST',
    path: `${BASE}/:requestId/refuse`,
    params: RequestParams,
    body: RefuseProjectRequestBody,
    response: ProjectRequest,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projectRequests.move': defineRoute({
    id: 'specs.projectRequests.move',
    method: 'POST',
    path: `${BASE}/:requestId/date`,
    params: RequestParams,
    body: MoveProjectRequestBody,
    response: ProjectRequest,
    auth: 'session',
    scope: 'org',
  }),
} as const
