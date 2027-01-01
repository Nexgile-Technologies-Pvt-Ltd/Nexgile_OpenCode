/**
 * Work items (SPC-10): records with a key people can say aloud (`NEX-12`), made from the task lines of `tasks.md` or
 * on their own (a project's backlog), with assignee, status, priority, type, parent, phase, dates, labels, a
 * description, the requirement ids they cover, dependencies, links to pull requests, cloud threads and external addresses (WI-7), a history and a
 * discussion. SPC-11 adds the views, saved views and phases; SPC-12 the pull request status (`specs-prs.ts`); HND-01/02/03
 * work on them.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/work-items            specs.workItems.list              specs.project.view
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/work-items            specs.workItems.create            specs.workItem.write
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/work-items/groups     specs.workItems.groups            specs.project.view
 * PATCH  /api/v1/orgs/:orgId/spec-projects/:projectId/work-items/bulk       specs.workItems.bulk              specs.workItem.write
 * GET    /api/v1/orgs/:orgId/work-items                                     specs.workItems.myWork            a member (projects they can view)
 * POST   /api/v1/orgs/:orgId/work-items/:key/move                           specs.workItems.move              specs.workItem.write
 * GET    /api/v1/orgs/:orgId/work-items/:key                                specs.workItems.get               specs.project.view
 * PATCH  /api/v1/orgs/:orgId/work-items/:key                                specs.workItems.update            specs.workItem.write
 * POST   /api/v1/orgs/:orgId/work-items/:key/cancel                         specs.workItems.cancel            specs.workItem.write
 * POST   /api/v1/orgs/:orgId/work-items/:key/restore                        specs.workItems.restore           specs.workItem.write
 * DELETE /api/v1/orgs/:orgId/work-items/:key                                specs.workItems.delete            specs.workItem.delete
 * POST   /api/v1/orgs/:orgId/work-items/:key/dependencies                   specs.workItems.addDependency     specs.workItem.write
 * DELETE /api/v1/orgs/:orgId/work-items/:key/dependencies/:otherKey         specs.workItems.removeDependency  specs.workItem.write
 * POST   /api/v1/orgs/:orgId/work-items/:key/links                          specs.workItems.addLink           specs.workItem.write
 * DELETE /api/v1/orgs/:orgId/work-items/:key/links/:linkId                  specs.workItems.removeLink        specs.workItem.write
 * PUT    /api/v1/orgs/:orgId/work-items/:key/ticks                          specs.workItems.tick              specs.workItem.write (a person's session only)
 * POST   /api/v1/orgs/:orgId/work-items/:key/still-fits                     specs.workItems.stillFits         specs.workItem.write (a person's session only)
 * GET    /api/v1/orgs/:orgId/work-items/:key/context                        specs.workItems.context           specs.project.view
 * POST   /api/v1/orgs/:orgId/work-items/:key/context                        specs.workItems.addContext        specs.workItem.write
 * DELETE /api/v1/orgs/:orgId/work-items/:key/context/:linkId                specs.workItems.removeContext     specs.workItem.write
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/context-targets       specs.workItems.contextTargets    specs.project.view
 * GET    /api/v1/orgs/:orgId/work-items/:key/events                         specs.workItems.events            specs.project.view
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/work-item-statuses    specs.workItemStatuses.list       specs.project.view
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/work-item-statuses    specs.workItemStatuses.replace    specs.project.manage
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/work-item-statuses    specs.workItemStatuses.reset      specs.project.manage
 * GET    /api/v1/orgs/:orgId/work-items/:key/comments                       specs.workItems.comments          specs.project.view
 * POST   /api/v1/orgs/:orgId/work-items/:key/comments                       specs.workItems.comment           specs.document.comment
 * POST   /api/v1/orgs/:orgId/specs/:specId/work-items/generate              specs.workItems.generate          specs.workItem.write
 * GET    /api/v1/orgs/:orgId/specs/:specId/plan                             specs.workItems.plan              specs.project.view
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/epics                 specs.workItems.epics             specs.project.view
 *
 * WI-3: an item's **Context** links it to items of its own project that explain it: documents (a heading of one, or
 * all of it), knowledge files (SAG-02's `knowledge_links`), feedback items and themes, at most 50 together. The list
 * shows only what the reader may read; the views filter by them (`linked`, `linkedTo`).
 *
 * WI-4: a project may name its own **statuses**, each in one of the seven categories (`WORK_ITEM_STATUSES`), at most 20:
 * rename the built-in ones, add more within a category, reorder them, choose the one new items start in. An item's
 * `status` stays its category, which every rule reads (programs' statuses, Done after a merge, `tasks.md`, pull
 * request sync); `statusId` and `statusName` are its own status. Setting a category (`status`) puts the item in the
 * category's first status; `statusId` sets one status. A project that never customised its statuses answers the seven
 * built-in ones with `id: null`, and its items `statusId: null`.
 *
 * SPC-11's views query the list (and "My work") with `WorkItemQuery`: filters, one or two sort keys, the columns to
 * return and cursor pages of up to 200 items; the groups route counts the same filters by a field; bulk edit and move
 * change many items, or one item's place, in one transaction.
 *
 * `:key` is an item's key (`NEX-12`) or its id. A key of another organisation, or of a project the caller cannot see,
 * answers 404 on every route. Writes name the `version` they read (409 `version_conflict` with the current item).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, ExternalLinkTitle, ExternalUrl, Id, noBidiControls, Page, PageQuery, SpreadsheetQuery, Timestamp } from './common.ts'
import { PULL_REQUEST_HOSTS } from './git.ts'
import { COMMENT_LIMITS } from './limits-and-names.ts'
import { ModelWordChoice } from './model-words.ts'
import { PROJECT_REQUEST_KEY_PATTERN, PROJECT_REQUEST_STATES, PROJECT_REQUEST_WARNINGS } from './project-request-codes.ts'
import { RULE_VERDICTS } from './specs-open-point-kinds.ts'
import { SPEC_DOCUMENT_NAME_CHARS, SpecDocumentKindSchema } from './specs.ts'
import { TimeZone } from './workspaces.ts'

/** Statuses, in the order of the board (SPC-11). */
export const WORK_ITEM_STATUSES = ['backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done', 'canceled'] as const
export type WorkItemStatus = (typeof WORK_ITEM_STATUSES)[number]
/** WI-4: the built-in name of each category (a project that never customised its statuses shows these, translated). */
export const WORK_ITEM_STATUS_NAMES: Readonly<Record<WorkItemStatus, string>> = {
  backlog: 'Backlog',
  ready: 'Ready',
  blocked: 'Blocked',
  in_progress: 'In progress',
  in_review: 'In review',
  done: 'Done',
  canceled: 'Canceled',
}
/** WI-4: the categories new items may start in (a project's default status is in one of them). */
export const WORK_ITEM_DEFAULT_CATEGORIES = ['backlog', 'ready'] as const satisfies readonly WorkItemStatus[]
/** WI-4: a project's own statuses. */
export const WORK_ITEM_STATUS_LIMITS = {
  /** Statuses a project may have, the seven categories' first ones included. */
  statusesPerProject: 20,
  /** Characters of a status name. */
  nameChars: 40,
} as const
export const WORK_ITEM_PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const
export type WorkItemPriority = (typeof WORK_ITEM_PRIORITIES)[number]
export const WORK_ITEM_TYPES = ['feature', 'bug', 'chore', 'test', 'docs'] as const
export type WorkItemType = (typeof WORK_ITEM_TYPES)[number]
/** Who acts: a person, or a program acting for one. */
export const WORK_ITEM_ACTOR_SOURCES = ['person', 'agent', 'automation', 'mcp', 'api'] as const
export type WorkItemActorSource = (typeof WORK_ITEM_ACTOR_SOURCES)[number]
/** Where a change in an item's history came from: an actor, the task line in `tasks.md`, a pull request on its Git host (SPC-12), its ticket in Jira (JSY-2) or the platform. */
export const WORK_ITEM_EVENT_SOURCES = [...WORK_ITEM_ACTOR_SOURCES, 'tasks_md', ...PULL_REQUEST_HOSTS, 'tracker', 'system'] as const
export type WorkItemEventSource = (typeof WORK_ITEM_EVENT_SOURCES)[number]
/** WI-7 adds `external`: an `https` address outside Nexgile with an optional title. */
export const WORK_ITEM_LINK_KINDS = ['pull_request', 'thread', 'external'] as const
export type WorkItemLinkKind = (typeof WORK_ITEM_LINK_KINDS)[number]
/**
 * WI-3: what an item's Context links to, all of its own project: a document (a spec's or a product, steering or system
 * design document, optionally one heading of it), a knowledge file (the project's or the organisation's), a feedback
 * item or a feedback theme.
 */
export const WORK_ITEM_CONTEXT_KINDS = ['document', 'knowledge_file', 'feedback_item', 'theme'] as const
export type WorkItemContextKind = (typeof WORK_ITEM_CONTEXT_KINDS)[number]
/** What the views' "Linked to" filter picks: a context target, or a spec (items linked to any of its documents). */
export const WORK_ITEM_CONTEXT_TARGET_KINDS = [...WORK_ITEM_CONTEXT_KINDS, 'spec'] as const
export type WorkItemContextTargetKind = (typeof WORK_ITEM_CONTEXT_TARGET_KINDS)[number]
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
  // WI-3: the item's Context (documents, knowledge files, feedback items and themes)
  'context',
  'detached',
  // SPC-11: the item's place in the manual order (an activity field only; history rows are not written for it)
  'order',
  // WRK-3: a line of Done when that a person ticked, or took the tick off
  'ticked',
  // CWK-7: the word that names its model
  'model',
  // QAL: a person read what a requirement says since the work began, and said that the item still fits
  'stillFits',
] as const
export type WorkItemField = (typeof WORK_ITEM_FIELDS)[number]

