/**
 * The fields of a value as the package has them: in its order, with the names that it gives them, and with what their texts mean. The database keeps an object without
 * the order of its fields, and a person reads `Invoice, Amount, Reason` more easily than what is left.
 */
import type { ApprovalRequest, Json } from '@nexgile/agent-runtime/contracts'
import type { AgentPackage, DataSchema } from '@nexgile/agent-spec/schema'
import { asRead } from '@nexgile/agent-spec/signs'
import { z } from 'zod'

const isObject = (value: Json): value is { [name: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Fields that the package does not name come last, in the order in which they are there. */
export function inOrder(schema: DataSchema | undefined, value: Json): Json {
  if (schema?.type === 'array' && Array.isArray(value)) return value.map((one) => inOrder(schema.items, one))
  if (schema?.type !== 'object' || !isObject(value)) return value
  const names = [...Object.keys(schema.properties).filter((name) => Object.hasOwn(value, name)), ...Object.keys(value).filter((name) => !Object.hasOwn(schema.properties, name))]
  return Object.fromEntries(names.map((name) => [name, inOrder(Object.hasOwn(schema.properties, name) ? schema.properties[name] : undefined, value[name]!)]))
}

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

export function fieldsOf(schema: DataSchema | undefined): Fields {
  const titles: Array<[string, string]> = []
  const forms: Array<[string, z.input<typeof Form>]> = []
  const walk = (at: DataSchema, names: readonly string[]): void => {
    if (at.type === 'array') return walk(at.items, names)
    if (at.type === 'string' && (at.format === 'decimal' || at.format === 'date-time')) {
      forms.push([names.join('.'), { format: at.format, currency: at.currency ?? null, currencyField: at.currency_field ?? null }])
    }
    if (at.type !== 'object') return
    const fields = Object.entries(at.properties)
    for (const [name, field] of fields) {
      const place = [...names, name]
      // two fields of one name beside each other: the person has to tell them apart
      const isTwice = fields.some(([other, { title }]) => other !== name && asRead(title ?? other) === asRead(field.title ?? name))
      if (field.title !== undefined) titles.push([place.join('.'), isTwice ? `${field.title} (${name})` : field.title])
      walk(field, place)
    }
  }
  if (schema) walk(schema, [])
  return { titles: Object.fromEntries(titles), forms: Object.fromEntries(forms) }
}

/** The same for what somebody is asked to approve: it says which of them are the person for whom the run works. */
export const fieldsOfRequest = (schema: DataSchema | undefined, { person }: Pick<ApprovalRequest, 'person'>): Fields =>
  ({ ...fieldsOf(schema), ...(person && { people: Object.fromEntries(person.fields.map((name) => [name, person.name])) }) })

/** What a system was asked and what it answered, as the package of the run describes both. */
export function readable(pack: AgentPackage | null, { source: { kind, id }, question, data }: { source: { kind: string; id: string }; question?: unknown; data?: unknown }): { question: Json; data: Json; questionFields: Fields; fields: Fields } {
  const parts = kind === 'read' ? pack?.reads : kind === 'action' ? pack?.actions : undefined
  const tool = parts && Object.hasOwn(parts, id) ? parts[id] : undefined
  return { question: inOrder(tool?.input, question as Json), data: inOrder(tool?.output, data as Json), questionFields: fieldsOf(tool?.input), fields: fieldsOf(tool?.output) }
}
