/**
 * How an approval or a question reaches people: the email in the words of the package, and people outside the company who may answer
 * (docs/agents/outside-answers.md). Without these fields an email says only that something waits, and only people of the area are asked.
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { FieldNameSchema, text } from './text.ts'
import { TemplateSchema } from './values.ts'

/** The languages in which the Runtime can write around the words of the package: the greeting, the button, the page. */
export const MAIL_LANGUAGES = ['en', 'de'] as const
export type MailLanguage = (typeof MAIL_LANGUAGES)[number]

/**
 * The kinds of values that no email holds, unless the package names the kind and the area allows it. `amount`: money, and every number with
 * digits after the point. `person`: what a business object marks as personal. `text`: any other text, because it can hold a name too. Days,
 * whole numbers, choices and the number of a thing are of no kind, and may stand in every email.
 */
export const MAIL_KINDS = ['amount', 'person', 'text'] as const
export type MailKind = (typeof MAIL_KINDS)[number]

const line = text({ max: PACKAGE_LIMITS.title, lines: 'one' })
const words = {
  subject: line.describe('The subject of the email. It may hold values: "Please look at our offer ${steps.offer.output.number} until ${deadline.day}".'),
  text: TemplateSchema.describe('The text of the email, without a greeting and without a link: the Runtime writes both.'),
  page: TemplateSchema.describe('What somebody outside reads on the page, above the answer. Every value may stand here, because a code by email opens the page. Without it: the question of the step, or the text of the email for an approval.').optional(),
}
const FieldWordsSchema = z.strictObject({
  label: line.describe('What stands above the field, in this language.').optional(),
  help: text({ max: PACKAGE_LIMITS.reason }).describe('The sentence below the field, in this language.').optional(),
  options: z.record(line, line).describe('What the person reads for each choice, by its value.').optional(),
})
const ApprovalWordsSchema = z.strictObject(words)
const QuestionWordsSchema = z.strictObject({
  ...words,
  fields: z.record(FieldNameSchema, FieldWordsSchema).describe('The words of the form in this language, by the name of the field. What is not here stands as in the form.').optional(),
})
export type MailWords = z.infer<typeof QuestionWordsSchema>

const mailWith = <Words extends z.ZodType>(one: Words) =>
  z.strictObject({
    texts: z
      .strictObject({ en: one.describe('In English.').optional(), de: one.describe('In German.').optional() })
      .refine((texts) => Object.values(texts).some((language) => language !== undefined), { error: 'Write the email in one language at least: { en: { subject: "…", text: "…" } }.' })
      .describe('The subject and the text in each language. People of the area get the first one.'),
    allow: z
      .array(z.enum(MAIL_KINDS))
      .min(1)
      .refine((kinds) => new Set(kinds).size === kinds.length, { error: 'A kind stands here twice.' })
      .describe('Kinds of values that may stand in this email: "amount", "person" for what is personal, "text" for any other text. The area has to allow them too. Days, whole numbers, choices and the number of a thing need no word.')
      .optional(),
  })
export const ApprovalMailSchema = mailWith(ApprovalWordsSchema).describe('The email that says it waits, in your own words. Without it, the email says only that something waits, and where.')
export const QuestionMailSchema = mailWith(QuestionWordsSchema).describe('The email that says it waits, in your own words. Without it, the email says only that something waits, and where.')
export type AskMail = z.infer<typeof QuestionMailSchema>

export const OutsideSchema = z.strictObject({
  people: z
    .array(
      z.strictObject({
        email: TemplateSchema.describe('The address, from the case or fixed: "${steps.offer.output.contact}". The area says which domains are possible.'),
        name: TemplateSchema.describe('For the greeting: "${steps.offer.output.contact_name}".').optional(),
        language: TemplateSchema.describe('"en" or "de", fixed or from the case. Without it, or when there is no text in it: the first language of the email.').optional(),
      }),
    )
    .min(1)
    .max(PACKAGE_LIMITS.outsidePeople)
    .describe('Who is asked. The answer of one of them is enough.'),
  files: z.array(TemplateSchema).min(1).max(PACKAGE_LIMITS.outsideFiles).describe('Files of the case that they may open on the page: ["${input.offer}"]. They see no others.').optional(),
}).describe('People outside the company who may answer, without an account. They need "mail".')
export type Outside = z.infer<typeof OutsideSchema>

/** For the fields `mail` and `outside` beside each other. */
export const mailForOutside = (value: { mail?: unknown; outside?: unknown }, ctx: z.core.$RefinementCtx<unknown>): void => {
  if (value.outside !== undefined && value.mail === undefined) ctx.addIssue({ code: 'custom', message: 'Somebody outside gets an email, and nobody has written it. Add "mail" with a subject and a text.', path: ['outside'] })
}
