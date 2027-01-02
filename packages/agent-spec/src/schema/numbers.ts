/**
 * `ontology/numbers/<id>.yaml`: a number that means one thing for the whole company, such as turnover: how it is worked out, over which rows,
 * and one answer that is known to be right.
 */
import { z } from 'zod'
import { entryFields, entryHead, fromCompanyMap } from './entry.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { RUNS_ALWAYS, sayMissing } from './problems.ts'
import { KnownAnswerSchema, otherWords } from './questions.ts'
import { FieldOfNumberSchema, IdSchema, text } from './text.ts'
import { DateSchema, ExpressionSchema, isRealDate, LengthOfTimeSchema, TaxSchema } from './values.ts'

const OBJECT = 'The business object over whose rows it is worked out: a file in ontology/objects/ with "questions".'

export const NumberSchema = z
  .strictObject({
    ...entryHead,
    object: IdSchema.describe(OBJECT).optional(),
    thing: IdSchema.describe('In place of an object: a thing that lies in several sources, a file in ontology/things/. Then the formula names fields of the thing, whichever source has them.').optional(),
    formula: ExpressionSchema.describe('How it is worked out: sum(net_amount). A name without quotes is a field of the object. There are sum, average, median, percentile, min, max, count and count_different, joined by + - * /: median(hours_open), and percentile(hours_open, 0.9) for how long nine of ten wait at most. Over a thing, other numbers can stand in it by their names: 1000 * claims / orders. A field of another thing or object has its name in front: sum(invoice.net_amount).'),
    where: ExpressionSchema.describe('Which rows count, always: state != "cancelled". Without it, every row counts.').optional(),
    unit: text({ max: PACKAGE_LIMITS.unit, lines: 'one' }).describe('What it is counted in: a currency such as "EUR", "days", "%".').optional(),
    tax: TaxSchema.describe('Whether the tax is in this amount: "included", "excluded", or "alone" for the tax itself. It is only needed where the fields in the formula do not say it, or where the formula adds the tax: sum(net_amount) * 1.19.').optional(),
    rates: z
      .strictObject({
        object: IdSchema.describe('The table of rates: an object with "rates", a file in ontology/objects/.'),
        day: FieldOfNumberSchema.describe('The field with the day whose rate counts, such as the day of the order. Without it, it is the "day" of the number.').optional(),
      })
      .describe('For amounts in several currencies: each of them is changed with the rate of its day before it is added up. Without it, amounts of two currencies are never added up. Only for a number over a thing.')
      .optional(),
    day: FieldOfNumberSchema.describe('The field that says on which day a row counts, for "in 2025" or "last month". Over a thing it can be one of another table, with its name in front: order.ordered_on.').optional(),
    looks_back: LengthOfTimeSchema.describe('It counts over the time that ends with the day somebody asks for, such as "90 days" or "12 months" for the customers who have ordered in them. So "on 31 December" are the 90 days up to that day, and "by month" are the 90 days up to the end of each. Needs "day". Only for a number over a thing.').optional(),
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
    ...fromCompanyMap,
    ...entryFields,
  })
  .superRefine((value, ctx) => {
    // a number over a thing can be made of numbers that have a day each
    if (value.known?.from !== undefined && value.day === undefined && value.thing === undefined) ctx.addIssue({ code: 'custom', message: 'The known answer is about some days, and nobody knows on which day a row counts. Name the field with "day".', path: ['day'] })
  })
  .superRefine((value: unknown, ctx) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return
    const { object, thing, day } = value as Record<string, unknown>
    if (thing === undefined && typeof day === 'string' && day.includes('.')) ctx.addIssue({ code: 'custom', message: 'Over the rows of one object, the day is one of its own fields. Write only the name of the field, or "thing" in place of "object".', path: ['day'] })
    if (object === undefined && thing === undefined) sayMissing(ctx, 'object', OBJECT)
    if (thing === undefined && (value as Record<string, unknown>).rates !== undefined) ctx.addIssue({ code: 'custom', message: 'Amounts are changed with a table of rates only in a number over a thing. Write "thing" in place of "object": a thing can have one part alone.', path: ['rates'] })
    const { looks_back: back, known } = value as Record<string, unknown>
    if (back !== undefined) {
      if (thing === undefined) ctx.addIssue({ code: 'custom', message: 'Only a number over a thing can look back. Write "thing" in place of "object": a thing can have one part alone.', path: ['looks_back'] })
      if (day === undefined) ctx.addIssue({ code: 'custom', message: 'It looks back from a day, and nobody knows on which day a row counts. Name the field with "day".', path: ['day'] })
      if (typeof known === 'object' && known !== null && (known as Record<string, unknown>).to === undefined) ctx.addIssue({ code: 'custom', message: 'It looks back from a day, so its known answer has one: write "from" and "to". The last day counts.', path: ['known', 'to'] })
    }
    if (object !== undefined && thing !== undefined) ctx.addIssue({ code: 'custom', message: 'A number is worked out over the rows of an object or over a thing, and not both. Take one of the two out.', path: ['thing'] })
  }, RUNS_ALWAYS)
  .meta({ id: 'Number', title: 'Number with one meaning' })
export type PackageNumber = z.infer<typeof NumberSchema>
/** A number over the rows of one table, as it was before there were things. */
export type ObjectNumber = PackageNumber & { object: string }
export const isObjectNumber = (number: PackageNumber): number is ObjectNumber => number.object !== undefined
