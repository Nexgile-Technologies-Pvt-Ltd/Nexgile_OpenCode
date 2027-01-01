/**
 * The form of a question to a person (the step `ask`): choice, number, date, text or a file. The answers are the output of the step, each
 * under the id of its field, so an id is the name of a field: `${steps.ask-finance.output.new_amount}`.
 *
 * A number is given back as the text of a decimal number, like money, so that 0.1 stays 0.1.
 */
import { z } from 'zod'
import { compareDecimals, FILE_FIELDS, type DataSchema, type ObjectData, type ReadingLevel } from './data.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { FieldNameSchema, text } from './text.ts'
import { kindMeant } from './unknown-field.ts'
import { DateSchema, DecimalSchema, isRealDate } from './values.ts'

const name = {
  id: FieldNameSchema.describe('The name of the answer in the output of this step.'),
  label: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('What stands above the field.'),
}
const rest = {
  help: text({ max: PACKAGE_LIMITS.reason }).describe('A sentence below the field.').optional(),
  required: z.boolean().describe('The person has to fill it in. False when nothing is written.').optional(),
}
const head = <Kind extends 'choice' | 'number' | 'date' | 'text' | 'file'>(kind: Kind) => ({ ...name, kind: z.literal(kind), ...rest })

export const FormFieldSchema = z
  .discriminatedUnion(
    'kind',
    [
      z.strictObject({
        ...head('choice'),
        options: z
          .array(z.strictObject({ value: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('What the output says when it is chosen.'), label: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('What the person reads.') }))
          .min(1)
          .max(PACKAGE_LIMITS.choices)
          .superRefine((options, ctx) => {
            const seen = new Set<string>()
            options.forEach(({ value }, index) => {
              if (seen.has(value)) ctx.addIssue({ code: 'custom', message: `"${value}" stands here twice.`, path: [index, 'value'] })
              seen.add(value)
            })
          })
          .describe('What the person can choose.'),
      }),
      z.strictObject({ ...head('number'), min: DecimalSchema.describe('The smallest number, in quotes.').optional(), max: DecimalSchema.describe('The largest number, in quotes.').optional() }),
      z.strictObject({ ...head('date'), min: DateSchema.describe('The first possible day.').optional(), max: DateSchema.describe('The last possible day.').optional() }),
      z.strictObject({ ...head('text'), max_length: z.int().min(1).max(PACKAGE_LIMITS.template).describe('The most characters.').optional() }),
      z.strictObject({
        ...head('file'),
        ...FILE_FIELDS,
        max_bytes: z.int().min(1).max(PACKAGE_LIMITS.answerFileBytes).describe('The largest file, in bytes.').optional(),
      }),
    ],
    { error: (issue) => (issue.code === 'invalid_union' && (issue.input as { kind?: unknown } | null)?.kind !== undefined ? `The kind of a field is one of "choice", "number", "date", "text" and "file".${kindMeant(issue.input, ['choice', 'number', 'date', 'text', 'file'])}` : undefined) },
  )
  .superRefine((field, ctx) => {
    if ((field.kind !== 'number' && field.kind !== 'date') || field.min === undefined || field.max === undefined) return
    const wrong = field.kind === 'number' ? compareDecimals(field.min, field.max) > 0 : isRealDate(field.min) && isRealDate(field.max) && field.min > field.max
    if (wrong) ctx.addIssue({ code: 'custom', message: 'The smallest value is larger than the largest.', path: ['min'] })
  })
  .meta({ id: 'FormField' })
export type FormField = z.infer<typeof FormFieldSchema>

export const FormSchema = z
  .array(FormFieldSchema)
  .min(1)
  .max(PACKAGE_LIMITS.formFields)
  .superRefine((fields, ctx) => {
    const seen = new Set<string>()
    fields.forEach(({ id }, index) => {
      if (seen.has(id)) ctx.addIssue({ code: 'custom', message: `The id "${id}" is there twice in this form.`, path: [index, 'id'] })
      seen.add(id)
    })
  })

function answerShape(field: FormField): DataSchema {
  switch (field.kind) {
    case 'choice':
      return { type: 'string', enum: field.options.map((option) => option.value) }
    case 'number':
      return { type: 'string', format: 'decimal', ...(field.min !== undefined && { minimum: field.min }), ...(field.max !== undefined && { maximum: field.max }) }
    case 'date':
      return { type: 'string', format: 'date' }
    case 'text':
      return { type: 'string', maxLength: field.max_length ?? PACKAGE_LIMITS.template }
    case 'file':
      return { type: 'string', format: 'file' }
  }
}

/**
 * The shape of the answers of a form: the output of its step, with the words that stand above and below each field. What it cannot say about
 * a field is in `formDetails`.
 */
export function formShape(fields: readonly FormField[]): ObjectData {
  const required = fields.filter((field) => field.required === true).map((field) => field.id)
  const shape = (field: FormField): DataSchema => ({ ...answerShape(field), title: field.label, ...(field.help !== undefined && { description: field.help }) })
  return { type: 'object', properties: Object.fromEntries(fields.map((field) => [field.id, shape(field)])), ...(required.length > 0 && { required }) }
}

/** What the shape of an answer cannot say about a field of a form. */
export interface FormFieldDetails {
  /** What the person reads for each choice, by its value. */
  options?: Record<string, string>
  /** The first and the last possible day. */
  min?: string
  max?: string
  /** Which kinds of files are taken, such as "application/pdf" or "image/*", and how large one may be. */
  types?: string[]
  maxBytes?: number
  /** How much is read on its pages that are pictures. For whoever keeps the file, and not for the person. */
  reading?: ReadingLevel
}

/** By the id of the field, for those that have any. */
export function formDetails(fields: readonly FormField[]): Record<string, FormFieldDetails> {
  const details = (field: FormField): FormFieldDetails => {
    switch (field.kind) {
      case 'choice':
        return { options: Object.fromEntries(field.options.map(({ value, label }) => [value, label])) }
      case 'date':
        return { ...(field.min !== undefined && { min: field.min }), ...(field.max !== undefined && { max: field.max }) }
      case 'file':
        return { ...(field.types !== undefined && { types: field.types }), ...(field.max_bytes !== undefined && { maxBytes: field.max_bytes }), ...(field.reading !== undefined && { reading: field.reading }) }
      default:
        return {}
    }
  }
  return Object.fromEntries(fields.map((field) => [field.id, details(field)] as const).filter(([, one]) => Object.keys(one).length > 0))
}
