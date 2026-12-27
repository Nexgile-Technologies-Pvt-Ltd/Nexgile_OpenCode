/**
 * What a project of a tracker wants of a new ticket besides its title and its text: the fields that its administrators made
 * mandatory (a cost centre, a team), and where in the project it belongs (Jira's components, the area and the iteration of
 * Azure DevOps). They are read from the tracker at the moment when a person looks, who says them once: what was said last is
 * offered again for the same project (docs/specs/jira.md, "Fields that your project wants").
 *
 * GET    /api/v1/orgs/:orgId/specs/:specId/plan/tickets/fields    specs.workItems.planTicketFields    specs.workItem.write
 * GET    /api/v1/orgs/:orgId/work-items/:key/ticket/fields        specs.workItems.ticketFields        specs.workItem.write
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { WORK_ITEM_REF_PATTERN } from './specs-work-items.ts'

/**
 * `words`: a list of single words (labels); `choices`: several of the options; `person`: an account of the tracker;
 * `other`: one that cannot be filled in here, so it needs a default there.
 */
export const TICKET_FIELD_KINDS = ['text', 'number', 'date', 'choice', 'choices', 'words', 'person', 'other'] as const
export type TicketFieldKind = (typeof TICKET_FIELD_KINDS)[number]

export const TICKET_FIELD_LIMITS = {
  fields: 100,
  options: 2_000,
  /** Values of one field, and characters of one value. */
  values: 50,
  valueChars: 2_000,
  /** Types of ticket that values are said for at once. */
  types: 20,
  /** All that is said at once, as JSON. */
  chars: 100_000,
  /** What is kept of a project for the next time. */
  keptBytes: 48 * 1024,
} as const

const Name = z.string().max(255)
/** `customfield_10011`, `components`, `Custom.CostCentre`, `System.AreaPath`. */
const FieldId = z.string().regex(/^[\w.:-]{1,200}$/)
const TypeId = z.string().regex(/^[\w.:-]{1,100}$/)
/** `[]`: nothing. The ids of options; a day as `2026-12-27`; a number as it is written. */
const Value = z.array(z.string().max(TICKET_FIELD_LIMITS.valueChars)).max(TICKET_FIELD_LIMITS.values)

export const TicketField = z.strictObject({
  id: FieldId,
  /** As the tracker calls it. */
  name: Name,
  kind: z.enum(TICKET_FIELD_KINDS),
  /** Without it the tracker makes no ticket. */
  required: z.boolean(),
  /** The types of ticket that want it. */
  types: z.array(TypeId).min(1).max(TICKET_FIELD_LIMITS.types),
  options: z.array(z.strictObject({ id: z.string().max(TICKET_FIELD_LIMITS.valueChars), name: z.string().max(TICKET_FIELD_LIMITS.valueChars) })).max(TICKET_FIELD_LIMITS.options),
  /** What was said last for this project there. */
  value: Value,
})
export type TicketField = z.infer<typeof TicketField>
export const TicketFields = z.strictObject({ fields: z.array(TicketField).max(TICKET_FIELD_LIMITS.fields) })
export type TicketFields = z.infer<typeof TicketFields>

const atMost = <T extends z.ZodType>(schema: T, keys: number) => schema.refine((value) => Object.keys(value as object).length <= keys, { message: `must have at most ${keys} entries` })
/** What a person says, by the type of ticket and the field. */
export const TicketFieldValues = atMost(z.record(TypeId, atMost(z.record(FieldId, Value), TICKET_FIELD_LIMITS.fields)), TICKET_FIELD_LIMITS.types).refine((value) => JSON.stringify(value).length <= TICKET_FIELD_LIMITS.chars, { message: `must be at most ${TICKET_FIELD_LIMITS.chars} characters` })
export type TicketFieldValues = z.infer<typeof TicketFieldValues>

const session = { auth: 'session', scope: 'org' } as const

export const SPECS_TICKET_FIELDS_ROUTES = {
  'specs.workItems.planTicketFields': defineRoute({
    id: 'specs.workItems.planTicketFields',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/plan/tickets/fields',
    params: z.strictObject({ orgId: Id, specId: Id }),
    /** The type that each level becomes; none for a level that gets no ticket. */
    query: z.strictObject({ trackerId: Id, epic: TypeId.optional(), story: TypeId.optional(), task: TypeId.optional() }),
    response: TicketFields,
    ...session,
  }),
  'specs.workItems.ticketFields': defineRoute({
    id: 'specs.workItems.ticketFields',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/work-items/:key/ticket/fields',
    params: z.strictObject({ orgId: Id, key: z.string().regex(WORK_ITEM_REF_PATTERN) }),
    query: z.strictObject({ trackerId: Id, typeId: TypeId }),
    response: TicketFields,
    ...session,
  }),
} as const