/** Limits of SPC-10 step 9. */
export const WORK_ITEM_LIMITS = {
  itemsPerProject: 20_000,
  dependenciesPerItem: 50,
  linksPerItem: 50,
  /** WI-7: of an item's links, the `external` ones. */
  externalLinksPerItem: 20,
  /** WI-3: the Context of an item (documents, knowledge files, feedback items and themes together), besides `links`. */
  contextLinksPerItem: 50,
  /**
   * WI-3: the most Context links one answer lists. Links to a deleted document or file come back with a restore, so an
   * item may hold more than `contextLinksPerItem` (a new link is refused until it is under again); they are all listed.
   */
  contextLinksListed: 200,
  /** WI-3: the targets one `context-targets` answer lists. */
  contextTargetsPage: 20,
  /** WI-3: the headings of one document a `context-targets` answer lists. */
  contextHeadings: 200,
  /** Characters (code points), as PostgreSQL's `length()` counts them. */
  titleChars: 300,
  /** UTF-8 bytes of each description section (`purpose`, `outOfScope`, and all of `acceptance` together). */
  sectionBytes: 16_384,
  acceptanceLines: 100,
  blockedReasonChars: 2000,
  requirementIds: 100,
  /** Criteria that an item in a list names of those with other words. */
  rewordedNamed: 20,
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

/** A title: 1 to 300 characters on one line (trimmed), no bidirectional control characters (SEC-013). */
export const WorkItemTitle = z
  .string()
  .trim()
  .min(1)
  .max(WORK_ITEM_LIMITS.titleChars * 4)
  .regex(ONE_LINE, { message: 'must not contain control characters' })
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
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
/** JSY-2: the fields of an item that its ticket can set, by the names of `WORK_ITEM_FIELDS`. `phase` is the phase with the name of the ticket's sprint. */
export const WORK_ITEM_TICKET_FIELDS = ['status', 'assignee', 'title', 'purpose', 'priority', 'dueDate', 'labels', 'phase'] as const satisfies ReadonlyArray<(typeof WORK_ITEM_FIELDS)[number]>
export type WorkItemTicketField = (typeof WORK_ITEM_TICKET_FIELDS)[number]
/** Why what a ticket says is not on its work item. */
export const WORK_ITEM_TICKET_PROBLEMS = [
  /** Nobody said who this account is here. */
  'person_unknown',
  /** The person may not edit work items of the project. */
  'person_no_access',
  'priority_unknown',
  /** The project has no phase with the name of the sprint. */
  'phase_unknown',
  /** The ticket's due date is before the item's start date. */
  'due_before_start',
  /** The ticket was dropped, and the item's task line has sub-tasks with open items. */
  'children_open',
  /** The ticket's text was not copied: it held a secret, or personal data that the organisation refuses. */
  'text_left_out',
  /** More labels than an item, or the project, can have. */
  'labels_too_many',
  // the other way round (JSY-2.2): why what the item says is not on its ticket
  /** Jira refused it; the value is what Jira says. */
  'refused',
  /** No status of the Jira project means this. */
  'no_status',
  /** The ticket's workflow does not lead to the status from where the ticket is. */
  'no_transition',
  /** Jira wants a field filled with the change of the status; the value names it. */
  'needs_field',
  /** Nobody said which account of Jira the assignee is. */
  'no_account',
  /** No priority of the Jira project means this. */
  'no_priority',
  /** It was put right there again and again, and something in Jira changed it back each time. */
  'changed_back',
] as const
export type WorkItemTicketProblem = (typeof WORK_ITEM_TICKET_PROBLEMS)[number]

/** The trackers whose tickets work items are kept in step with. */
export const WORK_ITEM_TICKET_KINDS = ['jira', 'azure_devops', 'github', 'gitlab', 'linear'] as const
export type WorkItemTicketKind = (typeof WORK_ITEM_TICKET_KINDS)[number]
/** What people call the tracker: a name, the same in every language. */
export const TICKET_KIND_NAMES: Readonly<Record<WorkItemTicketKind, string>> = { jira: 'Jira', azure_devops: 'Azure DevOps', github: 'GitHub', gitlab: 'GitLab', linear: 'Linear' }
const TICKET_KIND_OF: ReadonlyMap<string, WorkItemTicketKind> = new Map([['github_issues', 'github'], ['gitlab_issues', 'gitlab'], ...WORK_ITEM_TICKET_KINDS.map((kind) => [kind, kind] as const)])
/** Of the kind of a connection (`TRACKER_CONNECTION_KINDS`); a ticket's own kind is itself. */
export const ticketKindOf = (connection: string): WorkItemTicketKind => TICKET_KIND_OF.get(connection) ?? 'jira'
export const trackerName = (connection: string): string => TICKET_KIND_NAMES[ticketKindOf(connection)]
/**
 * Of a ticket's key: `#1234` is one of Azure DevOps, `shop#12` an issue of a repository in GitHub, `group/shop#12` one of a
 * project in GitLab, whose projects are always in a group or a person's space, and `group&5` an epic there.
 */
export function ticketKindOfKey(key: string): WorkItemTicketKind {
  if (key.startsWith('#')) return 'azure_devops'
  if (/&\d+$/.test(key)) return 'gitlab'
  return /#\d+$/.test(key) ? (key.includes('/') ? 'gitlab' : 'github') : 'jira'
}
/** A ticket in one line (`WorkItemEvent.sourceRef`): its key, and `linear:ENG-12` where the key alone would name another tracker. */
export const ticketRef = (kind: WorkItemTicketKind, key: string): string => (ticketKindOfKey(key) === kind ? key : `${kind}:${key}`)
export function ticketOfRef(ref: string): { kind: WorkItemTicketKind; key: string } {
  const at = ref.indexOf(':')
  const kind = WORK_ITEM_TICKET_KINDS.find((one) => one === ref.slice(0, Math.max(at, 0)))
  return kind ? { kind, key: ref.slice(at + 1) } : { kind: ticketKindOfKey(ref), key: ref }
}

/** JSY-2: the ticket an item is kept in step with. */
export const WorkItemTicket = z.strictObject({
  /** Whose it is: also what the sentences about it call the tracker. */
  kind: z.enum(WORK_ITEM_TICKET_KINDS),
  key: z.string().max(255),
  url: z.string().max(2000),
  /** False when Jira does not show the ticket in its project any more: it sets nothing then. */
  there: z.boolean(),
  /** The fields that are set there and read-only here. */
  sets: z.array(z.enum(WORK_ITEM_TICKET_FIELDS)).max(WORK_ITEM_TICKET_FIELDS.length),
  /** JSY-2.2: the fields that are set here and sent to the ticket; `sending` is false while nothing is sent (a test, or stopped). */
  sends: z.array(z.enum(WORK_ITEM_TICKET_FIELDS)).max(WORK_ITEM_TICKET_FIELDS.length),
  sending: z.boolean(),
  /** What could not be applied, with what the ticket says (a name), or not be sent, with what Jira says. */
  problems: z.array(z.strictObject({ field: z.enum(WORK_ITEM_TICKET_FIELDS), code: z.enum(WORK_ITEM_TICKET_PROBLEMS), value: z.string().max(255).nullable() })).max(WORK_ITEM_TICKET_FIELDS.length),
})
export type WorkItemTicket = z.infer<typeof WorkItemTicket>

export const WorkItem = z.strictObject({
  id: Id,
  key: WorkItemKey,
  number: z.number().int().min(1),
  projectId: Id,
  specId: Id.nullable(),
  title: z.string().max(WORK_ITEM_LIMITS.titleChars * 4),
  /** The category every rule reads; in a project with its own statuses, `statusId` and `statusName` name the status. */
  status: z.enum(WORK_ITEM_STATUSES),
  /** WI-4: the item's status in a project that customised its statuses; null in one that did not (always answered). */
  statusId: Id.nullable().optional(),
  /** WI-4: that status's name (null: the category's built-in name, translated by the reader). */
  statusName: z.string().max(WORK_ITEM_STATUS_LIMITS.nameChars * 4).nullable().optional(),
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
  /** JSY-2: absent for an item without a ticket that it is kept in step with. */
  ticket: WorkItemTicket.optional(),
  /** CWK-7: which model works on it, as a word; absent while nobody chose one (Recommended). */
  model: ModelWordChoice.optional(),
  /** The criteria that say something else than when the work on it began, the first of them; absent without any, and before anybody begins. */
  rewordedCriteria: z.array(z.string().max(64)).min(1).max(WORK_ITEM_LIMITS.rewordedNamed).optional(),
  /** PAS-2: finished before anybody planned here, and taken over from the history of the code. It counts in no speed and no result. */
  fromPast: z.literal(true).optional(),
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
  /** WI-4: the other item's own status name (null: the category's built-in name). */
  statusName: z.string().max(WORK_ITEM_STATUS_LIMITS.nameChars * 4).nullable().optional(),
})
export const WorkItemDependency = WorkItemRefView.extend({ origin: z.enum(WORK_ITEM_DEPENDENCY_ORIGINS) })
export type WorkItemDependency = z.infer<typeof WorkItemDependency>

export const PullRequestRef = z.strictObject({
  /** The Git host of its repository; absent for GitHub. */
  provider: z.enum(PULL_REQUEST_HOSTS).optional(),
  /** `owner/name` of a repository connected to the project. */
  repo: z.string().max(512),
  number: z.number().int().min(1),
  url: z.string().max(2048),
  title: z.string().max(1024).nullable(),
  state: z.enum(WORK_ITEM_PR_STATES).nullable(),
  checks: z.enum(WORK_ITEM_PR_CHECKS).nullable(),
  review: z.enum(WORK_ITEM_PR_REVIEWS).nullable(),
  /** SPC-12, absent until the pull request is first read: its head branch, author, last change (which Azure DevOps does not say of an open one) and merge time. */
  headRef: z.string().max(255).nullable().optional(),
  author: z.string().max(100).nullable().optional(),
  updatedAt: Timestamp.nullable().optional(),
  mergedAt: Timestamp.nullable().optional(),
  /** The host stopped returning the pull request, or its connection went, at this time ("Not reachable"); the fields above are the last read. */
  staleSince: Timestamp.nullable().optional(),
  /** It takes the item's change out of the code again (`Revert "…"`): it does none of the item's work. Absent for any other. */
  takesBack: z.literal(true).optional(),
})
export const ThreadRef = z.strictObject({
  workspaceId: Id,
  threadId: z.string().min(1).max(200),
  url: z.string().max(2048).nullable(),
})

/** WI-7: an address outside Nexgile (a ticket, a support case, a design file), never fetched by the server. */
export const ExternalLinkRef = z.strictObject({
  url: z.string().max(2048),
  title: z.string().max(200).nullable(),
})

export const WorkItemLink = z.discriminatedUnion('kind', [
  z.strictObject({ id: Id, kind: z.literal('pull_request'), ref: PullRequestRef, origin: z.enum(WORK_ITEM_LINK_ORIGINS), createdBy: Id.nullable(), createdAt: Timestamp }),
  z.strictObject({ id: Id, kind: z.literal('thread'), ref: ThreadRef, origin: z.enum(WORK_ITEM_LINK_ORIGINS), createdBy: Id.nullable(), createdAt: Timestamp }),
  z.strictObject({ id: Id, kind: z.literal('external'), ref: ExternalLinkRef, origin: z.enum(WORK_ITEM_LINK_ORIGINS), createdBy: Id.nullable(), createdAt: Timestamp }),
])
export type WorkItemLink = z.infer<typeof WorkItemLink>

/** A linked criterion and its text in the requirements document now (null when the document no longer has it). */
export const WorkItemCriterion = z.strictObject({
  id: z.string().max(32),
  text: z.string().max(4000).nullable(),
  /** The other items of the spec it is linked on, which do their part of it; absent without any. */
  alsoOn: z.array(z.strictObject({ key: z.string().max(32), done: z.boolean() })).max(20).optional(),
})
export type WorkItemCriterion = z.infer<typeof WorkItemCriterion>

/**
 * WRK-3: a line of what the item is done when: a criterion of its spec by its id, or one of its own lines, which has none.
 * `text`: its words as the person read them, so that nothing is said about words that nobody saw.
 */
export const WorkItemLine = z.strictObject({
  criterion: z.string().min(1).max(32).nullable(),
  text: z.string().trim().min(1).max(4000),
})
export type WorkItemLine = z.infer<typeof WorkItemLine>

/** WRK-3: a line that somebody ticked. Only a person ticks one, and a line that says something else since is not ticked any more. */
export const WorkItemTick = z.strictObject({
  /** The criterion's id; null for a line of the item's own, which `text` names. */
  criterion: z.string().max(32).nullable(),
  text: z.string().max(4000),
  /** Null for somebody who is gone. */
  by: z.strictObject({ id: Id, name: z.string().max(400).nullable() }).nullable(),
  at: Timestamp,
})
export type WorkItemTick = z.infer<typeof WorkItemTick>

/** The criteria of an item that say something else than when the work on it began; `isBegun` false: than when the item got them, and nobody began yet. */
export const WorkItemReworded = z.strictObject({
  isBegun: z.boolean(),
  /** Of the words that they have now, for `specs.workItems.stillFits`. */
  key: z.string().max(100),
  lines: z.array(z.strictObject({
    criterion: z.string().max(64),
    /** Null: it came to the whole requirement since. */
    then: z.string().max(4000).nullable(),
    /** Null: it is in the document no more. */
    now: z.string().max(4000).nullable(),
    since: Timestamp,
    /** The words of then stand under this number now. */
    movedTo: z.string().max(64).optional(),
  })).min(1).max(500),
})
export type WorkItemReworded = z.infer<typeof WorkItemReworded>
export const WorkItemStillFitsBody = z.strictObject({ key: z.string().min(1).max(100) })

export const TickWorkItemLineBody = z.strictObject({ line: WorkItemLine, ticked: z.boolean() })
export type TickWorkItemLineBody = z.input<typeof TickWorkItemLineBody>

/** SGN-5: a request between projects on the page of the item it was sent for, or of the one that answers it: the other project by its name, its item by its key. */
export const WorkItemRequest = z.strictObject({
  id: Id,
  key: z.string().max(17).regex(PROJECT_REQUEST_KEY_PATTERN),
  title: z.string().max(1200),
  state: z.enum(PROJECT_REQUEST_STATES),
  neededBy: WorkItemDate,
  acceptedFor: WorkItemDate.nullable(),
  projectName: z.string().max(120),
  otherItemKey: WorkItemKey.nullable(),
  warnings: z.array(z.enum(PROJECT_REQUEST_WARNINGS)).max(PROJECT_REQUEST_WARNINGS.length),
})
export type WorkItemRequest = z.infer<typeof WorkItemRequest>

/** REG-4: an assumption the item's requirements rest on, by its key in the project (`OP-5`): nobody has confirmed it yet, or it was wrong and the requirement still says so. */
export const WorkItemAssumption = z.strictObject({
  number: z.number().int().min(1),
  key: z.string().max(20),
  title: z.string().max(1200),
  state: z.enum(['open', 'wrong']),
})
export type WorkItemAssumption = z.infer<typeof WorkItemAssumption>

/** IMP-7: something in the code the item is about that looks wrong and that somebody may rely on, by its key in its project (`OP-12`). */
export const WorkItemOddity = z.strictObject({
  number: z.number().int().min(1),
  key: z.string().max(20),
  title: z.string(),
  /** Null while nobody decided. */
  verdict: z.enum(RULE_VERDICTS).nullable(),
  /** The key of the project it is in, when that is another one than the item's. */
  project: z.string().nullable(),
  /** This item is the one that fixes it: the bug of the decision "to be fixed" is planned in it. Absent otherwise. */
  fixedHere: z.literal(true).optional(),
  /** The item's spec changes the rule it is about, in a criterion of this item, and nobody decided that it stays. Absent otherwise. */
  changedHere: z.literal(true).optional(),
})
export type WorkItemOddity = z.infer<typeof WorkItemOddity>

/** An item with what its page shows: dependencies both ways, links, children, linked criteria, and the brief when asked. */
export const WorkItemDetail = WorkItem.extend({
  waitsFor: z.array(WorkItemDependency).max(WORK_ITEM_LIMITS.dependenciesPerItem),
  blocks: z.array(WorkItemDependency).max(1000),
  links: z.array(WorkItemLink).max(WORK_ITEM_LIMITS.linksPerItem),
  children: z.array(WorkItemRefView).max(1000),
  criteria: z.array(WorkItemCriterion).max(WORK_ITEM_LIMITS.requirementIds),
  /** WRK-3: the lines of Done when that somebody ticked; absent without any. */
  ticks: z.array(WorkItemTick).max(WORK_ITEM_LIMITS.acceptanceLines + WORK_ITEM_LIMITS.requirementIds).optional(),
  /** What its requirements say that they did not say when the work on it began; absent while they say the same. */
  reworded: WorkItemReworded.optional(),
  /** SGN-5: the requests it was sent with (it waits for the open ones) and those it answers, the newest 50 of each; absent without any. */
  requests: z.strictObject({ asked: z.array(WorkItemRequest).max(50), answers: z.array(WorkItemRequest).max(50) }).optional(),
  /** REG-4: the assumptions its requirements rest on; absent without any, and while `specs.open_points` is off. */
  assumptions: z.array(WorkItemAssumption).max(50).optional(),
  /** IMP-7: what looks wrong in its code; absent without any, and while `specs.oddities` is off. */
  oddities: z.array(WorkItemOddity).max(20).optional(),
  /** `?include=brief`: the Markdown brief agents are handed (HND-01, HND-02). */
  brief: z.string().max(WORK_ITEM_LIMITS.briefBytes * 2).optional(),
  /** IMP-10: the security finding the item was made from, only for a signed-in person who may see that finding. */
  securityFinding: z.strictObject({ id: Id }).optional(),
})
export type WorkItemDetail = z.infer<typeof WorkItemDetail>

export const WorkItemsPage = Page(WorkItem)

// ---- SPC-11: the query of the views (table, board, roadmap, "My work", saved views) ----

/** SPC-11's limits of a query, a page and a bulk edit. */
export const WORK_ITEM_QUERY_LIMITS = {
  /** Items one page of `GET …/work-items` holds (25 when `limit` is left out). */
  pageMax: 200,
  pageDefault: 25,
  /** Values one filter (`status`, `label`, …) may list. */
  valuesPerFilter: 50,
  /** Sort keys one query may name. */
  sortKeys: 2,
  /** Characters of a cursor. */
  cursorChars: 2048,
  /** Items one bulk edit changes. */
  bulkItems: 200,
} as const

/** What a list can be sorted by (`sort=priority,-due_date`: a `-` sorts that key from last to first). */
export const WORK_ITEM_SORT_KEYS = ['key', 'title', 'status', 'priority', 'assignee', 'due_date', 'start_date', 'updated_at', 'order'] as const
export type WorkItemSortKey = (typeof WORK_ITEM_SORT_KEYS)[number]

/** What the groups route counts by (board columns, table group rows). */
export const WORK_ITEM_GROUP_FIELDS = ['status', 'assignee', 'priority', 'phase', 'type', 'label', 'spec'] as const
export type WorkItemGroupField = (typeof WORK_ITEM_GROUP_FIELDS)[number]

/** `due=`: past due and not finished, due this week (Monday to Sunday), or before or after a date; today is the one of the query's `tz`, UTC without one. */
export const WORK_ITEM_DUE_PATTERN = /^(?:overdue|this_week|(?:before|after):\d{4}-\d{2}-\d{2})$/

/**
 * WI-5: phase filter values that follow the calendar, so a saved view "this phase" needs no editing. They are resolved
 * on each read from the phases' dates and today in the viewer's time zone (the query's `tz`, UTC without one); a phase
 * with one date lasts that day, and a phase without dates never matches them. `current`: today is within the phase's
 * start and target; `past` and `upcoming`: every phase that ended before today, or starts after it; `previous` and
 * `next`: of those, the last past one and the first upcoming one in the project's order of phases.
 */
export const WORK_ITEM_RELATIVE_PHASES = ['current', 'previous', 'next', 'past', 'upcoming'] as const
export type WorkItemRelativePhase = (typeof WORK_ITEM_RELATIVE_PHASES)[number]

/** PAS-2: what a list does with the work that was taken over from the history of the code. The web app begins `without` it, and says how much there is. */
export const WORK_ITEM_FROM_PAST = ['without', 'with', 'only'] as const
export type WorkItemFromPast = (typeof WORK_ITEM_FROM_PAST)[number]

/** The date (`YYYY-MM-DD`) at instant `ms` in time zone `timeZone` (one `isTimeZone` of workspaces.ts accepted). */
export function dateInTimeZone(ms: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms))
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** The columns every listed item carries, whatever `fields` asks for. */
export const WORK_ITEM_ALWAYS_FIELDS = ['id', 'key', 'number', 'projectId', 'version', 'updatedAt'] as const

