/** `sources` of an agent, of a step and of the content rules (SAF-5): whether every sentence of an answer has to rest on what the agent has read. */
import { z } from 'zod'
import { IdSchema } from './text.ts'

/** What becomes of an answer that has too few sentences with a source. */
export const BELOW = ['person', 'say_so', 'try_again'] as const
export type Below = (typeof BELOW)[number]

/** So many sentences need a source when nothing is written. */
export const USUAL_LEAST = '0.8'
export const USUAL_BELOW: Below = 'person'

/** In quotes, as every number with a point in this format. */
export const LeastSchema = z
  .string()
  .regex(/^(?:0\.(?:0[1-9]|[1-9][0-9]?)|1(?:\.0{1,2})?)$/, { error: 'Write a share from 0.01 to 1 in quotes, with at most two digits after the point: "0.8" for 80 %.' })

export const AnswerSourcesSchema = z.strictObject({
  every_sentence: z.boolean().describe('Whether every sentence of the answer is held against what the agent has read: its input, documents, answers of systems and rules. A program compares numbers, days and names, and a model says whether a source says the same. "false" in a step switches it off for this step.'),
  least: LeastSchema.describe('The share of the sentences that need a source, in quotes: "0.8" for 80 %. Sentences that claim nothing, such as "Kind regards", do not count. "0.8" when nothing is written.').optional(),
  below: z.enum(BELOW).describe('What becomes of an answer under this share. "person": a person decides, and can take sentences out. "say_so": it goes on, and says which sentences no source says. "try_again": the agent hears once which these are and answers again; when that is not enough, a person decides. A person decides when nothing is written.').optional(),
  model: IdSchema.describe('The role of the model that says whether a source says a sentence, such as "small". It names passages and writes nothing itself, so a small and fast one is enough. Without it, the model of the agent does.').optional(),
})
export type AnswerSources = z.infer<typeof AnswerSourcesSchema>
