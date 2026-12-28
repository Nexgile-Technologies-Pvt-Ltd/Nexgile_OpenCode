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
 */
export type Source = Place | { text: string } | { time: Place } | { each: Place; fields: Fields; once?: true | undefined } | { fields: Fields }
export type Fields = { [field: string]: Source }

export const FieldsSchema: z.ZodType<Fields> = z.record(
  FieldNameSchema,
  z.lazy(() =>
    z.union(
      [
        PlaceSchema,
        z.strictObject({ text: text({ max: 2_000, lines: 'one' }).refine((value) => /\{[^{}]+\}/.test(value), 'Name at least one value in braces: "https://app.example.com/task/{id}".') }),
        z.strictObject({ time: PlaceSchema }),
        z.strictObject({ each: PlaceSchema, fields: FieldsSchema, once: z.literal(true).describe('One that is the same as another is left out.').optional() }),
        z.strictObject({ fields: FieldsSchema }),
      ],
      { error: 'Write the way to the value ("due.date"), { text: "https://…/{id}" }, { time: created_at }, or { each: attendees, fields: { … } } for a list.' },
    ),
  ),
)
