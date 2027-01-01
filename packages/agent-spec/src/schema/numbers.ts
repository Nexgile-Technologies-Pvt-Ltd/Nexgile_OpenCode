/**
 * `ontology/numbers/<id>.yaml`: a number that means one thing for the whole company, such as turnover: how it is worked out, over which rows,
 * and one answer that is known to be right.
 */
import { z } from 'zod'
import { entryFields, entryHead } from './entry.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { RUNS_ALWAYS, sayMissing } from './problems.ts'
import { KnownAnswerSchema, otherWords } from './questions.ts'
import { FieldNameSchema, IdSchema, text } from './text.ts'
import { DateSchema, ExpressionSchema, isRealDate } from './values.ts'

const OBJECT = 'The business object over whose rows it is worked out: a file in ontology/objects/ with "questions".'

export const NumberSchema = z
  .strictObject({
    ...entryHead,
    object: IdSchema.describe(OBJECT).optional(),
    thing: IdSchema.describe('In place of an object: a thing that lies in several sources, a file in ontology/things/. Then the formula names fields of the thing, whichever source has them.').optional(),
    formula: ExpressionSchema.describe('How it is worked out: sum(net_amount). A name without quotes is a field of the object. There are sum, average, min, max, count and count_different, joined by + - * /.'),
    where: ExpressionSchema.describe('Which rows count, always: state != "cancelled". Without it, every row counts.').optional(),
    unit: text({ max: PACKAGE_LIMITS.unit, lines: 'one' }).describe('What it is counted in: a currency such as "EUR", "days", "%".').optional(),
    day: FieldNameSchema.describe('The field that says on which day a row counts, for "in 2025" or "last month".').optional(),
    also: otherWords('Other words that people use for it, such as "sales" and "revenue" for turnover.').optional(),
    known: z
      .strictObject({
        from: DateSchema.describe('The first day of the rows that count for this answer.').optional(),
        to: DateSchema.describe('The last day.').optional(),
        where: ExpressionSchema.describe('Only these rows, beside the days: region == "DE".').optional(),
        is: KnownAnswerSchema,
      })
      .superRefine((value, ctx) => {
        if ((value.from === undefined) !== (value.to === undefined)) ctx.addIssue({ code: 'custom', message: 'The first and the last day belong together. Write "from" and "to", or none of them.', path: [value.from === undefined ? 'from' : 'to'] })
        else if (value.from !== undefined && value.to !== undefined && isRealDate(value.from) && isRealDate(value.to) && value.to < value.from) ctx.addIssue({ code: 'custom', message: `The last day (${value.to}) is before the first day (${value.from}).`, path: ['to'] })
      })
      .describe('One answer that somebody knows to be right, of a time that is over. The checks of the map work the number out and compare.')
      .optional(),
    ...entryFields,
  })
  .superRefine((value, ctx) => {
    if (value.known?.from !== undefined && value.day === undefined) ctx.addIssue({ code: 'custom', message: 'The known answer is about some days, and nobody knows on which day a row counts. Name the field with "day".', path: ['day'] })
  })
  .superRefine((value: unknown, ctx) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return
    const { object, thing } = value as Record<string, unknown>
    if (object === undefined && thing === undefined) sayMissing(ctx, 'object', OBJECT)
    if (object !== undefined && thing !== undefined) ctx.addIssue({ code: 'custom', message: 'A number is worked out over the rows of an object or over a thing, and not both. Take one of the two out.', path: ['thing'] })
  }, RUNS_ALWAYS)
  .meta({ id: 'Number', title: 'Number with one meaning' })
export type PackageNumber = z.infer<typeof NumberSchema>
/** A number over the rows of one table, as it was before there were things. */
export type ObjectNumber = PackageNumber & { object: string }
export const isObjectNumber = (number: PackageNumber): number is ObjectNumber => number.object !== undefined
