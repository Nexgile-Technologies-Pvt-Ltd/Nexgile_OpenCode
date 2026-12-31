/**
 * Tickets read from the organisation's tracker (JSY-1.1, #1087, docs/specs/jira.md; Azure DevOps Boards with JSY-4, #1093,
 * docs/specs/azure-boards.md): a project of the tracker that a connection (`knowledge-connections.ts`,
 * `TRACKER_CONNECTION_KINDS`) sees is copied into a Specs project, and the copy is kept up to date. Nothing here writes to
 * the tracker. A work item of Azure DevOps is a ticket like one of Jira.
 *
 * GET    /api/v1/orgs/:orgId/knowledge-connections/:connectionId/tracker-projects   specs.trackers.choices  knowledge.connect
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/trackers                      specs.trackers.list     specs.project.view
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/trackers                      specs.trackers.add      knowledge.connect (201; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/trackers/:trackerId                                    specs.trackers.get      specs.project.view
 * PATCH  /api/v1/orgs/:orgId/trackers/:trackerId                                    specs.trackers.update   knowledge.connect
 * POST   /api/v1/orgs/:orgId/trackers/:trackerId/read                               specs.trackers.read     knowledge.connect
 * DELETE /api/v1/orgs/:orgId/trackers/:trackerId?copy=keep|delete                   specs.trackers.remove   knowledge.connect
 *
 * JSY-1.2 (#1088): what the tickets become when the agent imports them.
 *
 * GET    /api/v1/orgs/:orgId/trackers/:trackerId/mapping?set=                       specs.trackers.mapping          specs.project.view
 * PUT    /api/v1/orgs/:orgId/trackers/:trackerId/mapping                            specs.trackers.saveMapping      specs.project.manage
 * DELETE /api/v1/orgs/:orgId/tracker-mapping-sets/:setId                            specs.trackers.removeMappingSet specs.project.create (who made it, or an Owner or Admin)
 *
 * `knowledge.connect` is held by Owners and Admins of the organisation. Everything a ticket says is text from outside: it
 * is shown as text and reaches a model only as data.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { KNOWLEDGE_CONNECTION_LIMITS } from './knowledge-connections.ts'
import { TRACKER_CONNECTION_KINDS } from './limits-and-names.ts'
import { WORK_ITEM_STATUSES, WorkItemDate, type WorkItemStatus } from './specs-work-items.ts'

export const TRACKER_LIMITS = {
  /** Projects of trackers of one Specs project. */
  perProject: 20,
  /** Tickets of one project there; a project with more is not read. */
  tickets: 100_000,
  /** Own fields a person picks for one project there. */
  fields: 10,
  /** Characters of a ticket's text, and of one own field; the rest is cut. */
  bodyChars: 100_000,
  fieldChars: 20_000,
  /** Changes of the status, the type, the resolution and the key that are kept of a ticket. */
  history: 50,
  /** JSY-3: the newest comments of a ticket that are read, characters of one (the rest is cut), and its newest attached files. */
  comments: 500,
  commentChars: 20_000,
  files: 100,
  /** Names whose comments are left out. */
  bots: 50,
  /** Minutes between two readings that nobody asked for, and before a person can ask again. */
  everyMinutes: 60,
  askMinutes: 5,
  /** Projects of one page of the choice. */
  choices: 50,
  /** JSY-4: fields that a ready mapping copies besides the picked ones. */
  readyFields: 2,
  /** Mappings an organisation keeps by a name. */
  mappingSets: 50,
  mappingSetNameChars: 100,
} as const

/** `epic`: other tickets are in it; `part`: a sub-task. */
export const TRACKER_LEVELS = ['epic', 'item', 'part'] as const
export type TrackerLevel = (typeof TRACKER_LEVELS)[number]
/** What a status means in every tracker, whatever its name. */
export const TRACKER_CATEGORIES = ['todo', 'doing', 'done'] as const
export type TrackerCategory = (typeof TRACKER_CATEGORIES)[number]
export const TRACKER_FIELD_KINDS = ['text', 'number', 'choice', 'person', 'date', 'other'] as const
export type TrackerFieldKind = (typeof TRACKER_FIELD_KINDS)[number]

/** A link as the ticket reads it: `blocks SHOP-12`. */
export interface TrackerLink {
  /** The kind of link, the same from both sides. */
  type: string
  /** The words of this side. */
  words: string
  key: string
}
export interface TrackerChange {
  at: string
  what: 'status' | 'resolution' | 'type' | 'key'
  from: string | null
  to: string | null
}

