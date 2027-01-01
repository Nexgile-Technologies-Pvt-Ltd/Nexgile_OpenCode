/**
 * `chat.public` of an agent (TLK-2, docs/agents/public-agents.md): it is made for people without an account, on a page with a link, in a window
 * on the website of the company, or for agents of others without a key. The package says what such a visitor may see and what they read. An
 * administrator of the area opens it, and says where, how often and how much for a day.
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { FieldNameSchema, IdSchema, noneTwice, reference, text } from './text.ts'

/** Everybody who talks without an account has this role and no other, so the policies of the package say what such a person may. */
export const VISITOR_ROLE = 'role:visitor'

/** The languages in which the window has words of its own around those of the package. */
export const PUBLIC_LANGUAGES = ['en', 'de'] as const
export type PublicLanguage = (typeof PUBLIC_LANGUAGES)[number]

const FIELD_PATH = /^[A-Za-z_][A-Za-z0-9_]{0,99}(?:\.[A-Za-z_][A-Za-z0-9_]{0,99}){0,4}$/
const FieldPathSchema = z.string().regex(FIELD_PATH, { error: 'Write the name of a field of the result: "email", or "customer.email" for one inside another.' })

const line = (max: number) => text({ max, lines: 'one' })
/** One text in each language, at least one. */
const inEachLanguage = <Words extends z.ZodType>(words: Words, example: string) =>
  z
    .strictObject({ en: words.describe('In English.').optional(), de: words.describe('In German.').optional() })
    .refine((texts) => Object.values(texts).some((one) => one !== undefined), { error: `Write it in one language at least: ${example}.` })

const ProofSchema = z
  .strictObject({
    email: FieldPathSchema.describe('The field of the result with the address of the person: "email" or "customer.email". A code goes to this address, and only who types it in sees the result.').optional(),
    number: FieldPathSchema.describe('The field of the result with a number that only this person and the system know, such as the number of the customer. The person types it in, and only when it is the same they see the result.').optional(),
    asks: inEachLanguage(line(PACKAGE_LIMITS.title), '{ en: "Your customer number" }').describe('Only with "number": what stands above the field in the window: { en: Your customer number }.').optional(),
  })
  .superRefine(({ email, number, asks }, ctx) => {
    if ((email === undefined) === (number === undefined)) ctx.addIssue({ code: 'custom', message: 'A person proves who they are in one way: "email", where a code goes to the address, or "number", which they type in.' })
    else if (number !== undefined && asks === undefined) ctx.addIssue({ code: 'custom', message: 'Say what the person has to type in: asks: { en: Your customer number }.', path: ['asks'] })
    else if (email !== undefined && asks !== undefined) ctx.addIssue({ code: 'custom', message: 'The window asks for the code by itself. Take "asks" out: it belongs to "number".', path: ['asks'] })
  })
export type PublicProof = z.infer<typeof ProofSchema>

const PublicToolSchema = z.strictObject({
  use: reference(['read', 'rule'], 'read:search-help').describe('A tool of the agent, as it stands in its list: "read:search-help" or "rule:opening-hours". An action is none: what changes something is a case, which "hand_over" begins.'),
  proof: ProofSchema.describe('How the person has to prove who they are before the agent or they see one word of the result. Needed for everything that says something about a person.').optional(),
})

