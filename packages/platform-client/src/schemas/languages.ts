/**
 * EVR-5: the languages of the app (docs/translations.md). The same list with their names is in `packages/shared/src/i18n/app-languages.ts`; a test there compares the two.
 */
import { z } from 'zod'

export const APP_LANGUAGE_CODES = ['en', 'de', 'fr', 'es', 'pt-BR', 'it', 'ja', 'ko', 'zh-Hans'] as const
export const AppLanguageSchema = z.enum(APP_LANGUAGE_CODES)
export type AppLanguageCode = z.infer<typeof AppLanguageSchema>

/** The language that an organisation starts its people with; null: nobody chose one, and it is that of each person's browser. */
export const OrgLanguage = z.strictObject({ language: AppLanguageSchema.nullable() })
export type OrgLanguage = z.infer<typeof OrgLanguage>
/** `was`: what whoever changes it saw. When it is another one by now, the answer is 409 `conflict` (`version_conflict`) and nothing changes; without it the last one counts. */
export const SetOrgLanguage = OrgLanguage.extend({ was: AppLanguageSchema.nullable().optional() })

/** Which languages count for the signed-in person. Absent while `cloud.languages` is off for them: everything is in English. */
export const MyLanguages = z.strictObject({
  /** What they chose; null: the standard of the organisation they look at, else their browser's language. */
  mine: AppLanguageSchema.nullable(),
  /** What the app last took from their browser. Emails use it. */
  browser: AppLanguageSchema.nullable(),
  /** The standard of each of their organisations that has languages, by its id. An organisation that is not here shows English. */
  orgs: z.record(z.string().max(64), AppLanguageSchema.nullable()),
})
export type MyLanguages = z.infer<typeof MyLanguages>
