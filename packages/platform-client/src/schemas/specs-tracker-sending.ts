/**
 * Sending changes of work items to their Jira tickets (JSY-2.2, #1091, docs/specs/jira.md): starting and stopping it, what
 * would be sent, what Jira refused, and making a ticket of a work item. Which side sets a field, and the state of the
 * sending, are part of the settings (`specs-tracker-sync.ts`).
 *
 * POST   /api/v1/orgs/:orgId/trackers/:trackerId/sync/sending    specs.trackerSending.start       knowledge.connect
 * DELETE /api/v1/orgs/:orgId/trackers/:trackerId/sync/sending    specs.trackerSending.stop        knowledge.connect (`writer=delete` forgets the token)
 * GET    /api/v1/orgs/:orgId/trackers/:trackerId/sync/changes    specs.trackerSending.changes     specs.project.view
 * POST   /api/v1/orgs/:orgId/trackers/:trackerId/sync/retry      specs.trackerSending.retry       knowledge.connect
 * GET    /api/v1/orgs/:orgId/work-items/:key/ticket              specs.workItems.ticketTargets    specs.workItem.write
 * POST   /api/v1/orgs/:orgId/work-items/:key/ticket              specs.workItems.makeTicket       specs.workItem.write
 * POST   /api/v1/orgs/:orgId/work-items/:key/ticket/retry        specs.workItems.retryTicket      specs.workItem.write
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { EntraClientId, EntraPem, EntraSecret, EntraTenant } from './entra.ts'
import { ConfluenceCloudCredential, LinearClientId } from './knowledge-connections.ts'
import { TicketFieldValues } from './specs-ticket-fields.ts'
import { TrackerSyncBody, TrackerSyncResult } from './specs-tracker-sync.ts'
import { WORK_ITEM_LIMITS, WORK_ITEM_REF_PATTERN, WORK_ITEM_TICKET_FIELDS, WORK_ITEM_TICKET_KINDS, WORK_ITEM_TICKET_PROBLEMS, WorkItem, WorkItemKey } from './specs-work-items.ts'

export const TRACKER_SENDING_LIMITS = {
  /** Changes and problems that the page lists. */
  shown: 100,
  /** Work items that a look at what would be sent goes through. */
  scanned: 2_000,
  /** Times in an hour that one field of one ticket is put right before Nexgile gives up. */
  putRight: 5,
  /** New work items that one turn of the rule makes. */
  newAtOnce: 100,
} as const

const Name = z.string().max(255)
const Field = z.enum(WORK_ITEM_TICKET_FIELDS)
const ofPair = {
  item: z.strictObject({ key: WorkItemKey, title: z.string().max(WORK_ITEM_LIMITS.titleChars * 4) }),
  ticket: z.strictObject({ key: Name, url: z.string().max(2000) }),
  field: Field,
}

/** One field that would be sent, as the ticket has it and as it will; null: empty. A long text is cut. */
export const TrackerChangeToSend = z.strictObject({
  ...ofPair,
  from: Name.nullable(),
  to: Name.nullable(),
  /** The ticket had the value from here, and somebody changed it in Jira: it is put right, with a comment there. */
  putsBack: z.boolean(),
})
export type TrackerChangeToSend = z.infer<typeof TrackerChangeToSend>
export const TrackerPairProblem = z.strictObject({ ...ofPair, code: z.enum(WORK_ITEM_TICKET_PROBLEMS), value: Name.nullable() })
export type TrackerPairProblem = z.infer<typeof TrackerPairProblem>

export const TrackerChanges = z.strictObject({
  changes: z.array(TrackerChangeToSend).max(TRACKER_SENDING_LIMITS.shown),
  /** There are more than the list has. */
  moreChanges: z.boolean(),
  problems: z.array(TrackerPairProblem).max(TRACKER_SENDING_LIMITS.shown),
  moreProblems: z.boolean(),
})
export type TrackerChanges = z.infer<typeof TrackerChanges>
/** `sends`: the fields that are set here, with commas between them, as if they were saved. Without it, what is saved counts. */
export const TrackerChangesQuery = z.strictObject({
  sends: z
    .string()
    .max(200)
    .transform((fields) => fields.split(',').filter(Boolean))
    .pipe(z.array(z.enum(WORK_ITEM_TICKET_FIELDS).exclude(['phase'])).max(WORK_ITEM_TICKET_FIELDS.length))
    .optional(),
})
export type TrackerChangesQuery = z.infer<typeof TrackerChangesQuery>

/**
 * Who writes: the token of an account, in Azure DevOps also an app of the tenant, and in Linear (DOR-8) an app of the workspace. An app
 * of Azure DevOps that writes is another one than the one that reads: its rights are its access there, and the reading one has none to
 * write. In Linear it can be the same: what an app may do is asked for with each sign-in.
 */
