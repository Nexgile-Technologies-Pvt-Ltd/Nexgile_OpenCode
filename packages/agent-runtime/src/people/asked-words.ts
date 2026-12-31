/**
 * The email and the people outside of a question or an approval, with the values of a case (docs/agents/outside-answers.md). The workflow does it
 * for the step `ask`, and the gateway for the approval of an action: both have the words of the package, checked, and the values.
 */
import { type CheckedTemplate, evaluateTemplate, type ExprProblem, type ExprValues } from '@nexgile/agent-spec/expr'
import { deadlineFor, fillWords, languagesOf, type MailLanguage, type Reader, wordsFor } from '@nexgile/agent-spec/mails'
import { durationMs, PACKAGE_LIMITS, type AskMail, type Outside } from '@nexgile/agent-spec/schema'
import type { AskedMail, AskedOutside, OutsidePerson } from '../contracts/index.ts'

export interface AskedWords {
  mail?: AskedMail
  outside?: AskedOutside
}

export interface WordsOf {
  asks: { mail?: AskMail; outside?: Outside }
  /** The checked words at a place, such as `mail.texts.en.subject`. */
  at(path: string): CheckedTemplate
  values: Omit<ExprValues, 'deadline'>
  deadline: Date
  timeZone: string
  /** What stands on the page when the package writes nothing for it: the question. Null: the text of the email. */
  page: string | null
  /** The title of the package. */
  from: string
}

export type Filled = { ok: true; words: AskedWords } | { ok: false; path: string; problem: ExprProblem }

/** Thrown inside, so that the words stay easy to read. */
class NotFilled extends Error {
  constructor(readonly path: string, readonly problem: ExprProblem) {
    super(problem.message)
  }
}

type Facts = NonNullable<OutsidePerson['facts']>
/** For an email that has no lines of their own, and for the record: "Price: 12.40 €". */
export const withFacts = (text: string, facts: Facts = []): string => [text, ...(facts.length > 0 ? [facts.map(({ label, value }) => `${label}: ${value}`).join('\n')] : [])].join('\n\n')

/** A subject is one line that a mailbox shows, whatever stands in the values. */
const oneLine = (text: string): string => [...text.replace(/\s+/g, ' ').trim()].slice(0, PACKAGE_LIMITS.title).join('')

export function askedWords({ asks: { mail, outside }, at, values, deadline, timeZone, page, from }: WordsOf): Filled {
  if (!mail) return { ok: true, words: {} }
  const kinds = mail.allow ?? []
  const write = (path: string, language: MailLanguage): string => {
    const reader: Reader = { language, timeZone }
    const result = fillWords(at(path), { ...values, deadline: deadlineFor(deadline, reader) }, reader)
    if (!result.ok) throw new NotFilled(path, result.problem)
    return result.text
  }
  /** An address, a name, a language, the number of a file. When there is none, others are asked, or the words go without it. */
  const value = (path: string): string | null => {
    const result = evaluateTemplate(at(path), values)
    return result.ok && result.value !== null ? String(result.value).trim() || null : null
  }
  const written = (language: MailLanguage) => ({ subject: oneLine(write(`mail.texts.${language}.subject`, language)), text: write(`mail.texts.${language}.text`, language) })
  /** What the question is about. A line whose value is not there says nothing, so it is left out. */
  const facts = (language: MailLanguage): Facts =>
    (mail.texts[language]!.facts ?? []).flatMap(({ label }, index) => {
      const reader: Reader = { language, timeZone }
      const result = fillWords(at(`mail.texts.${language}.facts.${index}.value`), { ...values, deadline: deadlineFor(deadline, reader) }, reader)
      const value = result.ok ? oneLine(result.text) : ''
      return value === '' ? [] : [{ label, value }]
    })
  try {
    const first = languagesOf(mail)[0]!
    const { subject, text } = written(first)
    const words: AskedWords = { mail: { subject, text: withFacts(text, facts(first)), kinds, ...(mail.design !== undefined && { design: mail.design }) } }
    if (!outside) return { ok: true, words }
    const people = outside.people.map((person, index): OutsidePerson => {
      const { language, words: own } = wordsFor(mail, person.language === undefined ? null : value(`outside.people.${index}.language`))
      const said = written(language)
      const lines = facts(language)
      return {
        email: value(`outside.people.${index}.email`) ?? '', name: person.name === undefined ? null : value(`outside.people.${index}.name`), language, ...said,
        page: own.page === undefined ? (page ?? said.text) : write(`mail.texts.${language}.page`, language), ...(own.fields && { fields: own.fields }),
        ...(lines.length > 0 && { facts: lines }), ...(own.button !== undefined && { button: own.button }), ...(own.no !== undefined && { no: own.no }), ...(person.group !== undefined && { group: person.group }),
      }
    })
    const { enough, yes, remind, end } = outside
    return {
      ok: true,
      words: {
        ...words,
        outside: {
          from, kinds, people, files: (outside.files ?? []).flatMap((_, index) => value(`outside.files.${index}`) ?? []),
          ...(enough !== undefined && { enough }), ...(yes && { yes }), ...(remind !== undefined && { remindMs: durationMs(remind)! }), ...(end !== undefined && { endMs: durationMs(end)! }), ...(mail.design !== undefined && { design: mail.design }),
        },
      },
    }
  } catch (error) {
    if (error instanceof NotFilled) return { ok: false, path: error.path, problem: error.problem }
    throw error
  }
}