/**
 * The columns `fields=` may ask for: an item's other fields, and three the item itself does not hold: `pullRequests`
 * (its linked pull requests, SPC-12), `waitsFor` (the items it waits for, with their status) and `agentRun` (the run of an agent
 * that works on it now, WRK-4).
 */
export const WORK_ITEM_QUERY_FIELDS = [
  'specId',
  'title',
  'status',
  'priority',
  'type',
  'assigneeId',
  'assigneeName',
  'assigneeFormer',
  'parentId',
  'parentKey',
  'phaseId',
  'startDate',
  'dueDate',
  'labels',
  'description',
  'requirementIds',
  'blockedReason',
  'blockedBy',
  'taskRef',
  'orderKey',
  'detachedAt',
  'pendingLink',
  'createdBy',
  'createdAt',
  'pullRequests',
  'waitsFor',
  'agentRun',
  'rewordedCriteria',
] as const
export type WorkItemQueryField = (typeof WORK_ITEM_QUERY_FIELDS)[number]

const SORT_TERM = new RegExp(`^-?(?:${WORK_ITEM_SORT_KEYS.join('|')})$`)

/** One sort term: its key and its direction. */
export interface WorkItemSortTerm {
  key: WorkItemSortKey
  desc: boolean
}

/** `sort` as terms (`['priority', '-due_date']`). */
export function sortTerms(sort: readonly string[] | undefined): WorkItemSortTerm[] {
  return (sort ?? []).map((t) => ({ key: t.replace(/^-/, '') as WorkItemSortKey, desc: t.startsWith('-') }))
}

