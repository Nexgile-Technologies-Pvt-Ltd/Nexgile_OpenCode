/**
 * How an approval or a question reaches people: the email in the words of the package, and people outside the company who may answer
 * (docs/agents/outside-answers.md). Without these fields an email says only that something waits, and only people of the area are asked.
 */
import { z } from 'zod'
import type { ObjectData } from './data.ts'
import { type FormField, formShape } from './forms.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { EMAIL_PATTERN, FieldNameSchema, IdSchema, MOST_OF_EMAIL, text } from './text.ts'
import { didYouMean } from './unknown-field.ts'
import { AnswerTimeSchema, durationMs, TemplateSchema } from './values.ts'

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
/** Words around a value, or on something to press: the same for everybody. */
const fixed = line.refine((value) => !value.includes('${'), { error: 'No value can stand here, only words that are the same for everybody.' })
const words = {
  subject: line.describe('The subject of the email. It may hold values: "Please look at our offer ${steps.offer.output.number} until ${deadline.day}".'),
  text: TemplateSchema.describe('The text of the email, without a greeting and without a link: the Runtime writes both.'),
  facts: z
    .array(z.strictObject({ label: fixed.describe('What it is: "Price".'), value: TemplateSchema.describe('The value: "${steps.offer.output.total}". One that is empty is left out.') }))
    .min(1)
    .max(PACKAGE_LIMITS.mailFacts)
    .describe('What the question is about, one line for each: [{ label: Price, value: "${steps.offer.output.total}" }]. They stand below the text of the email, and on the page.')
    .optional(),
  button: fixed.describe('What stands on the button of the email: "Yes, it is right". It opens the page, where the person answers. Without it: "Open and answer".').optional(),
  no: fixed.describe('The words of the link below the button, for whoever says no: "No, something is wrong". It opens the page too.').optional(),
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
    design: IdSchema.describe('The design of the organization that this email has, and for people outside the page behind it too, by its name. Without it, or where an area has none of this name: the one that the area has chosen.').optional(),
  })
export const ApprovalMailSchema = mailWith(ApprovalWordsSchema).describe('The email that says it waits, in your own words. Without it, the email says only that something waits, and where.')
export const QuestionMailSchema = mailWith(QuestionWordsSchema).describe('The email that says it waits, in your own words. Without it, the email says only that something waits, and where.')
export type AskMail = z.infer<typeof QuestionMailSchema>

/** How many of those outside have to say yes. A number: so many of them, whoever they are. */
export const ENOUGH_WORDS = ['one', 'all', 'each_group'] as const
export type Enough = (typeof ENOUGH_WORDS)[number] | number

const outsideFields = {
  people: z
    .array(
      z.strictObject({
        email: TemplateSchema.describe('The address, from the case or fixed: "${steps.offer.output.contact}". The area says which domains are possible.'),
        name: TemplateSchema.describe('For the greeting: "${steps.offer.output.contact_name}".').optional(),
        language: TemplateSchema.describe('"en" or "de", fixed or from the case. Without it, or when there is no text in it: the first language of the email.').optional(),
        group: line.describe('To which group this person belongs, such as "Purchasing". For "enough: each_group".').optional(),
      }),
    )
    .min(1)
    .max(PACKAGE_LIMITS.outsidePeople)
    .describe('Who is asked. Without "enough", the answer of one of them is enough.'),
  enough: z
    .union([z.enum(ENOUGH_WORDS), z.int().min(1).max(PACKAGE_LIMITS.outsidePeople)], { error: `Write "one", "all", "each_group", or how many of them have to say yes, up to ${PACKAGE_LIMITS.outsidePeople}.` })
    .describe('How many of them have to say yes: "one", a number such as 3, "all", or "each_group" for one of each group. It ends with the last yes that it needs, or as soon as too many have said no, and the others hear that it is settled. Without it, the first answer counts, a no too.')
    .optional(),
  remind: AnswerTimeSchema.describe('So long after the email, whoever has not answered is reminded once. Without it: after half of the time.').optional(),
  end: AnswerTimeSchema.describe('So long after the email, their link ends, and people of the area are asked. Not longer than the deadline, which holds without it.').optional(),
  files: z.array(TemplateSchema).min(1).max(PACKAGE_LIMITS.outsideFiles).describe('Files of the case that they may open on the page: ["${input.offer}"]. They see no others.').optional(),
}

