/** How a question or an approval reaches people: the email in your own words, and people outside the company who may answer (docs/agents/outside-answers.md). */
import { DescriptionError, isGroup, only, said } from './entry.ts'
import { describing, root, templateText, touch, type AnyExpr, type ObjectExpr } from './expr.ts'

export const ASK_FIELDS = {
  mail: ['texts', 'allow'],
  languages: ['en', 'de'],
  words: ['subject', 'text', 'page'],
  questionWords: ['subject', 'text', 'page', 'fields'],
  fieldWords: ['label', 'help', 'options'],
  outside: ['people', 'files'],
  outsidePerson: ['email', 'name', 'language'],
} as const

/**
 * Until when an answer counts, as the reader of an email says it: `Please look at our offer until ${deadline.day}`. It stands only in the
 * words of a "mail". `day` is "Wednesday, 30 December 2026", and `time` has the hour too.
 */
export const deadline: ObjectExpr<{ day: 'text'; time: 'text' }> = root('deadline', { day: 'text', time: 'text' }, 'the deadline')

/** A text with values of the case in it, or one value. */
type Words = string | AnyExpr
export interface MailWords {
  /** The subject of the email. */
  subject: Words
  /** The text of the email, without a greeting and without a link: the Runtime writes both. */
  text: Words
  /** What somebody outside reads on the page, above the answer. Every value may stand here, because a code by email opens the page. */
  page?: Words
}
export interface QuestionMailWords extends MailWords {
  /** The words of the form in this language, by the id of the field. What is not here stands as in the form. */
  fields?: { readonly [field: string]: { label?: string; help?: string; options?: { readonly [value: string]: string } } }
}
export interface MailSpec<Text extends MailWords = MailWords> {
  /** In each language. People of the area get the first one. */
  texts: { en?: Text; de?: Text }
  /** Kinds of values that may stand in this email. The area has to allow them too. Days, whole numbers, choices and the number of a thing need no word. */
  allow?: readonly ('amount' | 'person' | 'text')[]
}
export interface OutsideSpec {
  /** Who is asked. The answer of one of them is enough. */
  people: readonly {
    /** The address, from the case or fixed. The area says which domains are possible. */
    email: Words
    /** For the greeting. */
    name?: Words
    /** Without it, the first language of the email. */
    language?: 'en' | 'de' | AnyExpr
  }[]
  /** Files of the case that they may open on the page. They see no others. */
  files?: readonly Words[]
}

const MAIL_SAYS = `{ texts: { en: { subject: \`Please look until \${deadline.day}\`, text: 'We ask you for an answer.' } } }`
const maybe = (words: unknown, where: string) => (words === undefined ? undefined : templateText(words, where))

function mailOf(mail: unknown, isQuestion: boolean): unknown {
  if (!isGroup(mail) || !isGroup(mail.texts)) throw new DescriptionError(`"mail" holds the words of the email: ${MAIL_SAYS}.`)
  only(mail, '"mail"', ASK_FIELDS.mail)
  only(mail.texts, '"mail.texts"', ASK_FIELDS.languages)
  const texts = Object.entries(mail.texts).flatMap(([language, words]) => {
    if (words === undefined) return []
    const where = `mail.texts.${language}`
    if (!isGroup(words)) throw new DescriptionError(`"${where}" holds a subject and a text: ${MAIL_SAYS}.`)
    only(words, `"${where}"`, isQuestion ? ASK_FIELDS.questionWords : ASK_FIELDS.words)
    for (const [field, own] of Object.entries((words.fields as object | undefined) ?? {})) only(own as object, `"${where}.fields.${field}"`, ASK_FIELDS.fieldWords)
    return [[language, said({ subject: maybe(words.subject, `"${where}.subject"`), text: maybe(words.text, `"${where}.text"`), page: maybe(words.page, `"${where}.page"`), fields: words.fields })] as const]
  })
  return said({ texts: Object.fromEntries(texts), allow: mail.allow })
}

function outsideOf(outside: unknown): unknown {
  if (!isGroup(outside) || !Array.isArray(outside.people)) throw new DescriptionError(`"outside" says who outside the company may answer: { people: [{ email: offer.output.contact }] }.`)
  only(outside, '"outside"', ASK_FIELDS.outside)
  return said({
    people: outside.people.map((person: Record<string, unknown>, index) => {
      only(person, `outside.people[${index}]`, ASK_FIELDS.outsidePerson)
      return said({ email: maybe(person.email, `"outside.people[${index}].email"`), name: maybe(person.name, `"outside.people[${index}].name"`), language: maybe(person.language, `"outside.people[${index}].language"`) })
    }),
    files: Array.isArray(outside.files) ? outside.files.map((file, index) => templateText(file, `"outside.files[${index}]"`)) : outside.files,
  })
}

/** The two fields in the words of the format. `known`: what a function gets that gives them. */
export function askingOf({ mail, outside }: { mail?: unknown; outside?: unknown }, isQuestion: boolean, known: () => object = () => ({})): { mail?: unknown; outside?: unknown } {
  const given = (spec: unknown) => (typeof spec === 'function' ? describing(() => (spec as (values: object) => unknown)(known()), touch) : spec)
  return said({ mail: mail === undefined ? undefined : mailOf(given(mail), isQuestion), outside: outside === undefined ? undefined : outsideOf(given(outside)) })
}
