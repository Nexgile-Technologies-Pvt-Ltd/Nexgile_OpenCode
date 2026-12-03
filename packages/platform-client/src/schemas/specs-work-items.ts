/**
 * Work items (SPC-10): records with a key people can say aloud (`NEX-12`), made from the task lines of `tasks.md` or
 * on their own (a project's backlog), with assignee, status, priority, type, parent, phase, dates, labels, a
 * description, the requirement ids they cover, dependencies, links to pull requests and cloud threads, a history and a
 * discussion. SPC-11 adds the views, saved views and phases; SPC-12 the pull request status (`specs-prs.ts`); HND-01/02/03
 * work on them.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/work-items            specs.workItems.list              specs.project.view
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/work-items            specs.workItems.create            specs.workItem.write
 * GET    /api/v1/orgs/:orgId/work-items/:key                                specs.workItems.get               specs.project.view
 * PATCH  /api/v1/orgs/:orgId/work-items/:key                                specs.workItems.update            specs.workItem.write
 * POST   /api/v1/orgs/:orgId/work-items/:key/cancel                         specs.workItems.cancel            specs.workItem.write
 * POST   /api/v1/orgs/:orgId/work-items/:key/restore                        specs.workItems.restore           specs.workItem.write
 * DELETE /api/v1/orgs/:orgId/work-items/:key                                specs.workItems.delete            specs.workItem.delete
 * POST   /api/v1/orgs/:orgId/work-items/:key/dependencies                   specs.workItems.addDependency     specs.workItem.write
 * DELETE /api/v1/orgs/:orgId/work-items/:key/dependencies/:otherKey         specs.workItems.removeDependency  specs.workItem.write
 * POST   /api/v1/orgs/:orgId/work-items/:key/links                          specs.workItems.addLink           specs.workItem.write
 * DELETE /api/v1/orgs/:orgId/work-items/:key/links/:linkId                  specs.workItems.removeLink        specs.workItem.write
 * GET    /api/v1/orgs/:orgId/work-items/:key/events                         specs.workItems.events            specs.project.view
 * GET    /api/v1/orgs/:orgId/work-items/:key/comments                       specs.workItems.comments          specs.project.view
 * POST   /api/v1/orgs/:orgId/work-items/:key/comments                       specs.workItems.comment           specs.document.comment
 * POST   /api/v1/orgs/:orgId/specs/:specId/work-items/generate              specs.workItems.generate          specs.workItem.write
 *
 * `:key` is an item's key (`NEX-12`) or its id. A key of another organisation, or of a project the caller cannot see,
 * answers 404 on every route. Writes name the `version` they read (409 `version_conflict` with the current item).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, Timestamp } from './common.ts'
import { COMMENT_LIMITS } from './specs-comments.ts'

/** Statuses, in the order of the board (SPC-11). */
export const WORK_ITEM_STATUSES = ['backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done', 'canceled'] as const
export type WorkItemStatus = (typeof WORK_ITEM_STATUSES)[number]
export const WORK_ITEM_PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const
export type WorkItemPriority = (typeof WORK_ITEM_PRIORITIES)[number]
export const WORK_ITEM_TYPES = ['feature', 'bug', 'chore', 'test', 'docs'] as const
export type WorkItemType = (typeof WORK_ITEM_TYPES)[number]
/** Who acts: a person, or a program acting for one. */
export const WORK_ITEM_ACTOR_SOURCES = ['person', 'agent', 'automation', 'mcp', 'api'] as const
export type WorkItemActorSource = (typeof WORK_ITEM_ACTOR_SOURCES)[number]
/** Where a change in an item's history came from: an actor, the task line in `tasks.md`, GitHub (SPC-12) or the platform. */
export const WORK_ITEM_EVENT_SOURCES = [...WORK_ITEM_ACTOR_SOURCES, 'tasks_md', 'github', 'system'] as const
export type WorkItemEventSource = (typeof WORK_ITEM_EVENT_SOURCES)[number]
export const WORK_ITEM_LINK_KINDS = ['pull_request', 'thread'] as const
export type WorkItemLinkKind = (typeof WORK_ITEM_LINK_KINDS)[number]
/** `manual`: added on the item; `mention`: SPC-12 found the key in a pull request; `thread`: HND-02's cloud run; `mcp`: HND-01. */
export const WORK_ITEM_LINK_ORIGINS = ['manual', 'mention', 'thread', 'mcp'] as const
export type WorkItemLinkOrigin = (typeof WORK_ITEM_LINK_ORIGINS)[number]
/** `tasks`: the task's `_Depends:_` line (follows the document); `record`: added on the item. */
export const WORK_ITEM_DEPENDENCY_ORIGINS = ['tasks', 'record'] as const
export type WorkItemDependencyOrigin = (typeof WORK_ITEM_DEPENDENCY_ORIGINS)[number]

