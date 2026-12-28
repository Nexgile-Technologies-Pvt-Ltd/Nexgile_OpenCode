/** `ontology/objects/<id>.yaml`: a thing the company works with, such as an invoice: where it lies, its fields and its key. */
import { z } from 'zod'
import { dataSchemaWith } from './data.ts'
import { entryFields, entryHead } from './entry.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { columnMeaning, INTEGER_MEANING, QuestionsSchema, TEXT_MEANING } from './questions.ts'
import { FieldNameSchema, text } from './text.ts'

export const ObjectFieldSchema = dataSchemaWith({
  column: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('The name of this field in its source, such as "KUNNR".').optional(),
  personal: z.boolean().describe('It says something about a person, such as a name or an address.').optional(),
  ignore_changes: z.boolean().describe('It changes all the time and decides nothing, such as the time of the last look.').optional(),
  ...columnMeaning,
}, { string: TEXT_MEANING, integer: INTEGER_MEANING }).meta({ id: 'ObjectField' })
export type ObjectField = z.infer<typeof ObjectFieldSchema>

export const ObjectSchema = z
  .strictObject({
    ...entryHead,
    table: text({ max: PACKAGE_LIMITS.value, lines: 'one' }).describe('Where it lies in its source, exactly as it is written there: "finance.invoices".').optional(),
    key: z.array(FieldNameSchema).max(PACKAGE_LIMITS.keyParts).describe('The fields that make one of them different from all others. An empty list, [], only for a table that agents are asked about and that has no key.'),
    fields: z.record(FieldNameSchema, ObjectFieldSchema).describe('The fields by name.'),
    questions: QuestionsSchema.describe('Agents may answer questions out of this table. Without this field they may not.').optional(),
    ...entryFields,
  })
  .superRefine((value, ctx) => {
    const names = Object.keys(value.fields)
    if (names.length === 0) ctx.addIssue({ code: 'custom', message: 'An object has at least one field.', path: ['fields'] })
    if (names.length > PACKAGE_LIMITS.fields) ctx.addIssue({ code: 'custom', message: `At most ${PACKAGE_LIMITS.fields} fields are possible. There are ${names.length}.`, path: ['fields'] })
    if (value.key.length === 0 && value.questions === undefined) ctx.addIssue({ code: 'custom', message: 'This list is empty. Write at least one.', path: ['key'] })
    if (value.questions !== undefined && value.table === undefined) ctx.addIssue({ code: 'custom', message: 'Agents are asked about this object, and nobody knows where it lies. Write the name of its table: "sales.orders".', path: ['table'] })
    for (const [name, field] of Object.entries(value.fields)) meaningProblems(name, field, ctx)
    value.key.forEach((name, index) => {
      if (!Object.hasOwn(value.fields, name)) ctx.addIssue({ code: 'custom', message: `"${name}" is a part of the key, but there is no such field in "fields".`, path: ['key', index] })
      if (value.key.indexOf(name) !== index) ctx.addIssue({ code: 'custom', message: `"${name}" stands here twice.`, path: ['key', index] })
    })
  })
  .meta({ id: 'Object', title: 'Business object' })
export type BusinessObject = z.infer<typeof ObjectSchema>

type Report = { addIssue(issue: { code: 'custom'; message: string; path: (string | number)[] }): void }

/** What a column can never do, whatever the file says: a text has no sum, and personal data has no example. */
function meaningProblems(name: string, field: ObjectField, ctx: Report): void {
  const say = (message: string, ...path: (string | number)[]) => ctx.addIssue({ code: 'custom', message, path: ['fields', name, ...path] })
  const isAmount = field.type === 'integer' || (field.type === 'string' && field.format === 'decimal')
  const isSingle = field.type !== 'array' && field.type !== 'object'
  if (Array.isArray(field.agents_may)) {
    field.agents_may.forEach((right, index) => {
      if (right === 'add_up' && !isAmount) say(`"${name}" is no number, so it cannot be added up. Take "add_up" out.`, 'agents_may', index)
      if ((right === 'group' || right === 'join') && !isSingle) say(`"${name}" holds several values in one row, so nothing can ${right} by it. Take "${right}" out.`, 'agents_may', index)
    })
  }
  if (field.type !== 'string' && field.type !== 'integer') return
  for (const part of ['examples', 'value_words'] as const) {
    if (field[part] === undefined) continue
    if (field.personal === true) say(`"${name}" says something about a person, and its values would stand here for everybody who reads the package. Take "${part}" out.`, part)
    else if (field.agents_may === 'never') say(`No question ever touches "${name}", so nobody needs its values. Take "${part}" out.`, part)
  }
  const fits = (value: string | number, ...path: (string | number)[]) => {
    if (field.enum && !(field.enum as (string | number)[]).includes(value)) say(`"${value}" is none of the values that "${name}" can have.`, ...path)
  }
  field.examples?.forEach((value, index) => fits(value, 'examples', index))
  field.value_words?.forEach(({ values }, index) => values.forEach((value, at) => fits(value, 'value_words', index, 'values', at)))
}
