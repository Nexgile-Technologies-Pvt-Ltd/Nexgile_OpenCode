/** What the settings say about texts in the language of whoever reads them: which model translates, and what that may cost in a day. */
import { z } from 'zod'
import { answeringModel, moneyOfDay } from '../run-questions/setting.ts'

export const translationsSchema = z.strictObject({ model: answeringModel, money: moneyOfDay })
export type TranslationsSetting = z.output<typeof translationsSchema>
export const USUAL_TRANSLATIONS: TranslationsSetting = translationsSchema.parse({})
