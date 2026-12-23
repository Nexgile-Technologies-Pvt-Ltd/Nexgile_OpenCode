/**
 * Keeping work items and Jira tickets in step (JSY-2.1, #1090, docs/specs/jira.md): which side sets each field, who an
 * account of Jira is here, and the webhook by which Jira says that a ticket changed. So far changes come from Jira only;
 * nothing is written there.
 *
 * GET    /api/v1/orgs/:orgId/trackers/:trackerId/sync            specs.trackerSync.get            specs.project.view
 * PATCH  /api/v1/orgs/:orgId/trackers/:trackerId/sync            specs.trackerSync.update         knowledge.connect
 * POST   /api/v1/orgs/:orgId/trackers/:trackerId/sync/webhook    specs.trackerSync.makeWebhook    knowledge.connect (its answer holds the secret, once)
 * DELETE /api/v1/orgs/:orgId/trackers/:trackerId/sync/webhook    specs.trackerSync.removeWebhook  knowledge.connect
 * POST   /api/v1/webhooks/jira/:hookId                           webhooks.jira                    (Jira calls it, signed)
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { TRACKER_CONNECTION_KINDS } from './knowledge-connections.ts'
import { WORK_ITEM_PRIORITIES, WORK_ITEM_TICKET_FIELDS } from './specs-work-items.ts'
import { TRACKER_STATES } from './specs-trackers.ts'

export const TRACKER_SYNC_LIMITS = {
  /** Minutes between two questions what changed, while a project is kept in step. */
  everyMinutes: 5,
  /** Accounts of Jira and names of priorities that the page lists, the most used first. */
  people: 500,
  priorities: 100,
  /** The largest message of a webhook. One that is larger is refused, and the next question finds the change. */
  webhookBytes: 5 * 1024 * 1024,
  /** Messages of one webhook a second; what is over is dropped, and the next question finds the change. */
  webhooksPerSecond: 50,
} as const

/** `jira`: Jira sets the field and it is read-only here; `none`: each side has its own. */
export const TRACKER_FIELD_OWNERS = ['jira', 'none'] as const
export type TrackerFieldOwner = (typeof TRACKER_FIELD_OWNERS)[number]

/** What is wrong with the webhook. */
export const TRACKER_WEBHOOK_PROBLEMS = [
  /** A message came whose signature is not made with the secret. */
  'signature_wrong',
  /** Jira does not let the connected account make webhooks. */
  'not_allowed',
  /** The webhook that Nexgile made is not there and could not be made again. */
  'not_renewed',
  /** A person turned it off in Jira. */
  'turned_off',
] as const
export type TrackerWebhookProblem = (typeof TRACKER_WEBHOOK_PROBLEMS)[number]

const Count = z.number().int().min(0)
const Name = z.string().max(255)
const AccountId = z.string().min(1).max(255)

const ownersShape = Object.fromEntries(WORK_ITEM_TICKET_FIELDS.map((field) => [field, z.enum(TRACKER_FIELD_OWNERS)])) as Record<(typeof WORK_ITEM_TICKET_FIELDS)[number], z.ZodEnum<{ jira: 'jira'; none: 'none' }>>
export const TrackerOwners = z.strictObject(ownersShape)
export type TrackerOwners = z.infer<typeof TrackerOwners>

export const TrackerWebhook = z.strictObject({
  /** The address that Jira sends to; null for who cannot manage it. */
  url: z.string().max(2000).nullable(),
  /** `nexgile`: made in Jira by Nexgile, which looks after it; `person`: a Jira administrator makes it by hand. */
  madeBy: z.enum(['person', 'nexgile']),
  madeAt: Timestamp,
  /** The last message with the right signature. */
  heardAt: Timestamp.nullable(),
  problem: z.enum(TRACKER_WEBHOOK_PROBLEMS).nullable(),
})
export type TrackerWebhook = z.infer<typeof TrackerWebhook>

