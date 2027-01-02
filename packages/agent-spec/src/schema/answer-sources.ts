/** `sources` of an agent, of a step and of the content rules (SAF-5): whether every sentence of an answer has to rest on what the agent has read. */
import { z } from 'zod'
import { IdSchema } from './text.ts'

/** What becomes of an answer that has too few sentences with a source. */
export const BELOW = ['person', 'say_so', 'try_again'] as const
export type Below = (typeof BELOW)[number]

/** What the answer says that was done, or will be done, is held against what was really done. `only`: no other sentence needs a source. `too`: each does. */
export type DeedsMode = 'only' | 'too'

/** Each question and each wish of whoever wrote is looked for in the answer. `only`: nothing else is looked at. `too`: its sentences as well. */
export type AsksMode = 'only' | 'too'

/** So many sentences need a source when nothing is written. */
export const USUAL_LEAST = '0.8'
export const USUAL_BELOW: Below = 'person'

/** In quotes, as every number with a point in this format. */
export const LeastSchema = z
  .string()
  .regex(/^(?:0\.(?:0[1-9]|[1-9][0-9]?)|1(?:\.0{1,2})?)$/, { error: 'Write a share from 0.01 to 1 in quotes, with at most two digits after the point: "0.8" for 80 %.' })

export const AnswerSourcesSchema = z.strictObject({
  every_sentence: z.boolean().describe('Whether every sentence of the answer is held against what the agent has read: its input, documents, answers of systems and rules. A program compares numbers, days and names, a model the rest. "false" in a step switches it off for this step.'),
  what_was_done: z.boolean().describe('Whether the sentences that say that something was done, or that somebody will do it, are held against what was really done: "I have refunded you EUR 200", "A colleague will call you tomorrow". The actions of this answer count, those before it in the case or the conversation, and the steps of the workflow after it. Each of these sentences has to be true, whatever "least" says, or "below" says what becomes of the answer. The text of an action, such as a mail, is held against the same before it goes out. It works with "every_sentence" and without it.').optional(),
  every_question: z.boolean().describe('Whether everything that the letter or the message asks for is in the answer: each question and each wish of whoever wrote it, such as "Please send the invoice to my new address". The answer can also say that it is not possible, or that somebody comes back to it. What the agent writes to them with an action, such as a mail, is looked at in the same way before the action is done. Nothing may be left out, whatever "least" says.').optional(),
  least: LeastSchema.describe('The share of the sentences that need a source, in quotes: "0.8" for 80 %. Sentences that claim nothing, such as "Kind regards", do not count. "0.8" when nothing is written.').optional(),
  below: z.enum(BELOW).describe('What becomes of an answer under this share. "person", also without this field: a person decides, and can take sentences out. "say_so": it goes on, and says which sentences no source says. "try_again": the agent hears these once and answers again; then a person decides.').optional(),
  model: IdSchema.describe('The role of the model that says whether a source says a sentence, such as "small". It names passages and writes nothing itself, so a small and fast one is enough. Without it, the model of the agent does.').optional(),
})
export type AnswerSources = z.infer<typeof AnswerSourcesSchema>

/** Whether an answer with this is held against anything at all. */
export const holdsAnswer = (sources: Pick<AnswerSources, 'every_sentence' | 'what_was_done' | 'every_question'> | undefined): boolean => sources !== undefined && (sources.every_sentence || sources.what_was_done === true || sources.every_question === true)