/**
 * The positions a cursor holds: one value for each sort key (two for `key`: the project's key and the number), then
 * the item's key when the sort does not end with it (the order is then that of keys among equal values).
 */
export function cursorShape(sort: readonly string[] | undefined): Array<{ key: WorkItemSortKey; part: 'value' | 'projectKey' | 'number' }> {
  const terms = sortTerms(sort && sort.length > 0 ? sort : ['key'])
  const out: Array<{ key: WorkItemSortKey; part: 'value' | 'projectKey' | 'number' }> = []
  for (const t of terms) {
    if (t.key === 'key') out.push({ key: 'key', part: 'projectKey' }, { key: 'key', part: 'number' })
    else out.push({ key: t.key, part: 'value' })
  }
  if (!terms.some((t) => t.key === 'key')) out.push({ key: 'key', part: 'projectKey' }, { key: 'key', part: 'number' })
  return out
}

const CURSOR_VALUE: Record<WorkItemSortKey, { test: (v: string) => boolean; nullable: boolean }> = {
  key: { test: (v) => /^[A-Z][A-Z0-9]{1,5}$|^[1-9][0-9]{0,8}$/.test(v), nullable: false },
  title: { test: (v) => v.length <= WORK_ITEM_LIMITS.titleChars * 4, nullable: false },
  // WI-4: the category's place times 100 plus the status's position (`1`..`7` from before it still read)
  status: { test: (v) => /^[1-9][0-9]{0,3}$/.test(v), nullable: false },
  priority: { test: (v) => /^[1-9]$/.test(v), nullable: false },
  assignee: { test: (v) => v.length <= 400, nullable: true },
  due_date: { test: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v), nullable: true },
  start_date: { test: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v), nullable: true },
  updated_at: { test: (v) => /^-?\d{1,19}$/.test(v), nullable: false },
  order: { test: (v) => /^[0-9a-z]{1,64}$/.test(v), nullable: true },
}

/** A decoded cursor: the sort it was made for, and the last item's values (`cursorShape`). */
export interface WorkItemCursor {
  sort: string
  values: Array<string | null>
}

/** FNV-1a (32 bits): any one changed character of a cursor changes it, so a changed cursor is refused. */
function checksum(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(36)
}

const B64 = /^[A-Za-z0-9_-]+$/

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(text: string): string | null {
  if (!B64.test(text)) return null
  try {
    const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
  } catch {
    return null
  }
}

/** The cursor of the page after an item with these values (the server makes it; a client passes it back as it is). */
export function encodeWorkItemCursor(c: WorkItemCursor): string {
  const body = toBase64Url(JSON.stringify([1, c.sort, c.values]))
  return `${body}.${checksum(body)}`
}

/** The cursor `text` holds, or null when it is not one this service made (or it was changed). */
export function decodeWorkItemCursor(text: string): WorkItemCursor | null {
  const dot = text.lastIndexOf('.')
  if (dot <= 0 || text.length > WORK_ITEM_QUERY_LIMITS.cursorChars) return null
  const body = text.slice(0, dot)
  if (checksum(body) !== text.slice(dot + 1)) return null
  const json = fromBase64Url(body)
  if (json === null) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return null
  }
  if (!Array.isArray(parsed) || parsed.length !== 3 || parsed[0] !== 1 || typeof parsed[1] !== 'string' || !Array.isArray(parsed[2])) return null
  const values = parsed[2] as unknown[]
  if (!values.every((v) => v === null || typeof v === 'string')) return null
  return { sort: parsed[1], values: values as Array<string | null> }
}

/** True when a cursor's values fit the shape of `sort` (`cursorShape`). */
export function cursorFits(c: WorkItemCursor, sort: readonly string[] | undefined): boolean {
  if (c.sort !== (sort ?? []).join(',')) return false
  const shape = cursorShape(sort)
  if (c.values.length !== shape.length) return false
  return shape.every((s, i) => {
    const v = c.values[i]
    const rule = CURSOR_VALUE[s.key]
    if (v === null || v === undefined) return s.part === 'value' && rule.nullable
    if (s.part === 'projectKey') return /^[A-Z][A-Z0-9]{1,5}$/.test(v)
    if (s.part === 'number') return /^[1-9][0-9]{0,8}$/.test(v)
    return rule.test(v)
  })
}

const many = (what: string) => `must list at most ${WORK_ITEM_QUERY_LIMITS.valuesPerFilter} ${what}`

/**
 * A filter of several values: `status=ready,in_progress`, the parameter repeated, or an array (saved views, typed
 * calls). `split: false` keeps commas (label names may hold them; several labels repeat the parameter).
 */
function valuesOf<T extends z.ZodType<unknown, string>>(item: T, what: string, opts: { split?: boolean } = {}) {
  return z
    .union([z.string(), z.array(z.string()).max(WORK_ITEM_QUERY_LIMITS.valuesPerFilter * 2)])
    .transform((v) => (Array.isArray(v) ? v : [v]).flatMap((s) => (opts.split === false ? [s] : s.split(','))))
    .pipe(
      z
        .array(item)
        .min(1)
        .max(WORK_ITEM_QUERY_LIMITS.valuesPerFilter, { message: many(what) })
        .refine((vs) => new Set(vs.map((x) => String(x).toLowerCase())).size === vs.length, { message: 'must not repeat a value' }),
    )
}

const Flag = z.union([z.boolean(), z.enum(['true', 'false'])]).transform((v) => v === true || v === 'true')

const DateRange = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2}$/, { message: 'must be two dates such as 2026-12-01..2027-03-31' })
  .refine((v) => {
    const [from, to] = v.split('..') as [string, string]
    return WorkItemDate.safeParse(from).success && WorkItemDate.safeParse(to).success && from <= to
  }, { message: 'must be two real dates, the first not after the second' })

const DueFilter = z
  .string()
  .regex(WORK_ITEM_DUE_PATTERN, { message: 'must be overdue, this_week, before:<date> or after:<date>' })
  .refine((v) => !v.includes(':') || WorkItemDate.safeParse(v.slice(v.indexOf(':') + 1)).success, { message: 'must name a real date' })

