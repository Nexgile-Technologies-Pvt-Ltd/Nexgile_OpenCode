/**
 * `ontology/words/<id>.yaml`: a word of the company (#2434): what people say, what they mean by it, and which thing or number it stands for.
 * The title is the word.
 */
import { z } from 'zod'
import { entryFields, entryHead, fromCompanyMap } from './entry.ts'
import { otherWords, sameWord } from './questions.ts'
import { DescriptionSchema, IdSchema } from './text.ts'

const LANGUAGE = /^[a-z]{2,3}(-[A-Z]{2})?$/

export const MapWordSchema = z
  .strictObject({
    ...entryHead,
    title: entryHead.title.describe('The word, as people say it: "Turnover".'),
    description: DescriptionSchema.describe('What it means, in a few sentences.'),
    also: otherWords('Other words that mean the same, such as "sales" and "revenue" for turnover.').optional(),
    avoid: otherWords('Words that people should not use for it, because they mean something else or are out of date.').optional(),
    language: z.string().regex(LANGUAGE, { error: 'Write the short name of a language, such as "en", "de" or "de-AT".' }).describe('The language of the word, such as "en" or "de". Without it, it holds in every language.').optional(),
    stands_for: z
      .strictObject({
        thing: IdSchema.describe('A thing: a file in ontology/things/.').optional(),
        number: IdSchema.describe('A number: a file in ontology/numbers/.').optional(),
      })
      .superRefine((value, ctx) => {
        if ((value.thing === undefined) === (value.number === undefined)) ctx.addIssue({ code: 'custom', message: 'A word stands for one thing or for one number. Write "thing" or "number", and not both.' })
      })
      .describe('What of the map it stands for. Without it the word only has a meaning.')
      .optional(),
    business_year: z
      .strictObject({
        begins_in: z.int().min(1).max(12).describe('The month in which it begins, on its first day: 10 is October.'),
        called_after: z.enum(['start', 'end']).describe('Which one people mean by "business year 2026": the one that begins in 2026 (`start`), or the one that ends in it (`end`). Without it the year has to be named with both numbers, "2025/26".').optional(),
      })
      .describe('Only for the word of the company for its business year, such as "Fiscal year" or "Geschäftsjahr". With it a program knows the days of each of these years and of its quarters. An older Runtime does not know this field, and refuses a package that has it.')
      .optional(),
    ...fromCompanyMap,
    ...entryFields,
  })
  .superRefine((word, ctx) => {
    if (word.business_year && word.stands_for) ctx.addIssue({ code: 'custom', message: 'A word for the business year stands for no thing and for no number. Take "stands_for" out.', path: ['stands_for'] })
    const said = new Map([word.title, ...(word.also ?? [])].map((one) => [sameWord(one), one]))
    const title = sameWord(word.title)
    word.also?.forEach((one, index) => {
      if (sameWord(one) === title) ctx.addIssue({ code: 'custom', message: `"${one}" is the word itself. Take it out.`, path: ['also', index] })
    })
    word.avoid?.forEach((one, index) => {
      if (said.has(sameWord(one))) ctx.addIssue({ code: 'custom', message: `"${one}" stands here as a word not to use, and it is also one that means the same. Take it out of one of the two.`, path: ['avoid', index] })
    })
  })
  .meta({ id: 'MapWord', title: 'Word of the company' })
export type MapWord = z.infer<typeof MapWordSchema>
