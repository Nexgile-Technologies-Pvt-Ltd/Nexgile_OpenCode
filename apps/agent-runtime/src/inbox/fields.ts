/** What a page has to know of the fields of a value (`@nexgile/agent-spec/values`), as an answer of the Runtime says it. */
import type { ApprovalRequest, Json } from '@nexgile/agent-runtime/contracts'
import type { AgentPackage, DataSchema } from '@nexgile/agent-spec/schema'
import { fieldsOf, inOrder } from '@nexgile/agent-spec/values'
import { z } from 'zod'

export { fieldsOf, inOrder }

const Form = z.object({
  /** `decimal`: `1.250` is one and a quarter, and not every reader takes it so. `date-time`: a moment, in any time zone. */
  format: z.enum(['decimal', 'date-time']),
  /** The amount is money in this currency. */
  currency: z.string().nullable(),
  /** The amount is money, and the field of this name beside it says the currency. */
  currencyField: z.string().nullable(),
})

/** What a page has to know of the fields of a value, by their place: `lines.price`. The entries of a list have no part of their own. */
export const Fields = z.object({
  /** What the package calls them: `{ invoiceId: 'Invoice', 'lines.price': 'Price' }`. */
  titles: z.record(z.string(), z.string()),
  /** Those whose text is not to be read as it stands. */
  forms: z.record(z.string(), Form),
  /** Those that the Runtime has written in because they are the person for whom the run works, with the name of that person. */
  people: z.record(z.string(), z.string()).optional(),
})
export type Fields = z.input<typeof Fields>

/** The same for what somebody is asked to approve: it says which of them are the person for whom the run works. */
export const fieldsOfRequest = (schema: DataSchema | undefined, { person }: Pick<ApprovalRequest, 'person'>): Fields =>
  ({ ...fieldsOf(schema), ...(person && { people: Object.fromEntries(person.fields.map((name) => [name, person.name])) }) })

/** What a system was asked and what it answered, as the package of the run describes both. */
export function readable(pack: AgentPackage | null, { source: { kind, id }, question, data }: { source: { kind: string; id: string }; question?: unknown; data?: unknown }): { question: Json; data: Json; questionFields: Fields; fields: Fields } {
  const parts = kind === 'read' ? pack?.reads : kind === 'action' ? pack?.actions : undefined
  const tool = parts && Object.hasOwn(parts, id) ? parts[id] : undefined
  return { question: inOrder(tool?.input, question as Json), data: inOrder(tool?.output, data as Json), questionFields: fieldsOf(tool?.input), fields: fieldsOf(tool?.output) }
}
