/**
 * The levels of a spec's plan in a tracker (docs/specs/jira.md, "Make a whole spec in Jira"): one ticket for the spec (the
 * epic), one for each requirement (a story) and one for each task, each under the one above it. A person asks for it on the
 * Plan page of the spec; a job makes the tickets one after the other, and what is there already is made no second time.
 *
 * GET    /api/v1/orgs/:orgId/specs/:specId/plan/tickets    specs.workItems.planTickets        specs.project.view
 * POST   /api/v1/orgs/:orgId/specs/:specId/plan/tickets    specs.workItems.makePlanTickets    specs.workItem.write
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { TicketFieldValues } from './specs-ticket-fields.ts'
import { WORK_ITEM_TICKET_KINDS } from './specs-work-items.ts'

/** The ticket of a spec, of one of its requirements, and of a work item. */
export const TICKET_LEVELS = ['epic', 'story', 'task'] as const
export type TicketLevel = (typeof TICKET_LEVELS)[number]
/** `waiting`: the tracker asked to wait, or did not answer; `stopped`: a person has to do something (`problem`), or nothing is sent any more. */
export const PLAN_TICKET_RUN_STATES = ['making', 'waiting', 'done', 'stopped'] as const
export type PlanTicketRunState = (typeof PLAN_TICKET_RUN_STATES)[number]

export const PLAN_TICKET_LIMITS = {
  /** Tickets that the answer lists, and refusals that it names. */
  tickets: 2_000,
  refused: 100,
  /** The text of the example. */
  sampleChars: 2_000,
} as const

const Name = z.string().max(255)
const TypeId = z.string().regex(/^[\w.:-]{1,100}$/)
const Types = z.array(z.strictObject({ id: TypeId, name: Name })).max(500)
/** The type of ticket that each level becomes; null: no ticket is made of it. */
export const PlanTicketTypes = z.strictObject({ epic: TypeId.nullable(), story: TypeId.nullable(), task: TypeId.nullable() })
export type PlanTicketTypes = z.infer<typeof PlanTicketTypes>
const Counts = z.strictObject({ epic: z.number().int().min(0), story: z.number().int().min(0), task: z.number().int().min(0) })

export const PlanTicketTarget = z.strictObject({
  trackerId: Id,
  kind: z.enum(WORK_ITEM_TICKET_KINDS),
  /** The project there. */
  key: Name,
  name: Name,
  /** Changes are sent to its tickets. False: nothing can be made before an Owner or Admin presses Start on the page of its tickets. */
  sending: z.boolean(),
  /** What each level can become. */
  types: z.strictObject({ epic: Types, story: Types, task: Types }),
  /** Those of `types.task` that are a part of a story. */
  parts: z.array(TypeId).max(500),
  /** What was chosen last for this project there, else Nexgile's suggestion. */
  chosen: PlanTicketTypes,
  /** The tickets of the spec that are there. */
  there: Counts,
  /** What would be made if every level gets a ticket. */
  missing: Counts,
  /** How the first ticket would look; null: nothing is missing. */
  sample: z.strictObject({ level: z.enum(TICKET_LEVELS), title: Name, text: z.string().max(PLAN_TICKET_LIMITS.sampleChars), partOf: Name.nullable() }).nullable(),
  /** What somebody asked for last. */
  run: z
    .strictObject({
      state: z.enum(PLAN_TICKET_RUN_STATES),
      askedBy: z.string().max(200).nullable(),
      askedAt: Timestamp,
      /** Made since then. */
      made: z.number().int().min(0),
      waitsUntil: Timestamp.nullable(),
      /** Why it stopped or waits: a problem of the connection, `refused`, `sending_off` or `person_gone`. An open list. */
      problem: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/).nullable(),
      /** What the tracker refused, with its own words. */
      refused: z.array(z.strictObject({ level: z.enum(TICKET_LEVELS), title: Name, words: z.string().max(400) })).max(PLAN_TICKET_LIMITS.refused),
    })
    .nullable(),
})
export type PlanTicketTarget = z.infer<typeof PlanTicketTarget>

export const PlanTickets = z.strictObject({
  targets: z.array(PlanTicketTarget).max(50),
  /** No project of a tracker is copied here, and one can be: the page says where that is done. */
  connect: z.boolean(),
  /** The tickets that are there. `of`: the requirement's id of a story, the key of the task's work item; empty for the epic. */
  tickets: z.array(z.strictObject({ level: z.enum(TICKET_LEVELS), of: z.string().max(100), key: Name, url: z.string().max(2000) })).max(PLAN_TICKET_LIMITS.tickets),
})
export type PlanTickets = z.infer<typeof PlanTickets>

/** `fields`: what the project there wants besides (`specs.workItems.planTicketFields`). */
export const MakePlanTicketsBody = z.strictObject({ trackerId: Id, types: PlanTicketTypes, fields: TicketFieldValues.optional() })
export type MakePlanTicketsBody = z.infer<typeof MakePlanTicketsBody>

const PATH = '/api/v1/orgs/:orgId/specs/:specId/plan/tickets'
const params = z.strictObject({ orgId: Id, specId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_TICKET_LEVELS_ROUTES = {
  'specs.workItems.planTickets': defineRoute({ id: 'specs.workItems.planTickets', method: 'GET', path: PATH, params, response: PlanTickets, ...session }),
  'specs.workItems.makePlanTickets': defineRoute({ id: 'specs.workItems.makePlanTickets', method: 'POST', path: PATH, params, body: MakePlanTicketsBody, response: PlanTickets, status: 202, idempotency: { refuse: 'it answers 409 being_made while the tickets are made, and makes none that is there' }, ...session }),
} as const