/** A thread pull request's states (packages/shared `threadPrSchema`), which SPC-12 fills in. */
export const WORK_ITEM_PR_STATES = ['open', 'draft', 'merged', 'closed'] as const
export const WORK_ITEM_PR_CHECKS = ['none', 'pending', 'passing', 'failing'] as const
export const WORK_ITEM_PR_REVIEWS = ['none', 'review_required', 'changes_requested', 'approved'] as const

/** The fields of an item, as `fields` of the activity rows and the `field` of a history event names them. */
export const WORK_ITEM_FIELDS = [
  'title',
  'status',
  'priority',
  'type',
  'assignee',
  'parent',
  'phase',
  'startDate',
  'dueDate',
  'labels',
  'purpose',
  'acceptance',
  'outOfScope',
  'requirementIds',
  'blockedReason',
  'spec',
  'dependencies',
  'links',
  'detached',
] as const
export type WorkItemField = (typeof WORK_ITEM_FIELDS)[number]

/** Limits of SPC-10 step 9. */
export const WORK_ITEM_LIMITS = {
  itemsPerProject: 20_000,
  dependenciesPerItem: 50,
  linksPerItem: 50,
  /** Characters (code points), as PostgreSQL's `length()` counts them. */
  titleChars: 300,
  /** UTF-8 bytes of each description section (`purpose`, `outOfScope`, and all of `acceptance` together). */
  sectionBytes: 16_384,
  acceptanceLines: 100,
  blockedReasonChars: 2000,
  requirementIds: 100,
  labelsPerItem: 20,
  labelsPerProject: 500,
  labelChars: 50,
  /** Writes per minute: a person (each route counts its own), and an MCP client or API token once routes take them (HND-01). */
  personWritesPerMinute: 120,
  programWritesPerMinute: 300,
  /** The Markdown brief for agents (`?include=brief`), UTF-8 bytes; each registered section has this long. */
  briefBytes: 65_536,
  briefSectionMs: 2000,
  /** Items, events and comments one list page holds. */
  pageMax: 100,
  /** Characters of a list's `q`. */
  queryChars: 200,
} as const