const EntraApp = { tenant: EntraTenant, clientId: EntraClientId }
export const TrackerWriterCredential = z.union([
  ConfluenceCloudCredential,
  z.strictObject({ ...EntraApp, secret: EntraSecret }),
  z.strictObject({ ...EntraApp, certificate: EntraPem, privateKey: EntraPem }),
  z.strictObject({ clientId: LinearClientId, secret: EntraSecret }),
])
export type TrackerWriterCredential = z.infer<typeof TrackerWriterCredential>
/**
 * `credential`: who may write in the project. It is asked for here and nowhere before; without it the one that is stored
 * counts. One that lacks a right answers 400 `validation_failed` with `reason: 'rights_missing'` and `rights`.
 * `sync`: saved with it, once the sign-in was accepted. So one Start turns on that both are kept in step, too.
 */
export const TrackerSendingBody = z.strictObject({ credential: TrackerWriterCredential.optional(), credentialExpiresAt: Timestamp.nullable().optional(), sync: TrackerSyncBody.optional() })
export type TrackerSendingBody = z.infer<typeof TrackerSendingBody>
/** `writer=delete`: the token goes too, and nothing is sent for the connection's other projects any more. */
export const TrackerSendingStopQuery = z.strictObject({ writer: z.enum(['keep', 'delete']).default('keep') })

const JiraId = z.string().regex(/^[\w.:-]{1,100}$/)
/** The Jira projects in which a ticket can be made of the item; none: it has one, or nothing is sent. */
export const WorkItemTicketTargets = z.strictObject({
  targets: z
    .array(
      z.strictObject({
        trackerId: Id,
        kind: z.enum(WORK_ITEM_TICKET_KINDS),
        key: Name,
        name: Name,
        /** `suggested`: such a ticket would become an item of this type. */
        types: z.array(z.strictObject({ id: JiraId, name: Name, suggested: z.boolean() })).max(500),
        /** The item's assignee, when they would lose it: the tracker sets the assignee, and nobody has said which account there they are. */
        loses: Name.nullable(),
      }),
    )
    .max(50),
})
export type WorkItemTicketTargets = z.infer<typeof WorkItemTicketTargets>
/** `fields`: what the project there wants besides (`specs.workItems.ticketFields`), of this type. */
export const MakeWorkItemTicketBody = z.strictObject({ trackerId: Id, typeId: JiraId, fields: TicketFieldValues.optional() })
export type MakeWorkItemTicketBody = z.infer<typeof MakeWorkItemTicketBody>

const TrackerParams = z.strictObject({ orgId: Id, trackerId: Id })
const ItemParams = z.strictObject({ orgId: Id, key: z.string().regex(WORK_ITEM_REF_PATTERN) })
const PATH = '/api/v1/orgs/:orgId/trackers/:trackerId/sync'
const ITEM = '/api/v1/orgs/:orgId/work-items/:key/ticket'
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_TRACKER_SENDING_ROUTES = {
  'specs.trackerSending.start': defineRoute({
    id: 'specs.trackerSending.start',
    method: 'POST',
    path: `${PATH}/sending`,
    params: TrackerParams,
    body: TrackerSendingBody,
    response: TrackerSyncResult,
    idempotency: { refuse: 'the body can hold a credential, of which no copy is kept to compare a repetition with' },
    ...session,
  }),
  'specs.trackerSending.stop': defineRoute({ id: 'specs.trackerSending.stop', method: 'DELETE', path: `${PATH}/sending`, params: TrackerParams, query: TrackerSendingStopQuery, response: TrackerSyncResult, ...session }),
  'specs.trackerSending.changes': defineRoute({ id: 'specs.trackerSending.changes', method: 'GET', path: `${PATH}/changes`, params: TrackerParams, query: TrackerChangesQuery, response: TrackerChanges, ...session }),
  'specs.trackerSending.retry': defineRoute({ id: 'specs.trackerSending.retry', method: 'POST', path: `${PATH}/retry`, params: TrackerParams, response: TrackerSyncResult, ...session }),
  'specs.workItems.ticketTargets': defineRoute({ id: 'specs.workItems.ticketTargets', method: 'GET', path: ITEM, params: ItemParams, response: WorkItemTicketTargets, ...session }),
  'specs.workItems.makeTicket': defineRoute({ id: 'specs.workItems.makeTicket', method: 'POST', path: ITEM, params: ItemParams, body: MakeWorkItemTicketBody, response: WorkItem, status: 201, idempotency: 'supported', ...session }),
  'specs.workItems.retryTicket': defineRoute({ id: 'specs.workItems.retryTicket', method: 'POST', path: `${ITEM}/retry`, params: ItemParams, response: WorkItem, ...session }),
} as const
