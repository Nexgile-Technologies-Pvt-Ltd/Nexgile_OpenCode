/**
 * Keeping work items and Jira tickets in step (JSY-2.1, #1090, docs/specs/jira.md): which side sets each field, who an
 * account of Jira is here, and the webhook by which Jira says that a ticket changed. How changes are sent to Jira
 * (JSY-2.2) is in `specs-tracker-sending.ts`.
 *
 * GET    /api/v1/orgs/:orgId/trackers/:trackerId/sync            specs.trackerSync.get            specs.project.view
 * PATCH  /api/v1/orgs/:orgId/trackers/:trackerId/sync            specs.trackerSync.update         knowledge.connect
 * POST   /api/v1/orgs/:orgId/trackers/:trackerId/sync/webhook    specs.trackerSync.makeWebhook    knowledge.connect (its answer holds the secret, once)
 * DELETE /api/v1/orgs/:orgId/trackers/:trackerId/sync/webhook    specs.trackerSync.removeWebhook  knowledge.connect
 * POST   /api/v1/webhooks/jira/:hookId                           webhooks.jira                    (Jira calls it, signed)
 * POST   /api/v1/webhooks/azure-boards/:hookId                   webhooks.azure_boards             (Azure DevOps calls it, with a secret in a header)
 * POST   /api/v1/webhooks/github-issues/:hookId                  webhooks.github_issues            (GitHub calls it, signed)
 * POST   /api/v1/webhooks/gitlab-issues/:hookId                  webhooks.gitlab_issues            (GitLab calls it, with a secret in a header)
 * POST   /api/v1/webhooks/linear/:hookId                         webhooks.linear                  (Linear calls it, signed; DOR-8)
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { KNOWLEDGE_CONNECTION_PROBLEMS } from './knowledge-connections.ts'
import { TRACKER_CONNECTION_KINDS } from './limits-and-names.ts'
import { WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, WORK_ITEM_TICKET_FIELDS } from './specs-work-items.ts'
import { TRACKER_LEVELS, TRACKER_STATES } from './specs-trackers.ts'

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
  /** Types and labels of the rule for new tickets. */
  newTypes: 50,
  newLabels: 20,
} as const

/** `jira`: the tracker sets the field, whichever it is, and it is read-only here; `nexgile`: it is set here and sent to the ticket; `none`: each side has its own. */
export const TRACKER_FIELD_OWNERS = ['jira', 'nexgile', 'none'] as const
export type TrackerFieldOwner = (typeof TRACKER_FIELD_OWNERS)[number]
/** Who can set a field: a sprint of Jira is never set from here. */
export const trackerOwnersOf = (field: (typeof WORK_ITEM_TICKET_FIELDS)[number]): readonly TrackerFieldOwner[] => (field === 'phase' ? ['jira', 'none'] : TRACKER_FIELD_OWNERS)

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
  /** Linear makes the secret of a webhook itself, and nobody gave it to Nexgile yet: no message can be heard. */
  'secret_needed',
] as const
export type TrackerWebhookProblem = (typeof TRACKER_WEBHOOK_PROBLEMS)[number]

const Count = z.number().int().min(0)
const Name = z.string().max(255)
const AccountId = z.string().min(1).max(255)

const Owner = z.enum(TRACKER_FIELD_OWNERS)
export const TrackerOwners = z.strictObject({ status: Owner, assignee: Owner, title: Owner, purpose: Owner, priority: Owner, dueDate: Owner, labels: Owner, phase: z.enum(['jira', 'none']) } satisfies Record<(typeof WORK_ITEM_TICKET_FIELDS)[number], z.ZodType>)
export type TrackerOwners = z.infer<typeof TrackerOwners>

const JiraId = z.string().regex(/^[\w.:-]{1,100}$/)
const NamedChoice = z.strictObject({ id: JiraId, name: Name })

/** JSY-2.2: how changes of work items get to their tickets. */
export const TrackerSending = z.strictObject({
  /** False: a test. The page shows what would be sent, and nothing is. */
  on: z.boolean(),
  /** When Jira last took a change. */
  sentAt: Timestamp.nullable(),
  /** Work items whose ticket is to be looked at, and perhaps changed. */
  waiting: Count,
  /** Jira asked to wait, or does not answer: nothing is sent before then. */
  waitsUntil: Timestamp.nullable(),
  /** Why nothing gets through. */
  problem: z.enum(KNOWLEDGE_CONNECTION_PROBLEMS).nullable(),
  /**
   * The token that may write, never the token itself; null: none is stored. It is the connection's, so one for all its projects. `relay`: the
   * Jira is reached through a relay, whose own file has the token and says in which projects something may be changed.
   */
  writer: z.strictObject({ setAt: Timestamp, setBy: z.string().max(200).nullable(), expiresAt: Timestamp.nullable(), relay: z.literal(true).optional() }).nullable(),
  /** For each status here, the status that a ticket gets; null: the project has none for it. `decided`: a person said it. */
  statuses: z.array(z.strictObject({ from: z.enum(WORK_ITEM_STATUSES), to: NamedChoice.nullable(), decided: z.boolean() })).max(WORK_ITEM_STATUSES.length),
  /** False while the kill switch is off: nothing is sent then. */
  enabled: z.boolean(),
})
export type TrackerSending = z.infer<typeof TrackerSending>

