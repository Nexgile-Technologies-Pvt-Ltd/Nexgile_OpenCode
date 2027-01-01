/**
 * A match as an entry of the company map: which two lists, by which fields, from where on a pair is sure. Somebody approves it, and from then on a question may go from the one list to
 * the other. What a run found stands beside the entry and not in it, so a new client does not make a new entry.
 *
 * Both lists are objects of the map, so where they lie, their keys and what may be seen of them is said there, once.
 */
import { entryFields, entryHead, FieldNameSchema, IdSchema } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { type Borders, BORDERS } from './decide.ts'
import { type Field, FIELDS } from './fields.ts'

/** Columns that make one field together: a first name and a family name, a street and its number, two phones. */
const MOST_COLUMNS = 4
/** One of these has to be there. Who lives in a street, or was born on a day, is said by none of the others. */
const SAYS_WHO: readonly Field[] = ['name', 'phone', 'mail', 'number']

const Columns = z.array(FieldNameSchema).min(1).max(MOST_COLUMNS).superRefine((names, ctx) => {
  names.forEach((name, index) => { if (names.indexOf(name) !== index) ctx.addIssue({ code: 'custom', message: `"${name}" stands here twice.`, path: [index] }) })
})
const side = (which: string) =>
  z.strictObject({
    object: IdSchema.describe(which),
    changed: FieldNameSchema.describe('The field that says when a record was changed last. With it, each night asks only for what is new.').optional(),
  })

export const MatchEntrySchema = z
  .strictObject({
    ...entryHead,
    from: side('The object whose records look for a partner, such as the clients of Support.'),
    to: side('The object in which the partners are, such as the customers of the CRM.'),
    compare: z
      .array(z.strictObject({
        as: z.enum(FIELDS).describe('What these fields hold: the name, the street with its number, the postal code, the town, the country, the phone, the mail address, the day of birth, or a number that both sides have for some.'),
        from: Columns.describe('The fields of the object on the side "from". Several are read as one, in this order.'),
        to: Columns.describe('The fields of the object on the side "to".'),
      }))
      .min(1)
      .max(FIELDS.length),
    sure: z.number().min(0.5).max(0.999).describe(`From here on two records are the same thing. Without it, ${BORDERS.sure}.`).optional(),
    look: z.number().min(0.05).max(0.998).describe(`From here on somebody should look. Below it, they are two things. Without it, ${BORDERS.look}.`).optional(),
    keep: z.boolean().describe('Keep the two keys of each pair, encrypted. Without it, the match is made anew for each question.').optional(),
    ...entryFields,
  })
  .superRefine((value, ctx) => {
    if (value.from.object === value.to.object) ctx.addIssue({ code: 'custom', message: 'Both sides are the same object. A match goes from one list to another.', path: ['to', 'object'] })
    const { sure, look } = bordersOf(value)
    if (look >= sure) ctx.addIssue({ code: 'custom', message: `"look" (${look}) has to be less than "sure" (${sure}).`, path: ['look'] })
    const fields = value.compare.map(({ as }) => as)
    fields.forEach((field, index) => { if (fields.indexOf(field) !== index) ctx.addIssue({ code: 'custom', message: `"${field}" stands here twice. Write all of its fields into one line.`, path: ['compare', index, 'as'] }) })
    if (!fields.some((field) => SAYS_WHO.includes(field))) ctx.addIssue({ code: 'custom', message: 'None of these fields says who it is. Add the name, the phone, the mail address or a number.', path: ['compare'] })
  })
  .meta({ id: 'Match', title: 'Match' })
export type MatchEntry = z.infer<typeof MatchEntrySchema>

export const bordersOf = ({ sure = BORDERS.sure, look = BORDERS.look }: { sure?: number; look?: number }): Borders => ({ sure, look })

/** What the match itself needs to know of an entry. When this is the same, what an earlier run has learned and found still holds. */
export function gistOf(entry: Pick<MatchEntry, 'from' | 'to' | 'compare' | 'sure' | 'look'>): string {
  const { sure, look } = bordersOf(entry)
  return JSON.stringify([entry.from.object, entry.to.object, FIELDS.flatMap((field) => entry.compare.filter(({ as }) => as === field).map((one) => [one.as, one.from, one.to])), sure, look])
}
