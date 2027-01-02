/**
 * `ontology/words/<id>.yaml`: a word of the company (#2434): what people say, what they mean by it, and which thing or number it stands for.
 * The title is the word.
 */
import { z } from 'zod'
import { isHolidayPlace } from '../holidays/index.ts'
import { WEEKDAYS } from '../work-times/index.ts'
import { entryFields, entryHead, fromCompanyMap } from './entry.ts'
import { otherWords, sameWord } from './questions.ts'
import { DescriptionSchema, IdSchema } from './text.ts'

/** Of one word: twenty years of company holidays. */
const MOST_CLOSED_DAYS = 400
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
    working_days: z
      .strictObject({
        week: z.array(z.enum(WEEKDAYS)).min(1).max(7).refine((days) => new Set(days).size === days.length, { error: 'A day stands here twice. Take it out once.' }).describe('The days of the week on which people work: [mon, tue, wed, thu, fri, sat]. Without it: Monday to Friday.').optional(),
        holidays: z.string().refine(isHolidayPlace, { error: 'This is no place whose public holidays are known here. "de-be" is Berlin in Germany, and docs/agents/schedules.md has all of them.' }).describe('The place whose public holidays are no working days: at, de-be, fr-met. Without it they are days like all others.').optional(),
        days_off: z.array(z.iso.date({ error: 'This is no day of the calendar. Write each day like 2026-12-24.' })).min(1).max(MOST_CLOSED_DAYS).refine((days) => new Set(days).size === days.length, { error: 'A day stands here twice. Take it out once.' }).describe('More days on which the company is closed, whatever day of the week it is: [2026-12-24, 2026-12-31].').optional(),
      })
      .describe('Only for the word of the company for its working days, such as "Working day" or "Arbeitstag". With it questions and numbers can count them: working_days_between(ordered_on, shipped_on). An older Runtime does not know this field, and refuses a package that has it.')
      .optional(),
    ...fromCompanyMap,
    ...entryFields,
  })
  .superRefine((word, ctx) => {
    if (word.business_year && word.stands_for) ctx.addIssue({ code: 'custom', message: 'A word for the business year stands for no thing and for no number. Take "stands_for" out.', path: ['stands_for'] })
    if (word.working_days && word.stands_for) ctx.addIssue({ code: 'custom', message: 'A word for working days stands for no thing and for no number. Take "stands_for" out.', path: ['stands_for'] })
    if (word.working_days && word.business_year) ctx.addIssue({ code: 'custom', message: 'One word is either the business year or the working days. Make two words of it.', path: ['working_days'] })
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