/**
 * `active`: kept up to date; `paused`: a person stopped it; `connection_paused`: its connection is paused;
 * `disconnected`: the connection or the choice was removed and the copy stays as it was.
 */
export const TRACKER_STATES = ['active', 'paused', 'connection_paused', 'disconnected'] as const
export type TrackerState = (typeof TRACKER_STATES)[number]

export const TRACKER_RUN_STATES = ['running', 'waiting', 'done', 'failed', 'stopped'] as const
export type TrackerRunState = (typeof TRACKER_RUN_STATES)[number]

/**
 * Why a run waits or ended: a word of `KNOWLEDGE_CONNECTION_PROBLEMS`, or one of these. Open list: a client shows one it
 * does not know in general words.
 */
export const TRACKER_PROBLEMS = [
  /** The Jira project is not there any more, or not for this account. */
  'project_gone',
  'too_many_tickets',
  /** An answer that cannot be read, or a list that leads back to itself. */
  'not_understood',
  /** Another project of the same connection was told to wait. */
  'connection_waits',
  /** The kill switch is off. */
  'turned_off',
  'stopped',
  'lost',
  'internal',
] as const

/**
 * JSY-3: which comments are read with a ticket: `none`; `open`: the ones that everybody who sees the ticket can read; `all`: also
 * those that Jira shows only to a group, a role or the team of a service desk, as far as the connected account sees them.
 */
export const TRACKER_COMMENT_READING = ['none', 'open', 'all'] as const
export type TrackerCommentReading = (typeof TRACKER_COMMENT_READING)[number]
/**
 * Why a comment is not in the copy. `limited`: only some people see it; `bot`: an app or a name of the list wrote it; `status`: it
 * only says that something moved ("Done"); `secret` and `personal_data`: as a ticket's text; `older`: there are newer ones enough.
 */
export const TRACKER_COMMENT_LEFT_OUT = ['limited', 'bot', 'status', 'secret', 'personal_data', 'older'] as const
export type TrackerCommentLeftOut = (typeof TRACKER_COMMENT_LEFT_OUT)[number]
/** Names of programs that comment on tickets, for a project whose list nobody changed. */
export const TRACKER_BOTS = ['Automation for Jira', 'Bitbucket', 'GitHub', 'GitHub for Jira', 'GitLab', 'GitLab for Jira', 'Jenkins', 'Jira Automation', 'Slack', 'SonarQube'] as const

const Count = z.number().int().min(0)
const Word = z.string().regex(/^[a-z][a-z0-9_]{0,59}$/)
const ExternalId = z.string().regex(/^[\w.:-]{1,100}$/)
/** An own field as the tracker names it, such as `customfield_10042`. */
const FieldId = z.string().regex(/^[\w.:-]{1,100}$/)
const Name = z.string().max(255)
const Category = z.enum(TRACKER_CATEGORIES).nullable()

export const TrackerFieldRef = z.strictObject({ id: FieldId, name: Name, kind: z.enum(TRACKER_FIELD_KINDS) })
export type TrackerFieldRef = z.infer<typeof TrackerFieldRef>

export const TrackerRun = z.strictObject({
  id: Id,
  /** `full`: every ticket; `changes`: what changed since the last good run. */
  kind: z.enum(['full', 'changes']),
  state: z.enum(TRACKER_RUN_STATES),
  /** `preparing`: names of types, statuses and fields; `reading`: tickets; `checking`: whether some are missing or gone. */
  phase: z.enum(['preparing', 'reading', 'checking']),
  /** The tickets Jira says there are; null when it did not say. */
  expected: Count.nullable(),
  read: Count,
  added: Count,
  changed: Count,
  unchanged: Count,
  gone: Count,
  /** Tickets whose text was left out: it held a secret, or personal data that the organisation's policy refuses. */
  refused: Count,
  /** While `waiting`: why, and until when. */
  waiting: z.strictObject({ reason: Word, until: Timestamp }).nullable(),
  errorCode: Word.nullable(),
  startedAt: Timestamp,
  finishedAt: Timestamp.nullable(),
})
export type TrackerRun = z.infer<typeof TrackerRun>