const SortValue = z
  .union([z.string(), z.array(z.string()).max(WORK_ITEM_QUERY_LIMITS.sortKeys * 2)])
  .transform((v) => (Array.isArray(v) ? v : [v]).flatMap((s) => s.split(',')))
  .pipe(
    z
      .array(z.string().regex(SORT_TERM, { message: `must be one of ${WORK_ITEM_SORT_KEYS.join(', ')}, with - to reverse` }))
      .min(1)
      .max(WORK_ITEM_QUERY_LIMITS.sortKeys, { message: `must name at most ${WORK_ITEM_QUERY_LIMITS.sortKeys} keys` })
      .refine((ts) => new Set(ts.map((t) => t.replace(/^-/, ''))).size === ts.length, { message: 'must not name a key twice' }),
  )

/** The filters, the sort and the columns of a query: what the URL, a saved view and the API share. */
export const workItemFilterShape = {
  status: valuesOf(z.enum(WORK_ITEM_STATUSES), 'statuses').optional(),
  /** WI-4: a project's own statuses, by id (any of them); with `status` too, an item must match both. */
  statusId: valuesOf(Id, 'statuses').optional(),
  priority: valuesOf(z.enum(WORK_ITEM_PRIORITIES), 'priorities').optional(),
  type: valuesOf(z.enum(WORK_ITEM_TYPES), 'types').optional(),
  /** `me`, `none` (unassigned) or people's ids. */
  assignee: valuesOf(z.union([z.literal('me'), z.literal('none'), Id]), 'people').optional(),
  /** Label names (any of them; case does not matter). */
  label: valuesOf(LabelName, 'labels', { split: false }).optional(),
  /** Items with at least one label (true) or none (false): the table's "No label" group. */
  labeled: Flag.optional(),
  /** Phases' ids, `none` for items without a phase, or a phase relative to today (`WORK_ITEM_RELATIVE_PHASES`, WI-5). */
  phase: valuesOf(z.union([z.literal('none'), z.enum(WORK_ITEM_RELATIVE_PHASES), Id]), 'phases').optional(),
  /** Specs' ids, or `none` for items that belong to none (WRK-4: the last group of the list by requirement). */
  specId: valuesOf(z.union([z.literal('none'), Id]), 'specs').optional(),
  /** Items under these items (keys or ids), or `none` for items without a parent. */
  parent: valuesOf(z.union([z.literal('none'), WorkItemRef]), 'items').optional(),
  /** Items with these ids: the views read again the items an event of the project stream named. */
  id: valuesOf(Id, 'items').optional(),
  /** Items with (true) or without (false) a linked pull request. */
  hasPullRequest: Flag.optional(),
  /** WI-3: items whose Context links to any of these kinds (`linked=document,theme`). */
  linked: valuesOf(z.enum(WORK_ITEM_CONTEXT_KINDS), 'kinds').optional(),
  /**
   * WI-3: items whose Context links to any of these: a document, knowledge file, feedback item or theme by id, or a
   * spec's id for a link to any of its documents (`linkedTo=<id>,<id>`).
   */
  linkedTo: valuesOf(Id, 'items').optional(),
  /** Blocked, or waiting for an item that is not Done or Canceled (true); neither (false). */
  blocked: Flag.optional(),
  /** A requirement of it says something else than when the work on it began (true), or none does (false). */
  reworded: Flag.optional(),
  /** PAS-2: `without` what was taken over from the past, `only` that, or `with` it, which is what a list without this filter gives. */
  fromPast: z.enum(WORK_ITEM_FROM_PAST).optional(),
  due: DueFilter.optional(),
  /** Items whose dates touch this range (`2026-12-01..2027-03-31`; the roadmap's visible part). */
  dates: DateRange.optional(),
  /** Items with a start or due date (true), or neither (false): the roadmap's "Unscheduled" list. */
  dated: Flag.optional(),
  /** Words of the title, or a key (`NEX-12`) or number. */
  q: z.string().trim().min(1).max(WORK_ITEM_LIMITS.queryChars).regex(ONE_LINE, { message: 'must not contain control characters' }).optional(),
  updatedSince: Timestamp.optional(),
  sort: SortValue.optional(),
  fields: valuesOf(z.enum(WORK_ITEM_QUERY_FIELDS), 'columns').optional(),
}

/** The query a saved view stores: the filters, sort and columns, without a page position. */
export const WorkItemViewQuery = z.strictObject(workItemFilterShape)
export type WorkItemViewQuery = z.output<typeof WorkItemViewQuery>
export type WorkItemViewQueryInput = z.input<typeof WorkItemViewQuery>

/**
 * `GET …/spec-projects/:projectId/work-items` and "My work": `WorkItemViewQuery` with a page size (1 to 200) and the
 * `nextCursor` of the previous page. Strict: an unknown key, a `q` over 200 characters, more than 50 values in one
 * filter, a `limit` over 200, a sort or column not in the fixed lists, or a cursor this service did not make for this
 * sort answers 400 `validation_failed` naming the field, before anything is read.
 */
export const WorkItemQuery = z
  .strictObject({
    ...workItemFilterShape,
    limit: z.coerce.number().int().min(1).max(WORK_ITEM_QUERY_LIMITS.pageMax).default(WORK_ITEM_QUERY_LIMITS.pageDefault),
    cursor: z.string().min(1).max(WORK_ITEM_QUERY_LIMITS.cursorChars).optional(),
    /** WI-5: the viewer's time zone, for what is due and the relative phase filters (not part of a saved view). */
    tz: TimeZone.optional(),
  })
  .superRefine((q, ctx) => {
    // a cursor over the length was refused above (zod 4 runs this refinement after that issue too)
    if (q.cursor === undefined || q.cursor.length > WORK_ITEM_QUERY_LIMITS.cursorChars) return
    const c = decodeWorkItemCursor(q.cursor)
    if (!c || !cursorFits(c, q.sort)) ctx.addIssue({ code: 'custom', path: ['cursor'], message: 'is not a cursor of this list' })
  })
export type WorkItemQuery = z.output<typeof WorkItemQuery>
export type WorkItemQueryInput = z.input<typeof WorkItemQuery>

/**
 * WI-6: the columns of the views' table, in their own order (`apps/web/src/specs/views/model/columns.ts` shows them),
 * which `GET …/work-items/export.csv` writes when `columns` names them.
 */
export const WORK_ITEM_TABLE_COLUMNS = ['key', 'title', 'status', 'priority', 'type', 'assignee', 'phase', 'labels', 'start', 'due', 'spec', 'pullRequests', 'updated'] as const
export type WorkItemTableColumn = (typeof WORK_ITEM_TABLE_COLUMNS)[number]

/** The table's columns when a view keeps none (the CSV's too, when `columns` is left out). */
export const WORK_ITEM_DEFAULT_COLUMNS: readonly WorkItemTableColumn[] = ['key', 'title', 'status', 'priority', 'assignee', 'phase', 'due', 'updated']

export const WORK_ITEM_EXPORT_LIMITS = {
  /** Rows one CSV export holds: a view with more is refused (422 `limit_reached`), never cut. */
  rows: 10_000,
} as const

/**
 * `GET …/spec-projects/:projectId/work-items/export.csv` (WI-6): the view's filters and sort (as the list takes them),
 * the visible columns in their order (`columns`, the key and title always among them), and the viewer's time zone for
 * what is due and the relative phase filters. Strict, as the list's query.
 */
export const WorkItemExportQuery = z
  .strictObject(workItemFilterShape)
  .omit({ fields: true })
  .extend({
    columns: valuesOf(z.enum(WORK_ITEM_TABLE_COLUMNS), 'columns').optional(),
    tz: TimeZone.optional(),
    ...SpreadsheetQuery.shape,
  })
export type WorkItemExportQuery = z.output<typeof WorkItemExportQuery>
export type WorkItemExportQueryInput = z.input<typeof WorkItemExportQuery>

/** SPC-10's name of the list's query. */
export const WorkItemListQuery = WorkItemQuery
export type WorkItemListQuery = WorkItemQueryInput

/** The states of a run that is not over: `CLOUD_RUN_STATUSES` of handoff.ts without the last ones. */
export const ACTIVE_ITEM_RUN_STATUSES = ['queued', 'starting', 'running', 'needs_you'] as const

/** An item that waits for another, as `fields=waitsFor` lists it. */
export const WorkItemWaitsFor = z.strictObject({
  key: WorkItemKey,
  status: z.enum(WORK_ITEM_STATUSES),
  /** WI-4: the item's own status name; absent for the category's built-in name. */
  statusName: z.string().max(WORK_ITEM_STATUS_LIMITS.nameChars * 4).optional(),
  dueDate: WorkItemDate.nullable(),
})

/**
 * An item as a list answers it: every column without `fields`, else the columns asked for and the ones every item
 * carries (`WORK_ITEM_ALWAYS_FIELDS`).
 */
export const WorkItemListItem = WorkItem.partial()
  .required({ id: true, key: true, number: true, projectId: true, version: true, updatedAt: true })
  .extend({
    pullRequests: z.array(PullRequestRef).max(WORK_ITEM_LIMITS.linksPerItem).optional(),
    waitsFor: z.array(WorkItemWaitsFor).max(WORK_ITEM_LIMITS.dependenciesPerItem).optional(),
    /** SGN-5, with `waitsFor`: how many open requests to other projects it waits for; absent without any. */
    openRequests: z.number().int().min(1).optional(),
    /** An agent works on it in the cloud: how far its run is. Absent while none does, and for who works on a part of the project. */
    agentRun: z.strictObject({ status: z.enum(ACTIVE_ITEM_RUN_STATUSES) }).optional(),
  })
export type WorkItemListItem = z.infer<typeof WorkItemListItem>

/** The items of a page asked for without `fields`: each has every column. */
export function fullWorkItems(items: readonly WorkItemListItem[]): WorkItem[] {
  return items as WorkItem[]
}

