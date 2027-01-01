/**
 * `ontology/matches/<id>.yaml`: two lists whose records have no number in common (#2443, #2511), such as the clients of the support and the accounts of the CRM: which fields are compared, and
 * from where on a pair is sure. Somebody approves it, and from then on a question may go from the one list to the other.
 *
 * It says nothing about a single record. What a run finds is found with the rights of whoever asks (`@nexgile/data-across/match`), and a package holds none of it.
 *
 * Both lists are objects, so where they lie, their keys and what may be seen of them is said there, once.
 */
import { z } from 'zod'
import { entryFields, entryHead, fromCompanyMap } from './entry.ts'
import { FieldNameSchema, IdSchema } from './text.ts'

/** What two records are compared by. The names stand in the map and in what is kept of a pair, so they stay. */
export const MATCH_FIELDS = ['name', 'street', 'postalCode', 'town', 'country', 'phone', 'mail', 'born', 'number'] as const
export type MatchField = (typeof MATCH_FIELDS)[number]
/** From `sure` on a pair is the same thing, and below `look` it is two. In between somebody should look. Measured on made-up lists: of 100 pairs at 0.92 and more, 99 are right. */
export const MATCH_BORDERS = { sure: 0.92, look: 0.6 } as const

/** Columns that make one field together: a first name and a family name, a street and its number, two phones. */
const MOST_COLUMNS = 4
/** One of these has to be there. Who lives in a street, or was born on a day, is said by none of the others. */
const SAYS_WHO: readonly MatchField[] = ['name', 'phone', 'mail', 'number']

const Columns = z.array(FieldNameSchema).min(1).max(MOST_COLUMNS).superRefine((names, ctx) => {
  names.forEach((name, index) => { if (names.indexOf(name) !== index) ctx.addIssue({ code: 'custom', message: `"${name}" stands here twice.`, path: [index] }) })
})
const side = (which: string, of: string) =>
  z.strictObject({
    object: IdSchema.describe(which),
    changed: FieldNameSchema.describe('The field that says when a record was changed last. By it the company map asks each night only for what is new. A Runtime reads the list for each question and does not need it.').optional(),
  }).describe(of)

/** A share is a text, as every number with a point in the map: so each program reads the same one. */
const border = (least: number, most: number) =>
  z.string().refine((text) => /^0\.\d{1,3}$/.test(text) && Number(text) >= least && Number(text) <= most, { message: `has to be a share from "${least}" to "${most}", written as a text` })

export const MatchSchema = z
  .strictObject({
    ...entryHead,
    from: side('The object whose records look for a partner, such as the clients of Support.', 'The list whose records look for a partner. Each of them has one at most.'),
    to: side('The object in which the partners are, such as the customers of the CRM.', 'The list in which the partners are.'),
    compare: z
      .array(z.strictObject({
        as: z.enum(MATCH_FIELDS).describe('What these fields hold: the name, the street with its number, the postal code, the town, the country, the phone, the mail address, the day of birth, or a number that both sides have for some.'),
        from: Columns.describe('The fields of the object on the side "from". Several are read as one, in this order.'),
        to: Columns.describe('The fields of the object on the side "to".'),
      }))
      .min(1)
      .max(MATCH_FIELDS.length)
      .describe('What is compared, with the fields of both sides. At least the name, the phone, the mail address or a number.'),
    sure: border(0.5, 0.999).describe(`From here on two records are the same thing. Without it, "${MATCH_BORDERS.sure}".`).optional(),
    look: border(0.05, 0.998).describe(`From here on somebody should look. Below it, they are two things. Without it, "${MATCH_BORDERS.look}".`).optional(),
    ...fromCompanyMap,
    ...entryFields,
  })
  .superRefine((value, ctx) => {
    if (value.from.object === value.to.object) ctx.addIssue({ code: 'custom', message: 'Both sides are the same object. A match goes from one list to another.', path: ['to', 'object'] })
    const { sure, look } = bordersOfMatch(value)
    if (look >= sure) ctx.addIssue({ code: 'custom', message: `"look" (${look}) has to be less than "sure" (${sure}).`, path: ['look'] })
    const fields = value.compare.map(({ as }) => as)
    fields.forEach((field, index) => { if (fields.indexOf(field) !== index) ctx.addIssue({ code: 'custom', message: `"${field}" stands here twice. Write all of its fields into one line.`, path: ['compare', index, 'as'] }) })
    if (!fields.some((field) => SAYS_WHO.includes(field))) ctx.addIssue({ code: 'custom', message: 'None of these fields says who it is. Add the name, the phone, the mail address or a number.', path: ['compare'] })
  })
  .meta({ id: 'Match', title: 'Match' })
export type Match = z.infer<typeof MatchSchema>

export const bordersOfMatch = ({ sure, look }: { sure?: string; look?: string }): { sure: number; look: number } => ({ sure: Number(sure ?? MATCH_BORDERS.sure), look: Number(look ?? MATCH_BORDERS.look) })
