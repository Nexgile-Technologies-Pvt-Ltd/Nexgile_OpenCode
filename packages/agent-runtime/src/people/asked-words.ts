/**
 * The email and the people outside of a question or an approval, with the values of a case (docs/agents/outside-answers.md). The workflow does it
 * for the step `ask`, and the gateway for the approval of an action: both have the words of the package, checked, and the values.
 */
import { type CheckedTemplate, evaluateTemplate, type ExprProblem, type ExprValues } from '@nexgile/agent-spec/expr'
import { addressesIn, deadlineFor, fillWords, languagesOf, type MailLanguage, type Reader, wordsFor } from '@nexgile/agent-spec/mails'
import { type AnswerClock, durationMs, PACKAGE_LIMITS, type AskMail, type Outside } from '@nexgile/agent-spec/schema'
import { withoutStrange } from '@nexgile/agent-spec/signs'
import type { AskedMail, AskedOutside, OutsidePerson } from '../contracts/index.ts'
import type { AnswerTimes } from '../work-time/index.ts'

export interface AskedWords {
  mail?: AskedMail
  outside?: AskedOutside
}

export interface WordsOf {
  /** `deadline`: of the question or the approval, such as `3d`. */
  asks: { deadline: string; clock?: AnswerClock; mail?: AskMail; outside?: Outside }
  /** The checked words at a place, such as `mail.texts.en.subject`. */
  at(path: string): CheckedTemplate
  values: Omit<ExprValues, 'deadline'>
  askedAt: Date
  /** How the time runs in this area, by the clock of the question. */
  times: AnswerTimes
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

/** What looks like an address of the web in the values of one email. */
class Addresses {
  private readonly found = new Set<string>()
  readonly look = (value: string): void => {
    for (const address of addressesIn(withoutStrange(value))) this.found.add(address)
  }
  all(): { foreign?: string[] } {
    return this.found.size === 0 ? {} : { foreign: [...this.found] }
  }
}

type Facts = NonNullable<OutsidePerson['facts']>
/** For an email that has no lines of their own, and for the record: "Price: 12.40 €". */
export const withFacts = (text: string, facts: Facts = []): string => [text, ...(facts.length > 0 ? [facts.map(({ label, value }) => `${label}: ${value}`).join('\n')] : [])].join('\n\n')

/** A subject is one line that a mailbox shows, whatever stands in the values. */
const oneLine = (text: string): string => [...text.replace(/\s+/g, ' ').trim()].slice(0, PACKAGE_LIMITS.title).join('')

/**
 * The time of people outside can end before the deadline of the question (`outside.end`). The email names the end of the link too, so the day in the
 * words of the package is never a later one.
 */
const forOutside = ({ asks, askedAt, times }: Pick<WordsOf, 'asks' | 'askedAt' | 'times'>): Date =>
  times.later(askedAt, Math.min(durationMs(asks.deadline)!, durationMs(asks.outside?.end ?? asks.deadline)!))

export function askedWords({ asks, at, values, askedAt, times, timeZone, page, from }: WordsOf): Filled {
  const { mail, outside } = asks
  if (!mail) return { ok: true, words: {} }
  const kinds = mail.allow ?? []
  const deadline = times.later(askedAt, durationMs(asks.deadline)!)
  const theirs = forOutside({ asks, askedAt, times })
  const write = (path: string, language: MailLanguage, until: Date, onValue?: (text: string) => void): string => {
    const reader: Reader = { language, timeZone }
    const result = fillWords(at(path), { ...values, deadline: deadlineFor(until, reader) }, reader, onValue)
    if (!result.ok) throw new NotFilled(path, result.problem)
    return result.text
  }
  /** A page writes out a sign that nobody sees. In an email, where somebody could only wonder about it, it is left out. */
  const inMail = (path: string, language: MailLanguage, until: Date, onValue?: (text: string) => void): string => withoutStrange(write(path, language, until, onValue))
  /** An address, a name, a language, the number of a file. When there is none, others are asked, or the words go without it. */
  const value = (path: string): string | null => {
    const result = evaluateTemplate(at(path), values)
    return result.ok && result.value !== null ? String(result.value).trim() || null : null
  }
  const written = (language: MailLanguage, until: Date, onValue: (text: string) => void) => ({ subject: oneLine(inMail(`mail.texts.${language}.subject`, language, until)), text: inMail(`mail.texts.${language}.text`, language, until, onValue) })
  /** What the question is about. A line whose value is not there says nothing, so it is left out. */
  const facts = (language: MailLanguage, until: Date, onValue: (text: string) => void): Facts =>
    (mail.texts[language]!.facts ?? []).flatMap(({ label }, index) => {
      const reader: Reader = { language, timeZone }
      const result = fillWords(at(`mail.texts.${language}.facts.${index}.value`), { ...values, deadline: deadlineFor(until, reader) }, reader, onValue)
      const value = result.ok ? oneLine(withoutStrange(result.text)) : ''
      return value === '' ? [] : [{ label, value }]
    })
  try {
    const first = languagesOf(mail)[0]!
    const found = new Addresses()
    const { subject, text } = written(first, deadline, found.look)
    const words: AskedWords = { mail: { subject, text: withFacts(text, facts(first, deadline, found.look)), kinds, ...(mail.design !== undefined && { design: mail.design }), ...found.all() } }
    if (!outside) return { ok: true, words }
    const people = outside.people.map((person, index): OutsidePerson => {
      const { language, words: own } = wordsFor(mail, person.language === undefined ? null : value(`outside.people.${index}.language`))
      const addresses = new Addresses()
      const said = written(language, theirs, addresses.look)
      const lines = facts(language, theirs, addresses.look)
      return {
        email: value(`outside.people.${index}.email`) ?? '', name: person.name === undefined ? null : withoutStrange(value(`outside.people.${index}.name`) ?? '') || null, language, ...said,
        page: own.page === undefined ? (page ?? said.text) : write(`mail.texts.${language}.page`, language, theirs), ...(own.fields && { fields: own.fields }),
        ...(lines.length > 0 && { facts: lines }), ...(own.button !== undefined && { button: own.button }), ...(own.no !== undefined && { no: own.no }), ...(person.group !== undefined && { group: person.group }), ...addresses.all(),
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
