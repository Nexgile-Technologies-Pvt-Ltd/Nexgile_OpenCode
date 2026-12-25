/** `ontology/objects/<id>.yaml`: a thing the company works with, such as an invoice: its fields, its key and what it belongs to. */
import { z } from 'zod'
import { dataSchemaWith } from './data.ts'
import { ENTRY_STATES, SourceSchema, entryFields, entryHead } from './entry.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { DescriptionSchema, FieldNameSchema, IdSchema, TitleSchema, text } from './text.ts'

export const ObjectFieldSchema = dataSchemaWith({
  column: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('The name of this field in its source, such as "KUNNR".').optional(),
  personal: z.boolean().describe('It says something about a person, such as a name or an address.').optional(),
  ignore_changes: z.boolean().describe('It changes all the time and decides nothing, such as the time of the last look.').optional(),
}).meta({ id: 'ObjectField' })
export type ObjectField = z.infer<typeof ObjectFieldSchema>

export const LinkSchema = z
  .strictObject({
    title: TitleSchema,
    description: DescriptionSchema.optional(),
    to: IdSchema.describe('The other object.'),
    by: z
      .record(FieldNameSchema, FieldNameSchema)
      .refine((value) => Object.keys(value).length > 0, { error: 'Name at least one field here and its partner there.' })
      .describe('The fields that are equal: a field here and its partner there, { customerId: id }.'),
    many: z.boolean().describe('One of these has several of the others.'),
    state: z.enum(ENTRY_STATES).describe('When it is another one than that of the object.').optional(),
    source: SourceSchema.describe('When it is another one than that of the object.').optional(),
  })
  .meta({ id: 'Link' })
export type Link = z.infer<typeof LinkSchema>

export const ObjectSchema = z
  .strictObject({
    ...entryHead,
    key: z.array(FieldNameSchema).min(1).max(PACKAGE_LIMITS.keyParts).describe('The fields that make one of them different from all others.'),
    fields: z.record(FieldNameSchema, ObjectFieldSchema).describe('The fields by name.'),
    links: z.record(IdSchema, LinkSchema).describe('What it belongs to, by a name of its own: { customer: { to: customer, ... } }.').optional(),
    ...entryFields,
  })
  .superRefine((value, ctx) => {
    const names = Object.keys(value.fields)
    if (names.length === 0) ctx.addIssue({ code: 'custom', message: 'An object has at least one field.', path: ['fields'] })
    if (names.length > PACKAGE_LIMITS.fields) ctx.addIssue({ code: 'custom', message: `At most ${PACKAGE_LIMITS.fields} fields are possible. There are ${names.length}.`, path: ['fields'] })
    value.key.forEach((name, index) => {
      if (!Object.hasOwn(value.fields, name)) ctx.addIssue({ code: 'custom', message: `"${name}" is a part of the key, but there is no such field in "fields".`, path: ['key', index] })
      if (value.key.indexOf(name) !== index) ctx.addIssue({ code: 'custom', message: `"${name}" stands here twice.`, path: ['key', index] })
    })
    const links = Object.entries(value.links ?? {})
    if (links.length > PACKAGE_LIMITS.fields) ctx.addIssue({ code: 'custom', message: `At most ${PACKAGE_LIMITS.fields} links are possible. There are ${links.length}.`, path: ['links'] })
    for (const [id, link] of links) {
      for (const name of Object.keys(link.by)) if (!Object.hasOwn(value.fields, name)) ctx.addIssue({ code: 'custom', message: `There is no field "${name}" in "fields".`, path: ['links', id, 'by', name] })
    }
  })
  .meta({ id: 'Object', title: 'Business object' })
export type BusinessObject = z.infer<typeof ObjectSchema>