export const TrackerSync = z.strictObject({
  tracker: z.strictObject({ id: Id, projectId: Id, kind: z.enum(TRACKER_CONNECTION_KINDS), key: Name, name: Name, state: z.enum(TRACKER_STATES) }),
  on: z.boolean(),
  owners: TrackerOwners,
  /** The names of priorities that its tickets have, and what each means here; null: nobody said it, and Nexgile does not know the name. */
  priorities: z.array(z.strictObject({ name: Name, tickets: Count, to: z.enum(WORK_ITEM_PRIORITIES).nullable(), decided: z.boolean() })).max(TRACKER_SYNC_LIMITS.priorities),
  /** The accounts its tickets are assigned to, and who each is here; `user` null: nobody said it. */
  people: z.array(z.strictObject({ accountId: AccountId, name: Name, tickets: Count, user: z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() }).nullable() })).max(TRACKER_SYNC_LIMITS.people),
  /** Work items with a ticket: all of them, those whose ticket Jira does not show any more, and those where something could not be applied. */
  pairs: z.strictObject({ all: Count, gone: Count, problems: Count }),
  /** When a change from Jira last changed a work item. */
  changedAt: Timestamp.nullable(),
  webhook: TrackerWebhook.nullable(),
  /** Whether Nexgile can try to make the webhook in Jira: Jira Cloud has a documented way to set its secret, Data Center none. */
  canMakeWebhook: z.boolean(),
  canManage: z.boolean(),
  /** False while the kill switch is off: nothing is applied then. */
  enabled: z.boolean(),
})
export type TrackerSync = z.infer<typeof TrackerSync>

/** What is not named stays as it is. `userId` null: nobody is this account any more. */
export const TrackerSyncBody = z
  .strictObject({
    on: z.boolean().optional(),
    owners: TrackerOwners.partial().optional(),
    priorities: z.array(z.strictObject({ name: Name.min(1), to: z.enum(WORK_ITEM_PRIORITIES) })).max(TRACKER_SYNC_LIMITS.priorities).optional(),
    people: z.array(z.strictObject({ accountId: AccountId, userId: Id.nullable() })).max(TRACKER_SYNC_LIMITS.people).optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: 'must change something' })
export type TrackerSyncBody = z.infer<typeof TrackerSyncBody>
export const TrackerSyncResult = z.strictObject({ sync: TrackerSync })
export type TrackerSyncResult = z.infer<typeof TrackerSyncResult>

export const TrackerWebhookBody = z.strictObject({ by: z.enum(['person', 'nexgile']) })
/** `secret` for who makes the webhook by hand; it is not told again. */
export const TrackerWebhookMade = z.strictObject({ sync: TrackerSync, secret: z.string().max(200).nullable() })
export type TrackerWebhookMade = z.infer<typeof TrackerWebhookMade>

const Params = z.strictObject({ orgId: Id, trackerId: Id })
const PATH = '/api/v1/orgs/:orgId/trackers/:trackerId/sync'
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_TRACKER_SYNC_ROUTES = {
  'specs.trackerSync.get': defineRoute({ id: 'specs.trackerSync.get', method: 'GET', path: PATH, params: Params, response: TrackerSyncResult, ...session }),
  'specs.trackerSync.update': defineRoute({ id: 'specs.trackerSync.update', method: 'PATCH', path: PATH, params: Params, body: TrackerSyncBody, response: TrackerSyncResult, ...session }),
  'specs.trackerSync.makeWebhook': defineRoute({
    id: 'specs.trackerSync.makeWebhook',
    method: 'POST',
    path: `${PATH}/webhook`,
    params: Params,
    body: TrackerWebhookBody,
    response: TrackerWebhookMade,
    idempotency: { refuse: 'the answer holds a secret, which is never stored to be answered again' },
    ...session,
  }),
  'specs.trackerSync.removeWebhook': defineRoute({ id: 'specs.trackerSync.removeWebhook', method: 'DELETE', path: `${PATH}/webhook`, params: Params, response: TrackerSyncResult, ...session }),
  'webhooks.jira': defineRoute({
    id: 'webhooks.jira',
    method: 'POST',
    path: '/api/v1/webhooks/jira/:hookId',
    params: z.strictObject({ hookId: Id }),
    response: z.strictObject({}),
    status: 202,
    idempotency: { byHandler: 'a message only names a ticket, which is then read from Jira: the same one twice changes nothing' },
    maxBodyBytes: TRACKER_SYNC_LIMITS.webhookBytes,
    rawBody: { contentTypes: ['application/json'], timeoutSeconds: 30 },
    auth: 'webhook',
    scope: 'none',
  }),
} as const