/** A work item's key: the project's key, a dash and its number (`NEX-12`). */
export const WORK_ITEM_KEY_PATTERN = /^[A-Z][A-Z0-9]{1,5}-[1-9][0-9]{0,8}$/
/** An item named in a path or a body: its key or its id. */
export const WORK_ITEM_REF_PATTERN = /^(?:[A-Z][A-Z0-9]{1,5}-[1-9][0-9]{0,8}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/

/** True when `value` is a work item key (`NEX-12`). */
export function isWorkItemKey(value: string): boolean {
  return WORK_ITEM_KEY_PATTERN.test(value)
}

/** The key of item `number` of the project with key `projectKey`. */
export function workItemKey(projectKey: string, number: number): string {
  return `${projectKey}-${number}`
}

export const WorkItemKey = z.string().max(16).regex(WORK_ITEM_KEY_PATTERN, { message: 'is not a work item key such as NEX-12' })
/** A key or an id. */
export const WorkItemRef = z.string().max(36).regex(WORK_ITEM_REF_PATTERN, { message: 'is not a work item key or id' })

/** Text on one line: no control characters. */
const ONE_LINE = /^[^\p{Cc}]*$/u
/** Text that may hold line breaks and tabs, but no other control characters. */
const MULTI_LINE = /^(?:[^\p{Cc}]|[\t\n\r])*$/u
const codePoints = (s: string) => [...s].length
const utf8Bytes = (s: string) => new TextEncoder().encode(s).length

/** A title: 1 to 300 characters on one line (trimmed). */
export const WorkItemTitle = z
  .string()
  .trim()
  .min(1)
  .max(WORK_ITEM_LIMITS.titleChars * 4)
  .regex(ONE_LINE, { message: 'must not contain control characters' })
  .refine((s) => codePoints(s) <= WORK_ITEM_LIMITS.titleChars, { message: `must be at most ${WORK_ITEM_LIMITS.titleChars} characters` })

/** One section of a description: Markdown of at most 16 KB. */
const Section = z
  .string()
  .max(WORK_ITEM_LIMITS.sectionBytes)
  .regex(MULTI_LINE, { message: 'must not contain control characters other than line breaks and tabs' })
  .refine((s) => utf8Bytes(s) <= WORK_ITEM_LIMITS.sectionBytes, { message: `must be at most ${WORK_ITEM_LIMITS.sectionBytes} bytes` })

const AcceptanceLine = z.string().trim().min(1).max(2000).regex(ONE_LINE, { message: 'must not contain control characters' })
const Acceptance = z
  .array(AcceptanceLine)
  .max(WORK_ITEM_LIMITS.acceptanceLines)
  .refine((lines) => utf8Bytes(lines.join('\n')) <= WORK_ITEM_LIMITS.sectionBytes, { message: `must be at most ${WORK_ITEM_LIMITS.sectionBytes} bytes together` })

/** The description: `purpose` and `outOfScope` (Markdown) and the item's own acceptance lines. */
export const WorkItemDescription = z.strictObject({
  purpose: Section,
  acceptance: Acceptance,
  outOfScope: Section,
})
export type WorkItemDescription = z.infer<typeof WorkItemDescription>

/** A criterion id of the spec's requirements (`1.2`) or bugfix (`E1`, `C1`) document. */
export const RequirementId = z.string().min(1).max(32).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,31}$/, { message: 'is not a criterion id such as 1.2' })
const RequirementIds = z
  .array(RequirementId)
  .max(WORK_ITEM_LIMITS.requirementIds)
  .refine((ids) => new Set(ids).size === ids.length, { message: 'must not repeat an id' })

export const LabelName = z.string().trim().min(1).max(WORK_ITEM_LIMITS.labelChars).regex(ONE_LINE, { message: 'must not contain control characters' })
const LabelNames = z
  .array(LabelName)
  .max(WORK_ITEM_LIMITS.labelsPerItem)
  .refine((names) => new Set(names.map((n) => n.toLowerCase())).size === names.length, { message: 'must not repeat a label' })

export const BlockedReason = z.string().trim().min(1).max(WORK_ITEM_LIMITS.blockedReasonChars).regex(MULTI_LINE, { message: 'must not contain control characters other than line breaks and tabs' })

/** A calendar date, `2026-12-03`. */
export const WorkItemDate = z.iso.date()