const summary = {
  id: Id,
  projectId: Id,
  kind: z.enum(TRACKER_CONNECTION_KINDS),
  /** Null once it is disconnected. */
  connectionId: Id.nullable(),
  externalId: ExternalId,
  key: Name,
  name: Name,
  /** The tracker's address, from which a ticket's is made. */
  address: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.addressChars),
  state: z.enum(TRACKER_STATES),
  /** The tickets of the copy that are in Jira too, and those that are not any more. */
  tickets: Count,
  gone: Count,
  /** The tickets the connected account sees in the project, by the last good run: compare it with the number in Jira. */
  seen: Count.nullable(),
  lastReadAt: Timestamp.nullable(),
  nextReadAt: Timestamp.nullable(),
  run: TrackerRun.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
}
export const Tracker = z.strictObject(summary)
export type Tracker = z.infer<typeof Tracker>

export const TrackerDetail = z.strictObject({
  ...summary,
  /** The own fields that are copied. */
  fields: z.array(TrackerFieldRef).max(TRACKER_LIMITS.fields),
  /** Empty until the first run read them; `tickets`: how many of the copy have it. */
  types: z.array(z.strictObject({ id: ExternalId, name: Name, level: z.enum(TRACKER_LEVELS), tickets: Count })).max(500),
  statuses: z.array(z.strictObject({ id: ExternalId, name: Name, category: Category, tickets: Count })).max(1000),
  /** The own fields a person can pick from. */
  ownFields: z.array(TrackerFieldRef).max(2000),
  /** JSY-3. The numbers are of the tickets that are in Jira. */
  comments: z.strictObject({
    /** False while the kill switch is off: none is read or shown. */
    enabled: z.boolean(),
    read: z.enum(TRACKER_COMMENT_READING),
    /** Names whose comments are left out, besides Jira's apps. */
    bots: z.array(Name).max(TRACKER_LIMITS.bots),
    kept: Count,
    leftOut: z.strictObject({ limited: Count, bot: Count, status: Count, secret: Count, personal_data: Count, older: Count }),
    files: Count,
  }),
  /** The last ten, newest first. */
  runs: z.array(TrackerRun).max(10),
})
export type TrackerDetail = z.infer<typeof TrackerDetail>

export const TrackerList = z.strictObject({
  trackers: z.array(Tracker).max(TRACKER_LIMITS.perProject),
  /** Whether the person may choose, pause and remove; false for everybody while the kill switch is off. */
  canManage: z.boolean(),
  enabled: z.boolean(),
})
export type TrackerList = z.infer<typeof TrackerList>
export const TrackerResult = z.strictObject({ tracker: TrackerDetail })
export type TrackerResult = z.infer<typeof TrackerResult>

export const TrackerChoicesQuery = z.strictObject({
  /** A part of the key or the name. */
  search: z.string().trim().max(100).optional(),
  start: z.coerce.number().int().min(0).max(100_000).optional(),
})
export const TrackerChoices = z.strictObject({
  projects: z.array(z.strictObject({ externalId: ExternalId, key: Name, name: Name })).max(TRACKER_LIMITS.choices),
  /** `start` of the next page. */
  next: Count.nullable(),
})
export type TrackerChoices = z.infer<typeof TrackerChoices>

export const TrackerAddBody = z.strictObject({ connectionId: Id, externalId: ExternalId })
export type TrackerAddBody = z.infer<typeof TrackerAddBody>

const BotName = z.string().trim().min(1).max(255).regex(/^[^\p{Cc}]*$/u, 'must not contain control characters')
/** `fields`, `readComments` and `bots` (the whole list) are kept, and every ticket is read again for them. */
export const TrackerUpdateBody = z
  .strictObject({
    paused: z.boolean().optional(),
    fields: z.array(FieldId).max(TRACKER_LIMITS.fields).optional(),
    readComments: z.enum(TRACKER_COMMENT_READING).optional(),
    bots: z.array(BotName).max(TRACKER_LIMITS.bots).optional(),
    /** The lists the change was made from. When somebody changed them since, nothing changes: 409 `conflict`, `details: { reason: 'settings_changed', current }`. */
    expected: z.strictObject({ fields: z.array(FieldId).max(TRACKER_LIMITS.fields).optional(), bots: z.array(BotName).max(TRACKER_LIMITS.bots).optional() }).optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: 'must change something' })
export type TrackerUpdateBody = z.infer<typeof TrackerUpdateBody>

/** `keep`: the copied tickets stay as they are; `delete`: they go. */
export const TrackerRemoveQuery = z.strictObject({ copy: z.enum(['keep', 'delete']) })
export type TrackerRemoveQuery = z.infer<typeof TrackerRemoveQuery>

