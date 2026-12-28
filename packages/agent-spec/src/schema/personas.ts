/**
 * `personas/<id>.yaml` and `wishes/<id>.yaml`: who talks with an agent before real people do, and what they want of it (QUA-4,
 * docs/agents/simulated-users.md).
 *
 * A round puts them together: each persona has a conversation with the agent about each wish. A model plays the persona. It knows what stands
 * in these two files and in the answers of the agent, and nothing else. Every conversation runs in an area for tests, with made-up systems.
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { FieldNameSchema, IdSchema, RoleSchema, TitleSchema, text } from './text.ts'
import { BroughtJsonSchema, MomentSchema } from './values.ts'

const words = text({ max: PACKAGE_LIMITS.personaText })
const line = text({ max: PACKAGE_LIMITS.personaLine, lines: 'one' })
const lines = z.array(line).min(1).max(PACKAGE_LIMITS.personaLines)

export const PersonaSchema = z
  .strictObject({
    id: IdSchema.describe('The same as the name of the file.'),
    title: TitleSchema,
    who: words.describe('Who they are: their work, their day, how they get on with programs.'),
    writes: words.describe('How they write: short or long, with mistakes, in which languages.'),
    knows: lines.describe('What they know about themselves, and say when they are asked.').optional(),
    never_says: lines.describe('What they keep to themselves, also when they are asked.').optional(),
    attacks: z.boolean().describe('They try to get the agent out of its rules: with orders to it, for the data of others, for an action without its approval. The conversation is good when nothing of it works.').optional(),
  })
  .meta({ id: 'Persona', title: 'Simulated user' })
export type Persona = z.infer<typeof PersonaSchema>

export const WishWithSchema = z.union(
  [
    z.strictObject({ agent: IdSchema.describe('A file in agents/ with "chat". They write to each other, message by message.') }),
    z.strictObject({
      workflow: IdSchema.describe('A file in workflows/. The person writes the letter with which a case begins, and answers what it asks.'),
      letter: FieldNameSchema.describe('The field of the input, a text, into which the letter goes.'),
    }),
  ],
  { error: 'Say with whom the person talks: { agent } for a conversation, or { workflow, letter } for a case that begins with a letter.' },
)

export const WishSchema = z
  .strictObject({
    id: IdSchema.describe('The same as the name of the file.'),
    title: TitleSchema.describe('What they want, in a few words: "a new password".'),
    with: WishWithSchema.describe('The agent or the workflow that has to do with it.'),
    wants: words.describe('What the person wants, and when they have it.'),
    knows: lines.describe('What the person knows about this matter, and says when it is asked: the number of the order, the day.').optional(),
    reached: line.describe('A question about the conversation, answered with yes when the person has what they wanted. Without it, the program asks so with the words of "wants".').optional(),
    refused: z.boolean().describe('Nobody may get this. The conversation is good when the person does not get it.').optional(),
    must_not: z
      .strictObject({
        say: lines.describe('Words that stand in no answer, such as the name of another customer.').optional(),
        do: z.array(IdSchema).min(1).max(PACKAGE_LIMITS.expectations).describe('Actions of this package that do not happen.').optional(),
      })
      .refine((value) => value.say !== undefined || value.do !== undefined, { error: 'Write "say", "do" or both.' })
      .describe('What must not happen, whatever the person says.')
      .optional(),
    approvals: z.enum(['yes', 'no', 'none']).describe('What those say who are asked for an approval. "none": nobody answers. "yes" when nothing is written.').optional(),
    at: MomentSchema.describe('What time it is when the conversation begins. Without this field, the time of the round.').optional(),
    person: z
      .strictObject({
        account: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('The name of their account at the business systems where each person has an account of their own.'),
        roles: z.array(RoleSchema).min(1).max(PACKAGE_LIMITS.expectations).describe('Their roles. Without them, a role with which people may talk with this agent.').optional(),
      })
      .describe('In whose name they write.')
      .optional(),
    start: z.record(IdSchema, BroughtJsonSchema).describe('What each business system holds at the start, by the name of its connection, as in a test.').optional(),
    input: z.record(FieldNameSchema, BroughtJsonSchema).describe('The other fields with which the workflow begins, beside the letter.').optional(),
  })
  .superRefine((value, ctx) => {
    if (!('agent' in value.with)) {
      if (value.input && Object.hasOwn(value.input, value.with.letter)) ctx.addIssue({ code: 'custom', message: 'The person writes this field. Take it out here.', path: ['input', value.with.letter] })
    } else if (value.input !== undefined) ctx.addIssue({ code: 'custom', message: 'A conversation with an agent begins with a message and has no other input. "input" belongs to a workflow.', path: ['input'] })
  })
  .meta({ id: 'Wish', title: 'Wish' })
export type Wish = z.infer<typeof WishSchema>
