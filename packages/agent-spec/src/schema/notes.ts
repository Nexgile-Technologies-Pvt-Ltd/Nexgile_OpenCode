/**
 * `notes/<id>.yaml`: what people write to each other on the picture of a workflow (FLW-8, docs/agents/notes.md).
 *
 * A note is for the people who build. It never goes into a release: the digest does not count it and the archive leaves it out
 * (`../release`), so no Runtime, no model and no customer ever reads one, and writing one makes no test report old.
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { IdSchema, text } from './text.ts'
import { DateSchema } from './values.ts'

export const NOTE_COLOURS = ['yellow', 'green', 'blue', 'red', 'grey'] as const
export type NoteColour = (typeof NOTE_COLOURS)[number]

const words = text({ max: PACKAGE_LIMITS.noteText })
const by = text({ max: PACKAGE_LIMITS.title, lines: 'one' })
const Place = z.int().min(0).max(PACKAGE_LIMITS.notePlace)

export const NotePlaceSchema = z.union(
  [
    z.strictObject({ workflow: IdSchema.describe('A file in workflows/.'), step: IdSchema.describe('The step that it is about.') }),
    z.strictObject({ workflow: IdSchema.describe('A file in workflows/.'), x: Place.describe('How far from the left edge of the picture.'), y: Place.describe('How far from its upper edge.') }),
  ],
  { error: 'Say where the note stands: { workflow, step }, or { workflow, x, y } for a free place on the picture.' },
)
export type NotePlace = z.infer<typeof NotePlaceSchema>

export const NoteSchema = z
  .strictObject({
    id: IdSchema.describe('The same as the name of the file.'),
    text: words.describe('What it says, in Markdown. "@[Olivia Owner](user:…)" tells this person.'),
    colour: z.enum(NOTE_COLOURS).describe('"yellow" when nothing is written.').optional(),
    at: NotePlaceSchema.describe('The step that it is about, or a free place on the picture.'),
    by: by.describe('Who wrote it.'),
    on: DateSchema.describe('The day on which it was written.'),
    answers: z
      .array(z.strictObject({ text: words.describe('What it says, in Markdown.'), by: by.describe('Who wrote it.'), on: DateSchema.describe('The day on which it was written.') }))
      .max(PACKAGE_LIMITS.noteAnswers)
      .describe('What others wrote to it, the oldest first.')
      .optional(),
    closed: z.strictObject({ by: by.describe('Who closed it.'), on: DateSchema.describe('The day on which it was closed.') }).describe('Nothing is open any more. Without it, the note is open.').optional(),
  })
  .meta({ id: 'Note', title: 'Note' })
export type PackageNote = z.infer<typeof NoteSchema>
