/**
 * Where a value stands in the answer of a system, and what of it goes into which field of ours.
 *
 * `due.date` goes from the outside in. A name with a dot in it needs the list: `["@odata.nextLink"]`. `*` means each entry of a list.
 */
import { z } from 'zod'
import { FieldNameSchema, text } from '@nexgile/agent-spec/schema'

const step = text({ max: 200, lines: 'one' })
export const PlaceSchema = z
  .union([step, z.array(z.union([step, z.int().min(0)])).min(1).max(12)])
  .describe('The way to a value: "due.date", or a list of names when one has a dot in it.')
export type Place = z.infer<typeof PlaceSchema>

export const stepsOf = (place: Place): Array<string | number> => (typeof place === 'string' ? place.split('.') : place)

/**
 * `text` puts values of the entry into a text: "https://app.example.com/task/{id}". `each` makes a list of objects, `fields` one object. `once`
 * leaves out what a system says twice. `time` writes a time as we do, when the system counts seconds since 1970 or writes the zone without a colon.
 * `plain` is the text that a person sees where the system writes HTML. `written` is a text that is none, with the address of each picture in it. With `pictures`, both say where a picture stands. `as_text` makes "3" of the number 3. `linked` is a value of another record: nobody linked is null, and not missing. `nothing` is the text with which a system says that there is nothing: "0".
 * `said`, `older` and `passes_on` are the parts of a mail: what its sender has written now, the old mails below it, and whether it passes another one on.
 */
export type Source = Place | { text: string; nothing?: string | undefined } | { time: Place } | { plain: Place; pictures?: string[] | undefined } | { written: Place; pictures: string[] } | PartOfMail | { as_text: Place } | { linked: Place } | { each: Place; fields: Fields; once?: true | undefined } | { fields: Fields }
export type PartOfMail = ({ said: Place } | { older: Place } | { passes_on: Place }) & { subject?: Place | undefined; page?: true | undefined }
export type Fields = { [field: string]: Source }

const PageSchema = z.literal(true).describe('The system writes the mail as HTML.').optional()
const SubjectSchema = PlaceSchema.describe('Where its subject stands. "Re:" and "Fwd:" in it say what kind of mail it is.').optional()
const PicturesSchema = z.array(text({ max: 200, lines: 'one' })).min(1).max(5).describe('What only the addresses of those pictures have that somebody has put into the text, such as "/inline/attachment?". Each of them stands in the text as "[image: its name]".')
export const FieldsSchema: z.ZodType<Fields> = z.record(
  FieldNameSchema,
  z.lazy(() =>
    z.union(
      [
        PlaceSchema,
        z.strictObject({ text: text({ max: 2_000, lines: 'one' }).refine((value) => /\{[^{}]+\}/.test(value), 'Name at least one value in braces: "https://app.example.com/task/{id}".'), nothing: text({ max: 200, lines: 'one' }).describe('The text that says over there that nothing is there, such as "0" for nobody. It becomes null.').optional() }),
        z.strictObject({ time: PlaceSchema }),
        z.strictObject({ plain: PlaceSchema.describe('Where the HTML stands of which a person sees the text.'), pictures: PicturesSchema.optional() }),
        z.strictObject({ written: PlaceSchema.describe('Where a text stands that is no HTML and has its pictures as "![](https://…)".'), pictures: PicturesSchema }),
        z.strictObject({ said: PlaceSchema.describe('Where a mail stands: this is what its sender has written now, without the old mail below an answer.'), subject: SubjectSchema, page: PageSchema }),
        z.strictObject({ older: PlaceSchema.describe('The same place: a list of the old mails that it carries along, the newest first, each with "head" and "text". The sender can have changed them.'), subject: SubjectSchema, page: PageSchema }),
        z.strictObject({ passes_on: PlaceSchema.describe('The same place: whether it passes another mail on. Then that one is a part of what "said" gives.'), subject: SubjectSchema, page: PageSchema }),
        z.strictObject({ as_text: PlaceSchema.describe('A number that is a name, such as that of a status: 3 becomes "3", and nothing stays nothing.') }),
        z.strictObject({ linked: PlaceSchema.describe('A value of a record that is linked: Contact.Name. When the system writes null for the whole record, this is null too. Else it would be missing, as one that the account may not see.') }),
        z.strictObject({ each: PlaceSchema, fields: FieldsSchema, once: z.literal(true).describe('One that is the same as another is left out.').optional() }),
        z.strictObject({ fields: FieldsSchema }),
      ],
      { error: 'Write the way to the value ("due.date"), { text: "https://…/{id}" }, { time: created_at }, { plain: body }, { said: body } for a mail, or { each: attendees, fields: { … } } for a list.' },
    ),
  ),
)
