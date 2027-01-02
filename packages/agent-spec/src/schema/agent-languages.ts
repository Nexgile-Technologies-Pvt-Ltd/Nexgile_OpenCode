/** `languages` of an agent: in which ones it writes to people, for a company that does not answer in every one (docs/agents/their-language.md). */
import { z } from 'zod'
import { noneTwice } from './text.ts'

/** Languages that a program can tell from the words or the letters of a text (`../written-in/language.ts`), by their short names. */
export const WRITTEN_LANGUAGES = [
  'am', 'ar', 'bg', 'bn', 'ca', 'cs', 'cy', 'da', 'de', 'el', 'en', 'es', 'et', 'fa', 'fi', 'fr', 'ga', 'gu', 'he', 'hi', 'hr', 'hu', 'hy', 'id', 'is', 'it', 'ja', 'ka', 'km', 'kn', 'ko', 'lo', 'lt', 'lv', 'ml', 'my', 'nl', 'no', 'pa', 'pl', 'pt',
  'ro', 'ru', 'si', 'sk', 'sl', 'sr', 'sv', 'ta', 'te', 'th', 'tr', 'uk', 'ur', 'vi', 'zh',
] as const
export type WrittenLanguage = (typeof WRITTEN_LANGUAGES)[number]

const LanguageSchema = z.enum(WRITTEN_LANGUAGES, { error: ({ input }) => `${JSON.stringify(input)} is no language that a program can tell here. Write its short name: "de" for German, "en" for English, "pl" for Polish.` })

export const AgentLanguagesSchema = z
  .strictObject({
    only: z.array(LanguageSchema).min(1).max(20).superRefine(noneTwice).describe('The languages in which the agent writes to people, by their short names: [en, de]. Whoever writes in one of them gets the answer in it.'),
    others: LanguageSchema.describe('For whoever writes in another language: "en". It is one of "only". Without it, the first one there.').optional(),
  })
  .superRefine(({ only, others }, ctx) => {
    if (others !== undefined && !only.includes(others)) ctx.addIssue({ code: 'custom', message: `"${others}" does not stand in "only". Add it there, or choose one that does.`, path: ['others'] })
  })
export type AgentLanguages = z.infer<typeof AgentLanguagesSchema>