/** "person:mia@acme.test" and "mailto:mia@acme.test" have the form of an address, and nobody has such a one: then nobody would be kept out. */
export const isAddressOfPerson = (text: string): boolean => text.length <= MOST_OF_EMAIL && EMAIL_PATTERN.test(text) && !/[:;,<>()[\]\\"]/.test(text)

/**
 * Whom the package keeps out of a decision: who gets the money, or whose leave it is. What comes from another system was started by nobody, so only the data
 * say who that is.
 */
export const NeverBySchema = z
  .array(TemplateSchema.refine((value) => value.includes('${') || isAddressOfPerson(value), { error: 'Say where the email address of this person stands: "${input.employeeEmail}".' }))
  .min(1)
  .max(PACKAGE_LIMITS.neverBy)
  .describe('Who must not decide, by their email address: ["${input.employeeEmail}"]. For what somebody gets themselves, such as an expense report, a leave or a pay rise. They are not asked, and nothing lifts it: not "own", and not that they stand in. A list of addresses is fine too. Without an address it is refused, because nobody can tell who it is.')

const ABOUT_OUTSIDE = 'People outside the company who may answer, without an account. They need "mail".'
/** Beside the approval of an action, where yes and no are the only answers. */
export const ApprovalOutsideSchema = z.strictObject(outsideFields).superRefine(ruleFits).describe(ABOUT_OUTSIDE)
/** Beside a question: its form says which answer is a yes. */
export const QuestionOutsideSchema = z
  .strictObject({
    people: outsideFields.people,
    enough: outsideFields.enough,
    yes: z
      .strictObject({ field: FieldNameSchema.describe('A field of the form with choices.'), is: line.describe('The "value" of the choice that is a yes.') })
      .describe('Which answer is a yes, for "enough": { field: answer, is: "yes" }. Without it, every answer is one.')
      .optional(),
    remind: outsideFields.remind,
    end: outsideFields.end,
    files: outsideFields.files,
  })
  .superRefine(ruleFits)
  .describe(ABOUT_OUTSIDE)
export type Outside = z.infer<typeof QuestionOutsideSchema>

interface RuleOfOutside {
  people: ReadonlyArray<{ group?: string | undefined }>
  enough?: Enough | undefined
  remind?: string | undefined
  end?: string | undefined
  yes?: unknown
}
/** The rule can be reached by those who are asked, and the reminder comes before the end. */
function ruleFits({ people, enough, remind, end, yes }: RuleOfOutside, ctx: z.core.$RefinementCtx<unknown>): void {
  if (typeof enough === 'number' && enough > people.length) ctx.addIssue({ code: 'custom', message: `${enough} have to say yes, and only ${people.length} ${people.length === 1 ? 'is' : 'are'} asked.`, path: ['enough'] })
  if (enough === 'each_group') people.forEach(({ group }, index) => group ?? ctx.addIssue({ code: 'custom', message: 'One of each group has to say yes, and this person has no "group".', path: ['people', index] }))
  if (yes !== undefined && enough === undefined) ctx.addIssue({ code: 'custom', message: 'Without "enough" the first answer counts, whatever it says. Write how many have to say yes, or take "yes" out.', path: ['yes'] })
  if (remind !== undefined && end !== undefined && durationMs(remind)! >= durationMs(end)!) ctx.addIssue({ code: 'custom', message: `The reminder has to come before the end (${end}).`, path: ['remind'] })
}

/** For the fields `mail` and `outside` beside each other. */
export const mailForOutside = (value: { mail?: unknown; outside?: unknown }, ctx: z.core.$RefinementCtx<unknown>): void => {
  if (value.outside !== undefined && value.mail === undefined) ctx.addIssue({ code: 'custom', message: 'Somebody outside gets an email, and nobody has written it. Add "mail" with a subject and a text.', path: ['outside'] })
}

/** What a question with "enough" gives beside the fields of its form. */
export const ENOUGH_OUTPUT = ['reached', 'answers'] as const
/**
 * The output of a question: the answers of its form. With "enough", these are the ones of the last answer, `reached` says whether enough have
 * said yes, and `answers` has what everybody has said. Where no answer is named as a yes, somebody can say no without the form, and may be the last.
 */
export function askShape({ form, outside }: { form: readonly FormField[]; outside?: Pick<Outside, 'enough' | 'yes'> | undefined }): ObjectData {
  const shape = formShape(form)
  if (outside?.enough === undefined) return shape
  const words = { type: 'string', maxLength: PACKAGE_LIMITS.template } as const
  return {
    ...shape,
    properties: {
      ...shape.properties,
      reached: { type: 'boolean', title: 'Enough have said yes' },
      answers: {
        type: 'array',
        title: 'What each of them has said',
        items: {
          type: 'object',
          properties: {
            name: words, group: words, yes: { type: 'boolean' }, at: { type: 'string', format: 'date-time' }, reason: words, answer: shape,
          },
          required: ['yes', 'at'],
        },
      },
    },
    required: [...(outside.yes === undefined ? [] : (shape.required ?? [])), 'reached', 'answers'],
  }
}

/** Beside `form`: the choice that is a yes is there, and no field is called like what the rule gives. */
export const yesInForm = ({ form, outside }: { form: readonly FormField[]; outside?: Outside | undefined }, ctx: z.core.$RefinementCtx<unknown>): void => {
  if (outside?.enough === undefined) return
  form.forEach(({ id }, index) => {
    if (ENOUGH_OUTPUT.some((name) => name === id)) ctx.addIssue({ code: 'custom', message: `With "enough", the output of this step has a field "${id}" of its own. Give this field another name.`, path: ['form', index, 'id'] })
  })
  if (!outside.yes) return
  const { field, is } = outside.yes
  const found = form.find(({ id }) => id === field)
  if (found?.kind !== 'choice') ctx.addIssue({ code: 'custom', message: found ? `The field "${field}" has no choices, so nobody can say which answer is a yes.` : `The form has no field "${field}".${didYouMean(field, form.map(({ id }) => id))}`, path: ['outside', 'yes', 'field'] })
  else if (!found.options.some(({ value }) => value === is)) ctx.addIssue({ code: 'custom', message: `The field "${field}" has no choice "${is}".${didYouMean(is, found.options.map(({ value }) => value))}`, path: ['outside', 'yes', 'is'] })
}

/** Beside `deadline`: people of the area are asked at the end of those outside, so that is not later than the deadline. */
export const endBeforeDeadline = ({ deadline, outside }: { deadline: string; outside?: Pick<Outside, 'remind' | 'end'> | undefined }, ctx: z.core.$RefinementCtx<unknown>): void => {
  for (const name of ['remind', 'end'] as const) {
    const time = outside?.[name]
    if (time !== undefined && durationMs(time)! > durationMs(deadline)!) ctx.addIssue({ code: 'custom', message: `This is longer than the deadline (${deadline}), so it would never come.`, path: ['outside', name] })
  }
}