// ── what the tickets become (JSY-1.2) ────────────────────────────────────────

/**
 * What a ticket of a type becomes. `feature`: other tickets are in it, and a feature document describes it; `story`, `task`
 * and `bug`: a work item (a feature, a chore, a bug); `left_out`: nothing.
 */
export const TRACKER_TYPE_TARGETS = ['feature', 'story', 'task', 'bug', 'left_out'] as const
export type TrackerTypeTarget = (typeof TRACKER_TYPE_TARGETS)[number]
/**
 * The state a ticket's work item starts in. A ticket whose status is `done` is built already: it is read for what the
 * product does and gets no work item; one that is `canceled` is left out.
 */
export const TRACKER_STATUS_TARGETS = WORK_ITEM_STATUSES
export type TrackerStatusTarget = WorkItemStatus
export const TRACKER_GROUPINGS = ['epic', 'component'] as const
export type TrackerGrouping = (typeof TRACKER_GROUPINGS)[number]

const FieldName = z.strictObject({ id: FieldId, name: Name }).nullable()
/** Kept with the names, so that a set fits a project of another Jira too, whose ids differ. */
export const TrackerMapping = z.strictObject({
  types: z.array(z.strictObject({ id: ExternalId, name: Name, to: z.enum(TRACKER_TYPE_TARGETS) })).max(1000),
  statuses: z.array(z.strictObject({ id: ExternalId, name: Name, to: z.enum(TRACKER_STATUS_TARGETS) })).max(2000),
  /** `dropped`: a ticket closed this way was not built, and is left out. */
  resolutions: z.array(z.strictObject({ name: Name, dropped: z.boolean() })).max(1000),
  /** The copied own fields that hold these. */
  fields: z.strictObject({ acceptance: FieldName, estimate: FieldName, requirement: FieldName }),
  /** Tickets that nobody changed since this day are left out; null: the age does not matter. */
  notChangedSince: WorkItemDate.nullable(),
  /** How the import goes through them. */
  groupBy: z.enum(TRACKER_GROUPINGS),
})
export type TrackerMapping = z.infer<typeof TrackerMapping>

/** Why a ticket is left out: its type, its age, or because it was closed without being built. */
export const TRACKER_LEFT_OUT = ['type', 'old', 'dropped'] as const
export type TrackerLeftOut = (typeof TRACKER_LEFT_OUT)[number]

/** Each ticket is in exactly one of these: `read` = `propose` + `imported` + `done` + `features` + the three of `leftOut`. */
export const TrackerNumbers = z.strictObject({
  read: Count,
  /** Open: they become work items. */
  propose: Count,
  /** A work item of the project links the ticket already. */
  imported: Count,
  done: Count,
  features: Count,
  leftOut: z.strictObject({ type: Count, old: Count, dropped: Count }),
})
export type TrackerNumbers = z.infer<typeof TrackerNumbers>

export const TrackerMappingSet = z.strictObject({
  id: Id,
  name: Name,
  savedAt: Timestamp,
  /** Whether the person may replace and remove it: who made it, and Owners and Admins of the organisation. */
  canChange: z.boolean(),
})
export type TrackerMappingSet = z.infer<typeof TrackerMappingSet>

/** `decided`: a person said so; false: Nexgile proposes it, also for what Jira got after the mapping was kept. */
const decided = z.boolean()
export const TrackerMappingView = z.strictObject({
  tracker: z.strictObject({ id: Id, projectId: Id, kind: z.enum(TRACKER_CONNECTION_KINDS), key: Name, name: Name, address: summary.address, state: z.enum(TRACKER_STATES), tickets: Count }),
  /**
   * JSY-4: the ready mapping that the first proposal came from, such as "Azure DevOps Scrum", version 1, so that support can
   * see what was used; null for a tracker without one, whose proposal goes by categories and words.
   */
  ready: z.strictObject({ name: z.string().min(1).max(100), version: z.number().int().min(1) }).nullable(),
  /** When a person kept a mapping; null: all of it is the first proposal. */
  savedAt: Timestamp.nullable(),
  types: z.array(z.strictObject({ id: ExternalId, name: Name, level: z.enum(TRACKER_LEVELS), tickets: Count, to: z.enum(TRACKER_TYPE_TARGETS), decided })).max(1000),
  statuses: z.array(z.strictObject({ id: ExternalId, name: Name, category: Category, tickets: Count, to: z.enum(TRACKER_STATUS_TARGETS), decided })).max(2000),
  resolutions: z.array(z.strictObject({ name: Name, tickets: Count, dropped: z.boolean(), decided })).max(1000),
  fields: TrackerMapping.shape.fields,
  notChangedSince: WorkItemDate.nullable(),
  groupBy: z.enum(TRACKER_GROUPINGS),
  /** The own fields to choose from: those that are copied. */
  copiedFields: z.array(TrackerFieldRef).max(TRACKER_LIMITS.fields + TRACKER_LIMITS.readyFields),
  /** What the mapping that is kept makes of the tickets, also while `set` shows another one. */
  numbers: TrackerNumbers,
  sets: z.array(TrackerMappingSet).max(TRACKER_LIMITS.mappingSets),
  canManage: z.boolean(),
})
export type TrackerMappingView = z.infer<typeof TrackerMappingView>
export const TrackerMappingResult = z.strictObject({ mapping: TrackerMappingView })
export type TrackerMappingResult = z.infer<typeof TrackerMappingResult>

