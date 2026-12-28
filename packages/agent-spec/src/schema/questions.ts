/**
 * What a table says about questions in plain language: whose rows a role sees, the words that people use, and what agents may do with each
 * column. It is a part of the business object that lies in this table, so there is one description of a table and one approval.
 *
 * Whatever is not said is not allowed: a column without `agents_may` is as good as "never", and a role that is not named sees no row.
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { IdSchema, RoleSchema, TitleSchema, text } from './text.ts'
import { DecimalSchema, ExpressionSchema, TimeZoneSchema } from './values.ts'

/** What agents may do with a column in an answer. A column with none of them can still be compared, unless it is "never". */
export const COLUMN_RIGHTS = ['show', 'group', 'add_up', 'join'] as const
export type ColumnRight = (typeof COLUMN_RIGHTS)[number]

/** Words that mean this thing too. No two are the same, however they are written. */
export const otherWords = (what: string) =>
  z
    .array(TitleSchema)
    .min(1)
    .max(PACKAGE_LIMITS.otherNames)
    .superRefine((words, ctx) => {
      const seen = new Set<string>()
      words.forEach((word, index) => {
        const same = sameWord(word)
        if (seen.has(same)) ctx.addIssue({ code: 'custom', message: `"${word}" stands here twice.`, path: [index] })
        seen.add(same)
      })
    })
    .describe(what)

/** "Net  Sales" and "net sales" are one word for a person. */
export const sameWord = (word: string): string => word.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()

export const AgentsMaySchema = z.union(
  [
    z.literal('never'),
    z
      .array(z.enum(COLUMN_RIGHTS))
      .min(1)
      .superRefine((rights, ctx) => {
        rights.forEach((right, index) => {
          if (rights.indexOf(right) !== index) ctx.addIssue({ code: 'custom', message: `"${right}" stands here twice.`, path: [index] })
        })
      }),
  ],
  { error: `Write "never", or a list of what is allowed: ${COLUMN_RIGHTS.map((right) => `"${right}"`).join(', ')}.` },
)

/** The fields that a column of a business object has beside its shape, for questions. */
export const columnMeaning = {
  also: otherWords('Other words that people use for it, such as "sales" for a net amount.').optional(),
  agents_may: AgentsMaySchema.describe('What agents may do with it when they answer a question: "show" its values, "group" by it, "add_up" its amounts, "join" two tables by it. "never": no question ever touches it. Without this field it is "never".').optional(),
}
/** The same, for a column of texts or whole numbers: only they have values that somebody can write down. */
const valueMeaning = <Value extends z.ZodType<string | number>>(value: Value) => ({
  examples: z.array(value).min(1).max(PACKAGE_LIMITS.exampleValues).describe('A few values that it can have. A model reads them, so made-up ones are as good. Not for personal data.').optional(),
  value_words: z
    .array(
      z.strictObject({
        word: TitleSchema.describe('What people say: "DACH".'),
        values: z.array(value).min(1).max(PACKAGE_LIMITS.wordValues).describe('The values that they mean: [DE, AT, CH].'),
      }),
    )
    .min(1)
    .max(PACKAGE_LIMITS.valueWords)
    .superRefine((words, ctx) => {
      const seen = new Set<string>()
      words.forEach(({ word }, index) => {
        if (seen.has(sameWord(word))) ctx.addIssue({ code: 'custom', message: `The word "${word}" stands here twice.`, path: [index, 'word'] })
        seen.add(sameWord(word))
      })
    })
    .describe('Words that people use for one or several of its values.')
    .optional(),
})
export const TEXT_MEANING = valueMeaning(text({ max: PACKAGE_LIMITS.value, lines: 'one', notNumber: (value) => `This column holds texts. Put the value in quotes: "${value}".` }))
export const INTEGER_MEANING = valueMeaning(z.int({ error: ({ input }) => (typeof input === 'string' ? 'This column holds whole numbers. Write the value without quotes.' : undefined) }))

const RowsSchema = z
  .strictObject({
    who: RoleSchema,
    where: ExpressionSchema.describe('The rows that this role sees: region == "DE", or sales_person == ${person.email}. A name without quotes is a field of this object.').optional(),
    all: z.literal(true).describe('This role sees every row.').optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.where === undefined) === (value.all === undefined)) {
      ctx.addIssue({ code: 'custom', message: `Say which rows ${value.who} sees: either "where" with a condition, or "all: true" for every row.${value.where === undefined ? '' : ' Here are both.'}`, path: ['where'] })
    }
  })

/** `questions` of a business object: agents may answer questions out of its table. */
export const QuestionsSchema = z
  .strictObject({
    connection: IdSchema.describe('A database in connections.yaml.'),
    also: otherWords('Other words that people use for these rows.').optional(),
    rows: z
      .array(RowsSchema)
      .max(PACKAGE_LIMITS.roleRows)
      .superRefine((rows, ctx) => {
        const seen = new Set<string>()
        rows.forEach(({ who }, index) => {
          if (seen.has(who)) ctx.addIssue({ code: 'custom', message: `The role "${who}" is there twice. Write one condition for it.`, path: [index, 'who'] })
          seen.add(who)
        })
      })
      .describe('Which rows each role sees. Who has several of these roles sees the rows of all of them. A role that is not here sees none.'),
    time_zone: TimeZoneSchema.describe('By which clock a day begins, for columns that hold a time: "Europe/Berlin". UTC when nothing stands here.').optional(),
  })
  .meta({ id: 'Questions' })
export type Questions = z.infer<typeof QuestionsSchema>

/** What the known answer of a number is written with. */
export const KnownAnswerSchema = DecimalSchema.describe('The right answer, in quotes: "4812330.10".')