const PublicWordsSchema = z.strictObject({
  name: line(PACKAGE_LIMITS.publicName).describe('What stands on top of the window: "Help of the shop".'),
  greeting: text({ max: PACKAGE_LIMITS.publicGreeting }).describe('The first words of the window: "Hello. I answer questions about orders and lamps."'),
  data: text({ max: PACKAGE_LIMITS.publicData }).describe('What becomes of the data, before the first word is written: who reads it, how long it is kept. That a program answers and can be wrong, the window says by itself.'),
  questions: z
    .array(line(PACKAGE_LIMITS.chatExample))
    .min(1)
    .max(PACKAGE_LIMITS.publicQuestions)
    .superRefine(noneTwice)
    .describe('Up to four questions with which somebody can begin: [Where is my order?].')
    .optional(),
  closed: text({ max: PACKAGE_LIMITS.publicSentence }).describe('What the window says when nobody can begin a talk, because the budget of the day is used up. Without it, the window has a sentence of its own.').optional(),
  other_way: text({ max: PACKAGE_LIMITS.publicSentence }).describe('How people reach the company when the agent does not answer: "Call 030 1234567, Monday to Friday from 8 to 17." The window says it when the agent is away or closed.').optional(),
})
export type PublicWords = z.infer<typeof PublicWordsSchema>

const HandOverSchema = z
  .strictObject({
    workflow: IdSchema.describe('A workflow of this package. The window asks the person for a message and for a way to answer, and one case begins with them.'),
    contact: FieldNameSchema.describe('The field of its input for the way to answer, such as an address or a telephone number: "contact".'),
    message: FieldNameSchema.describe('The field of its input for what the person writes: "message".'),
    talk: FieldNameSchema.describe('The field of its input for the talk so far, as a text. Without it, the case holds only the message.').optional(),
  })
  .superRefine(({ contact, message, talk }, ctx) => {
    if (message === contact) ctx.addIssue({ code: 'custom', message: `"${message}" is the field for the way to answer already.`, path: ['message'] })
    if (talk !== undefined && (talk === contact || talk === message)) ctx.addIssue({ code: 'custom', message: `"${talk}" is the field for something else already.`, path: ['talk'] })
  })
export type HandOver = z.infer<typeof HandOverSchema>

export const PublicSchema = z.strictObject({
  tools: z
    .array(PublicToolSchema)
    .max(PACKAGE_LIMITS.tools)
    .superRefine((tools, ctx) => {
      const seen = new Set<string>()
      tools.forEach(({ use }, index) => {
        if (seen.has(use)) ctx.addIssue({ code: 'custom', message: `"${use}" stands here twice.`, path: [index, 'use'] })
        seen.add(use)
      })
    })
    .describe('Every tool of the agent, each with the word that people without an account may have it: [{ use: read:search-help }]. One that is not here is refused before the release. An empty list for an agent without tools.'),
  texts: inEachLanguage(PublicWordsSchema, '{ en: { name: "…", greeting: "…", data: "…" } }').describe('What a visitor reads, in each language. The window takes the language of the page around it, or the first one of this list.'),
  look: z
    .strictObject({
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/, { error: 'Write a colour as "#" and six digits, in quotes: "#0f3a66".' }).describe('The colour of the top of the window and of its buttons: "#0f3a66". The letters on it are black or white, whichever can be read better.').optional(),
      sign: line(PACKAGE_LIMITS.publicSign).describe('What stands on the button that opens the window: a sign such as "?", or a word such as "Help".').optional(),
    })
    .refine(({ color, sign }) => color !== undefined || sign !== undefined, { error: 'Write "color" or "sign", or take the field out.' })
    .describe('How the window looks. Without it, it has the colours of the Runtime.')
    .optional(),
  privacy: z
    .string()
    .max(PACKAGE_LIMITS.value)
    .superRefine((value, ctx) => {
      let isRight = false
      try {
        const { protocol, username, password } = new URL(value)
        isRight = protocol === 'https:' && username === '' && password === ''
      } catch {
        // no address at all
      }
      if (!isRight) ctx.addIssue({ code: 'custom', message: 'Write the whole address of a page: "https://shop.example/privacy".' })
    })
    .meta({ pattern: '^https://' })
    .describe('The page of the company about data: "https://shop.example/privacy". The window has a link to it.')
    .optional(),
  hand_over: HandOverSchema.describe('How somebody reaches a person: the window asks for a message and for a way to answer, and a case begins. Without it, the window offers only "other_way".').optional(),
})
export type PublicAgent = z.infer<typeof PublicSchema>
