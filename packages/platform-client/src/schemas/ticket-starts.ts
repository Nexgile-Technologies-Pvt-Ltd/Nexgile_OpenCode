/**
 * Work that starts from a ticket (DOR-7, docs/cloud/agents-in-tickets.md): for each project of a tracker that Specs follows, whether a
 * ticket that is assigned to the agent, or a comment that mentions it, starts work, and who may do that. Behind `cloud.ticket_agents`.
 *
 * GET   /api/v1/orgs/:orgId/ticket-starts                ticketStarts.list            org.read (the projects that the person sees)
 * PATCH /api/v1/orgs/:orgId/ticket-starts                ticketStarts.updateWriting   knowledge.connect
 * GET   /api/v1/orgs/:orgId/ticket-starts/:trackerId     ticketStarts.read            knowledge.connect
 * PATCH /api/v1/orgs/:orgId/ticket-starts/:trackerId     ticketStarts.update          knowledge.connect
 *
 * - The label ("build it") is an automation of the Specs project, and is switched with `specs.automations.switchLine`.
 * - Switching `assigned` or `mentioned` on asks the tracker whose accounts its tokens are. 409 with `details.reason` when something is
 *   missing (`TICKET_START_MISSING`), and nothing is changed.
 * - `version` is the one that was read: 409 `version_conflict` when somebody else changed the settings meanwhile.
 */
import { z } from 'zod'
import { AUTOMATION_LABEL_STARTER_ROLES, AutomationStartedBy } from '../automations.ts'
import { defineRoute } from '../define.ts'
import { Id, NAME_CURSOR_CHARS, PageQuery } from './common.ts'
import { KNOWLEDGE_CONNECTION_PROBLEMS } from './knowledge-connections.ts'
import { TRACKER_CONNECTION_KINDS } from './limits-and-names.ts'
import { TRACKER_PROBLEMS } from './specs-trackers.ts'

export const TICKET_START_LIMITS = {
  /** Repositories and people that one can choose from. */
  repositories: 200,
  people: 1_000,
} as const

/** What an agent needs before a ticket can start it, in this order. */
export const TICKET_START_MISSING = [
  /** The tracker has no accounts that a ticket can be given to here: only its labels start work. */
  'not_supported',
  /** Work items and tickets are not kept in step, so nobody knows who an account of the tracker is here. */
  'sync_off',
  /** Nothing tells Nexgile at once what happens in a ticket. */
  'no_webhook',
  /** There is no token that may write comments. */
  'no_writer',
] as const
export type TicketStartMissing = (typeof TICKET_START_MISSING)[number]
/** Why an agent cannot work with the tickets now, as it was seen last. */
export const TICKET_START_PROBLEMS = [...KNOWLEDGE_CONNECTION_PROBLEMS, ...TRACKER_PROBLEMS, 'comment_refused'] as const

const Name = z.string().max(255)
const Person = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })
const StartedBy = z.strictObject({ roles: z.array(z.enum(AUTOMATION_LABEL_STARTER_ROLES)), people: z.array(Person) })

export const TicketStartsProject = z.strictObject({
  trackerId: Id,
  kind: z.enum(TRACKER_CONNECTION_KINDS),
  key: Name,
  name: Name,
  /** The project of Specs that follows it. */
  project: z.strictObject({ id: Id, key: Name, name: z.string().max(500) }),
  /** The automation that builds what a label is put on: its label, whether it is on, and who may start it with that. */
  label: z.strictObject({ name: z.string().max(200), on: z.boolean(), startedBy: StartedBy.nullable() }),
  assigned: z.boolean(),
  mentioned: z.boolean(),
  startedBy: StartedBy,
  /** Where the work is done; null: in the project's usual repository. */
  repository: z.strictObject({ id: Id, fullName: z.string().max(300) }).nullable(),
  /** The account that a ticket is assigned to, as the tracker names it; null: not asked yet. */
  account: Name.nullable(),
  /** The first thing that is not there; null: a ticket can start work. */
  missing: z.enum(TICKET_START_MISSING).nullable(),
  problem: z.enum(TICKET_START_PROBLEMS).nullable(),
  version: z.number().int().min(0),
})
export type TicketStartsProject = z.infer<typeof TicketStartsProject>

export const TicketWritingSettings = z.strictObject({
  /** One comment that changes while the agent works. */
  status: z.boolean(),
  /** Its questions, and what was answered. */
  questions: z.boolean(),
  /** The report with the pull request at the end. */
  report: z.boolean(),
  version: z.number().int().min(0),
})
export type TicketWritingSettings = z.infer<typeof TicketWritingSettings>

export const TicketStartsList = z.strictObject({
  items: z.array(TicketStartsProject).max(100),
  nextCursor: z.string().min(1).max(NAME_CURSOR_CHARS).nullable(),
  /** All that the search finds, on every page. */
  total: z.number().int().min(0),
  writes: TicketWritingSettings,
  mayChange: z.boolean(),
})
export type TicketStartsList = z.infer<typeof TicketStartsList>

export const TicketStartsDetails = z.strictObject({
  item: TicketStartsProject,
  /** Of the project, to choose from. */
  repositories: z.array(z.strictObject({ id: Id, fullName: z.string().max(300) })).max(TICKET_START_LIMITS.repositories),
  people: z.array(Person).max(TICKET_START_LIMITS.people),
})
export type TicketStartsDetails = z.infer<typeof TicketStartsDetails>

const something = (body: object): boolean => Object.keys(body).length > 1
const SAYS_NOTHING = { message: 'changes nothing: name what is to change' }
const Version = z.number().int().min(0)

export const UpdateTicketStartsBody = z
  .strictObject({ assigned: z.boolean().optional(), mentioned: z.boolean().optional(), startedBy: AutomationStartedBy.optional(), repositoryId: Id.nullable().optional(), version: Version })
  .refine(something, SAYS_NOTHING)
export type UpdateTicketStartsBody = z.input<typeof UpdateTicketStartsBody>
export const UpdateTicketWritingBody = z.strictObject({ status: z.boolean().optional(), questions: z.boolean().optional(), report: z.boolean().optional(), version: Version }).refine(something, SAYS_NOTHING)
export type UpdateTicketWritingBody = z.input<typeof UpdateTicketWritingBody>

const PATH = '/api/v1/orgs/:orgId/ticket-starts'
const Org = z.strictObject({ orgId: Id })
const One = z.strictObject({ orgId: Id, trackerId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const TICKET_START_ROUTES = {
  'ticketStarts.list': defineRoute({ id: 'ticketStarts.list', method: 'GET', path: PATH, params: Org, query: PageQuery.extend({ q: z.string().max(200).optional() }), response: TicketStartsList, ...session }),
  'ticketStarts.updateWriting': defineRoute({ id: 'ticketStarts.updateWriting', method: 'PATCH', path: PATH, params: Org, body: UpdateTicketWritingBody, response: z.strictObject({ writes: TicketWritingSettings }), ...session, idempotency: 'supported' }),
  'ticketStarts.read': defineRoute({ id: 'ticketStarts.read', method: 'GET', path: `${PATH}/:trackerId`, params: One, response: TicketStartsDetails, ...session }),
  'ticketStarts.update': defineRoute({ id: 'ticketStarts.update', method: 'PATCH', path: `${PATH}/:trackerId`, params: One, body: UpdateTicketStartsBody, response: z.strictObject({ item: TicketStartsProject }), ...session, idempotency: 'supported' }),
} as const