export const WorkItemQueryPage = z.strictObject({
  items: z.array(WorkItemListItem).max(WORK_ITEM_QUERY_LIMITS.pageMax),
  nextCursor: z.string().min(1).max(WORK_ITEM_QUERY_LIMITS.cursorChars).nullable(),
})
export type WorkItemQueryPage = z.infer<typeof WorkItemQueryPage>

/** `GET …/work-items/groups?groupBy=`: `WorkItemViewQuery`'s filters and the field to count by. */
export const WorkItemGroupsQuery = z.strictObject({
  ...workItemFilterShape,
  groupBy: z.enum(WORK_ITEM_GROUP_FIELDS),
  /** WI-5: the viewer's time zone, for what is due and the relative phase filters. */
  tz: TimeZone.optional(),
})
export type WorkItemGroupsQuery = z.input<typeof WorkItemGroupsQuery>

/**
 * One group: the field's value (null: unassigned, no phase, no label), its name where it has one, and the count. By
 * status in a project with its own statuses (WI-4): each status's id and name, in the project's order.
 */
export const WorkItemGroup = z.strictObject({
  value: z.string().max(200).nullable(),
  name: z.string().max(200).nullable(),
  count: z.number().int().min(0),
})
export type WorkItemGroup = z.infer<typeof WorkItemGroup>

export const WorkItemGroups = z.strictObject({
  groupBy: z.enum(WORK_ITEM_GROUP_FIELDS),
  /** Items that match the filters (an item with two labels counts once here and in both label groups). */
  total: z.number().int().min(0),
  /** Statuses, priorities and types in their order (empty groups too); people, phases and labels by name, then none. */
  groups: z.array(WorkItemGroup).max(1001),
  /** More than 1,000 people, phases or labels had items: the 1,000 with most items are listed. */
  truncated: z.boolean(),
})
export type WorkItemGroups = z.infer<typeof WorkItemGroups>

/**
 * `PATCH …/work-items/bulk`: up to 200 items (key or id, with the `version` read) and what to set on all of them. All
 * or none: 409 `version_conflict` naming the items read at an older version (`details.stale`), and any other refusal
 * names its item (`details.item`). The rules of a single change apply (Blocked needs `blockedReason`).
 */
export const BulkUpdateWorkItemsBody = z.strictObject({
  items: z
    .array(z.strictObject({ key: WorkItemRef, version: z.number().int().min(1) }))
    .min(1)
    .max(WORK_ITEM_QUERY_LIMITS.bulkItems)
    .refine((items) => new Set(items.map((i) => i.key.toUpperCase())).size === items.length, { message: 'must not name an item twice' }),
  set: z
    .strictObject({
      status: z.enum(WORK_ITEM_STATUSES).exclude(['canceled']).optional(),
      /** WI-4: one of the project's own statuses (not one of category Canceled; `status`, if given too, its category). */
      statusId: Id.optional(),
      blockedReason: BlockedReason.optional(),
      assignee: Id.nullable().optional(),
      priority: z.enum(WORK_ITEM_PRIORITIES).optional(),
      phase: Id.nullable().optional(),
      labelsAdd: LabelNames.min(1).optional(),
      labelsRemove: LabelNames.min(1).optional(),
      dueDate: WorkItemDate.nullable().optional(),
    })
    .refine((s) => Object.keys(s).some((k) => k !== 'blockedReason'), { message: 'must change at least one field' }),
})
export type BulkUpdateWorkItemsBody = z.infer<typeof BulkUpdateWorkItemsBody>

/** What an item had before a bulk edit changed it, of the fields that the edit set: what Undo gives back (#1865). */
export const WorkItemBefore = z.strictObject({
  key: z.string().min(1).max(40),
  status: z.enum(WORK_ITEM_STATUSES).optional(),
  statusId: Id.nullable().optional(),
  blockedReason: z.string().max(WORK_ITEM_LIMITS.blockedReasonChars).nullable().optional(),
  assigneeId: Id.nullable().optional(),
  priority: z.enum(WORK_ITEM_PRIORITIES).optional(),
  phaseId: Id.nullable().optional(),
  labels: z.array(z.string().max(200)).max(WORK_ITEM_LIMITS.labelsPerItem).optional(),
  dueDate: WorkItemDate.nullable().optional(),
})
export type WorkItemBefore = z.infer<typeof WorkItemBefore>

export const BulkUpdateWorkItemsResult = z.strictObject({
  /** Items whose fields changed (an item that already had the values is left as it was). */
  changed: z.number().int().min(0),
  items: z.array(WorkItem).max(WORK_ITEM_QUERY_LIMITS.bulkItems),
  /** Of each item that changed, what it had. */
  before: z.array(WorkItemBefore).max(WORK_ITEM_QUERY_LIMITS.bulkItems).optional(),
})
export type BulkUpdateWorkItemsResult = z.infer<typeof BulkUpdateWorkItemsResult>

/**
 * `POST …/work-items/:key/move`: place the item after `after` and before `before` (items of its project; give one or
 * both) and, when it moved to another column, the grouped field's new value. With neither, its place stays.
 * `status: 'canceled'` cancels it (with `children: true` for the open sub-tasks of its task line).
 */
export const MoveWorkItemBody = z
  .strictObject({
    version: z.number().int().min(1),
    before: WorkItemRef.optional(),
    after: WorkItemRef.optional(),
    status: z.enum(WORK_ITEM_STATUSES).optional(),
    /** WI-4: a column of a board grouped by a project's own statuses. */
    statusId: Id.optional(),
    blockedReason: BlockedReason.optional(),
    children: z.boolean().optional(),
    priority: z.enum(WORK_ITEM_PRIORITIES).optional(),
    type: z.enum(WORK_ITEM_TYPES).optional(),
    assigneeId: Id.nullable().optional(),
    phaseId: Id.nullable().optional(),
  })
  .refine((b) => ['status', 'statusId', 'priority', 'type', 'assigneeId', 'phaseId'].filter((k) => (b as Record<string, unknown>)[k] !== undefined).length <= 1, {
    message: 'must change at most one grouped field',
  })
export type MoveWorkItemBody = z.infer<typeof MoveWorkItemBody>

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
  /** CWK-7: which model works on it; `recommended` takes the choice away. */
  model: ModelWordChoice,
}

/** `POST …/work-items`: a backlog item of the project, or (with `specId`) an item of one of its specs. */
export const CreateWorkItemBody = z.strictObject({
  title: fields.title,
  specId: Id.nullable().optional(),
  /** Without `status` or `statusId`: the project's default status (WI-4), Backlog in a project without its own. */
  status: z.enum(WORK_ITEM_STATUSES).exclude(['canceled']).optional(),
  /** WI-4: one of the project's own statuses (not one of category Canceled; `status`, if given too, its category). */
  statusId: Id.optional(),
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
  model: fields.model.optional(),
  /** QAL-2: a document of the project that it is about, such as a feature of the product: it is in the item's Context from the start. */
  contextDocumentId: Id.optional(),
})
export type CreateWorkItemBody = z.infer<typeof CreateWorkItemBody>

