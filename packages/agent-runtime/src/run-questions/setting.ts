/** What the settings say about questions about runs (OBS-6): which model answers, and what the answers of a day may cost. */
import { z } from 'zod'
import { isAmount } from '../ledger/amount.ts'

export const QUESTION_ROLE = /^[a-z0-9][a-z0-9-]{0,63}$/

/** A role in the models of the area that answers for people beside the runs. */
export const answeringModel = z.string().regex(QUESTION_ROLE, 'is the name of a role in "models", such as "main"').default('main')
/** For all its answers of a day together, in US dollars like the prices of the models. */
export const moneyOfDay = z
  .string({ error: 'write an amount as text, such as "2.00"' })
  .refine((text) => isAmount(text) && Number(text) > 0 && Number(text) < 1_000_000, 'write an amount between 0.000001 and 999999.99, such as "2.00"')
  .default('2.00')

/** A fast model is enough: the program adds up what has changed. */
export const runQuestionsSchema = z.strictObject({ model: answeringModel, money: moneyOfDay })
export type RunQuestionsSetting = z.output<typeof runQuestionsSchema>
export const USUAL_RUN_QUESTIONS: RunQuestionsSetting = runQuestionsSchema.parse({})