/** `set`: how this set of the organisation would fill the page; nothing is kept. */
export const TrackerMappingQuery = z.strictObject({ set: Id.optional() })
const SetName = z.string().trim().min(1).max(TRACKER_LIMITS.mappingSetNameChars).regex(/^[^\p{Cc}]*$/u, 'must not contain control characters').refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
/**
 * `saveAs`: also as a set with this name, which every project of the organisation can use; one of the same name is replaced.
 * `savedAt`: what the page read before the change. With it a mapping that somebody else kept meanwhile is not lost: 409
 * `version_conflict`. Without it the mapping is replaced.
 */
export const TrackerMappingBody = z.strictObject({ mapping: TrackerMapping, saveAs: SetName.optional(), savedAt: Timestamp.nullable().optional() })
export type TrackerMappingBody = z.infer<typeof TrackerMappingBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const TrackerParams = z.strictObject({ orgId: Id, trackerId: Id })
const OF_PROJECT = '/api/v1/orgs/:orgId/spec-projects/:projectId/trackers'
const ONE = '/api/v1/orgs/:orgId/trackers/:trackerId'
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_TRACKER_ROUTES = {
  'specs.trackers.choices': defineRoute({
    id: 'specs.trackers.choices',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge-connections/:connectionId/tracker-projects',
    params: z.strictObject({ orgId: Id, connectionId: Id }),
    query: TrackerChoicesQuery,
    response: TrackerChoices,
    ...session,
  }),
  'specs.trackers.list': defineRoute({ id: 'specs.trackers.list', method: 'GET', path: OF_PROJECT, params: ProjectParams, response: TrackerList, ...session }),
  'specs.trackers.add': defineRoute({ id: 'specs.trackers.add', method: 'POST', path: OF_PROJECT, params: ProjectParams, body: TrackerAddBody, response: TrackerResult, status: 201, idempotency: 'supported', ...session }),
  'specs.trackers.get': defineRoute({ id: 'specs.trackers.get', method: 'GET', path: ONE, params: TrackerParams, response: TrackerResult, ...session }),
  'specs.trackers.update': defineRoute({ id: 'specs.trackers.update', method: 'PATCH', path: ONE, params: TrackerParams, body: TrackerUpdateBody, response: TrackerResult, ...session }),
  'specs.trackers.read': defineRoute({ id: 'specs.trackers.read', method: 'POST', path: `${ONE}/read`, params: TrackerParams, response: TrackerResult, ...session }),
  'specs.trackers.remove': defineRoute({ id: 'specs.trackers.remove', method: 'DELETE', path: ONE, params: TrackerParams, query: TrackerRemoveQuery, response: z.undefined(), status: 204, ...session }),
  'specs.trackers.mapping': defineRoute({ id: 'specs.trackers.mapping', method: 'GET', path: `${ONE}/mapping`, params: TrackerParams, query: TrackerMappingQuery, response: TrackerMappingResult, ...session }),
  'specs.trackers.saveMapping': defineRoute({ id: 'specs.trackers.saveMapping', method: 'PUT', path: `${ONE}/mapping`, params: TrackerParams, body: TrackerMappingBody, response: TrackerMappingResult, ...session }),
  'specs.trackers.removeMappingSet': defineRoute({
    id: 'specs.trackers.removeMappingSet',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/tracker-mapping-sets/:setId',
    params: z.strictObject({ orgId: Id, setId: Id }),
    response: z.undefined(),
    status: 204,
    ...session,
  }),
} as const