/** `PATCH …/work-items/:key`: the fields to change and the `version` they were read at. */
export const UpdateWorkItemBody = z
  .strictObject({
    version: z.number().int().min(1),
    title: fields.title.optional(),
    status: fields.status.optional(),
    /** WI-4: one of the project's own statuses (its category becomes `status`; `status`, if given too, must be it). */
    statusId: Id.optional(),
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
    model: fields.model.optional(),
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

/**
 * `POST …/specs/:specId/work-items/generate`: the keys of the items made, how many lines were linked to items a stopped run
 * had made, and how many were left out because everything they are for is "not now" (SCP-11).
 */
export const GenerateWorkItemsResult = z.strictObject({
  created: z.array(WorkItemKey).max(WORK_ITEM_LIMITS.itemsPerProject),
  linked: z.number().int().min(0),
  notNow: z.number().int().min(0),
})
export type GenerateWorkItemsResult = z.infer<typeof GenerateWorkItemsResult>

// ---- epic, story and task ----

/** The most one answer lists; a spec with more than that is one that nobody plans as one piece. */
export const WORK_PLAN_LIMITS = { stories: 1000, tasks: 5000, epics: 2000, titleChars: 300 } as const

/** The item of a task, as the tree shows it. */
export const WorkPlanItem = WorkItemRefView.extend({
  type: z.enum(WORK_ITEM_TYPES),
  /** What a change of it is sent with (`specs.workItems.bulk`). */
  version: z.number().int().min(1),
  assigneeId: Id.nullable(),
  assigneeName: z.string().max(200).nullable(),
  /** The items it waits for that are not finished. */
  waitsFor: z.array(WorkItemKey).max(WORK_ITEM_LIMITS.dependenciesPerItem),
  /**
   * JSY-2: its ticket, when the ticket sets the item's status or who has it (`sets` holds only these two). A cloud run and a
   * merged pull request then do not move the item, and a take-over does not give it to somebody else. Left out otherwise.
   */
  ticket: WorkItemTicket.pick({ kind: true, key: true, sets: true }).optional(),
})
export type WorkPlanItem = z.infer<typeof WorkPlanItem>

/** A step of `tasks.md` without steps under it, or an item of the spec that has no line there. */
export const WorkPlanTask = z.strictObject({
  /** Its id in `tasks.md` (`2.1`); of an item without a line, the item's. */
  id: z.string().max(64),
  title: z.string(),
  /** Its line in `tasks.md`; null: it has none. */
  line: z.number().int().min(1).nullable(),
  optional: z.boolean(),
  /** The step it stands under, which is a heading of the plan and no task. */
  under: z.strictObject({ id: z.string().max(64), title: z.string() }).nullable(),
  /** Null: nobody made a work item of it yet. */
  item: WorkPlanItem.nullable(),
})
export type WorkPlanTask = z.infer<typeof WorkPlanTask>

export const WorkPlanStory = z.strictObject({
  /** The requirement: `3`, `REQ-CHK-003`, `E2` in a bug report. */
  id: z.string().max(64),
  title: z.string().max(WORK_PLAN_LIMITS.titleChars),
  /** Its acceptance criteria. */
  criteria: z.number().int().min(0),
  /** SCP-11: the team left it out for now. */
  notNow: z.boolean(),
  tasks: z.array(WorkPlanTask).max(WORK_PLAN_LIMITS.tasks),
})
export type WorkPlanStory = z.infer<typeof WorkPlanStory>

/** An agent in the cloud that works on tasks of the spec, or that starts when what they wait for is done (HND-02). */
export const WorkPlanRun = z.strictObject({
  id: Id,
  /** The story it does as a whole; null: one item. */
  storyId: z.string().max(100).nullable(),
  itemKeys: z.array(WorkItemKey).max(200),
  status: z.enum(['queued', 'starting', 'running', 'needs_you']),
  waitsFor: z.array(z.string().max(20)).max(1000),
  /** It starts when this limit of the organisation leaves room for it (`CloudRun.heldBy`). */
  heldBy: z.enum(['active_runs', 'daily_budget']).nullable(),
  requestedByName: z.string().max(200).nullable(),
})
export type WorkPlanRun = z.infer<typeof WorkPlanRun>

/** `GET …/specs/:specId/plan`: the spec as an epic, its requirements as stories and the steps of its plan as tasks. */
export const SpecWorkPlan = z.strictObject({
  spec: z.strictObject({ id: Id, projectId: Id, slug: z.string().max(64), title: z.string().max(200), type: z.enum(['feature', 'bugfix']) }),
  stories: z.array(WorkPlanStory).max(WORK_PLAN_LIMITS.stories),
  /** Tasks that name no requirement of the document. */
  others: z.array(WorkPlanTask).max(WORK_PLAN_LIMITS.tasks),
  /** The runs that have not ended. */
  runs: z.array(WorkPlanRun).max(1000),
})
export type SpecWorkPlan = z.infer<typeof SpecWorkPlan>

/** Items by how far they are; canceled ones, and those with items under them, are not counted. */
const workCounts = { todo: z.number().int().min(0), doing: z.number().int().min(0), done: z.number().int().min(0) }

/** `GET …/spec-projects/:projectId/epics`: the project's specs with how far their tasks are, those with open work first. */
export const WorkEpics = z.strictObject({
  epics: z.array(z.strictObject({ specId: Id, slug: z.string().max(64), title: z.string().max(200), type: z.enum(['feature', 'bugfix']), ...workCounts })).max(WORK_PLAN_LIMITS.epics),
  /** The items of the backlog that belong to no spec. */
  withoutSpec: z.strictObject(workCounts),
})
export type WorkEpics = z.infer<typeof WorkEpics>

export const AddWorkItemDependencyBody = z.strictObject({
  /** The item this one waits for: a key or an id of the same project. */
  waitsFor: WorkItemRef,
})

const GITHUB_PULL_REQUEST_URL = /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})\/pull\/([1-9][0-9]{0,9})(?:[/?#].*)?$/

/** `owner/name` and the number of a GitHub pull request address, also of one of its tabs (`/files`, `/commits`), or null. */
export function parsePullRequestUrl(url: string): { repo: string; number: number } | null {
  const m = GITHUB_PULL_REQUEST_URL.exec(url)
  if (!m) return null
  return { repo: `${m[1]}/${m[2]}`, number: Number(m[3]) }
}

const PULL_REQUEST_URL = /^https:\/\/[^\s/?#@]+\/[^\s?#]+\/(?:pull|(?:-\/)?merge_requests|pullrequest|pull-requests)\/[1-9][0-9]{0,8}(?:[/?#]\S*)?$/i

/** Whether an address looks like that of a pull request on any Git host, or of one of its tabs. The server says whether its repository is connected. */
export const isPullRequestUrl = (url: string): boolean => PULL_REQUEST_URL.test(url)

export const AddWorkItemLinkBody = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('pull_request'),
    /** The page of a pull request of a repository connected to the project: `https://github.com/<owner>/<name>/pull/<number>`, or what GitLab, Azure DevOps or Bitbucket has for it. */
    url: z.string().max(2048).refine(isPullRequestUrl, { message: 'is not the address of a pull request' }),
  }),
  z.strictObject({
    kind: z.literal('thread'),
    workspaceId: Id,
    threadId: z.string().min(1).max(200).regex(ONE_LINE, { message: 'must not contain control characters' }),
    url: z.url({ protocol: /^https$/ }).max(2048).optional(),
  }),
  z.strictObject({
    kind: z.literal('external'),
    /** WI-7: an `https` address with a host (no user name or password); `http:` and `javascript:` are refused. */
    url: ExternalUrl,
    title: ExternalLinkTitle.optional(),
  }),
])
export type AddWorkItemLinkBody = z.infer<typeof AddWorkItemLinkBody>

// ---- WI-3: the Context of an item ----

/** A heading's slug as the document page's address names it (`#requirement-3-checkout`; `agentChatHeadingSlug`). */
export const CONTEXT_HEADING_PATTERN = /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u
export const ContextHeadingSlug = z
  .string()
  .min(1)
  .max(400)
  .regex(CONTEXT_HEADING_PATTERN, { message: 'is not the slug of a heading, such as requirement-3-checkout' })
  .refine((s) => [...s].length <= 100, { message: 'must be at most 100 characters' })

/** A linked document's facts: its kind, its spec (null for a product, steering or system design document) and its name. */
export const WorkItemContextDocument = z.strictObject({
  kind: SpecDocumentKindSchema,
  specId: Id.nullable(),
  specSlug: z.string().max(64).nullable(),
  specTitle: z.string().max(200).nullable(),
  /** A product, steering or system design document's name (its file name); null for a spec's document. */
  name: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(),
})
export type WorkItemContextDocument = z.infer<typeof WorkItemContextDocument>

/** A heading a document link points at: its slug, its text now (or when linked) and whether the document still has it. */
export const WorkItemContextHeading = z.strictObject({
  slug: z.string().max(400),
  text: z.string().max(200),
  missing: z.boolean(),
})

/**
 * One link of an item's Context, as the reader may see it. `title` is the document's, file's, item's or theme's own;
 * `key` the feedback item's or theme's (`FB-12`, `THM-3`); `status` the knowledge file's, feedback item's or theme's.
 */
export const WorkItemContextLink = z.strictObject({
  id: Id,
  kind: z.enum(WORK_ITEM_CONTEXT_KINDS),
  targetId: Id,
  title: z.string().max(300),
  key: z.string().max(20).nullable(),
  status: z.string().max(20).nullable(),
  /** A knowledge file of the organisation (not of the project). */
  organisation: z.boolean(),
  document: WorkItemContextDocument.nullable(),
  heading: WorkItemContextHeading.nullable(),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
})
export type WorkItemContextLink = z.infer<typeof WorkItemContextLink>

export const WorkItemContextList = z.strictObject({
  /** Every link the reader may see, oldest first: past `contextLinksPerItem` too, after a restore (`contextLinksListed`). */
  links: z.array(WorkItemContextLink).max(WORK_ITEM_LIMITS.contextLinksListed),
  /** SRC-8: the links to files of a source that is not shared with the item's project any more, without the file. */
  notShared: z.array(z.strictObject({ id: Id, createdAt: Timestamp })).max(WORK_ITEM_LIMITS.contextLinksPerItem),
  /** The links of the item, those the reader may not see included (the limit counts them all). */
  total: z.number().int().min(0),
})
export type WorkItemContextList = z.infer<typeof WorkItemContextList>

/**
 * `POST …/work-items/:key/context`: link a target of the item's project (a knowledge file may be the organisation's)
 * by id; `heading` (a document only) is the slug of one of its headings. 201 with the new link, 200 with the same link
 * already there.
 */
export const AddWorkItemContextBody = z
  .strictObject({
    kind: z.enum(WORK_ITEM_CONTEXT_KINDS),
    targetId: Id,
    heading: ContextHeadingSlug.optional(),
  })
  .refine((b) => b.heading === undefined || b.kind === 'document', { message: 'only a document link takes a heading', path: ['heading'] })
export type AddWorkItemContextBody = z.infer<typeof AddWorkItemContextBody>

/** `GET …/context-targets`: what the picker offers, of one kind, matching `q` (or the newest), or the targets `id` names. */
export const WorkItemContextTargetsQuery = z.strictObject({
  kind: z.enum(WORK_ITEM_CONTEXT_TARGET_KINDS).optional(),
  q: z.string().trim().min(1).max(WORK_ITEM_LIMITS.queryChars).regex(ONE_LINE, { message: 'must not contain control characters' }).optional(),
  /** Targets by id (the filter bar names those of its address; one document id also lists its headings). */
  id: valuesOf(Id, 'items').optional(),
})
export type WorkItemContextTargetsQuery = z.input<typeof WorkItemContextTargetsQuery>

/** One target the picker offers: a document (with its headings when asked for by id), file, feedback item, theme or spec. */
export const WorkItemContextTarget = z.strictObject({
  kind: z.enum(WORK_ITEM_CONTEXT_TARGET_KINDS),
  id: Id,
  title: z.string().max(300),
  key: z.string().max(20).nullable(),
  status: z.string().max(20).nullable(),
  organisation: z.boolean(),
  document: WorkItemContextDocument.nullable(),
  /** A spec's type (`feature`, `bugfix`); null for the other kinds. */
  specType: z.string().max(20).nullable(),
  headings: z
    .array(z.strictObject({ slug: z.string().max(400), text: z.string().max(200), level: z.number().int().min(1).max(6) }))
    .max(WORK_ITEM_LIMITS.contextHeadings)
    .optional(),
})
export type WorkItemContextTarget = z.infer<typeof WorkItemContextTarget>