/** JSY-2.2: tickets that are made in Jira from now on become work items by themselves. No types, no labels: every one that is worked on. */
export const TrackerNewTickets = z.strictObject({
  on: z.boolean(),
  types: z.array(JiraId).max(TRACKER_SYNC_LIMITS.newTypes),
  /** A ticket with one of them. */
  labels: z.array(z.string().trim().min(1).max(255)).max(TRACKER_SYNC_LIMITS.newLabels),
})
export type TrackerNewTickets = z.infer<typeof TrackerNewTickets>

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
  /** The accounts its tickets are assigned to, the ticket of each that changed last (it tells two people with one name apart), and who each is here; `user` null: nobody said it. */
  people: z.array(z.strictObject({ accountId: AccountId, name: Name, tickets: Count, ticket: z.string().max(200).optional(), user: z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() }).nullable() })).max(TRACKER_SYNC_LIMITS.people),
  /** Work items with a ticket: all of them, those whose ticket Jira does not show any more, and those where something could not be applied. */
  pairs: z.strictObject({ all: Count, gone: Count, problems: Count }),
  /** When a change from Jira last changed a work item. */
  changedAt: Timestamp.nullable(),
  webhook: TrackerWebhook.nullable(),
  sending: TrackerSending,
  /** `since`: tickets that were made before are left alone. */
  newTickets: TrackerNewTickets.extend({ since: Timestamp.nullable() }),
  /** What the Jira project has, to choose from. */
  types: z.array(z.strictObject({ id: JiraId, name: Name, level: z.enum(TRACKER_LEVELS) })).max(500),
  statuses: z.array(NamedChoice).max(1000),
  /** Whether Nexgile can try to make the webhook: Jira Cloud and Azure DevOps have a documented way to set its secret, Data Center none. */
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
    /** The status that a ticket gets for one here; null: as Nexgile proposes it. */
    statuses: z.array(z.strictObject({ from: z.enum(WORK_ITEM_STATUSES), to: JiraId.nullable() })).max(WORK_ITEM_STATUSES.length).optional(),
    newTickets: TrackerNewTickets.optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: 'must change something' })
export type TrackerSyncBody = z.infer<typeof TrackerSyncBody>
export const TrackerSyncResult = z.strictObject({ sync: TrackerSync })
export type TrackerSyncResult = z.infer<typeof TrackerSyncResult>

/**
 * `secret`: the one that Linear made for the webhook, which a person made there with the address that they got here. The address stays
 * as it is. Every other tracker takes the secret that Nexgile makes, and answers 400 with one.
 */
export const TrackerWebhookBody = z
  .strictObject({ by: z.enum(['person', 'nexgile']), secret: z.string().trim().regex(/^[\x21-\x7e]{16,256}$/, 'the signing secret has no spaces, and 16 characters at least').optional() })
  .refine((b) => b.secret === undefined || b.by === 'person', { path: ['secret'], message: 'is only for a webhook that a person makes' })
/** `secret` for who makes the webhook by hand; it is not told again. Null for Linear, which makes it. */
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
  'webhooks.azure_boards': defineRoute({
    id: 'webhooks.azure_boards',
    method: 'POST',
    path: '/api/v1/webhooks/azure-boards/:hookId',
    params: z.strictObject({ hookId: Id }),
    response: z.strictObject({}),
    status: 202,
    idempotency: { byHandler: 'a message only names a work item, which is then read from Azure DevOps: the same one twice changes nothing' },
    maxBodyBytes: TRACKER_SYNC_LIMITS.webhookBytes,
    rawBody: { contentTypes: ['application/json'], timeoutSeconds: 30 },
    auth: 'webhook',
    scope: 'none',
  }),
  'webhooks.github_issues': defineRoute({
    id: 'webhooks.github_issues',
    method: 'POST',
    path: '/api/v1/webhooks/github-issues/:hookId',
    params: z.strictObject({ hookId: Id }),
    response: z.strictObject({}),
    status: 202,
    idempotency: { byHandler: 'a message only names an issue, which is then read from GitHub: the same one twice changes nothing' },
    maxBodyBytes: TRACKER_SYNC_LIMITS.webhookBytes,
    // GitHub sends a form unless somebody chooses JSON
    rawBody: { contentTypes: ['application/json', 'application/x-www-form-urlencoded'], timeoutSeconds: 30 },
    auth: 'webhook',
    scope: 'none',
  }),
  'webhooks.gitlab_issues': defineRoute({
    id: 'webhooks.gitlab_issues',
    method: 'POST',
    path: '/api/v1/webhooks/gitlab-issues/:hookId',
    params: z.strictObject({ hookId: Id }),
    response: z.strictObject({}),
    status: 202,
    idempotency: { byHandler: 'a message only names an issue, which is then read from GitLab: the same one twice changes nothing' },
    maxBodyBytes: TRACKER_SYNC_LIMITS.webhookBytes,
    rawBody: { contentTypes: ['application/json'], timeoutSeconds: 30 },
    auth: 'webhook',
    scope: 'none',
  }),
  'webhooks.linear': defineRoute({
    id: 'webhooks.linear',
    method: 'POST',
    path: '/api/v1/webhooks/linear/:hookId',
    params: z.strictObject({ hookId: Id }),
    response: z.strictObject({}),
    // Linear takes nothing but a 200 for an answer (https://linear.app/developers/webhooks)
    status: 200,
    idempotency: { byHandler: 'a message only names an issue, which is then read from Linear: the same one twice changes nothing' },
    maxBodyBytes: TRACKER_SYNC_LIMITS.webhookBytes,
    rawBody: { contentTypes: ['application/json'], timeoutSeconds: 30 },
    auth: 'webhook',
    scope: 'none',
  }),
} as const