export const WorkItemLabel = z.strictObject({
  id: Id,
  name: z.string().max(WORK_ITEM_LIMITS.labelChars),
  colour: z.string().regex(/^#[0-9a-f]{6}$/),
})
export type WorkItemLabel = z.infer<typeof WorkItemLabel>

export const WorkItemTaskRef = z.strictObject({
  specId: Id,
  documentId: Id,
  /** The task's id as written in `tasks.md` (`2.1`); it may change when tasks are renumbered (the key does not). */
  taskId: z.string().max(32),
})
export type WorkItemTaskRef = z.infer<typeof WorkItemTaskRef>

/** One work item. */
export const WorkItem = z.strictObject({
  id: Id,
  key: WorkItemKey,
  number: z.number().int().min(1),
  projectId: Id,
  specId: Id.nullable(),
  title: z.string().max(WORK_ITEM_LIMITS.titleChars * 4),
  status: z.enum(WORK_ITEM_STATUSES),
  priority: z.enum(WORK_ITEM_PRIORITIES),
  type: z.enum(WORK_ITEM_TYPES),
  assigneeId: Id.nullable(),
  assigneeName: z.string().max(200).nullable(),
  /** The assignee is no longer a member of the organisation ("Former member" until someone changes it). */
  assigneeFormer: z.boolean(),
  parentId: Id.nullable(),
  parentKey: WorkItemKey.nullable(),
  phaseId: Id.nullable(),
  startDate: WorkItemDate.nullable(),
  dueDate: WorkItemDate.nullable(),
  labels: z.array(WorkItemLabel).max(WORK_ITEM_LIMITS.labelsPerItem),
  description: WorkItemDescription,
  requirementIds: z.array(z.string().max(32)).max(WORK_ITEM_LIMITS.requirementIds),
  blockedReason: z.string().max(WORK_ITEM_LIMITS.blockedReasonChars).nullable(),
  /** Who set Blocked and through what (an agent's badge on the reason). */
  blockedBy: z.strictObject({ userId: Id.nullable(), source: z.enum([...WORK_ITEM_ACTOR_SOURCES, 'system']) }).nullable(),
  taskRef: WorkItemTaskRef.nullable(),
  orderKey: z.string().max(64).nullable(),
  /** The linked task line was removed from `tasks.md`. */
  detachedAt: Timestamp.nullable(),
  /** Made by generation, its `_Item:` line not written yet. */
  pendingLink: z.boolean(),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  version: z.number().int().min(1),
})
export type WorkItem = z.infer<typeof WorkItem>

/** Another item, as a dependency, the parent or a child shows it. */
export const WorkItemRefView = z.strictObject({
  id: Id,
  key: WorkItemKey,
  title: z.string().max(WORK_ITEM_LIMITS.titleChars * 4),
  status: z.enum(WORK_ITEM_STATUSES),
})
export const WorkItemDependency = WorkItemRefView.extend({ origin: z.enum(WORK_ITEM_DEPENDENCY_ORIGINS) })
export type WorkItemDependency = z.infer<typeof WorkItemDependency>

export const PullRequestRef = z.strictObject({
  /** `owner/name` of a repository connected to the project. */
  repo: z.string().max(512),
  number: z.number().int().min(1),
  url: z.string().max(2048),
  title: z.string().max(1024).nullable(),
  state: z.enum(WORK_ITEM_PR_STATES).nullable(),
  checks: z.enum(WORK_ITEM_PR_CHECKS).nullable(),
  review: z.enum(WORK_ITEM_PR_REVIEWS).nullable(),
  /** SPC-12, absent until the pull request is first read: its head branch, author, GitHub's last change and merge time. */
  headRef: z.string().max(255).nullable().optional(),
  author: z.string().max(100).nullable().optional(),
  updatedAt: Timestamp.nullable().optional(),
  mergedAt: Timestamp.nullable().optional(),
  /** GitHub stopped returning the pull request, or its installation went, at this time ("Not reachable"); the fields above are the last read. */
  staleSince: Timestamp.nullable().optional(),
})
export const ThreadRef = z.strictObject({
  workspaceId: Id,
  threadId: z.string().min(1).max(200),
  url: z.string().max(2048).nullable(),
})

export const WorkItemLink = z.discriminatedUnion('kind', [
  z.strictObject({ id: Id, kind: z.literal('pull_request'), ref: PullRequestRef, origin: z.enum(WORK_ITEM_LINK_ORIGINS), createdBy: Id.nullable(), createdAt: Timestamp }),
  z.strictObject({ id: Id, kind: z.literal('thread'), ref: ThreadRef, origin: z.enum(WORK_ITEM_LINK_ORIGINS), createdBy: Id.nullable(), createdAt: Timestamp }),
])
export type WorkItemLink = z.infer<typeof WorkItemLink>

/** A linked criterion and its text in the requirements document now (null when the document no longer has it). */
export const WorkItemCriterion = z.strictObject({
  id: z.string().max(32),
  text: z.string().max(4000).nullable(),
})

/** An item with what its page shows: dependencies both ways, links, children, linked criteria, and the brief when asked. */
export const WorkItemDetail = WorkItem.extend({
  waitsFor: z.array(WorkItemDependency).max(WORK_ITEM_LIMITS.dependenciesPerItem),
  blocks: z.array(WorkItemDependency).max(1000),
  links: z.array(WorkItemLink).max(WORK_ITEM_LIMITS.linksPerItem),
  children: z.array(WorkItemRefView).max(1000),
  criteria: z.array(WorkItemCriterion).max(WORK_ITEM_LIMITS.requirementIds),
  /** `?include=brief`: the Markdown brief agents are handed (HND-01, HND-02). */
  brief: z.string().max(WORK_ITEM_LIMITS.briefBytes * 2).optional(),
})
export type WorkItemDetail = z.infer<typeof WorkItemDetail>

export const WorkItemsPage = Page(WorkItem)

/** `GET …/work-items`: one status, `assignee` `me` or a person's id, a spec, a label name, a phase, and words of the title or the key. */
export const WorkItemListQuery = PageQuery.extend({
  status: z.enum(WORK_ITEM_STATUSES).optional(),
  assignee: z.union([z.literal('me'), z.literal('none'), Id]).optional(),
  specId: Id.optional(),
  label: LabelName.optional(),
  phase: Id.optional(),
  q: z.string().trim().min(1).max(WORK_ITEM_LIMITS.queryChars).regex(ONE_LINE, { message: 'must not contain control characters' }).optional(),
})
export type WorkItemListQuery = z.input<typeof WorkItemListQuery>

const DescriptionInput = z.strictObject({ purpose: Section.optional(), acceptance: Acceptance.optional(), outOfScope: Section.optional() })

/** The fields a create or an update may set. */
const fields = {
  title: WorkItemTitle,
  status: z.enum(WORK_ITEM_STATUSES),
  priority: z.enum(WORK_ITEM_PRIORITIES),
  type: z.enum(WORK_ITEM_TYPES),
  assigneeId: Id.nullable(),
  /** Another item of the project, by key or id; null removes it. */
  parent: WorkItemRef.nullable(),
  phaseId: Id.nullable(),
  startDate: WorkItemDate.nullable(),
  dueDate: WorkItemDate.nullable(),
  labels: LabelNames,
  description: DescriptionInput,
  requirementIds: RequirementIds,
  /** Required with status `blocked` (422 `blocked_reason_required` without one). */
  blockedReason: BlockedReason.nullable(),
}

/** `POST …/work-items`: a backlog item of the project, or (with `specId`) an item of one of its specs. */
export const CreateWorkItemBody = z.strictObject({
  title: fields.title,
  specId: Id.nullable().optional(),
  status: z.enum(WORK_ITEM_STATUSES).exclude(['canceled']).optional(),
  priority: fields.priority.optional(),
  type: fields.type.optional(),
  assigneeId: fields.assigneeId.optional(),
  parent: fields.parent.optional(),
  phaseId: fields.phaseId.optional(),
  startDate: fields.startDate.optional(),
  dueDate: fields.dueDate.optional(),
  labels: fields.labels.optional(),
  description: fields.description.optional(),
  requirementIds: fields.requirementIds.optional(),
  blockedReason: fields.blockedReason.optional(),
})
export type CreateWorkItemBody = z.infer<typeof CreateWorkItemBody>

/** `PATCH …/work-items/:key`: the fields to change and the `version` they were read at. */
export const UpdateWorkItemBody = z
  .strictObject({
    version: z.number().int().min(1),
    title: fields.title.optional(),
    status: fields.status.optional(),
    priority: fields.priority.optional(),
    type: fields.type.optional(),
    assigneeId: fields.assigneeId.optional(),
    parent: fields.parent.optional(),
    phaseId: fields.phaseId.optional(),
    startDate: fields.startDate.optional(),
    dueDate: fields.dueDate.optional(),
    labels: fields.labels.optional(),
    description: fields.description.optional(),
    requirementIds: fields.requirementIds.optional(),
    blockedReason: fields.blockedReason.optional(),
    /** An agent setting In progress on an item assigned to someone else takes it over (SPC-10 step 6's claims). */
    takeOver: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== 'version' && k !== 'takeOver'), { message: 'must change at least one field' })
export type UpdateWorkItemBody = z.infer<typeof UpdateWorkItemBody>

/** `POST …/restore`: the `version` read (optional: without it the change applies to the current item). */
export const WorkItemStateBody = z.strictObject({ version: z.number().int().min(1).optional() })

/**
 * `POST …/cancel`: the `version` read, and `children: true` once the person confirmed that the open sub-tasks of its
 * task line are canceled with it (without it, an item with such sub-tasks answers 409 `conflict`, reason
 * `has_children`, with their keys).
 */
export const CancelWorkItemBody = z.strictObject({ version: z.number().int().min(1).optional(), children: z.boolean().optional() })

/** `POST …/specs/:specId/work-items/generate`: the keys of the items made and how many lines were linked to items a stopped run had made. */
export const GenerateWorkItemsResult = z.strictObject({
  created: z.array(WorkItemKey).max(WORK_ITEM_LIMITS.itemsPerProject),
  linked: z.number().int().min(0),
})
export type GenerateWorkItemsResult = z.infer<typeof GenerateWorkItemsResult>

export const AddWorkItemDependencyBody = z.strictObject({
  /** The item this one waits for: a key or an id of the same project. */
  waitsFor: WorkItemRef,
})

const PULL_REQUEST_URL = /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})\/pull\/([1-9][0-9]{0,9})\/?(?:[?#].*)?$/

/** `owner/name` and the number of a GitHub pull request address, or null. */
export function parsePullRequestUrl(url: string): { repo: string; number: number } | null {
  const m = PULL_REQUEST_URL.exec(url)
  if (!m) return null
  return { repo: `${m[1]}/${m[2]}`, number: Number(m[3]) }
}

export const AddWorkItemLinkBody = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('pull_request'),
    /** `https://github.com/<owner>/<name>/pull/<number>` of a repository connected to the project. */
    url: z.string().max(2048).refine((u) => parsePullRequestUrl(u) !== null, { message: 'is not a GitHub pull request address' }),
  }),
  z.strictObject({
    kind: z.literal('thread'),
    workspaceId: Id,
    threadId: z.string().min(1).max(200).regex(ONE_LINE, { message: 'must not contain control characters' }),
    url: z.url({ protocol: /^https$/ }).max(2048).optional(),
  }),
])
export type AddWorkItemLinkBody = z.infer<typeof AddWorkItemLinkBody>