export const WorkItemContextTargets = z.strictObject({ items: z.array(WorkItemContextTarget).max(WORK_ITEM_QUERY_LIMITS.valuesPerFilter) })
export type WorkItemContextTargets = z.infer<typeof WorkItemContextTargets>

// ---- WI-4: a project's own statuses ----

/**
 * One status of a project: its id (null for a built-in status of a project that never customised its statuses), its
 * name, its category, its place in the project's list, whether new items start in it, and how many items it holds.
 */
export const WorkItemStatusEntry = z.strictObject({
  id: Id.nullable(),
  name: z.string().max(WORK_ITEM_STATUS_LIMITS.nameChars * 4),
  category: z.enum(WORK_ITEM_STATUSES),
  position: z.number().int().min(0),
  isDefault: z.boolean(),
  itemCount: z.number().int().min(0),
})
export type WorkItemStatusEntry = z.infer<typeof WorkItemStatusEntry>

/**
 * `GET …/work-item-statuses`: the project's statuses by category (the board's order), then position. `custom` is
 * false for a project that never customised them (the seven built-in ones, `id: null`). `revision` changes with every
 * change of the list; `PUT` may name the one it read.
 */
export const WorkItemStatusList = z.strictObject({
  projectId: Id,
  custom: z.boolean(),
  revision: z.string().max(64),
  items: z.array(WorkItemStatusEntry).max(WORK_ITEM_STATUS_LIMITS.statusesPerProject),
})
export type WorkItemStatusList = z.infer<typeof WorkItemStatusList>

const StatusName = z
  .string()
  .trim()
  .min(1)
  .max(WORK_ITEM_STATUS_LIMITS.nameChars)
  .regex(ONE_LINE, { message: 'must not contain control characters' })

/** What makes two names of statuses one: how they are read, not a blank that came along from a web page or a sign nobody sees. */
export const statusNameKey = (name: string): string => name.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * `PUT …/work-item-statuses`: the whole list, in order. An entry with `id` keeps that status (and its items) under a
 * new name or place; one without is new; a status left out is deleted, its items moving to the first status left in
 * its category. At least one status per category, at most 20, names unique ignoring case, exactly one default (in
 * category Backlog or Ready). A status keeps its category. With `revision`, 409 `version_conflict` when the list
 * changed since it was read.
 */
export const ReplaceWorkItemStatusesBody = z
  .strictObject({
    revision: z.string().min(1).max(64).optional(),
    statuses: z
      .array(
        z.strictObject({
          id: Id.optional(),
          name: StatusName,
          category: z.enum(WORK_ITEM_STATUSES),
          isDefault: z.boolean().optional(),
          /**
           * A new status that stands for its category's built-in one (a project's first list of its own): the items
           * of the category stay in it, wherever it is placed. Without one, they take the category's first status.
           * At most one per category, never with `id`; ignored once the project has statuses of its own.
           */
          builtin: z.literal(true).optional(),
        }),
      )
      .min(WORK_ITEM_STATUSES.length)
      .max(WORK_ITEM_STATUS_LIMITS.statusesPerProject),
  })
  .superRefine((b, ctx) => {
    const names = new Map<string, number>()
    const ids = new Set<string>()
    b.statuses.forEach((st, i) => {
      const lower = statusNameKey(st.name)
      if (names.has(lower)) ctx.addIssue({ code: 'custom', path: ['statuses', i, 'name'], message: 'must not repeat another status name' })
      names.set(lower, i)
      if (st.id !== undefined) {
        if (ids.has(st.id.toLowerCase())) ctx.addIssue({ code: 'custom', path: ['statuses', i, 'id'], message: 'must not name a status twice' })
        ids.add(st.id.toLowerCase())
        if (st.builtin) ctx.addIssue({ code: 'custom', path: ['statuses', i, 'builtin'], message: 'must not be given with id' })
      }
      if (st.builtin && b.statuses.some((other, j) => j < i && other.builtin && other.category === st.category)) {
        ctx.addIssue({ code: 'custom', path: ['statuses', i, 'builtin'], message: 'must be given to at most one status of a category' })
      }
    })
    for (const category of WORK_ITEM_STATUSES) {
      if (!b.statuses.some((st) => st.category === category)) ctx.addIssue({ code: 'custom', path: ['statuses'], message: `must keep at least one status of category ${category}` })
    }
    const defaults = b.statuses.map((st, i) => ({ st, i })).filter((d) => d.st.isDefault === true)
    if (defaults.length !== 1) ctx.addIssue({ code: 'custom', path: ['statuses'], message: 'must mark exactly one status as the default' })
    for (const d of defaults) {
      if (!(WORK_ITEM_DEFAULT_CATEGORIES as readonly string[]).includes(d.st.category)) ctx.addIssue({ code: 'custom', path: ['statuses', d.i, 'isDefault'], message: 'must be a status of category backlog or ready' })
    }
  })
export type ReplaceWorkItemStatusesBody = z.input<typeof ReplaceWorkItemStatusesBody>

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
  /**
   * What made the change: for source `github` the pull request, `<owner>/<repo>#<number>` (SPC-12); for source `mcp`
   * the MCP client's registered name, or a personal API token's name (HND-01: "via Claude Code"); for source `tracker`
   * the ticket (`ticketRef`: `SHOP-12` of Jira, `linear:ENG-12` of Linear); null otherwise.
   */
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
  /**
   * For source `mcp`, the MCP client's registered name or a personal API token's name (HND-01); for source `agent`, the
   * Ask the agent chat whose agent wrote it (`agent-chat:<chat id>`, AGT-2); for source `automation`, the automation's
   * name when its agent wrote it (AUTO-1); null otherwise.
   */
  sourceRef: z.string().max(300).nullable(),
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
    query: WorkItemQuery,
    response: WorkItemQueryPage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.groups': defineRoute({
    id: 'specs.workItems.groups',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/work-items/groups',
    params: ProjectParams,
    query: WorkItemGroupsQuery,
    response: WorkItemGroups,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.export': defineRoute({
    id: 'specs.workItems.export',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/work-items/export.csv',
    params: ProjectParams,
    query: WorkItemExportQuery,
    response: { kind: 'stream', contentTypes: ['text/csv'] },
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.bulk': defineRoute({
    id: 'specs.workItems.bulk',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/work-items/bulk',
    params: ProjectParams,
    body: BulkUpdateWorkItemsBody,
    response: BulkUpdateWorkItemsResult,
    auth: 'session',
    scope: 'org',
    // a retry after a lost answer replays the first answer instead of failing on the versions it changed
    idempotency: 'supported',
  }),
  'specs.workItems.myWork': defineRoute({
    id: 'specs.workItems.myWork',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/work-items',
    params: z.strictObject({ orgId: Id }),
    query: WorkItemQuery,
    response: WorkItemQueryPage,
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
  // 409 `work_item_linked` while a pull request, a thread or a web address is linked; 409 `run_active` (`details.item`) while an agent builds it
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
  'specs.workItems.move': defineRoute({
    id: 'specs.workItems.move',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/work-items/:key/move',
    params: ItemParams,
    body: MoveWorkItemBody,
    response: WorkItem,
    auth: 'session',
    scope: 'org',
    // a retry after a lost answer replays the first answer instead of failing on the version it changed
    idempotency: 'supported',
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
  'specs.workItems.tick': defineRoute({
    id: 'specs.workItems.tick',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/work-items/:key/ticks',
    params: ItemParams,
    body: TickWorkItemLineBody,
    response: WorkItemDetail,
    // a person says that a line holds: no token and no agent does
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.stillFits': defineRoute({
    id: 'specs.workItems.stillFits',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/work-items/:key/still-fits',
    params: ItemParams,
    body: WorkItemStillFitsBody,
    response: WorkItemDetail,
    // a person says it: no token and no agent does
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.context': defineRoute({
    id: 'specs.workItems.context',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/work-items/:key/context',
    params: ItemParams,
    response: WorkItemContextList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.addContext': defineRoute({
    id: 'specs.workItems.addContext',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/work-items/:key/context',
    params: ItemParams,
    body: AddWorkItemContextBody,
    // 201 with a new link; 200 with the same link already there
    response: WorkItemContextLink,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.workItems.removeContext': defineRoute({
    id: 'specs.workItems.removeContext',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/work-items/:key/context/:linkId',
    params: z.strictObject({ orgId: Id, key: WorkItemRef, linkId: Id }),
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItemStatuses.list': defineRoute({
    id: 'specs.workItemStatuses.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/work-item-statuses',
    params: ProjectParams,
    response: WorkItemStatusList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItemStatuses.replace': defineRoute({
    id: 'specs.workItemStatuses.replace',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/work-item-statuses',
    params: ProjectParams,
    body: ReplaceWorkItemStatusesBody,
    response: WorkItemStatusList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItemStatuses.reset': defineRoute({
    id: 'specs.workItemStatuses.reset',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/work-item-statuses',
    params: ProjectParams,
    response: WorkItemStatusList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.contextTargets': defineRoute({
    id: 'specs.workItems.contextTargets',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/context-targets',
    params: ProjectParams,
    query: WorkItemContextTargetsQuery,
    response: WorkItemContextTargets,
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
  'specs.workItems.plan': defineRoute({
    id: 'specs.workItems.plan',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/plan',
    params: z.strictObject({ orgId: Id, specId: Id }),
    response: SpecWorkPlan,
    auth: 'session',
    scope: 'org',
  }),
  'specs.workItems.epics': defineRoute({
    id: 'specs.workItems.epics',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/epics',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    response: WorkEpics,
    auth: 'session',
    scope: 'org',
  }),
} as const
