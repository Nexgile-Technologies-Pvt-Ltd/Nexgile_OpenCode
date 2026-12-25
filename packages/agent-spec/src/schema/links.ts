/**
 * `ontology/links/<id>.yaml`: how two business objects belong together, such as an invoice and its customer. A link is an entry of its
 * own, because it is often a guess at first: who approves the invoice has not approved the link.
 */
import { z } from 'zod'
import { entryFields, entryHead } from './entry.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { FieldNameSchema, IdSchema, text } from './text.ts'

export const LINK_MANY = ['from', 'to', 'both', 'none'] as const

const end = (which: string) =>
  z.strictObject({
    object: IdSchema.describe(`The object on the side "${which}": a file in ontology/objects/.`),
    fields: z.array(FieldNameSchema).min(1).max(PACKAGE_LIMITS.keyParts).describe('Its fields that are equal to those of the other side, in the same order.'),
  })

export const LinkSchema = z
  .strictObject({
    ...entryHead,
    from: end('from').describe('The object that holds the reference, such as the invoice with the number of its customer.'),
    to: end('to').describe('The object that is meant, such as the customer.'),
    many: z.enum(LINK_MANY).describe('Which side can have several for one of the other: many invoices ("from") for one customer.'),
    when: z
      .strictObject({
        field: FieldNameSchema.describe('A field of the object on the side "from".'),
        equals: z.union([text({ max: PACKAGE_LIMITS.value }), z.boolean(), z.int()], { error: 'Write one value: a text, a whole number, true or false.' }).describe('The value it has when this link holds.'),
      })
      .describe('The link holds only then. For a column that means two things: type 1 is a person, type 2 a company.')
      .optional(),
    ...entryFields,
  })
  .superRefine((value, ctx) => {
    if (value.from.fields.length !== value.to.fields.length) {
      ctx.addIssue({ code: 'custom', message: `Both sides need the same number of fields. "from" has ${value.from.fields.length}, "to" has ${value.to.fields.length}.`, path: ['to', 'fields'] })
    }
    for (const side of ['from', 'to'] as const) {
      const { fields } = value[side]
      fields.forEach((name, index) => {
        if (fields.indexOf(name) !== index) ctx.addIssue({ code: 'custom', message: `"${name}" stands here twice.`, path: [side, 'fields', index] })
      })
    }
  })
  .meta({ id: 'Link', title: 'Link' })
export type Link = z.infer<typeof LinkSchema>