/** One change in an item's history. */
export const WorkItemEvent = z.strictObject({
  id: Id,
  field: z.string().max(40),
  /** The values before and after (null for description sections, which are recorded without their text). */
  old: z.unknown(),
  new: z.unknown(),
  source: z.enum(WORK_ITEM_EVENT_SOURCES),
  actorUserId: Id.nullable(),
  actorName: z.string().max(200).nullable(),
  /** What made a change of source `github`: the pull request, `<owner>/<repo>#<number>` (SPC-12); null otherwise. */
  sourceRef: z.string().max(300).nullable(),
  at: Timestamp,
})
export type WorkItemEvent = z.infer<typeof WorkItemEvent>
export const WorkItemEventsPage = Page(WorkItemEvent)

export const WorkItemComment = z.strictObject({
  id: Id,
  authorUserId: Id.nullable(),
  authorName: z.string().max(200).nullable(),
  source: z.enum(WORK_ITEM_ACTOR_SOURCES),
  body: z.string().max(COMMENT_LIMITS.bodyChars),
  createdAt: Timestamp,
})
export type WorkItemComment = z.infer<typeof WorkItemComment>
export const WorkItemCommentsPage = Page(WorkItemComment)

/** Markdown of at most 4,000 characters (SPC-05's limit); a body that looks like a credential is refused (422 `secret_in_comment`). */
export const CreateWorkItemCommentBody = z.strictObject({
  body: z
    .string()
    .max(COMMENT_LIMITS.bodyChars)
    .regex(MULTI_LINE, { message: 'must not contain control characters other than line breaks and tabs' })
    .refine((b) => b.trim().length > 0, { message: 'must not be empty' }),
})

