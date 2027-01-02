/**
 * `ontology/links/<id>.yaml`: how two business objects belong together, such as an invoice and its customer. A link is an entry of its
 * own, because it is often a guess at first: who approves the invoice has not approved the link.
 *
 * A side can also be a thing that lies in several sources (things.ts, #2434). Then the link goes across them: the rule beside the fields of the
 * object (`key_rule`) makes the common key of the thing of them.
 */
import { z } from 'zod'
import { entryFields, entryHead, fromCompanyMap } from './entry.ts'
import { keyReadingProblems, KeyReadingSchema } from './key-rules.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { MissingSchema } from './missing.ts'
import { RUNS_ALWAYS, sayMissing } from './problems.ts'
import { FieldNameSchema, IdSchema, text } from './text.ts'

export const LINK_MANY = ['from', 'to', 'both', 'none'] as const

const FIELDS = 'Its fields that are equal to those of the other side, in the same order.'
const end = (which: string) => {
  const object = `The object on the side "${which}": a file in ontology/objects/.`
  return z
    .strictObject({
      object: IdSchema.describe(object).optional(),
      thing: IdSchema.describe(`In place of an object: the thing on the side "${which}", a file in ontology/things/. Then the link goes across the sources in which it lies. Without "fields" it is meant with its common key.`).optional(),
      fields: z.array(FieldNameSchema).min(1).max(PACKAGE_LIMITS.keyParts).describe(FIELDS).optional(),
      key_rule: KeyReadingSchema.describe('When the other side is a thing: how the fields here become its common key, such as { zeros: none }. Without it they are compared as they are.').optional(),
    })
    .superRefine((value: unknown, ctx) => {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return
      const side = value as Record<string, unknown>
      if (side.object !== undefined && side.thing !== undefined) ctx.addIssue({ code: 'custom', message: 'One side is an object or a thing, and not both. Take one of the two out.', path: ['thing'] })
      if (side.object === undefined && side.thing === undefined) sayMissing(ctx, 'object', object)
      if (side.fields === undefined && side.thing === undefined) sayMissing(ctx, 'fields', FIELDS)
    }, RUNS_ALWAYS)
}
export type LinkEnd = z.infer<ReturnType<typeof end>>
/** A side that is an object. */
export type ObjectEnd = LinkEnd & { object: string; fields: string[] }
/** A link between two objects, as it was before there were things: its fields are compared as they are, inside of one database. */
export type ObjectLink = Link & { from: ObjectEnd; to: ObjectEnd }

/** Whether both sides are objects. Everything that reads one database asks this first. */
export const isObjectLink = (link: Link): link is ObjectLink => link.from.object !== undefined && link.to.object !== undefined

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
    inside: z
      .literal(true, { error: 'Write true here, or leave "inside" out.' })
      .describe('Both sides are the same object, and each of its rows lies in the one that it points to: a product group in a larger one, a department in a department, a cost centre, an account, a place. Then a question can take a group with everything below it, and the main group of each row.')
      .optional(),
    missing: MissingSchema.optional(),
    ...fromCompanyMap,
    ...entryFields,
  })
  .superRefine((value, ctx) => {
    for (const side of ['from', 'to'] as const) {
      value[side].fields?.forEach((name, index, fields) => {
        if (fields.indexOf(name) !== index) ctx.addIssue({ code: 'custom', message: `"${name}" stands here twice.`, path: [side, 'fields', index] })
      })
    }
    if (value.inside) {
      const say = (message: string): void => ctx.addIssue({ code: 'custom', message, path: ['inside'] })
      if (!isObjectLink(value) || value.from.object !== value.to.object) say('A row lies in another row of the same object, so "from" and "to" name one object. Take "inside" out.')
      else if (value.many !== 'from') say('Many rows lie in one, and each of them in no more than one: write "many: from", with the field that names the larger one on the side "from".')
      else if (value.when !== undefined) say('This link holds only for some rows ("when"), and then nobody can go from one to the next. Take one of the two out.')
    }
    // a side without its fields has a message of its own
    if (isObjectLink(value) && value.from.fields !== undefined && value.to.fields !== undefined) {
      const [from, to] = [value.from.fields.length, value.to.fields.length]
      if (from !== to) ctx.addIssue({ code: 'custom', message: `Both sides need the same number of fields. "from" has ${from}, "to" has ${to}.`, path: ['to', 'fields'] })
    }
    for (const side of ['from', 'to'] as const) {
      const { fields, key_rule } = value[side]
      const path = [side, 'key_rule']
      if (isObjectLink(value)) {
        if (key_rule !== undefined) ctx.addIssue({ code: 'custom', message: 'The two objects of a link are compared as they are. Take "key_rule" out, or name a thing on the other side: then the fields here become its common key.', path })
      } else if (fields !== undefined) keyReadingProblems(fields, key_rule ?? {}, ctx, path)
      else if (key_rule !== undefined) ctx.addIssue({ code: 'custom', message: 'The thing is meant with its common key, and the rule for it stands in the file of the thing. Take "key_rule" out.', path })
    }
  })
  .meta({ id: 'Link', title: 'Link' })
export type Link = z.infer<typeof LinkSchema>
