/** `ontology/objects/<id>.yaml`: a thing the company works with, such as an invoice: where it lies, its fields and its key. */
import { z } from 'zod'
import { dataSchemaWith } from './data.ts'
import { entryFields, entryHead } from './entry.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { FieldNameSchema, text } from './text.ts'

export const ObjectFieldSchema = dataSchemaWith({
  column: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('The name of this field in its source, such as "KUNNR".').optional(),
  personal: z.boolean().describe('It says something about a person, such as a name or an address.').optional(),
  ignore_changes: z.boolean().describe('It changes all the time and decides nothing, such as the time of the last look.').optional(),
}).meta({ id: 'ObjectField' })
export type ObjectField = z.infer<typeof ObjectFieldSchema>

export const ObjectSchema = z
  .strictObject({
    ...entryHead,
    table: text({ max: PACKAGE_LIMITS.value, lines: 'one' }).describe('Where it lies in its source, exactly as it is written there: "finance.invoices".').optional(),
    key: z.array(FieldNameSchema).min(1).max(PACKAGE_LIMITS.keyParts).describe('The fields that make one of them different from all others.'),
    fields: z.record(FieldNameSchema, ObjectFieldSchema).describe('The fields by name.'),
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
  })
  .meta({ id: 'Object', title: 'Business object' })
export type BusinessObject = z.infer<typeof ObjectSchema>