export const WorkItemGetQuery = z.strictObject({ include: z.literal('brief').optional() })

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const ItemParams = z.strictObject({ orgId: Id, key: WorkItemRef })

export const SPECS_WORK_ITEM_ROUTES = {
  'specs.workItems.list': defineRoute({
    id: 'specs.workItems.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/work-items',
    params: ProjectParams,
    query: WorkItemListQuery,
    response: WorkItemsPage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.create': defineRoute({
    id: 'specs.workItems.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/work-items',
    params: ProjectParams,
    body: CreateWorkItemBody,
    response: WorkItemDetail,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.workItems.get': defineRoute({
    id: 'specs.workItems.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/work-items/:key',
    params: ItemParams,
    query: WorkItemGetQuery,
    response: WorkItemDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.update': defineRoute({
    id: 'specs.workItems.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/work-items/:key',
    params: ItemParams,
    body: UpdateWorkItemBody,
    response: WorkItemDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.cancel': defineRoute({
    id: 'specs.workItems.cancel',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/work-items/:key/cancel',
    params: ItemParams,
    body: CancelWorkItemBody,
    response: WorkItemDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.restore': defineRoute({
    id: 'specs.workItems.restore',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/work-items/:key/restore',
    params: ItemParams,
    body: WorkItemStateBody,
    response: WorkItemDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.delete': defineRoute({
    id: 'specs.workItems.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/work-items/:key',
    params: ItemParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.addDependency': defineRoute({
    id: 'specs.workItems.addDependency',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/work-items/:key/dependencies',
    params: ItemParams,
    body: AddWorkItemDependencyBody,
    response: WorkItemDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.removeDependency': defineRoute({
    id: 'specs.workItems.removeDependency',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/work-items/:key/dependencies/:otherKey',
    params: z.strictObject({ orgId: Id, key: WorkItemRef, otherKey: WorkItemRef }),
    response: WorkItemDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.addLink': defineRoute({
    id: 'specs.workItems.addLink',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/work-items/:key/links',
    params: ItemParams,
    body: AddWorkItemLinkBody,
    // 201 with a new link; 200 with the link already there (the same pull request or thread)
    response: WorkItemLink,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.workItems.removeLink': defineRoute({
    id: 'specs.workItems.removeLink',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/work-items/:key/links/:linkId',
    params: z.strictObject({ orgId: Id, key: WorkItemRef, linkId: Id }),
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.events': defineRoute({
    id: 'specs.workItems.events',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/work-items/:key/events',
    params: ItemParams,
    query: PageQuery,
    response: WorkItemEventsPage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.comments': defineRoute({
    id: 'specs.workItems.comments',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/work-items/:key/comments',
    params: ItemParams,
    query: PageQuery,
    response: WorkItemCommentsPage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.comment': defineRoute({
    id: 'specs.workItems.comment',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/work-items/:key/comments',
    params: ItemParams,
    body: CreateWorkItemCommentBody,
    response: WorkItemComment,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.workItems.generate': defineRoute({
    id: 'specs.workItems.generate',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/specs/:specId/work-items/generate',
    params: z.strictObject({ orgId: Id, specId: Id }),
    response: GenerateWorkItemsResult,
    auth: 'session',
    scope: 'org',
  }),
} as const
