/** What the Runtime itself asks, in the language of the page (`@nexgile/agent-spec/own-questions`). The words of a package, a system or a person stay as they are. */
import { fieldsOf, type FormField, type Written } from '@nexgile/agent-spec/answers'
import { answerIn, fieldsIn, type KindOfFields, kindOfTitle, type OwnQuestion, ownQuestion, titleIn, titleOfApprovalIn } from '@nexgile/agent-spec/own-questions'
import { type Money, moneyIn } from '@nexgile/agent-spec/values'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import type { Entry, Question as Asking } from './words.ts'

type Asked = Pick<Asking, 'title' | 'text' | 'form' | 'details' | 'about' | 'computer' | 'sentences'>

/** What the page says of a question. `own` null: somebody else has written it. */
export interface QuestionWords {
  title: string
  own: OwnQuestion | null
  fields: FormField[]
}
export function wordsOfQuestion({ language }: Pick<Texts, 'language'>, { title, text, form, details, about, computer, sentences }: Asked): QuestionWords {
  const own = ownQuestion(language, { title, text })
  const kind: KindOfFields | null = own?.kind ?? (sentences !== null ? 'sentences' : (computer ?? (about !== null ? 'asked_back' : null)))
  return { title: visible(own?.title ?? titleIn(language, title)), own, fields: fieldsIn(language, kind, fieldsOf(form, details)) }
}
/** Which sentences are taken out is asked once the answer is to go without some. */
export const isAskedOfSentences = (name: string, written: Written): boolean => name !== 'take_out' || written.answer === 'without'

/** What a question is about, wherever it stands in a list. Empty: the reader may not know it. */
export const titleOfQuestion = ({ language }: Pick<Texts, 'language'>, title: string): string => visible(titleIn(language, title))

/** `Book the refund: EUR 800.00`: what stands on the button, and in every list. */
export const deedOf = ({ t, language }: Texts, { title, amount }: { title: string; amount: Money | null }): string => {
  const name = visible(titleOfApprovalIn(language, title))
  return amount ? t('inbox.deed', { title: name, amount: moneyIn(language, amount) }) : name
}

/** What waits, in a list of approvals and questions. */
export const nameOfEntry = (texts: Texts, entry: Pick<Entry, 'kind' | 'title' | 'amount'>): string => (entry.kind === 'question' ? titleOfQuestion(texts, entry.title) : deedOf(texts, entry))

/** The keys of the requests whose questions have the title of their step, or of an approval. */
const BY_KEY: ReadonlyArray<readonly [RegExp, KindOfFields]> = [[/\/look-\d+$/, 'plan'], [/^about:/, 'asked_back']]
/** An answer in the record, with the names of the fields and of the choices as people read them. The same one, when a package has written the form. */
export function answerInWords<T>({ language }: Pick<Texts, 'language'>, asked: { title: string; step: string } | undefined, answer: T): T | Record<string, unknown> {
  if (!asked || typeof answer !== 'object' || answer === null || Array.isArray(answer)) return answer
  const kind = kindOfTitle(asked.title) ?? BY_KEY.find(([key]) => key.test(asked.step))?.[1]
  if (kind === undefined) return answer
  // the numbers of the sentences say nothing here: the next line of the story has the sentences themselves
  const { take_out: _, ...rest } = answer as Readonly<Record<string, unknown>>
  return answerIn(language, kind, kind === 'sentences' ? rest : (answer as Readonly<Record<string, unknown>>))
}
